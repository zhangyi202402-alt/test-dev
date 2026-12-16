import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class LeaderboardInterfaceTests(unittest.TestCase):
    def test_panel_save_status_and_retry_exist(self):
        html = read("game", "index.html")
        css = read("game", "styles.css")
        client = read("game", "multiplayer.js")
        for text in (
            'id="leaderboard-panel"', 'id="leaderboard-list"',
            'id="leaderboard-status"', 'id="open-leaderboard"',
            'id="results-leaderboard"', 'id="score-save-status"',
            'id="retry-score-save"', "共同排行榜", "重试保存", "最快 20 条",
        ):
            self.assertIn(text, html)
        for text in (
            "/api/leaderboard", "确认前还不算已上榜", "重新读取确认上榜",
            "成绩保存失败，尚未上榜", "本局无人完赛",
            "这不代表榜上没有成绩", "换一台设备看到的也是这一份",
            'send({ type: "retry_score_save" })', "entry.finishMs",
            "entry.rank", "formatDate(entry.date)",
        ):
            self.assertIn(text, client)
        # The retry is a bare trigger and nicknames are text, never markup.
        self.assertNotIn("innerHTML", client)
        self.assertNotIn("localStorage", client)
        for text in ("#leaderboard-panel", "#score-save-status.failed",
                     "#score-save-status.saved", "max-height"):
            self.assertIn(text, css)

    def test_migration_binding_and_no_real_identifiers(self):
        sql = read("migrations", "0001_race_scores.sql")
        config = read("wrangler.jsonc")
        for text in ("CREATE TABLE race_scores", "race_id", "player_id",
                     "nickname", "finish_ms", "race_rank", "finished_at",
                     "PRIMARY KEY (race_id, player_id)",
                     "CREATE INDEX race_scores_fastest"):
            self.assertIn(text, sql)
        self.assertIn('"binding": "DB"', config)
        self.assertIn('"migrations_dir": "migrations"', config)
        self.assertIn('"preview_database_id": "local-turbo-racing-league"', config)
        self.assertIn("00000000-0000-0000-0000-000000000000", config)
        self.assertIn("injected only at", config)
        for line in config.splitlines():
            if line.strip().startswith("//"):
                continue
            self.assertNotIn("account_id", line)

    def test_worker_api_and_retry_accept_no_client_scores(self):
        worker = read("worker", "index.js")
        board = read("worker", "leaderboard.js")
        self.assertIn('"/api/leaderboard"', worker)
        self.assertIn("leaderboard_unavailable", worker)
        self.assertIn("405", worker, "the board is read-only over HTTP")
        self.assertIn("maybeSaveScores", worker)
        self.assertIn("this.ctx.waitUntil", worker)
        self.assertIn("crypto.randomUUID()", worker)
        # Between the retry branch and the next branch, no message field
        # beyond its type is read: a forged nickname/time/rank is inert.
        branch = worker.split('"retry_score_save") {', 1)[1].split(
            'if (body.type === "exit")', 1)[0]
        self.assertNotIn("body.", branch)
        self.assertIn("canRetryScoreSave", branch)
        # Public read selects no internal identifier.
        select = board.split("LEADERBOARD_SQL", 1)[1].split(";", 1)[0]
        self.assertIn("SELECT nickname, finish_ms, race_rank, finished_at",
                      select)
        self.assertIn("INSERT OR IGNORE", board)


@unittest.skipUnless(shutil.which("node"), "node exercises the D1 SQL")
class LeaderboardLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
import assert from 'node:assert/strict';
import {{ DatabaseSync }} from 'node:sqlite';
import * as roomApi from {json.dumps((ROOT / "worker" / "room.js").as_uri())};
import * as board from {json.dumps((ROOT / "worker" / "leaderboard.js").as_uri())};
const {{
  COUNTDOWN_MS, FINISH_Z, canRetryScoreSave, createRoom, exitRoom, joinRoom,
  markDisconnected, recordProgress, resetToLobby, resumeRoom, snapshot,
  startRace, tick,
}} = roomApi;
const {{ readLeaderboard, saveScores, scoresFromRace }} = board;
const MIGRATION = {json.dumps(read("migrations", "0001_race_scores.sql"))};
const T = 1_700_000_000_000;
const S = T + 100 + COUNTDOWN_MS;
const noSleep = {{ sleep: async () => {{}} }};
/* A real SQLite database behind the D1 prepare/bind/run/all shape. */
function makeDb() {{
  const sql = new DatabaseSync(':memory:');
  sql.exec(MIGRATION);
  return {{
    sql,
    prepare(query) {{
      let args = [];
      return {{
        bind(...values) {{ args = values; return this; }},
        async run() {{ sql.prepare(query).run(...args); }},
        async all() {{ return {{ results: sql.prepare(query).all(...args) }}; }},
      }};
    }},
  }};
}}
const count = (db) => db.sql.prepare('SELECT COUNT(*) AS n FROM race_scores').get().n;
function runningRoom(ids = ['p1', 'p2', 'p3'], raceId = 'race-1') {{
  const room = createRoom('ABC234', T);
  ids.forEach((id, i) => assert.equal(joinRoom(room,
    {{nickname: '蜗牛' + id, playerId: id, resumeToken: id + '-token'}},
    T + i * 10).ok, true));
  assert.equal(startRace(room, ids[0], T + 100, raceId).ok, true);
  tick(room, S);
  return room;
}}
function go(room, id, position, at) {{
  const result = recordProgress(room, id, {{position, x: 0, speed: 7000}}, at);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}}
const finish = (room, id, at) => go(room, id, FINISH_Z + 500, at);
/* p2 first, p1 second, p3 leaves: the settled race most tests save. */
function settledRoom() {{
  const room = runningRoom();
  finish(room, 'p2', S + 20123);
  finish(room, 'p1', S + 21456);
  exitRoom(room, 'p3', S + 22000);
  assert.equal(room.phase, 'finished');
  return room;
}}
{body}
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True,
        )
        self.assertEqual(0, result.returncode, result.stderr)

    def test_save_read_fields_and_only_finishers(self):
        self.run_js("""
const room = settledRoom();
assert.deepEqual(room.scoreSave, {status: 'saving'});
assert.deepEqual(snapshot(room, S + 23000).scoreSave, {status: 'saving'});
assert.equal('raceId' in snapshot(room, S + 23000), false,
  'the internal race identity never reaches a client');
const scores = scoresFromRace(room.raceId, room.results);
assert.equal(scores.length, 2, 'the snail that left has no score');
const db = makeDb();
assert.equal(await saveScores(db, scores, noSleep), true);
const entries = await readLeaderboard(db);
assert.deepEqual(entries.map(e => [e.nickname, e.finishMs, e.rank]),
  [['蜗牛p2', 20123, 1], ['蜗牛p1', 21456, 2]]);
assert.equal(entries[0].date, new Date(S + 20123).toISOString());
assert.deepEqual(Object.keys(entries[0]).sort(),
  ['date', 'finishMs', 'nickname', 'rank'], 'public fields only');
// A second race by the same snail is its own row, not an overwrite.
const again = scoresFromRace('race-2', room.results);
assert.equal(await saveScores(db, again, noSleep), true);
assert.equal(count(db), 4);
""")

    def test_top_twenty_fastest_with_stable_ties(self):
        self.run_js("""
const db = makeDb();
for (let i = 0; i < 25; i++) {
  const scores = scoresFromRace('race-' + String(i).padStart(2, '0'), [{
    playerId: 'p' + i, nickname: '蜗牛' + i, rank: 1, outcome: 'finished',
    finishedAt: T + i * 1000, elapsedMs: 30000 - i * 100,
  }]);
  assert.equal(await saveScores(db, scores, noSleep), true);
}
// Two equal fastest times: earlier date first, the same on every device.
for (const [race, at, name] of [['tie-b', T + 5000, '并列晚'], ['tie-a', T, '并列早']])
  assert.equal(await saveScores(db, scoresFromRace(race, [{
    playerId: race, nickname: name, rank: 1, outcome: 'finished',
    finishedAt: at, elapsedMs: 10000 }]), noSleep), true);
const entries = await readLeaderboard(db);
assert.equal(entries.length, 20);
assert.deepEqual(entries.slice(0, 2).map(e => e.nickname), ['并列早', '并列晚']);
assert.ok(entries.every((e, i) => i === 0 || entries[i-1].finishMs <= e.finishMs));
assert.equal(entries.at(-1).finishMs, 30000 - 7 * 100);
assert.deepEqual(await readLeaderboard(db), entries, 'one stable board');
""")

    def test_repeats_alarms_and_retries_never_duplicate(self):
        self.run_js("""
const room = settledRoom();
const db = makeDb();
const scores = scoresFromRace(room.raceId, room.results);
assert.equal(await saveScores(db, scores, noSleep), true);
tick(room, S + 999999);            // a late alarm re-entering settlement
assert.equal(await saveScores(db, scoresFromRace(room.raceId, room.results), noSleep), true);
assert.equal(await saveScores(db, scores, noSleep), true, 'manual retry again');
assert.equal(count(db), 2);
""")

    def test_failure_missing_binding_and_bounded_automatic_retries(self):
        self.run_js("""
const scores = scoresFromRace('race-1', settledRoom().results);
assert.equal(await saveScores(null, scores, noSleep), false, 'no DB binding');
assert.equal(await saveScores(undefined, scores, noSleep), false);
await assert.rejects(readLeaderboard(null), 'a missing board is an error');
let calls = 0;
const down = { prepare() { calls++; throw new Error('d1 down'); } };
assert.equal(await saveScores(down, scores, noSleep), false);
assert.equal(calls, 3, 'exactly the bounded attempts, never a loop');
// Down twice, back on the third: the automatic retry saves it.
const real = makeDb(); let failures = 2;
const flaky = { prepare(q) {
  if (failures > 0) { failures--; throw new Error('d1 down'); }
  return real.prepare(q);
} };
assert.equal(await saveScores(flaky, scores, noSleep), true);
assert.equal(count(real), 2);
""")

    def test_saved_only_after_verified_reread(self):
        self.run_js("""
const scores = scoresFromRace('race-1', settledRoom().results);
// Writes that silently vanish must not count as on the board.
const real = makeDb();
const vanishing = { prepare(q) {
  const stmt = real.prepare(q);
  return { bind(...a) { stmt.bind(...a); return this; },
           async run() {}, all: () => stmt.all() };
} };
assert.equal(await saveScores(vanishing, scores, noSleep), false);
// A pre-existing row disagreeing with the frozen race is a failure too.
const db = makeDb();
db.sql.prepare(`INSERT INTO race_scores VALUES (?, ?, ?, ?, ?, ?)`)
  .run('race-1', scores[0].playerId, '伪造', 1, 1, new Date(T).toISOString());
assert.equal(await saveScores(db, scores, noSleep), false);
""")

    def test_manual_retry_who_may_and_forgery_is_inert(self):
        self.run_js("""
const room = settledRoom();
room.scoreSave = {status: 'failed'};
assert.equal(canRetryScoreSave(room, 'p1', S + 23000).ok, true);
assert.equal(canRetryScoreSave(room, 'p3', S + 23000).ok, false,
  'someone who left is no longer an active participant');
assert.equal(canRetryScoreSave(room, 'stranger', S + 23000).ok, false);
// Whatever a client claims, the rows are the frozen settlement's.
const forged = {nickname: '伪造', finishMs: 1, rank: 1, elapsedMs: 1};
const scores = scoresFromRace(room.raceId, room.results);
assert.ok(scores.every(s => s.finishMs > 1000 && s.nickname !== forged.nickname));
const db = makeDb();
assert.equal(await saveScores({prepare() { throw new Error('down'); }}, scores, noSleep), false);
assert.equal(await saveScores(db, scores, noSleep), true, 'the manual retry lands');
assert.equal((await readLeaderboard(db)).length, 2);
// DNF and left results can never be turned into scores.
assert.deepEqual(scoresFromRace('r', [
  {playerId: 'a', nickname: 'a', rank: 2, outcome: 'dnf', finishedAt: null, elapsedMs: null},
  {playerId: 'b', nickname: 'b', rank: 3, outcome: 'left', finishedAt: T, elapsedMs: 5},
]), []);
""")

    def test_nobody_finished_old_rooms_and_next_race(self):
        self.run_js("""
const room = runningRoom(['p1', 'p2']);
exitRoom(room, 'p2', S + 5000); exitRoom(room, 'p1', S + 6000);
assert.deepEqual(room.scoreSave, {status: 'not_applicable'});
assert.deepEqual(scoresFromRace(room.raceId, room.results), []);
assert.equal(canRetryScoreSave(room, 'p1', S + 7000).ok, false);

// A room stored before #10: settled, no identity, no save status.
const old = settledRoom();
delete old.raceId; delete old.scoreSave;
tick(old, S + 30000);
assert.equal(old.raceId, 'ABC234:1:' + S, 'deterministic, never re-minted');
assert.deepEqual(old.scoreSave, {status: 'saving'}, 'it still owes a save');
const first = old.raceId; tick(old, S + 40000);
assert.equal(old.raceId, first);

// Back to the lobby clears identity and status; the next race is new.
const done = settledRoom();
done.scoreSave = {status: 'saved'};
assert.equal(resetToLobby(done, 'p1', S + 30000).ok, true);
assert.equal(done.raceId, null); assert.equal(done.scoreSave, null);
assert.equal(startRace(done, 'p1', S + 31000, 'race-next').ok, true);
assert.equal(done.raceId, 'race-next');
""")

    def test_short_disconnect_returns_to_the_same_save_status(self):
        self.run_js("""
const room = settledRoom();
room.scoreSave = {status: 'failed'};
markDisconnected(room, 'p1', S + 23000);
const back = resumeRoom(room,
  {playerId: 'p1', resumeToken: 'p1-token'}, S + 26000);
assert.equal(back.ok, true);
assert.deepEqual(snapshot(room, S + 26000).scoreSave, {status: 'failed'},
  'the retry button is still there after a short drop');
assert.equal(canRetryScoreSave(room, 'p1', S + 26000).ok, true);
""")


if __name__ == "__main__":
    unittest.main()
