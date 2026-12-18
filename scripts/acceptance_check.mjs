#!/usr/bin/env node
/*
 * Repeatable full-race acceptance check for Turbo Racing League (#11).
 *
 * Against one base URL it verifies, in order: the home page and its key
 * static assets, creating a room, two independent WebSocket clients joining
 * (the guest through the code carried by a share link's `?room=` parameter),
 * the host starting, both snails finishing a whole race, both clients
 * receiving the identical server-frozen placings, this race's scores on the
 * shared leaderboard with a second independent request seeing the same
 * board, and finally the host returning to the lobby and starting again.
 *
 * There is no back door and no invented pace: each client drives the real
 * game/race.js physics in real time (the guest holds the brake for the
 * first seconds so the placings are not a coin toss) and reports progress
 * a few times a second, so every report has to pass the server's own rate,
 * range, no-backwards and maximum-advance validation.  A run therefore
 * takes about as long as a real race plus two countdowns.  It is protocol
 * and serving evidence only -- never a substitute for the manual
 * computer-and-real-phone check in
 * docs/turbo-racing-league-release-acceptance.md.
 *
 * The base URL comes from --base-url or TURBO_BASE_URL and defaults to a
 * local Wrangler address; no real deployed address, identifier or
 * credential belongs in this repository.  Resume tokens received while
 * joining are dropped at once and never printed.  Running against a
 * deployed site leaves two clearly named acceptance scores on its shared
 * leaderboard, because proving the scores were saved is the point.
 *
 * Usage (Node 22+, for the global fetch and WebSocket):
 *   node scripts/acceptance_check.mjs [--base-url <url>]
 *                                     [--skip-leaderboard]
 * --skip-leaderboard is only for checking a build before the shared
 * leaderboard (#10) is integrated; the default is the full check.
 */

import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

const race = createRequire(import.meta.url)("../game/race.js");

export const DEFAULT_BASE_URL = "http://127.0.0.1:8791";
export const STAGES = [
  "static", "create-room", "join", "race", "results",
  "leaderboard", "restart",
];
const ASSETS = [
  ["/", "极速蜗牛"],
  ["/styles.css", "#multiplayer-panel"],
  ["/race.js", "TurboRace"],
  ["/track3d.js", "TurboTrack3D"],
  ["/renderer3d.js", "createRenderer"],
  ["/effects3d.js", "createEffects"],
  ["/vendor/three.module.min.js", "WebGLRenderer"],
  ["/app.js", "TurboGame"],
  ["/multiplayer.js", "TurboMultiplayer"],
  ["/favicon.svg", "<svg"],
];
/*
 * Expected Content-Type per static asset.  A wrong type (for example
 * application/octet-stream) or Content-Disposition: attachment makes
 * browsers download the page or script instead of running the game, so
 * the static stage fails loudly and names the offending file.
 */
const EXPECTED_CONTENT_TYPES = [
  [/^\/$/, ["text/html"]],
  [/\.css$/, ["text/css"]],
  [/\.js$/, ["application/javascript", "text/javascript"]],
  [/\.svg$/, ["image/svg+xml"]],
];

export function assertStaticHeaders(path, headers) {
  const disposition = headers.get("content-disposition") || "";
  if (/(^|;)\s*attachment\b/i.test(disposition))
    fail("static", `${path} 带 Content-Disposition: attachment，`
      + "浏览器会把它当文件下载而不是打开游戏。");
  const expected = EXPECTED_CONTENT_TYPES
    .find(([pattern]) => pattern.test(path))?.[1];
  if (!expected) return;
  const actual = (headers.get("content-type") || "")
    .split(";")[0].trim().toLowerCase();
  if (!expected.includes(actual))
    fail("static", `${path} 的 Content-Type 是 `
      + `${actual || "（缺失）"}，应为 ${expected.join(" 或 ")}，`
      + "类型不对浏览器可能下载而不是打开。");
}

const REPORT_INTERVAL_MS = 200;    // server refuses faster than 40 ms
const GUEST_BRAKE_MS = 2500;

export class AcceptanceError extends Error {
  constructor(stage, message) {
    super(message);
    this.stage = stage;
  }
}
const fail = (stage, message) => { throw new AcceptanceError(stage, message); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseArgs(argv, env = {}) {
  const options = {
    baseUrl: env.TURBO_BASE_URL || DEFAULT_BASE_URL,
    skipLeaderboard: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--skip-leaderboard") options.skipLeaderboard = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--base-url") {
      if (!argv[i + 1]) fail("arguments", "--base-url 后面要跟一个地址。");
      options.baseUrl = argv[++i];
    } else if (arg.startsWith("--base-url=")) {
      options.baseUrl = arg.slice("--base-url=".length);
    } else fail("arguments", `不认识的参数：${arg}（--help 看用法）`);
  }
  let url;
  try { url = new URL(options.baseUrl); }
  catch { fail("arguments", "base URL 不是一个有效地址。"); }
  if (!["http:", "https:"].includes(url.protocol))
    fail("arguments", "base URL 只支持 http 或 https。");
  if (url.username || url.password)
    fail("arguments", "base URL 里不要放账号或凭据。");
  options.baseUrl = url.href.replace(/\/+$/, "");
  return options;
}

/*
 * #10's contract: GET /api/leaderboard returns the fastest 20, each entry
 * carrying at least nickname, finishMs, rank and date.  Accept the list
 * bare or under one obvious key, and normalise only those public fields,
 * so comparing two independent requests compares the board itself and not
 * any per-response timestamp.
 */
export function leaderboardEntries(body) {
  const list = Array.isArray(body) ? body
    : ["leaderboard", "entries", "scores", "results"]
        .map((key) => body && body[key]).find(Array.isArray);
  if (!list) return null;
  return list.map((entry) => ({
    nickname: entry.nickname,
    finishMs: entry.finishMs ?? entry.elapsedMs,
    rank: entry.rank,
    date: entry.date,
  }));
}

/** This race's finishers, as the leaderboard should show them. */
export function missingScores(entries, results) {
  return results.filter((result) => result.outcome === "finished")
    .filter((result) => !entries.some((entry) =>
      entry.nickname === result.nickname
      && entry.finishMs === result.elapsedMs
      && entry.rank === result.rank
      && typeof entry.date === "string" && entry.date.length > 0))
    .map((result) => result.nickname);
}

async function fetchOrFail(stage, url, init) {
  let response;
  try { response = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) }); }
  catch (error) { fail(stage, `请求 ${new URL(url).pathname} 失败：${error.message}`); }
  return response;
}

/*
 * One independent room client.  Snapshots are kept whole so the two
 * clients' frozen results can be compared byte for byte; the resume token
 * in the welcome is deleted on arrival and nothing here ever logs a raw
 * server message.
 */
class Client {
  constructor(name) {
    this.name = name;
    this.room = null;
    this.me = null;
    this.serverOffset = 0;
    this.errors = [];
    this.waiters = [];
  }
  serverNow() { return Date.now() + this.serverOffset; }
  send(body) { this.socket.send(JSON.stringify(body)); }

  async connect(baseUrl, code, nickname) {
    const url = new URL(`/api/rooms/${encodeURIComponent(code)}/ws`, `${baseUrl}/`);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    this.socket = new WebSocket(url);
    this.socket.addEventListener("message", (event) => {
      let body;
      try { body = JSON.parse(event.data); } catch { return; }
      if (body.type === "welcome") {
        delete body.you.resumeToken;      // never kept, never printed
        this.me = body.you;
        this.room = body.room;
      } else if (body.type === "snapshot") this.room = body.room;
      else if (body.type === "error")
        this.errors.push(`${body.inReplyTo || "?"}:${body.code || "?"}`);
      // Only a message carrying a fresh server time may move the clock:
      // reusing a stored snapshot's would freeze it mid-race.
      const fresh = body.room ? body.room.serverNow : body.serverNow;
      if (typeof fresh === "number") this.serverOffset = fresh - Date.now();
      this.waiters = this.waiters.filter((w) => !w());
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new AcceptanceError("join", `${this.name} 连房间超时。`)), 15000);
      this.socket.addEventListener("open", () => { clearTimeout(timer); resolve(); },
        { once: true });
      this.socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new AcceptanceError("join", `${this.name} 连不上房间 WebSocket。`));
      }, { once: true });
    });
    this.send({ type: "join", nickname });
    await this.waitFor("join", () => this.me && this.room,
      `${this.name} 加入房间`);
    return this;
  }

  waitFor(stage, ready, what, timeoutMs = 20000) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== check);
        reject(new AcceptanceError(stage,
          `等「${what}」超时（${this.name} 现在阶段 `
          + `${this.room ? this.room.phase : "未知"}`
          + `${this.errors.length ? `，服务器拒绝过 ${this.errors.join(", ")}` : ""}）。`));
      }, timeoutMs);
      const check = () => {
        if (!ready()) return false;
        clearTimeout(timer);
        resolve();
        return true;
      };
      this.waiters.push(check);
    });
  }
  close() { try { this.socket.close(); } catch { /* already gone */ } }
}

/* A competent line through the real track, as in the physics tests. */
function driveInput(state, brakeUntilMs) {
  if (state.elapsedMs < brakeUntilMs) return { drift: true };  // brake
  const ahead = race.segmentAt(state.position + 1800);
  const want = Math.sign(ahead.curve)
    * Math.min(0.6, Math.abs(ahead.curve) * 0.14);
  const gap = want - state.playerX;
  return {
    left: gap < -0.05,
    right: gap > 0.05,
    drift: Math.abs(ahead.curve) > 3.2 && Math.abs(gap) > 0.05,
  };
}

/*
 * Drive one snail from the server's start instant in real time.  Physics
 * time never runs ahead of the estimated server clock (which itself lags
 * by the snapshot's travel time), so a report cannot claim distance the
 * server has not had time to allow.
 */
async function driveRace(client, brakeUntilMs) {
  const mine = client.room.players.find((p) => p.id === client.me.id);
  let state = race.createRace({ multiplayer: true });
  state = { ...state, phase: "running", position: mine.position, playerX: mine.x };
  const startsAt = client.room.startsAt;
  while (client.serverNow() < startsAt)
    await sleep(Math.min(100, startsAt - client.serverNow()));
  const deadline = Date.now() + 180000;
  while (state.phase === "running") {
    if (Date.now() > deadline)
      fail("race", `${client.name} 三分钟还没跑完，物理或上报出了问题。`);
    const targetMs = client.serverNow() - startsAt;
    while (state.phase === "running" && state.elapsedMs < targetMs)
      state = race.stepRace(state, driveInput(state, brakeUntilMs), 1 / 120);
    client.send({
      type: "progress",
      position: state.position, x: state.playerX, speed: state.speed,
    });
    if (state.phase === "running") await sleep(REPORT_INTERVAL_MS);
  }
  return state;
}

export async function runAcceptance({ baseUrl, skipLeaderboard }, log = console.log) {
  const done = [];
  const pass = (stage, detail) => {
    done.push(stage);
    log(`通过 [${stage}] ${detail}`);
  };

  /* static: the page a friend opens, and everything it loads. */
  for (const [path, marker] of ASSETS) {
    const response = await fetchOrFail("static", `${baseUrl}${path}`);
    const text = await response.text();
    if (response.status !== 200)
      fail("static", `${path} 返回 ${response.status}，不是 200。`);
    assertStaticHeaders(path, response.headers);
    if (!text.includes(marker))
      fail("static", `${path} 里没有预期的内容标记，可能不是本游戏的资源。`);
  }
  pass("static", `首页和 ${ASSETS.length - 1} 个关键静态资源都是 200、`
    + "Content-Type 正确且无 attachment 下载头，内容对得上");

  /* create-room, then the share link a friend would receive. */
  const created = await fetchOrFail("create-room", `${baseUrl}/api/rooms`,
    { method: "POST" });
  const createdBody = await created.json().catch(() => null);
  if (created.status !== 201 || !createdBody || !/^[A-Z2-9]{6}$/.test(createdBody.code || ""))
    fail("create-room", `建房返回 ${created.status}，没有拿到 6 位房间码。`);
  const code = createdBody.code;
  const shareUrl = `${baseUrl}/?room=${encodeURIComponent(code)}`;
  const shared = await fetchOrFail("create-room", shareUrl);
  if (shared.status !== 200 || !(await shared.text()).includes('id="room-entry"'))
    fail("create-room", "分享链接打开的不是带房间入口的游戏页面。");
  pass("create-room", `房间 ${code} 建好，分享链接能打开游戏入口`);

  /* join: host by code, guest by the share link's parameter. */
  const runId = randomBytes(3).toString("hex");
  const host = new Client("房主");
  const guest = new Client("朋友");
  try {
    await host.connect(baseUrl, code, `验收甲${runId}`);
    await guest.connect(baseUrl,
      new URL(shareUrl).searchParams.get("room"), `验收乙${runId}`);
    await host.waitFor("join", () => host.room.players.length === 2, "房主看到两个人");
    if (host.room.hostId !== host.me.id)
      fail("join", "先建房加入的人不是房主。");
    if (host.me.nickname === guest.me.nickname)
      fail("join", "两个客户端的昵称撞了，后面分不清成绩。");
    pass("join", "两个独立客户端分别用房间码和分享参数加入同一大厅");

    /* race: host starts, both drive the real physics to the line. */
    host.send({ type: "start" });
    await Promise.all([host, guest].map((client) => client.waitFor("race",
      () => client.room.phase === "countdown" && client.room.startsAt,
      "服务器 3 秒倒计时")));
    if (host.room.startsAt !== guest.room.startsAt)
      fail("race", "两端收到的开局时刻不一致。");
    log("比赛中：两只蜗牛按真实物理实时跑完整条赛道，约半分钟…");
    await Promise.all([driveRace(host, 0), driveRace(guest, GUEST_BRAKE_MS)]);
    for (const client of [host, guest])
      if (client.errors.length)
        fail("race", `服务器拒绝过 ${client.name} 的消息：${client.errors.join(", ")}`);
    pass("race", "房主开始、同一倒计时，两端合法上报并冲过终点，无一被拒");

    /* results: one frozen truth, identical on both clients. */
    await Promise.all([host, guest].map((client) => client.waitFor("results",
      () => client.room.phase === "finished" && client.room.results,
      "服务器冻结名次", 30000)));
    const results = host.room.results;
    if (JSON.stringify(results) !== JSON.stringify(guest.room.results))
      fail("results", "两端收到的冻结名次不一致。");
    if (results.length !== 2 || results.some((r) => r.outcome !== "finished"))
      fail("results", "名次里不是两个完赛者。");
    if (results[0].rank !== 1 || results[1].rank !== 2
        || !(results[0].elapsedMs < results[1].elapsedMs))
      fail("results", "名次顺序和服务器毫秒用时对不上。");
    pass("results", "两端名次逐字一致："
      + results.map((r) => `第 ${r.rank} 名 ${r.nickname} ${r.elapsedMs} 毫秒`).join("；"));

    /* leaderboard: this race saved, and the same board for anyone else. */
    if (skipLeaderboard) {
      log("跳过 [leaderboard] --skip-leaderboard：共同排行榜没有验，"
        + "这不是完整验收。");
    } else {
      let entries = null;
      let missing = results.map((r) => r.nickname);
      for (let attempt = 0; attempt < 16 && missing.length; attempt++) {
        if (attempt) await sleep(1000);   // saving may still be in flight
        const response = await fetchOrFail("leaderboard",
          `${baseUrl}/api/leaderboard`);
        if (response.status !== 200)
          fail("leaderboard", `GET /api/leaderboard 返回 ${response.status}。`);
        entries = leaderboardEntries(await response.json().catch(() => null));
        if (!entries) fail("leaderboard", "排行榜响应里找不到成绩列表。");
        if (entries.length > 20)
          fail("leaderboard", `排行榜返回了 ${entries.length} 条，约定是前 20 条。`);
        missing = missingScores(entries, results);
      }
      if (missing.length)
        fail("leaderboard", `等了 15 秒，榜上仍没有本局成绩：${missing.join("、")}`
          + "（保存没成功，或榜上已有 20 条更快成绩把验收成绩挤出前 20）。");
      const again = await fetchOrFail("leaderboard", `${baseUrl}/api/leaderboard`);
      const againEntries = leaderboardEntries(await again.json().catch(() => null));
      if (again.status !== 200
          || JSON.stringify(againEntries) !== JSON.stringify(entries))
        fail("leaderboard", "另一个独立请求看到的排行榜和刚才不一样。");
      pass("leaderboard", "本局两条完赛成绩（昵称/毫秒/名次/日期）已上榜，"
        + "独立请求看到同一张榜");
    }

    /* restart: back to the lobby together, then a fresh start. */
    const raceNumber = host.room.raceNumber;
    host.send({ type: "reset" });
    await Promise.all([host, guest].map((client) => client.waitFor("restart",
      () => client.room.phase === "lobby" && client.room.results === null
        && client.room.raceNumber === raceNumber + 1
        && client.room.players.length === 2,
      "两人一起回大厅")));
    host.send({ type: "start" });
    await Promise.all([host, guest].map((client) => client.waitFor("restart",
      () => client.room.phase === "running", "下一局真正开跑", 20000)));
    pass("restart", `回大厅后房主重新开始，第 ${raceNumber + 1} 局已开跑`);
    return { code, results, stages: done };
  } finally {
    host.close();
    guest.close();
  }
}

const USAGE = `用法：node scripts/acceptance_check.mjs [--base-url <url>] [--skip-leaderboard]
  --base-url <url>     要验收的地址（或环境变量 TURBO_BASE_URL；默认 ${DEFAULT_BASE_URL}）
  --skip-leaderboard   只在共同排行榜集成前用；默认做完整检查
阶段：${STAGES.join(" → ")}。任一阶段失败以非零状态退出并写明阶段。`;

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2), process.env);
    if (options.help) { console.log(USAGE); return; }
    const { stages } = await runAcceptance(options);
    console.log(options.skipLeaderboard
      ? `验收脚本结束：${stages.length} 个阶段通过，排行榜被明确跳过，不是完整验收。`
      : `验收脚本全部通过：${stages.length} 个阶段。真机手动验收仍须按文档清单另做。`);
  } catch (error) {
    const stage = error instanceof AcceptanceError ? error.stage : "unexpected";
    console.error(`验收失败 [${stage}] ${error.message}`);
    process.exitCode = stage === "arguments" ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
