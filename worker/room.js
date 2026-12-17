/*
 * Authoritative room rules for one Turbo Racing League race
 * (same-race rooms, Issue #8; placings and settlement, Issue #9).
 *
 * This module is deliberately free of Cloudflare, WebSocket and DOM APIs:
 * the Durable Object in index.js owns connections and storage, and calls
 * these functions with an explicit `now` (server milliseconds) and
 * server-generated ids/tokens.  That keeps every rule below testable with
 * plain Node from the Python test suite, with no account and no network.
 *
 * Confirmed rules implemented here (docs/turbo-racing-league-multiplayer-rules.md):
 * host creates a room, friends join by code/link with a nickname and no
 * account, duplicate nicknames get a suffix, only the host starts, a
 * 3 second countdown runs from a server timestamp, nobody joins a race
 * already under way, refreshing/closing the page is an exit with no
 * mid-race progress restored, and a dropped connection may return to the
 * same race for about 10 seconds before it counts as an exit.
 *
 * Settlement (#9) is server-only and frozen.  Placings follow the server
 * millisecond each crossing was received (`finishedAt`); the same
 * millisecond ties.  The race ends as soon as everyone has finished or
 * left, or 60 seconds after the first crossing -- the deadline instant
 * itself still counts, exactly like the reconnect window, and the first
 * millisecond past it settles the race as of the deadline.  Snails that
 * never arrived sit behind every finisher, furthest first (equal progress
 * ties), labelled left or did-not-finish; leaving after crossing keeps
 * the finish.  Results live in this room for this race only.
 *
 * Issue #10 adds only the room-side bookkeeping for saving those frozen
 * results: a server-generated race identity and a save status
 * (saving/saved/failed, or not_applicable when nobody finished).  The D1
 * writes themselves live in ./leaderboard.js; nothing here lets a client
 * supply a nickname, time or rank.  Publishing is #11.
 *
 * Trust model: clients drive their own snail locally (game/race.js) and
 * report progress, so the server does not re-simulate physics.  It does
 * refuse anything the physics cannot produce: wrong phase, other people's
 * snails, off-track coordinates, backwards or teleporting positions,
 * impossible speeds and updates faster than the agreed rate.
 *
 * Falling (Issue #26) is the one legitimate backwards move: the client
 * reports `respawn: true` with its fall count incremented by exactly
 * one, landing on a known safe point at respawn speed.  Anything else
 * backwards is still refused, and a respawn can only ever lose
 * progress, never gain it, so accepting it cannot be used to skip
 * ahead -- while refusing it would freeze the snail's server progress
 * at the pre-fall position until it caught up with itself.
 */

export const COUNTDOWN_MS = 3000;
export const RECONNECT_WINDOW_MS = 10000;
export const FINISH_WAIT_MS = 60000;          // after the first crossing
export const MIN_PROGRESS_INTERVAL_MS = 40;   // clients send ~every 100 ms
export const MAX_PLAYERS = 12;                // abuse bound, not a game rule
export const MAX_NICKNAME_CHARS = 12;

/* Track numbers mirror game/race.js; tests assert they stay in step. */
export const START_Z = 1600;
export const FINISH_Z = 215400;
export const MAX_Z = FINISH_Z + 12000;
export const MIN_X = -2.6;
export const MAX_X = 3.1;
export const MAX_SPEED = 11400;               // boost speed
/* Fastest legitimate gain: boost speed on the plank bridge (x1.42). */
export const MAX_ADVANCE_PER_SECOND = MAX_SPEED * 1.42;
/* Safe points mirror game/race.js SAFE_POINTS; tests assert they match.
 * A respawn report may arrive up to one progress interval after the
 * fall, so it can sit a little past the safe point, still slow. */
export const RESPAWN_POINTS = [
  { position: 1600, x: 0 },
  { position: 39000, x: 0 },   // #27 narrow-1 entry
  { position: 55000, x: 0 },   // #27 narrow-2 entry
  { position: 86800, x: 0.35 },
  { position: 94000, x: 1.82 },
  { position: 99000, x: 1.82 },
  { position: 104000, x: 1.82 },
  { position: 122400, x: 0 },
  { position: 177400, x: 0 },
];
export const RESPAWN_MAX_SPEED = 4200;
export const RESPAWN_POSITION_SLACK = 2500;
const ADVANCE_TOLERANCE = 1500;               // clock/jitter slack, world units

/* No 0/O/1/I/L, so a code can be read aloud or typed from a screenshot. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;

/* Starting lanes: same line for everyone, spread across the road. */
const GRID_LANES = [-0.6, 0.6, -0.2, 0.2, 0, -0.8, 0.8, -0.4, 0.4, -0.1, 0.1, 0.7];

const fail = (code, message) => ({ ok: false, code, message });
const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);

export function normalizeRoomCode(value) {
  if (typeof value !== "string") return null;
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== ROOM_CODE_LENGTH) return null;
  return [...code].every((c) => ROOM_CODE_ALPHABET.includes(c)) ? code : null;
}

/** `randomBytes` is injected so tests are deterministic. */
export function roomCodeFromBytes(bytes) {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++)
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  return code;
}

export function normalizeNickname(value) {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return [...cleaned].slice(0, MAX_NICKNAME_CHARS).join("");
}

function uniqueNickname(room, wanted) {
  const taken = new Set(room.players.map((p) => p.nickname.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; ; n++) {
    const candidate = `${wanted}-${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function createRoom(code, now) {
  return {
    code,
    phase: "lobby",            // lobby | countdown | running | finished
    raceNumber: 1,
    hostId: null,
    createdAt: now,
    startsAt: null,            // server time the countdown ends
    finishDeadlineAt: null,    // first crossing + 60 s, inclusive
    endedAt: null,             // when this race was decided
    results: null,             // frozen placings, this race only
    raceId: null,              // server identity of the current race (#10)
    scoreSave: null,           // {status} for this race's frozen results
    players: [],
  };
}

function gridFor(room, index) {
  return { position: START_Z, x: GRID_LANES[index % GRID_LANES.length], speed: 0 };
}

function promoteHostIfNeeded(room) {
  const host = room.players.find((p) => p.id === room.hostId);
  if (host && host.status === "active") return;
  const next = room.players.find((p) => p.status === "active");
  room.hostId = next ? next.id : null;
}

/*
 * Rooms stored before Issue #9 have no result fields.  A race that was
 * already running with a recorded crossing gets its deadline rebuilt from
 * that crossing, so it settles by exactly the same rules as a new one.
 */
function ensureResultFields(room) {
  if (room.finishDeadlineAt === undefined) room.finishDeadlineAt = null;
  if (room.endedAt === undefined) room.endedAt = null;
  if (room.results === undefined) room.results = null;
  if (room.phase === "running" && room.finishDeadlineAt === null) {
    const crossed = room.players.map((p) => p.finishedAt)
      .filter((at) => at !== null && at !== undefined);
    if (crossed.length)
      room.finishDeadlineAt = Math.min(...crossed) + FINISH_WAIT_MS;
  }
  // Rooms stored before Issue #10 have no race identity or save status.
  // A race already under way or settled gets a deterministic identity
  // from facts that never change for it (room code, race number and the
  // server start instant), so reloading it can never mint a second race
  // and duplicate its scores.  A settled old race still owes a save.
  if (room.raceId === undefined) room.raceId = null;
  if (room.scoreSave === undefined) room.scoreSave = null;
  if (room.raceId === null && room.phase !== "lobby" && room.startsAt !== null)
    room.raceId = `${room.code}:${room.raceNumber}:${room.startsAt}`;
  if (room.phase === "finished" && room.results && room.scoreSave === null)
    room.scoreSave = { status: room.results.some((r) => r.outcome === "finished")
      ? "saving" : "not_applicable" };
}

/** Disconnections older than the reconnect window become exits. */
function expireDisconnects(room, now) {
  let changed = false;
  for (const player of [...room.players]) {
    if (player.connected || player.disconnectedAt === null || player.status !== "active")
      continue;
    if (now - player.disconnectedAt <= RECONNECT_WINDOW_MS) continue;
    changed = true;
    if (room.phase === "lobby") {
      room.players = room.players.filter((p) => p !== player);
    } else {
      player.status = "left";
      player.leftAt = player.disconnectedAt + RECONNECT_WINDOW_MS;
    }
  }
  return changed;
}

/*
 * Freeze this race's placings.  Finishers by the server millisecond their
 * crossing arrived, everyone else behind them by progress; ties share a
 * competition rank (1, 1, 3) and join order only decides how a tie is
 * listed.  Nothing after this -- late progress, exits, a late alarm --
 * ever edits `results`; the next race clears them.
 */
function settleRace(room, endedAt) {
  const entered = room.players.map((player, index) => ({ player, index }));
  const finishers = entered.filter((e) => e.player.finishedAt !== null)
    .sort((a, b) => a.player.finishedAt - b.player.finishedAt || a.index - b.index);
  const rest = entered.filter((e) => e.player.finishedAt === null)
    .sort((a, b) => b.player.position - a.player.position || a.index - b.index);
  const tied = (a, b) => a.finishedAt !== null && b.finishedAt !== null
    ? a.finishedAt === b.finishedAt
    : a.finishedAt === null && b.finishedAt === null && a.position === b.position;
  let rank = 1;
  room.results = [...finishers, ...rest].map(({ player }, index, ordered) => {
    if (index > 0 && !tied(ordered[index - 1].player, player)) rank = index + 1;
    return {
      playerId: player.id,
      nickname: player.nickname,
      colorIndex: player.colorIndex,
      rank,
      // Crossing the line outranks leaving afterwards.
      outcome: player.finishedAt !== null ? "finished"
        : player.status === "left" ? "left" : "dnf",
      finishedAt: player.finishedAt,
      elapsedMs: player.finishedAt !== null && room.startsAt !== null
        ? player.finishedAt - room.startsAt : null,
      position: player.position,
      progress: Math.min(1, Math.max(0,
        (player.position - START_Z) / (FINISH_Z - START_Z))),
    };
  });
  room.phase = "finished";
  room.endedAt = endedAt;
  // Frozen first, saved second: until the server has written these exact
  // results to D1 and read them back, the status is only "saving".
  room.scoreSave = { status: room.results.some((r) => r.outcome === "finished")
    ? "saving" : "not_applicable" };
  return true;
}

/** Everyone finished or left: decided when the last of them was. */
function maybeSettle(room, now) {
  if (room.phase !== "running" || !room.players.length
      || !room.players.every((p) => p.finishedAt !== null || p.status === "left"))
    return false;
  const doneAt = room.players.map((p) => p.finishedAt ?? p.leftAt ?? now);
  return settleRace(room, Math.max(room.startsAt ?? now, ...doneAt));
}

/*
 * Time-based transitions, applied before every operation and from the
 * Durable Object alarm: countdown -> running, disconnections older than
 * the reconnect window becoming exits (or leaving the lobby list), and
 * settlement.  The finish deadline is inclusive, like the reconnect
 * window: a crossing at that exact millisecond counts, and the race is
 * decided as of the deadline even if the alarm is delivered late, so a
 * snail still inside its reconnect window then is a DNF, not an exit.
 */
export function tick(room, now) {
  ensureResultFields(room);
  let changed = false;
  if (room.phase === "countdown" && room.startsAt !== null && now >= room.startsAt) {
    room.phase = "running";
    changed = true;
  }
  if (room.phase === "running" && room.finishDeadlineAt !== null
      && now > room.finishDeadlineAt) {
    expireDisconnects(room, room.finishDeadlineAt);
    if (!maybeSettle(room, room.finishDeadlineAt))
      settleRace(room, room.finishDeadlineAt);
    changed = true;
    expireDisconnects(room, now);   // presence catches up; results do not
  } else {
    changed = expireDisconnects(room, now) || changed;
    if (maybeSettle(room, now)) changed = true;
  }
  if (changed) promoteHostIfNeeded(room);
  return changed;
}

/** Next server time at which tick() could change something, or null. */
export function nextDeadline(room) {
  ensureResultFields(room);
  const times = [];
  if (room.phase === "countdown" && room.startsAt !== null) times.push(room.startsAt);
  if (room.phase === "running" && room.finishDeadlineAt !== null)
    times.push(room.finishDeadlineAt + 1);
  for (const p of room.players)
    if (!p.connected && p.disconnectedAt !== null && p.status === "active")
      times.push(p.disconnectedAt + RECONNECT_WINDOW_MS + 1);
  return times.length ? Math.min(...times) : null;
}

export function joinRoom(room, { nickname, playerId, resumeToken }, now) {
  tick(room, now);
  if (room.phase !== "lobby")
    return fail("race_in_progress", room.phase === "finished"
      ? "本局已经结束，大家正在看名次；请等房主开下一局。"
      : "本局已经开始，不能中途加入；请等房主开下一局。");
  const wanted = normalizeNickname(nickname);
  if (!wanted) return fail("bad_nickname", "请先填一个昵称。");
  if (room.players.length >= MAX_PLAYERS)
    return fail("room_full", "这个房间已经满了。");
  const player = {
    id: playerId,
    nickname: uniqueNickname(room, wanted),
    colorIndex: room.players.length,
    status: "active",          // active | left
    connected: true,
    disconnectedAt: null,
    leftAt: null,
    finishedAt: null,
    lastProgressAt: null,
    falls: 0,                  // accepted respawns this race (#26)
    resumeToken,               // server-side only; never in a snapshot
    ...gridFor(room, room.players.length),
  };
  room.players.push(player);
  if (!room.hostId) room.hostId = player.id;
  return { ok: true, player };
}

export function startRace(room, playerId, now, raceId = null) {
  tick(room, now);
  if (room.phase !== "lobby") return fail("not_in_lobby", "本局已经开始了。");
  if (room.hostId !== playerId) return fail("not_host", "只有房主能开始比赛。");
  if (!room.players.some((p) => p.connected))
    return fail("nobody_connected", "房间里还没有连着的玩家。");
  room.players.forEach((player, index) => {
    Object.assign(player, gridFor(room, index));
    player.status = "active";
    player.finishedAt = null;
    player.leftAt = null;
    player.lastProgressAt = null;
    player.falls = 0;
  });
  room.phase = "countdown";
  room.startsAt = now + COUNTDOWN_MS;
  room.finishDeadlineAt = null;
  room.endedAt = null;
  room.results = null;
  // Server-generated (the Durable Object passes a random UUID); the
  // fallback is still unique per race and never client-supplied.
  room.raceId = raceId || `${room.code}:${room.raceNumber}:${room.startsAt}`;
  room.scoreSave = null;
  return { ok: true, startsAt: room.startsAt };
}

export function recordProgress(room, playerId, update, now) {
  tick(room, now);   // a millisecond past the deadline settles it first
  if (room.phase !== "running")
    return fail("not_running", room.phase === "finished"
      ? "本局已经结算，进度不再算数。" : "比赛还没有开始，进度不算数。");
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.status !== "active")
    return fail("not_in_race", "你不在本局里。");
  if (player.finishedAt !== null)
    return { ok: true, player, finishedNow: false, settled: false, unchanged: true };
  if (!update || !isFiniteNumber(update.position)
      || !isFiniteNumber(update.x) || !isFiniteNumber(update.speed))
    return fail("bad_progress", "进度数据不对。");
  if (player.lastProgressAt !== null
      && now - player.lastProgressAt < MIN_PROGRESS_INTERVAL_MS)
    return fail("rate_limited", "进度发得太快了。");
  const { position, x, speed } = update;
  if (x < MIN_X || x > MAX_X || speed < 0 || speed > MAX_SPEED
      || position < START_Z || position > MAX_Z)
    return fail("out_of_range", "位置超出了赛道范围。");
  if (position < player.position - 1) {
    // The one legitimate backwards move: a fall respawn (#26) onto a
    // known safe point, fall count up by exactly one, still slow.
    const safe = RESPAWN_POINTS.find((point) =>
      position >= point.position - 1
      && position <= point.position + RESPAWN_POSITION_SLACK
      && Math.abs(x - point.x) <= 0.5);
    const legitimate = update.respawn === true
      && update.falls === (player.falls || 0) + 1
      && speed <= RESPAWN_MAX_SPEED
      && safe && player.position > safe.position;
    if (!legitimate)
      return fail("backwards", "比赛进度不能倒退。");
    player.position = position;
    player.x = x;
    player.speed = speed;
    player.falls = update.falls;
    player.lastProgressAt = now;
    return { ok: true, player, finishedNow: false, settled: false, respawned: true };
  }
  const since = player.lastProgressAt === null ? room.startsAt : player.lastProgressAt;
  const allowed = MAX_ADVANCE_PER_SECOND * Math.max(0, now - since) / 1000
    + ADVANCE_TOLERANCE;
  if (position - player.position > allowed)
    return fail("too_fast", "这个进度快得不可能，已忽略。");
  player.position = position;
  player.x = x;
  player.speed = speed;
  player.lastProgressAt = now;
  const finishedNow = position >= FINISH_Z;
  if (finishedNow) {
    player.finishedAt = now;   // the server millisecond it arrived
    if (room.finishDeadlineAt === null)
      room.finishDeadlineAt = now + FINISH_WAIT_MS;
  }
  return { ok: true, player, finishedNow, settled: maybeSettle(room, now) };
}

/** Socket dropped without a goodbye: the reconnect window starts now. */
export function markDisconnected(room, playerId, now) {
  ensureResultFields(room);
  const player = room.players.find((p) => p.id === playerId);
  if (!player || !player.connected) return { ok: false };
  player.connected = false;
  player.disconnectedAt = now;
  return { ok: true, player };
}

/*
 * Refresh, closing the page or pressing leave.  The client says so on
 * pagehide, and the resume token lives only in that page's memory, so a
 * refreshed page has neither the progress nor a way back into this race.
 */
export function exitRoom(room, playerId, now) {
  tick(room, now);
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return { ok: false };
  if (room.phase === "lobby") {
    room.players = room.players.filter((p) => p !== player);
  } else if (player.status === "active") {
    player.status = "left";
    player.leftAt = now;
  }
  player.connected = false;
  player.disconnectedAt = null;
  // The last snail out can end the race; after settlement maybeSettle is
  // a no-op, so leaving then never touches the frozen results.
  const settled = maybeSettle(room, now);
  promoteHostIfNeeded(room);
  return { ok: true, player, settled };
}

export function resumeRoom(room, { playerId, resumeToken }, now) {
  tick(room, now);   // an over-long disconnection has already become an exit
  const player = room.players.find((p) => p.id === playerId);
  if (!player || typeof resumeToken !== "string"
      || !resumeToken || player.resumeToken !== resumeToken)
    return fail("bad_resume", "回不到原来的房间了，请重新加入。");
  if (player.status !== "active")
    return fail("already_left", "断线超过约 10 秒，本局已记为退出；请等下一局。");
  player.connected = true;
  player.disconnectedAt = null;
  return { ok: true, player };
}

/*
 * Host opens the next race, from the results or by calling off a race
 * still running: back to the lobby, everyone still here on the grid
 * again, last race's results gone, and people who exited can join afresh.
 */
export function resetToLobby(room, playerId, now) {
  tick(room, now);
  if (room.hostId !== playerId) return fail("not_host", "只有房主能开下一局。");
  if (room.phase === "lobby") return fail("already_in_lobby", "已经在大厅了。");
  room.players = room.players.filter((p) => p.status === "active");
  room.players.forEach((player, index) => {
    Object.assign(player, gridFor(room, index));
    player.colorIndex = index;
    player.finishedAt = null;
    player.leftAt = null;
    player.lastProgressAt = null;
    player.falls = 0;
  });
  room.phase = "lobby";
  room.startsAt = null;
  room.finishDeadlineAt = null;
  room.endedAt = null;
  room.results = null;
  room.raceId = null;          // the next race mints its own identity
  room.scoreSave = null;
  room.raceNumber += 1;
  promoteHostIfNeeded(room);
  return { ok: true };
}

/*
 * Who may ask the server to retry saving this race's frozen results: a
 * still-active participant of that settled race, and nobody else.  The
 * request itself carries no score data; the server re-uses `results`.
 */
export function canRetryScoreSave(room, playerId, now) {
  tick(room, now);
  if (room.phase !== "finished" || !room.results || !room.raceId)
    return fail("no_settled_race", "本局还没有结算，没有成绩可保存。");
  if (!room.results.some((r) => r.outcome === "finished"))
    return fail("nobody_finished", "本局无人完赛，没有成绩需要保存。");
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.status !== "active"
      || !room.results.some((r) => r.playerId === playerId))
    return fail("not_in_race", "只有本局参赛者能重试保存成绩。");
  return { ok: true };
}

export function publicPlayer(player) {
  const { resumeToken, ...rest } = player;
  return rest;
}

export function snapshot(room, now) {
  tick(room, now);
  return {
    code: room.code,
    phase: room.phase,
    raceNumber: room.raceNumber,
    hostId: room.hostId,
    startsAt: room.startsAt,
    finishDeadlineAt: room.finishDeadlineAt,
    endedAt: room.endedAt,
    results: room.results ? room.results.map((r) => ({ ...r })) : null,
    // Status only: the race identity is an internal idempotency key.
    scoreSave: room.scoreSave ? { status: room.scoreSave.status } : null,
    serverNow: now,
    players: room.players.map(publicPlayer),
  };
}
