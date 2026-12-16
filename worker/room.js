/*
 * Authoritative room rules for one Turbo Racing League race (Issue #8).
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
 * Not here, on purpose: formal placings / race-end settlement (#9), the
 * shared leaderboard (#10) and publishing (#11).  `finishedAt` only records
 * when the server first saw a snail cross the line; nothing ranks anyone.
 *
 * Trust model: clients drive their own snail locally (game/race.js) and
 * report progress, so the server does not re-simulate physics.  It does
 * refuse anything the physics cannot produce: wrong phase, other people's
 * snails, off-track coordinates, backwards or teleporting positions,
 * impossible speeds and updates faster than the agreed rate.
 */

export const COUNTDOWN_MS = 3000;
export const RECONNECT_WINDOW_MS = 10000;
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
    phase: "lobby",            // lobby | countdown | running
    raceNumber: 1,
    hostId: null,
    createdAt: now,
    startsAt: null,            // server time the countdown ends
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
 * Time-based transitions, applied before every operation and from the
 * Durable Object alarm: countdown -> running, and disconnections older
 * than the reconnect window becoming exits (or leaving the lobby list).
 */
export function tick(room, now) {
  let changed = false;
  if (room.phase === "countdown" && room.startsAt !== null && now >= room.startsAt) {
    room.phase = "running";
    changed = true;
  }
  for (const player of [...room.players]) {
    if (player.connected || player.disconnectedAt === null || player.status !== "active")
      continue;
    if (now - player.disconnectedAt <= RECONNECT_WINDOW_MS) continue;
    changed = true;
    if (room.phase === "lobby") {
      room.players = room.players.filter((p) => p !== player);
    } else {
      player.status = "left";           // exit / did not finish
      player.leftAt = player.disconnectedAt + RECONNECT_WINDOW_MS;
    }
  }
  if (changed) promoteHostIfNeeded(room);
  return changed;
}

/** Next server time at which tick() could change something, or null. */
export function nextDeadline(room) {
  const times = [];
  if (room.phase === "countdown" && room.startsAt !== null) times.push(room.startsAt);
  for (const p of room.players)
    if (!p.connected && p.disconnectedAt !== null && p.status === "active")
      times.push(p.disconnectedAt + RECONNECT_WINDOW_MS + 1);
  return times.length ? Math.min(...times) : null;
}

export function joinRoom(room, { nickname, playerId, resumeToken }, now) {
  tick(room, now);
  if (room.phase !== "lobby")
    return fail("race_in_progress", "本局已经开始，不能中途加入；请等房主开下一局。");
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
    resumeToken,               // server-side only; never in a snapshot
    ...gridFor(room, room.players.length),
  };
  room.players.push(player);
  if (!room.hostId) room.hostId = player.id;
  return { ok: true, player };
}

export function startRace(room, playerId, now) {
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
  });
  room.phase = "countdown";
  room.startsAt = now + COUNTDOWN_MS;
  return { ok: true, startsAt: room.startsAt };
}

export function recordProgress(room, playerId, update, now) {
  tick(room, now);
  if (room.phase !== "running")
    return fail("not_running", "比赛还没有开始，进度不算数。");
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.status !== "active")
    return fail("not_in_race", "你不在本局里。");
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
  if (position < player.position - 1)
    return fail("backwards", "比赛进度不能倒退。");
  const since = player.lastProgressAt === null ? room.startsAt : player.lastProgressAt;
  const allowed = MAX_ADVANCE_PER_SECOND * Math.max(0, now - since) / 1000
    + ADVANCE_TOLERANCE;
  if (position - player.position > allowed)
    return fail("too_fast", "这个进度快得不可能，已忽略。");
  player.position = position;
  player.x = x;
  player.speed = speed;
  player.lastProgressAt = now;
  if (player.finishedAt === null && position >= FINISH_Z) player.finishedAt = now;
  return { ok: true, player };
}

/** Socket dropped without a goodbye: the reconnect window starts now. */
export function markDisconnected(room, playerId, now) {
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
  promoteHostIfNeeded(room);
  return { ok: true, player };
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
 * Host opens the next race.  This is only "back to the lobby, everyone on
 * the grid again" so people who exited can join the next one; deciding
 * who won the last one is Issue #9.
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
  });
  room.phase = "lobby";
  room.startsAt = null;
  room.raceNumber += 1;
  promoteHostIfNeeded(room);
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
    serverNow: now,
    players: room.players.map(publicPlayer),
  };
}
