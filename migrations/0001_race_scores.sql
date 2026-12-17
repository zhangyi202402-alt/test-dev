-- Shared leaderboard (Issue #10). One row per finish, written only by the
-- server from a room's frozen settlement (worker/leaderboard.js).
--
-- race_id is the server identity minted when the race started, so the
-- (race_id, player_id) primary key makes re-settlement, alarm re-entry
-- and every automatic or manual retry idempotent. player_id and race_id
-- are internal: the public API selects nickname, finish_ms, race_rank
-- and finished_at only.
--
-- Apply locally:  wrangler d1 migrations apply turbo-racing-league --local
-- Apply for real: wrangler d1 migrations apply turbo-racing-league --remote
-- (the real database id is injected at deploy time, never committed).
CREATE TABLE race_scores (
  race_id     TEXT    NOT NULL,
  player_id   TEXT    NOT NULL,
  nickname    TEXT    NOT NULL,
  finish_ms   INTEGER NOT NULL CHECK (finish_ms >= 0),
  race_rank   INTEGER NOT NULL CHECK (race_rank >= 1),
  finished_at TEXT    NOT NULL,
  PRIMARY KEY (race_id, player_id)
);

-- The board query: fastest first, one stable order for equal times.
CREATE INDEX race_scores_fastest
  ON race_scores (finish_ms, finished_at, race_id, player_id);
