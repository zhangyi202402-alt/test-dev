/*
 * Shared leaderboard storage (Issue #10): the only code that touches D1.
 *
 * Confirmed rules (docs/turbo-racing-league-multiplayer-rules.md): every
 * finish is its own row -- nickname, finish time in milliseconds, that
 * race's rank and the date -- and the shared board shows the 20 fastest.
 * A failed save is never shown as on the board: the server retries a
 * bounded number of times, keeps a manual retry after that, and only a
 * re-read that finds the exact frozen scores in D1 counts as saved.
 *
 * Scores come exclusively from a room's server-frozen settlement
 * (worker/room.js).  Nothing here accepts a nickname, time or rank from a
 * client, and snails that never crossed (DNF / left, no server finish
 * millisecond) produce no row at all.
 *
 * Idempotency: the primary key is (race_id, player_id), where race_id is
 * the server identity minted when the race started and persisted with the
 * room.  Re-settling, alarm re-entry, automatic retries and manual
 * retries all re-insert the same key with INSERT OR IGNORE, then verify
 * by reading the rows back and comparing every field -- a pre-existing
 * row that disagrees with the frozen results is a failure, not a save.
 *
 * `db` is the D1 binding (env.DB): prepare(sql).bind(...).run()/all(),
 * per https://developers.cloudflare.com/d1/worker-api/ .  Keeping it a
 * parameter lets the tests drive the real SQL against a local SQLite
 * database with no account and no network.
 */

export const LEADERBOARD_LIMIT = 20;
export const SAVE_ATTEMPTS = 3;              // bounded, never a loop
const SAVE_RETRY_DELAYS_MS = [250, 1000];    // between those attempts

const INSERT_SQL = `INSERT OR IGNORE INTO race_scores
  (race_id, player_id, nickname, finish_ms, race_rank, finished_at)
  VALUES (?, ?, ?, ?, ?, ?)`;
const RACE_ROWS_SQL = `SELECT race_id, player_id, nickname, finish_ms,
  race_rank, finished_at FROM race_scores WHERE race_id = ?`;
/* Fastest first; equal times keep one stable order on every device.  The
 * internal ids only break the tie in SQL and are never selected out. */
const LEADERBOARD_SQL = `SELECT nickname, finish_ms, race_rank, finished_at
  FROM race_scores
  ORDER BY finish_ms ASC, finished_at ASC, race_id ASC, player_id ASC
  LIMIT ?`;

/**
 * The score rows of one frozen settlement, or [] when nobody finished.
 * Only finishers with a server finish millisecond count.
 */
export function scoresFromRace(raceId, results) {
  if (!raceId || !Array.isArray(results)) return [];
  return results
    .filter((r) => r.outcome === "finished"
      && Number.isInteger(r.elapsedMs) && r.elapsedMs >= 0
      && Number.isInteger(r.finishedAt) && Number.isInteger(r.rank))
    .map((r) => ({
      raceId,
      playerId: r.playerId,
      nickname: r.nickname,
      finishMs: r.elapsedMs,
      rank: r.rank,
      date: new Date(r.finishedAt).toISOString(),
    }));
}

function rowsOf(result) {
  return (result && result.results) || [];
}

/** One write-and-read-back attempt.  Throws on any D1 or mismatch error. */
export async function saveScoresOnce(db, scores) {
  if (!db || typeof db.prepare !== "function")
    throw new Error("D1 binding DB is missing");
  if (!scores.length) return;
  for (const score of scores)
    await db.prepare(INSERT_SQL).bind(
      score.raceId, score.playerId, score.nickname,
      score.finishMs, score.rank, score.date).run();
  // Saved means read back: every frozen score present, field for field,
  // and nothing extra hiding under this race's identity.
  const stored = rowsOf(await db.prepare(RACE_ROWS_SQL)
    .bind(scores[0].raceId).all());
  if (stored.length !== scores.length)
    throw new Error("leaderboard re-read does not match the frozen race");
  for (const score of scores) {
    const row = stored.find((r) => r.player_id === score.playerId);
    if (!row || row.nickname !== score.nickname
        || row.finish_ms !== score.finishMs || row.race_rank !== score.rank
        || row.finished_at !== score.date)
      throw new Error("leaderboard re-read does not match the frozen race");
  }
}

/**
 * Automatic save with bounded retries.  Resolves true only after the
 * verified re-read, false after the last attempt -- it never throws, so
 * a missing binding or a down database cannot crash the room.
 */
export async function saveScores(db, scores, options = {}) {
  const attempts = options.attempts ?? SAVE_ATTEMPTS;
  const delays = options.delaysMs ?? SAVE_RETRY_DELAYS_MS;
  const sleep = options.sleep
    ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  if (!scores.length) return true;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await saveScoresOnce(db, scores);
      return true;
    } catch {
      if (attempt + 1 < attempts)
        await sleep(delays[Math.min(attempt, delays.length - 1)] ?? 0);
    }
  }
  return false;
}

/**
 * The one shared board, fastest 20 first.  Public fields only: no player
 * id, race identity or resume credential ever leaves the server.
 * Throws when D1 is missing or unreadable, so the caller can say so
 * instead of presenting a failure as an empty board.
 */
export async function readLeaderboard(db) {
  if (!db || typeof db.prepare !== "function")
    throw new Error("D1 binding DB is missing");
  const rows = rowsOf(await db.prepare(LEADERBOARD_SQL)
    .bind(LEADERBOARD_LIMIT).all());
  return rows.map((row) => ({
    nickname: row.nickname,
    finishMs: row.finish_ms,
    rank: row.race_rank,
    date: row.finished_at,
  }));
}
