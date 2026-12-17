(function () {
  "use strict";

  /*
   * Same-race client (Issues #8, #9 and #10).  The room server owns the phase,
   * host, nicknames, countdown instant, accepted progress and the frozen
   * placings; this file only
   * presents that state, drives the local snail through the existing
   * race.js physics, reports its progress about ten times a second and
   * interpolates the other real snails between server updates.
   *
   * The resume token is kept only in this page's memory, deliberately not
   * in web storage: a short network drop can therefore return to the same
   * race, while a refresh or closed page has no token and no saved
   * mid-race progress.  pagehide also tells the server it was an exit.
   * Crossing locally only ever shows a waiting notice: placings are the
   * server's frozen results, rendered as text.  The shared leaderboard
   * (#10) is read from the server and never decided here: this file shows
   * the save status the room reports, sends a bare retry trigger (no
   * nickname, time or rank), and a failed read is shown as a failure,
   * never as an empty board.
   */

  const R = window.TurboRace;
  const game = window.TurboGame;
  const $ = (id) => document.getElementById(id);
  const panel = $("multiplayer-panel"), entry = $("room-entry"), lobby = $("room-lobby");
  const nicknameEl = $("nickname"), codeEl = $("room-code"), messageEl = $("room-message");
  const createButton = $("create-room"), joinButton = $("join-room");
  const lobbyCode = $("lobby-code"), shareLink = $("share-link"), copyButton = $("copy-link");
  const playerList = $("player-list"), lobbyStatus = $("lobby-status");
  const startButton = $("start-room"), bar = $("room-bar"), barText = $("room-bar-text");
  const nextButton = $("next-race"), banner = $("connection-banner");
  const notice = $("race-notice"), resultsPanel = $("race-results");
  const resultsMeta = $("results-meta"), resultsSummary = $("results-summary");
  const resultsList = $("results-list"), resultsStatus = $("results-status");
  const resultsNext = $("results-next");
  const saveStatus = $("score-save-status"), retrySave = $("retry-score-save");
  const boardPanel = $("leaderboard-panel"), boardList = $("leaderboard-list");
  const boardStatus = $("leaderboard-status");

  const COLORS = [
    ["#e85d3f", "#8f2f1c"], ["#3b82c4", "#1d4e79"], ["#9b5de5", "#5b2a86"],
    ["#2fa36b", "#175c3a"], ["#f08c2e", "#a3540d"], ["#ef6fae", "#9c3565"],
    ["#18a7a0", "#0c5d5a"], ["#d9b62a", "#7d6608"], ["#6c7ce0", "#35418c"],
    ["#c94f6d", "#74263a"], ["#62a83a", "#35631d"], ["#8a6d4b", "#503b22"],
  ];

  let socket = null;
  let room = null;
  let me = null;
  let resumeToken = null;          // memory only, see above
  let serverOffset = 0;            // server milliseconds minus local ones
  let pending = null;              // "join" | "resume" while a socket opens
  let intentionalClose = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let disconnectedSince = null;
  let raceKey = "";
  let lastFinishSent = null;
  let bannerTimer = null;
  const remotes = new Map();       // player id -> display snail + target

  const serverNow = () => Date.now() + serverOffset;
  const isHost = () => Boolean(room && me && room.hostId === me.id);
  const send = (body) => {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(body));
  };

  function showBanner(text, sticky = true) {
    clearTimeout(bannerTimer);
    banner.textContent = text;
    banner.hidden = false;
    if (!sticky) bannerTimer = setTimeout(() => { banner.hidden = true; }, 2200);
  }
  function setBusy(busy) {
    createButton.disabled = busy;
    joinButton.disabled = busy;
  }
  function shareUrl(code) {
    return `${location.origin}${location.pathname}?room=${encodeURIComponent(code)}`;
  }

  /* ---------------- remote snails ---------------- */
  function remoteFor(player, snap) {
    let remote = remotes.get(player.id);
    const [color, shell] = COLORS[player.colorIndex % COLORS.length];
    if (!remote) {
      remote = {
        id: player.id, grid: 1600 + player.colorIndex * 733,
        position: player.position, x: player.x, speed: player.speed,
      };
      remotes.set(player.id, remote);
      snap = true;
    }
    Object.assign(remote, {
      name: player.nickname, color, shell, connected: player.connected,
      status: player.status, targetPosition: player.position,
      targetX: player.x, targetSpeed: player.speed, targetAt: performance.now(),
    });
    // A fall respawn (#26) moves a remote snail backwards on purpose:
    // snap to the safe point instead of sliding back through the track.
    if (snap || Math.abs(player.position - remote.position) > 7000
        || player.position < remote.position - 1500) {
      remote.position = player.position;
      remote.x = player.x;
      remote.speed = player.speed;
    }
    return remote;
  }

  function syncRemotes(snap = false) {
    const active = room.players.filter((p) => p.id !== me.id && p.status === "active");
    const ids = new Set(active.map((p) => p.id));
    for (const id of [...remotes.keys()]) if (!ids.has(id)) remotes.delete(id);
    const snails = active.map((p) => remoteFor(p, snap));
    if (game.state.multiplayer) game.state.rivals = snails;
    return snails;
  }

  function freshLocalRace(phase) {
    const mine = room.players.find((p) => p.id === me.id) || me;
    const state = R.createRace({ multiplayer: true });
    state.phase = phase;
    state.position = mine.position;
    state.playerX = mine.x;
    state.countdown = 3.6;
    // Resuming mid-race (#26): fall count and the last safe point the
    // server position has passed, so a fall respawns nearby, not at
    // the start.  Plank points only count from the planks.
    state.falls = mine.falls || 0;
    const passed = R.SAFE_POINTS.filter((safe) => safe.position <= mine.position
      && (safe.x <= 1.2 || Math.abs(mine.x - safe.x) <= 0.55));
    if (passed.length) state.safePointId = passed[passed.length - 1].id;
    game.begin();
    game.state = state;
    state.rivals = syncRemotes(true);
    return state;
  }

  /* ---------------- server results ---------------- */
  function formatElapsed(ms) {
    const total = Math.max(0, Math.round(ms || 0));
    const minutes = Math.floor(total / 60000);
    const seconds = Math.floor(total % 60000 / 1000);
    const millis = String(total % 1000).padStart(3, "0");
    return minutes
      ? `${minutes}:${String(seconds).padStart(2, "0")}.${millis}`
      : `${seconds}.${millis} 秒`;
  }
  const rankLabel = (result, results) =>
    results.filter((r) => r.rank === result.rank).length > 1
      ? `并列第 ${result.rank} 名` : `第 ${result.rank} 名`;
  const resultDetail = (result) => result.outcome === "finished"
    ? formatElapsed(result.elapsedMs)
    : `${result.outcome === "left" ? "已退出" : "未完赛"} · ${(result.progress * 100).toFixed(1)}%`;

  function renderResults() {
    const results = room.results || [];
    resultsMeta.textContent = `房间 ${room.code} · 第 ${room.raceNumber} 局 · 服务器结算`;
    const mine = results.find((r) => r.playerId === me.id);
    resultsSummary.textContent = mine
      ? `你${rankLabel(mine, results)} · ${resultDetail(mine)}` : "";
    // Nicknames are other people's text: DOM nodes and textContent only.
    resultsList.replaceChildren(...results.map((result) => {
      const item = document.createElement("li");
      if (result.playerId === me.id) item.className = "me";
      item.value = result.rank;
      const rank = document.createElement("span");
      rank.className = "rank";
      rank.textContent = rankLabel(result, results);
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = COLORS[result.colorIndex % COLORS.length][0];
      const name = document.createElement("span");
      name.textContent = result.playerId === me.id
        ? `${result.nickname}（你）` : result.nickname;
      const who = document.createElement("span");
      who.className = "who";
      who.append(dot, name);
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = resultDetail(result);
      item.append(rank, who, detail);
      return item;
    }));
    renderScoreSave();
    resultsNext.hidden = !isHost();
    resultsStatus.textContent = isHost()
      ? "你是房主，可以回大厅开下一局；退出的人下一局可以重新加入。"
      : "等房主回大厅开下一局。";
  }

  /* ---------------- shared leaderboard (#10) ---------------- */
  const SAVE_TEXT = {
    saving: "正在保存成绩到共同排行榜…确认前还不算已上榜。",
    saved: "成绩已保存，并已重新读取确认上榜。",
    failed: "成绩保存失败，尚未上榜。本局名次不变，可以重试保存。",
    not_applicable: "本局无人完赛，没有成绩需要保存。",
  };
  function renderScoreSave() {
    const status = (room.scoreSave && room.scoreSave.status) || "saving";
    saveStatus.textContent = SAVE_TEXT[status] || SAVE_TEXT.saving;
    saveStatus.className = status;
    // The manual retry exists exactly when the server says it failed.
    retrySave.hidden = status !== "failed";
    retrySave.disabled = false;
  }

  function formatDate(iso) {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  }

  async function openLeaderboard() {
    boardPanel.hidden = false;
    boardStatus.textContent = "正在读取共同排行榜…";
    let entries;
    try {
      const response = await fetch("/api/leaderboard");
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || !Array.isArray(body.entries))
        throw new Error((body && body.message) || "leaderboard unavailable");
      entries = body.entries;
    } catch {
      boardList.replaceChildren();
      boardStatus.textContent = "共同排行榜暂时读不到，这不代表榜上没有成绩；请稍后重新读取。";
      return;
    }
    boardStatus.textContent = entries.length
      ? "按最快完赛用时排列，换一台设备看到的也是这一份。"
      : "榜上还没有成绩：和朋友跑完一局，完赛成绩就会保存在这里。";
    // Nicknames are other people's text: DOM nodes and textContent only.
    boardList.replaceChildren(...entries.map((entry, index) => {
      const item = document.createElement("li");
      const place = document.createElement("span");
      place.className = "place";
      place.textContent = `第 ${index + 1} 条`;
      const name = document.createElement("span");
      name.textContent = entry.nickname;
      const meta = document.createElement("small");
      meta.textContent = `本局第 ${entry.rank} 名 · ${formatDate(entry.date)}`;
      const who = document.createElement("span");
      who.className = "who";
      who.append(name, meta);
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = formatElapsed(entry.finishMs);
      item.append(place, who, detail);
      return item;
    }));
  }
  $("open-leaderboard").addEventListener("click", openLeaderboard);
  $("results-leaderboard").addEventListener("click", openLeaderboard);
  $("leaderboard-refresh").addEventListener("click", openLeaderboard);
  $("leaderboard-close").addEventListener("click", () => { boardPanel.hidden = true; });
  retrySave.addEventListener("click", () => {
    retrySave.disabled = true;
    send({ type: "retry_score_save" });   // a trigger only, no score data
  });

  let noticeText = "";
  function updateNotice() {
    const mine = room && me ? room.players.find((p) => p.id === me.id) : null;
    const localFinished = game.state.multiplayer && game.state.phase === "finished";
    let text = "";
    if (room && me && room.phase === "running") {
      const remaining = room.finishDeadlineAt
        ? Math.max(0, Math.ceil((room.finishDeadlineAt - serverNow()) / 1000)) : null;
      if (localFinished && !(mine && mine.finishedAt))
        text = "已冲过终点，正在等服务器确认…正式名次以服务器结算为准。";
      else if (mine && mine.finishedAt)
        text = remaining === null
          ? "服务器已记录你的完赛时间，等待其他朋友…"
          : `服务器已记录你的完赛时间，等待其他朋友…最多再等 ${remaining} 秒。`;
      else if (remaining !== null)
        text = `已有人冲过终点 · 最多再等 ${remaining} 秒`;
    }
    if (text !== noticeText) {
      noticeText = text;
      notice.textContent = text;
      notice.hidden = !text;
    }
    document.body.classList.toggle("no-race-controls", Boolean(room && me
      && (room.phase === "finished"
        || (room.phase === "running" && (localFinished || (mine && mine.finishedAt))))));
  }

  /* ---------------- room presentation ---------------- */
  function renderRoom() {
    if (!room || !me) return;
    lobbyCode.textContent = room.code;
    shareLink.value = shareUrl(room.code);
    playerList.replaceChildren(...room.players.map((player) => {
      const item = document.createElement("li");
      if (!player.connected || player.status !== "active") item.className = "away";
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = COLORS[player.colorIndex % COLORS.length][0];
      const notes = [
        player.id === me.id ? "你" : "",
        player.id === room.hostId ? "房主" : "",
        player.status !== "active" ? "已退出" : player.connected ? "" : "断线重连中",
      ].filter(Boolean);
      const label = document.createElement("span");
      label.textContent = notes.length
        ? `${player.nickname}（${notes.join(" · ")}）` : player.nickname;
      item.append(dot, label);
      return item;
    }));

    const mine = room.players.find((p) => p.id === me.id);
    if (room.phase === "lobby") {
      panel.hidden = false; entry.hidden = true; lobby.hidden = false;
      bar.hidden = true; resultsPanel.hidden = true;
      startButton.hidden = !isHost();
      lobbyStatus.textContent = isHost()
        ? `你是房主，昵称「${mine.nickname}」。朋友到齐后点开始；开局后不能中途加入。`
        : `你的昵称「${mine.nickname}」。等房主开始，倒计时 3 秒。`;
    } else if (room.phase === "finished") {
      panel.hidden = true; bar.hidden = true; resultsPanel.hidden = false;
      renderResults();
    } else {
      panel.hidden = true; bar.hidden = false; resultsPanel.hidden = true;
      const active = room.players.filter((p) => p.status === "active").length;
      barText.textContent = `房间 ${room.code} · 第 ${room.raceNumber} 局 · ${active} 人同局`;
      nextButton.hidden = !isHost();
    }
    updateNotice();
  }

  function applyRoom(next) {
    const previousKey = raceKey;
    room = next;
    serverOffset = room.serverNow - Date.now();
    const mine = room.players.find((p) => p.id === me.id);
    if (mine) me = { ...me, ...mine };
    raceKey = `${room.raceNumber}:${room.startsAt || "lobby"}`;

    if (room.phase === "lobby") {
      if (!game.state.multiplayer || game.state.phase !== "ready" || previousKey !== raceKey)
        freshLocalRace("ready");
      else {
        game.state.position = mine.position;
        game.state.playerX = mine.x;
        syncRemotes(true);
      }
    } else if (room.phase === "countdown") {
      if (previousKey !== raceKey || !game.state.multiplayer) freshLocalRace("countdown");
      else syncRemotes(true);
    } else if (room.phase === "running") {
      if (!game.state.multiplayer || game.state.phase === "ready") freshLocalRace("running");
      else {
        if (game.state.phase === "countdown") {
          game.state.phase = "running";
          game.state.countdown = 0;
        }
        syncRemotes(false);
      }
    } else if (room.phase === "finished") {
      if (!game.state.multiplayer || game.state.phase === "ready") freshLocalRace("finished");
      else syncRemotes(true);
      // The server's frozen snail, not wherever local physics got to
      // while the settlement was in flight; app.js shows no solo card.
      game.state.phase = "finished";
      game.state.position = mine.position;
      game.state.playerX = mine.x;
      game.state.speed = 0;
      const result = (room.results || []).find((r) => r.playerId === me.id);
      if (result && result.elapsedMs !== null) game.state.elapsedMs = result.elapsedMs;
      else if (room.endedAt && room.startsAt) game.state.elapsedMs = room.endedAt - room.startsAt;
    }
    renderRoom();
  }

  function leaveToSolo(message = "") {
    clearTimeout(reconnectTimer);
    room = null; me = null; resumeToken = null; pending = null; raceKey = "";
    remotes.clear();
    banner.hidden = true; bar.hidden = true; boardPanel.hidden = true;
    resultsPanel.hidden = true; notice.hidden = true; noticeText = "";
    document.body.classList.remove("no-race-controls");
    panel.hidden = false; entry.hidden = false; lobby.hidden = true;
    messageEl.textContent = message;
    setBusy(false);
    game.begin();
    game.state = R.createRace();
  }

  /* ---------------- connection ---------------- */
  function connect(code, firstMessage) {
    clearTimeout(reconnectTimer);
    intentionalClose = false;
    pending = firstMessage.type;
    const url = new URL(`/api/rooms/${encodeURIComponent(code)}/ws`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(url);

    socket.addEventListener("open", () => send(firstMessage));
    socket.addEventListener("message", (event) => {
      let body;
      try { body = JSON.parse(event.data); } catch { return; }
      if (body.type === "welcome") {
        const resumed = pending === "resume";
        pending = null;
        reconnectAttempts = 0;
        disconnectedSince = null;
        me = body.you;
        resumeToken = body.you.resumeToken;
        codeEl.value = body.room.code;
        setBusy(false);
        applyRoom(body.room);
        if (resumed) showBanner("已重新连上，回到原局。", false);
        else banner.hidden = true;
      } else if (body.type === "snapshot" && me) {
        applyRoom(body.room);
      } else if (body.type === "player" && room) {
        serverOffset = body.serverNow - Date.now();
        const index = room.players.findIndex((p) => p.id === body.player.id);
        if (index >= 0) room.players[index] = body.player;
        if (body.player.id !== me.id && body.player.status === "active")
          remoteFor(body.player, false);
      } else if (body.type === "error") {
        if (body.inReplyTo === "join") {
          pending = null; setBusy(false);
          messageEl.textContent = body.message;
          intentionalClose = true; socket.close();
        } else if (body.inReplyTo === "resume") {
          intentionalClose = true; socket.close();
          leaveToSolo(`${body.message} 房间码已保留，下一局大厅开放后再点加入。`);
        } else if (body.inReplyTo !== "progress") {
          showBanner(body.message, false);
        }
      }
    });
    socket.addEventListener("close", () => {
      const wasPending = pending;
      pending = null;
      socket = null;
      if (intentionalClose) return;
      if (!me) {
        setBusy(false);
        messageEl.textContent = wasPending
          ? "连不上这个房间：检查房间码，或确认页面是通过同局服务打开的。"
          : "连接已断开，请再试一次。";
        return;
      }
      disconnectedSince = disconnectedSince || Date.now();
      showBanner("连接中断，正在重连…约 10 秒内可回到原局，超过会记为退出。");
      scheduleReconnect(code);
    });
  }

  function scheduleReconnect(code) {
    clearTimeout(reconnectTimer);
    const delays = [400, 800, 1500, 2500, 3500, 5000];
    const delay = delays[Math.min(reconnectAttempts++, delays.length - 1)];
    reconnectTimer = setTimeout(() => {
      if (!me || !resumeToken) return;
      if (Date.now() - disconnectedSince > 20000) {
        leaveToSolo("断线太久，本局已记为退出。房间码已保留，下一局再加入。");
        return;
      }
      connect(code, { type: "resume", playerId: me.id, resumeToken });
    }, delay);
  }

  function wantedNickname() {
    const nickname = nicknameEl.value.trim();
    if (!nickname) {
      messageEl.textContent = "请先填一个昵称。";
      nicknameEl.focus();
      return null;
    }
    return nickname;
  }

  createButton.addEventListener("click", async () => {
    const nickname = wantedNickname();
    if (!nickname) return;
    setBusy(true);
    messageEl.textContent = "正在创建房间…";
    try {
      const response = await fetch("/api/rooms", { method: "POST" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || !body.code) throw new Error("no room service");
      codeEl.value = body.code;
      connect(body.code, { type: "join", nickname });
    } catch {
      setBusy(false);
      messageEl.textContent = "这里没有同局服务：静态页面只能单机，请通过 Worker 地址打开。";
    }
  });

  joinButton.addEventListener("click", () => {
    const nickname = wantedNickname();
    if (!nickname) return;
    const code = codeEl.value.toUpperCase().replace(/[\s-]/g, "");
    if (code.length !== 6) {
      messageEl.textContent = "房间码是 6 位，检查一下。";
      codeEl.focus();
      return;
    }
    setBusy(true);
    messageEl.textContent = "正在加入房间…";
    connect(code, { type: "join", nickname });
  });

  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(shareLink.value);
      lobbyStatus.textContent = "分享链接已复制，发给朋友就行。";
    } catch {
      shareLink.select();
      lobbyStatus.textContent = "链接已选中，请手动复制。";
    }
  });
  startButton.addEventListener("click", () => send({ type: "start" }));
  nextButton.addEventListener("click", () => {
    if (room && room.phase !== "finished"
        && !confirm("本局还在跑，确定回大厅开下一局吗？")) return;
    send({ type: "reset" });
  });
  resultsNext.addEventListener("click", () => send({ type: "reset" }));

  function exit(message = "") {
    intentionalClose = true;
    send({ type: "exit" });
    if (socket) socket.close();
    socket = null;
    leaveToSolo(message);
  }
  $("leave-room").addEventListener("click", () => exit());
  $("leave-race").addEventListener("click", () =>
    exit("你已退出本局；中间进度不保留，等房主开下一局后再加入。"));
  $("results-leave").addEventListener("click", () => exit("你已离开房间。"));

  [nicknameEl, codeEl].forEach((input) => input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    (codeEl.value.trim() ? joinButton : createButton).click();
  }));

  // Refresh / close is an exit, never a saved mid-race position.
  window.addEventListener("pagehide", () => {
    if (me) send({ type: "exit" });
  });
  window.addEventListener("offline", () => {
    if (me) showBanner("网络断了，正在等它回来…约 10 秒内可回到原局。");
  });
  window.addEventListener("online", () => {
    if (me && !socket && room) scheduleReconnect(room.code);
  });

  /* Progress out, about ten times a second while actually racing. */
  setInterval(() => {
    if (!me || !room || !socket || socket.readyState !== WebSocket.OPEN) return;
    const state = game.state;
    if (!state.multiplayer || !["running", "finished"].includes(state.phase)) return;
    if (!["countdown", "running"].includes(room.phase)) return;
    const mine = room.players.find((p) => p.id === me.id);
    if (mine && mine.finishedAt) return;   // server has the crossing
    const now = Date.now();
    // The crossing goes out at once -- its server millisecond is the
    // result -- then once a second until the server confirms it.
    if (state.phase === "finished") {
      if (lastFinishSent !== null && now - lastFinishSent < 1000) return;
      lastFinishSent = now;
    } else lastFinishSent = null;
    // A fall since the server last accepted progress (#26) is reported
    // as a respawn with the new fall count, the one backwards move the
    // server accepts; if it is refused or lost, the next interval
    // retries because the server's fall count still lags ours.
    const respawned = (state.falls || 0) > ((mine && mine.falls) || 0);
    send({ type: "progress", position: state.position, x: state.playerX, speed: state.speed,
      ...(respawned ? { respawn: true, falls: state.falls } : {}) });
  }, 100);

  /* Server countdown and smooth remote snails. */
  let lastFrame = performance.now();
  function animate(now) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (!me) {
      // Solo racing gets the whole screen; entry returns at ready/finish.
      panel.hidden = ["countdown", "running"].includes(game.state.phase);
    }
    if (room && room.phase === "countdown" && room.startsAt) {
      const remaining = room.startsAt - serverNow();
      if (remaining <= 0 && game.state.phase === "countdown") {
        game.state.phase = "running";
        game.state.countdown = 0;
      } else if (remaining > 0 && game.state.phase === "countdown") {
        // app.js draws ceil(countdown - 0.6), with GO at the server instant.
        game.state.countdown = remaining / 1000 + 0.6;
      }
    }
    updateNotice();
    const k = 1 - Math.exp(-dt * 9);
    for (const remote of remotes.values()) {
      const age = room && room.phase === "running" && remote.connected
        ? Math.min(0.3, (now - remote.targetAt) / 1000) : 0;
      const predicted = remote.targetPosition + remote.targetSpeed * age;
      remote.position += (predicted - remote.position) * k;
      remote.x += (remote.targetX - remote.x) * k;
      remote.speed = remote.targetSpeed;
    }
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  const invited = new URLSearchParams(location.search).get("room");
  if (invited) {
    codeEl.value = invited.toUpperCase();
    // A friend arriving by share link should not have to guess between
    // two equally loud buttons: joining is the way in, creating a
    // different room stays possible but quiet (#11).
    panel.classList.add("invited");
    messageEl.textContent = "朋友已经建好房间：填个昵称，点「加入房间」就行。";
  }

  // Read-only inspection for local verification; the token is not exposed.
  window.TurboMultiplayer = {
    get room() { return room; },
    get me() { return me && { id: me.id, nickname: me.nickname }; },
    get connected() { return Boolean(socket && socket.readyState === WebSocket.OPEN); },
    dropConnection() { if (socket) socket.close(); },
  };
})();
