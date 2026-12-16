/*
 * Cloudflare Worker + Durable Object for same-race multiplayer
 * (Issues #8, #9 and #10).
 *
 * One room code maps to one Durable Object, which is the single authority
 * for that room's phase, host, nicknames, countdown start time, every
 * snail's accepted progress and the frozen placings of the current race.
 * The rules themselves live in ./room.js so
 * they can be unit-tested without Cloudflare; this file is transport and
 * storage only.
 *
 * APIs follow the current Cloudflare docs (checked 2026-12-16):
 * - WebSocket Hibernation: ctx.acceptWebSocket(), webSocketMessage/Close
 *   handlers, serializeAttachment() to survive hibernation, and
 *   getWebSockets() in the constructor to rebuild sessions.
 *   https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/
 * - env.<BINDING>.getByName(name) for the room stub.
 *   https://developers.cloudflare.com/durable-objects/get-started/
 * - ctx.storage get/put (async KV API, also on SQLite-backed objects),
 *   blockConcurrencyWhile() for load-before-serving, and
 *   ctx.storage.setAlarm() / alarm() for countdown, reconnect and
 *   finish deadlines, so a race settles even if nobody sends anything.
 *   https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
 *   https://developers.cloudflare.com/durable-objects/api/alarms
 * - Static assets from ./game, with non-asset requests reaching this Worker.
 *   https://developers.cloudflare.com/workers/static-assets/
 *
 * Issue #10: once a race is frozen, its room saves the finishers to D1
 * (binding DB, ./leaderboard.js) in the background with bounded retries
 * and a verified re-read, then broadcasts saved or failed; the room
 * stays usable either way, and a missing binding is just a failed save.
 * GET /api/leaderboard is the one shared board every device reads.
 * Clients can only ask for a retry -- score fields are never accepted.
 *
 * Nothing here deploys anything or needs an account locally:
 * `npx wrangler dev --local` simulates the bindings with Miniflare.
 */

import { DurableObject } from "cloudflare:workers";
import {
  canRetryScoreSave, createRoom, exitRoom, joinRoom, markDisconnected,
  nextDeadline, normalizeRoomCode, publicPlayer, recordProgress,
  resetToLobby, resumeRoom, roomCodeFromBytes, snapshot, startRace, tick,
} from "./room.js";
import { readLeaderboard, saveScores, scoresFromRace } from "./leaderboard.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8" },
});

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/leaderboard") {
      if (request.method !== "GET")
        return json({ error: "method_not_allowed",
          message: "共同排行榜只能读取，成绩由服务器结算保存。" }, 405);
      try {
        return json({ entries: await readLeaderboard(env.DB) });
      } catch {
        // A clear error, never an empty board pretending to be success.
        return json({ error: "leaderboard_unavailable",
          message: "共同排行榜暂时读不到，请稍后再试。" }, 503);
      }
    }

    if (url.pathname === "/api/rooms" && request.method === "POST") {
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = roomCodeFromBytes(crypto.getRandomValues(new Uint8Array(6)));
        const stub = env.ROOMS.getByName(code);
        const created = await stub.fetch("https://room/create", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code }),
        });
        if (created.status === 201) return json({ code }, 201);
      }
      return json({ error: "could_not_create_room", message: "暂时建不了房间，请再试一次。" }, 503);
    }

    const match = url.pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
    if (match) {
      const code = normalizeRoomCode(decodeURIComponent(match[1]));
      if (!code) return json({ error: "bad_room_code", message: "房间码不对。" }, 400);
      if (request.method !== "GET"
          || (request.headers.get("Upgrade") || "").toLowerCase() !== "websocket")
        return json({ error: "expected_websocket", message: "这里需要 WebSocket 连接。" }, 426);
      const origin = request.headers.get("Origin");
      if (origin) {
        let originHost = null;
        try { originHost = new URL(origin).host; } catch { /* rejected below */ }
        if (originHost !== url.host)
          return json({ error: "bad_origin", message: "来源不对。" }, 403);
      }
      return env.ROOMS.getByName(code).fetch(request);
    }

    if (url.pathname.startsWith("/api/"))
      return json({ error: "not_found", message: "没有这个接口。" }, 404);
    return env.ASSETS ? env.ASSETS.fetch(request)
      : new Response("Not found", { status: 404 });
  },
};

export class RaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.sessions = new Map();       // WebSocket -> playerId | null
    this.scoreSaveInFlight = null;   // one D1 save per room at a time
    this.ctx.blockConcurrencyWhile(async () => {
      this.room = (await this.ctx.storage.get("room")) || null;
      // A race frozen just before eviction still owes its scores.
      this.maybeSaveScores();
    });
    // Sockets that survived hibernation, with the player each one is.
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment();
      this.sessions.set(ws, (attachment && attachment.playerId) || null);
    }
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/create" && request.method === "POST") {
      if (this.room) return json({ error: "room_exists" }, 409);
      const { code } = await request.json();
      this.room = createRoom(code, Date.now());
      await this.save();
      return json({ code }, 201);
    }
    if (!this.room)
      return json({ error: "room_not_found", message: "找不到这个房间，检查一下房间码。" }, 404);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null });
    this.sessions.set(server, null);
    return new Response(null, { status: 101, webSocket: client });
  }

  async save() {
    await this.ctx.storage.put("room", this.room);
    const deadline = nextDeadline(this.room);
    if (deadline === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(deadline);
    // Every path that can settle a race (progress, exit, tick, alarm, an
    // old stored room) saves the room, so this is the one place a frozen
    // race that still owes its scores starts saving them.
    this.maybeSaveScores();
  }

  /*
   * Background D1 save of the frozen results: bounded automatic retries
   * and a verified re-read inside saveScores(), then saved/failed is
   * persisted and broadcast.  It never blocks the room -- placings are
   * already out, and the host may even open the next race meanwhile, in
   * which case the scores still land in D1 but no stale status is written
   * onto the new race (the race identity must still match).
   */
  maybeSaveScores() {
    const room = this.room;
    if (!room || room.phase !== "finished" || this.scoreSaveInFlight
        || !room.scoreSave || room.scoreSave.status !== "saving") return;
    const raceId = room.raceId;
    const scores = scoresFromRace(raceId, room.results);
    if (!scores.length) return;
    let run;
    run = (async () => {
      const saved = await saveScores(this.env.DB, scores);
      if (!this.room || this.room.raceId !== raceId
          || this.room.phase !== "finished") return;
      this.room.scoreSave = { status: saved ? "saved" : "failed" };
      await this.ctx.storage.put("room", this.room);
      this.broadcastSnapshot();
    })().catch(() => { /* saveScores itself never throws; stay usable */ })
      .finally(() => {
        if (this.scoreSaveInFlight === run) this.scoreSaveInFlight = null;
        this.maybeSaveScores();   // a newer race may be waiting its turn
      });
    this.scoreSaveInFlight = run;
    this.ctx.waitUntil(run);
  }

  send(ws, body) {
    try { ws.send(JSON.stringify(body)); } catch { /* socket already gone */ }
  }

  broadcast(body) {
    for (const [ws, playerId] of this.sessions)
      if (playerId) this.send(ws, body);
  }

  broadcastSnapshot(now = Date.now()) {
    this.broadcast({ type: "snapshot", room: snapshot(this.room, now) });
  }

  /** Make `ws` the one live socket for a player, dropping any older one. */
  attach(ws, playerId) {
    for (const [other, otherId] of [...this.sessions]) {
      if (other !== ws && otherId === playerId) {
        this.sessions.delete(other);
        try { other.close(1000, "replaced"); } catch { /* already closed */ }
      }
    }
    this.sessions.set(ws, playerId);
    ws.serializeAttachment({ playerId });
  }

  async welcome(ws, player, now) {
    this.attach(ws, player.id);
    await this.save();
    this.send(ws, {
      type: "welcome",
      you: { ...publicPlayer(player), resumeToken: player.resumeToken },
      room: snapshot(this.room, now),
    });
    this.broadcastSnapshot(now);
  }

  async webSocketMessage(ws, message) {
    if (!this.room || typeof message !== "string" || message.length > 2048) return;
    let body;
    try { body = JSON.parse(message); } catch { return; }
    if (!body || typeof body.type !== "string") return;
    const now = Date.now();
    // Deadlines first, and tell everyone: progress arriving a millisecond
    // after the finish deadline must meet the settled race, and its
    // refusal must not swallow the results broadcast.
    if (tick(this.room, now)) {
      await this.save();
      this.broadcastSnapshot(now);
    }
    const playerId = this.sessions.get(ws) || null;
    const refuse = (result) => this.send(ws, {
      type: "error", code: result.code, message: result.message, inReplyTo: body.type,
    });

    if (!playerId) {
      if (body.type === "join") {
        const result = joinRoom(this.room, {
          nickname: body.nickname,
          playerId: crypto.randomUUID(),
          resumeToken: randomToken(),
        }, now);
        if (!result.ok) { await this.save(); return refuse(result); }
        return this.welcome(ws, result.player, now);
      }
      if (body.type === "resume") {
        const result = resumeRoom(this.room, {
          playerId: body.playerId, resumeToken: body.resumeToken,
        }, now);
        if (!result.ok) { await this.save(); this.broadcastSnapshot(now); return refuse(result); }
        return this.welcome(ws, result.player, now);
      }
      return refuse({ code: "not_joined", message: "请先加入房间。" });
    }

    if (body.type === "progress") {
      const result = recordProgress(this.room, playerId, body, now);
      if (!result.ok) {
        if (result.code !== "rate_limited") refuse(result);
        return;
      }
      if (result.unchanged) return;   // already crossed; time is recorded
      await this.save();              // also arms the finish deadline alarm
      if (result.finishedNow || result.settled) {
        // A crossing changes the room (deadline, maybe the frozen
        // results), so everyone gets the whole snapshot, not one snail.
        this.broadcastSnapshot(now);
      } else {
        this.broadcast({
          type: "player", player: publicPlayer(result.player), serverNow: now,
        });
      }
      return;
    }
    if (body.type === "start" || body.type === "reset") {
      const result = body.type === "start"
        ? startRace(this.room, playerId, now, crypto.randomUUID())
        : resetToLobby(this.room, playerId, now);
      if (!result.ok) return refuse(result);
      await this.save();
      return this.broadcastSnapshot(now);
    }
    if (body.type === "retry_score_save") {
      // A trigger, not data: any nickname/time/rank in the message is
      // ignored, and only a still-active participant of this settled
      // race may pull it.  The server re-saves its own frozen results;
      // the (race, player) key makes a repeat harmless.
      const result = canRetryScoreSave(this.room, playerId, now);
      if (!result.ok) return refuse(result);
      this.room.scoreSave = { status: "saving" };
      await this.save();           // persists, then starts the D1 save
      return this.broadcastSnapshot(now);
    }
    if (body.type === "exit") {
      exitRoom(this.room, playerId, now);
      this.sessions.delete(ws);
      await this.save();
      this.broadcastSnapshot(now);
      try { ws.close(1000, "exit"); } catch { /* already closed */ }
      return;
    }
    refuse({ code: "unknown_message", message: "不认识这条消息。" });
  }

  async dropped(ws) {
    const playerId = this.sessions.get(ws);
    this.sessions.delete(ws);
    if (!this.room || !playerId) return;
    const now = Date.now();
    const changed = tick(this.room, now);
    if (markDisconnected(this.room, playerId, now).ok || changed) {
      await this.save();
      this.broadcastSnapshot(now);
    }
  }

  async webSocketClose(ws, code, reason) {
    await this.dropped(ws);
    try { ws.close(code, reason); } catch { /* runtime may have replied */ }
  }

  async webSocketError(ws) {
    await this.dropped(ws);
  }

  async alarm() {
    if (!this.room) return;
    const now = Date.now();
    const changed = tick(this.room, now);
    await this.save();               // also arms the next deadline, if any
    if (changed) this.broadcastSnapshot(now);
  }
}
