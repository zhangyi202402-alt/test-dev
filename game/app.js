(function () {
  "use strict";
  const R = window.TurboRace;
  const Danger = window.TurboDanger;
  const Thrill = window.TurboThrillSettings;
  const canvas = document.getElementById("game");
  const hud = document.getElementById("hud");
  const ctx = hud.getContext("2d");
  const overlay = document.getElementById("overlay");
  const overlayCard = document.getElementById("overlay-card");
  const startButton = document.getElementById("start-button");
  const restartButton = document.getElementById("restart-button");
  const statusEl = document.getElementById("race-status");
  const fallbackEl = document.getElementById("webgl-fallback");
  const params = new URLSearchParams(location.search);
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Thrill settings (#31): visual and audio strength, each
  // strong/weak/off, persisted on this device.  A first visit with
  // prefers-reduced-motion starts on weak visuals; the player can
  // change either choice at any time.  ?visual=/?audio= override
  // for one visit without saving (demo/screenshot use).
  let thrill = Thrill.loadSettings(undefined, {
    reducedMotion: params.has("reduced") || reducedMotionQuery.matches,
  });
  if (Thrill.LEVELS.includes(params.get("visual"))
      || Thrill.LEVELS.includes(params.get("audio"))) {
    thrill = Thrill.resolveThrillSettings({
      visual: params.get("visual") || thrill.visual,
      audio: params.get("audio") || thrill.audio,
    });
  }
  // Danger tension audio (#30): read-only on race state, silent
  // until a user gesture unlocks it.  It judges danger with the
  // same shared signal as the visuals (#29), so one moment drives
  // both and the settings above scale each side separately.
  const dangerAudio = window.TurboDangerAudio
    ? window.TurboDangerAudio.createDangerAudio({
        race: R, danger: Danger, settings: Thrill.audioParamsFor(thrill),
      }) : null;

  let W = 0, H = 0, DPR = 1;
  let state = R.createRace();
  let clock = 0;
  let renderer3d = null;
  // Danger tension (#29): pure sensing in danger.js, drawn here as an
  // edge vignette + direction marker, fed to the camera as capped
  // shake/FOV.  Intensity is centralised in DANGER_TUNING for #31.
  const dangerTracker = Danger.createDangerTracker(
    params.has("intensity")
      ? { intensity: Number(params.get("intensity")) }
      : { intensity: Thrill.visualParamsFor(thrill).intensity });
  let dangerVisual = dangerTracker.update(state, R, 0, {});
  let rendererFailed = false;
  const active = new Set();
  const clamp = R.clamp;

  const input = () => ({
    left: [...active].some((x) => x.endsWith(":left")),
    right: [...active].some((x) => x.endsWith(":right")),
    drift: [...active].some((x) => x.endsWith(":drift")),
  });

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    for (const element of [canvas, hud]) {
      element.style.width = W + "px";
      element.style.height = H + "px";
    }
    hud.width = Math.round(W * DPR);
    hud.height = Math.round(H * DPR);
    if (renderer3d) renderer3d.resize(W, H);
  }
  window.addEventListener("resize", resize);
  resize();

  // Quality (#46, user-confirmed scheme 1): default locks the
  // finest picture; sustained slow frames only pop a one-time
  // prompt, and only the player's choice switches to smooth.
  // The choice persists on this device; settings can switch back.
  // ?quality=high|medium|low pins a tier for one visit (no save,
  // no prompt); ?quality=auto is finest + prompt, as before named.
  const qualityModes = ["auto", "high", "medium", "low"];
  const QUALITY_CHOICE_KEY = "turbo-quality-choice";
  const storedQualityChoice = (() => {
    try { return localStorage.getItem(QUALITY_CHOICE_KEY); } catch { return null; }
  })();
  let qualityChoice = storedQualityChoice === "smooth" ? "smooth" : "finest";
  let qualityMode = qualityModes.includes(params.get("quality"))
    ? params.get("quality")
    : qualityChoice === "smooth" ? "medium" : "auto";
  const qualityPromptEl = document.getElementById("quality-prompt");
  function saveQualityChoice(choice) {
    qualityChoice = choice;
    try { localStorage.setItem(QUALITY_CHOICE_KEY, choice); } catch { /* private mode */ }
    document.querySelectorAll("[data-quality-choice]").forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.qualityChoice === choice)));
  }
  function showQualityPrompt() {
    if (qualityPromptEl) qualityPromptEl.hidden = false;
  }
  function hideQualityPrompt() {
    if (qualityPromptEl) qualityPromptEl.hidden = true;
  }
  function setQuality(mode, { save = false } = {}) {
    if (!qualityModes.includes(mode)) return qualityMode;
    qualityMode = mode;
    if (renderer3d) renderer3d.setQualityMode(mode);
    if (save) saveQualityChoice(mode === "medium" || mode === "low" ? "smooth" : "finest");
    statusEl.textContent = `画质：${{ auto: "最细腻", high: "最细腻", medium: "流畅", low: "低" }[mode]}`;
    return qualityMode;
  }
  document.getElementById("quality-keep")?.addEventListener("click", (event) => {
    hideQualityPrompt();
    if (renderer3d) renderer3d.dismissQualityPrompt();
    saveQualityChoice("finest");
    statusEl.textContent = "画质：最细腻（本次不再提示）";
    event.currentTarget.blur();
  });
  document.getElementById("quality-smooth")?.addEventListener("click", (event) => {
    hideQualityPrompt();
    qualityMode = "medium";
    if (renderer3d) renderer3d.chooseSmoothQuality();
    saveQualityChoice("smooth");
    statusEl.textContent = "画质：流畅（设置里可改回最细腻）";
    event.currentTarget.blur();
  });
  document.querySelectorAll("[data-quality-choice]").forEach((button) =>
    button.addEventListener("click", () => {
      hideQualityPrompt();
      setQuality(button.dataset.qualityChoice === "smooth" ? "medium" : "auto",
        { save: true });
      button.blur();
    }));
  saveQualityChoice(qualityChoice);
  if (params.has("qualityprompt")) showQualityPrompt();

  function showWebglFallback() {
    rendererFailed = true;
    document.body.classList.add("webgl-unavailable");
    if (fallbackEl) fallbackEl.hidden = false;
    statusEl.textContent = "真 3D 画面未能启动，请换用支持 WebGL 的浏览器或刷新重试";
  }

  async function loadRenderer() {
    if (params.get("webgl") === "off") {
      showWebglFallback();
      return;
    }
    try {
      const module = await import("./renderer3d.js");
      renderer3d = module.createRenderer({
        canvas,
        race: R,
        track3d: window.TurboTrack3D,
        qualityMode,
        onQualityPrompt: showQualityPrompt,
        onContextLost: showWebglFallback,
        onContextRestored: () => {
          rendererFailed = false;
          document.body.classList.remove("webgl-unavailable");
          if (fallbackEl) fallbackEl.hidden = true;
          render(0);
        },
      });
      renderer3d.resize(W, H);
      renderer3d.render(state, clock, 0);
    } catch (error) {
      console.error("Turbo 3D renderer failed to start", error);
      showWebglFallback();
    }
  }

  /* ---------------- HUD (2D overlay only; the world is WebGL) ---------------- */
  function roundRect(x, y, w, h, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }
  /* HUD panels (#45 M10-M18): deep-green candy boxes with a cream
   * edge and a soft drop shadow, matching the cream menu cards so
   * the HUD reads as part of the same game, not a debug overlay.
   * White text on this green is > 10:1; labels are cream. */
  function hudPanel(x, y, w, h, r = 18) {
    roundRect(x, y + 4, w, h, r, "rgba(43,26,10,.38)");
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, "rgba(24,77,50,.94)");
    grad.addColorStop(1, "rgba(12,48,32,.94)");
    roundRect(x, y, w, h, r, grad);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "rgba(255,246,223,.92)";
    ctx.beginPath();
    ctx.roundRect(x + 1.25, y + 1.25, w - 2.5, h - 2.5, Math.max(4, r - 1));
    ctx.stroke();
    roundRect(x + 10, y + 5, Math.max(0, w - 20), 4, 2, "rgba(255,255,255,.28)");
  }
  /* A centred message on a cream pill: shape + words, never colour
   * alone, readable over sky, grass and road alike. */
  function pillText(str, cx, cy, size, ink, edge) {
    ctx.font = `900 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    const w = Math.min(W - 24, ctx.measureText(str).width + size * 1.5);
    const h = size * 1.75;
    roundRect(cx - w / 2, cy - h / 2 + 4, w, h, h / 2, "rgba(43,26,10,.35)");
    roundRect(cx - w / 2, cy - h / 2, w, h, h / 2, "rgba(255,246,223,.96)");
    ctx.lineWidth = 3;
    ctx.strokeStyle = edge;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2 + 1.5, cy - h / 2 + 1.5, w - 3, h - 3, h / 2 - 1);
    ctx.stroke();
    text(str, cx, cy + 1, size, ink, "center", 900);
  }
  function circle(x, y, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  function text(str, x, y, size, fill, align = "center", weight = 800) {
    ctx.font = `${weight} ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.lineWidth = Math.max(2, size / 7);
    ctx.strokeStyle = "rgba(10,35,22,.55)";
    ctx.strokeText(str, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(str, x, y);
  }
  function fmt(ms) {
    const s = ms / 1000;
    return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}` : s.toFixed(2);
  }

  /* Edge-only tension feedback (#29): the centre of the road is
   * never covered, alpha is capped in danger.js, and it fades out
   * completely once the danger clears. */
  function drawDanger() {
    const d = dangerVisual;
    if (!d || d.level <= 0.01 || d.vignette <= 0.003) return;
    const pulse = d.pulseHz > 0
      ? 0.84 + 0.16 * Math.sin(clock * Math.PI * 2 * d.pulseHz) : 1;
    const alpha = Math.min(0.6, d.vignette * pulse);
    const inner = Math.min(W, H) * 0.32;
    const outer = Math.max(W, H) * 0.60;
    const vignette = ctx.createRadialGradient(W / 2, H / 2, inner, W / 2, H / 2, outer);
    vignette.addColorStop(0, "rgba(120,4,4,0)");
    vignette.addColorStop(0.5, `rgba(110,4,4,${(alpha * 0.5).toFixed(3)})`);
    vignette.addColorStop(1, `rgba(165,8,8,${alpha.toFixed(3)})`);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
    // Stronger glow + warning marker on the threatened side; a
    // chaser directly behind marks the bottom edge instead.
    const markerAlpha = Math.min(0.98, 0.45 + d.level * 0.55) * pulse
      * (d.reducedMotion ? 0.55 : 1);
    ctx.save();
    ctx.globalAlpha = markerAlpha;
    if (d.direction !== 0) {
      const edgeX = d.direction < 0 ? 0 : W;
      const glowW = W * 0.17;
      const glow = ctx.createLinearGradient(edgeX, 0, edgeX - d.direction * glowW, 0);
      glow.addColorStop(0, `rgba(200,20,20,${Math.min(0.55, alpha * 1.15).toFixed(3)})`);
      glow.addColorStop(1, "rgba(200,20,20,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(Math.min(edgeX, edgeX - d.direction * glowW), 0, glowW, H);
      const mx = d.direction < 0 ? 36 : W - 36;
      const my = H * 0.5;
      const size = clamp(Math.min(W, H) * 0.045, 18, 34);
      ctx.beginPath();
      ctx.moveTo(mx, my - size);
      ctx.lineTo(mx + size * 0.92, my + size * 0.78);
      ctx.lineTo(mx - size * 0.92, my + size * 0.78);
      ctx.closePath();
      ctx.fillStyle = "rgba(190,18,18,.95)";
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#fff6df";
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#7a1f12";
      ctx.stroke();
      text("!", mx, my + size * 0.28, size * 1.05, "#ffffff", "center", 900);
    } else if (d.reason === "rival" || d.reason === "both") {
      const size = clamp(Math.min(W, H) * 0.04, 16, 30);
      const y = H - clamp(H * 0.09, 54, 84);
      for (const offset of [-size * 1.5, 0, size * 1.5]) {
        ctx.beginPath();
        ctx.moveTo(W / 2 + offset, y - size * 0.55);
        ctx.lineTo(W / 2 + offset + size * 0.62, y + size * 0.45);
        ctx.lineTo(W / 2 + offset - size * 0.62, y + size * 0.45);
        ctx.closePath();
        ctx.fillStyle = "rgba(200,24,24,.92)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawHud() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (state.phase === "ready") return;
    drawDanger();

    const pad = clamp(W * 0.025, 12, 30);
    const progress = clamp((state.position - 1600) / (R.FINISH_Z - 1600), 0, 1);
    const railW = Math.min(W * (W < 560 ? 0.42 : 0.52), 560);
    const railX = W / 2 - railW / 2;
    const railY = pad + 6;
    hudPanel(railX - 14, railY - 13, railW + 28, 26, 13);
    roundRect(railX, railY - 4, railW, 8, 4, "rgba(255,246,223,.4)");
    const fillGrad = ctx.createLinearGradient(railX, 0, railX + railW, 0);
    fillGrad.addColorStop(0, "#8ff0ae");
    fillGrad.addColorStop(1, "#2fbf63");
    if (progress > 0) roundRect(railX, railY - 4, Math.max(8, railW * progress), 8, 4, fillGrad);
    // Chequered finish flag at the right end: the goal is a shape,
    // not just the end of a coloured bar.
    for (let fy = 0; fy < 2; fy++) for (let fx = 0; fx < 3; fx++) {
      ctx.fillStyle = (fx + fy) % 2 ? "#21351c" : "#fffdf4";
      ctx.fillRect(railX + railW + 2 + fx * 4, railY - 8 + fy * 4, 4, 4);
    }
    text("终点", railX + railW + 8, railY + 11, 10, "#fff6df", "center", 900);
    for (const rival of state.rivals) {
      const rx = railX + railW * clamp((rival.position - 1600) / (R.FINISH_Z - 1600), 0, 1);
      circle(rx, railY, 5.5, rival.color || "#3b82c4");
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = "#fff6df";
      ctx.beginPath();
      ctx.arc(rx, railY, 5.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    circle(railX + railW * progress, railY, 9, "#e83e2f");
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#fff6df";
    ctx.beginPath();
    ctx.arc(railX + railW * progress, railY, 9, 0, Math.PI * 2);
    ctx.stroke();
    text("你", railX + railW * progress, railY + 0.5, 10, "#ffffff", "center", 900);

    const big = clamp(Math.min(W, H) * 0.085, 34, 68);
    hudPanel(pad - 8, pad + 14, big * 1.95, big * 1.42, 20);
    hudPanel(W - pad - big * 1.87, pad + 14, big * 1.95, big * 1.42, 20);
    hudPanel(W / 2 - big * 1.05, pad + 18, big * 2.1, big * 0.78, 18);
    if (state.multiplayer) {
      text(`${state.rivals.length + 1}`, pad + big * 0.42, pad + big * 0.62, big, "#ffffff", "center", 900);
      text("人同局", pad + big * 0.42, pad + big * 1.22, 13, "#fff6df");
    } else {
      const rankFlash = state.rankNoticeSeconds > 0
        ? (state.rankDelta > 0 ? "#3dff9a" : "#ffd166") : "#ffffff";
      text(`${R.racePosition(state)}`, pad + big * 0.42, pad + big * 0.62, big, rankFlash, "center", 900);
      text("/ 6", pad + big * 0.98, pad + big * 0.78, big * 0.42, "#fff6df", "left", 800);
      text("🏁 名次", pad + big * 0.42, pad + big * 1.22, 13, "#fff6df");
      // Nearest-rival gap pill (#28) under the rank box: who is
      // chasing you, or who you are chasing, and by how much.
      // 260 track units read as about a metre at the HUD speed scale.
      const nearest = R.rivalGaps(state).nearest;
      if (nearest && state.phase === "running") {
        const metres = Math.max(1, Math.round(nearest.gap / 260));
        const label = nearest.direction === "ahead"
          ? `前方 ${nearest.name} · ${metres}m`
          : `身后 ${nearest.name} 紧追 · ${metres}m`;
        const size = clamp(big * 0.34, 13, 19);
        ctx.font = `800 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
        const w = Math.min(W - pad * 2, ctx.measureText(label).width + 34);
        const y = pad + big * 1.42 + 22;
        hudPanel(pad - 8, y - size * 0.95, w, size * 1.9, size * 0.95);
        circle(pad + 8, y, size * 0.34, nearest.color || "#3b82c4");
        text(label, pad + 8 + size * 0.62, y, size, "#ffffff", "left", 800);
      }
    }

    text(fmt(state.elapsedMs), W / 2, pad + 42, clamp(big * 0.62, 24, 42), "#ffffff", "center", 900);
    const kmh = Math.round(state.speed / R.MAX_SPEED * 118);
    text(`${kmh}`, W - pad - big * 0.9, pad + big * 0.62, big,
      state.boostSeconds > 0 ? "#3dff9a" : "#ffffff", "center", 900);
    text("速度 km/h", W - pad - big * 0.9, pad + big * 1.22, 13, "#fff6df");

    // Falling (#26) outranks every other note: say what happened and
    // that the race continues from the safe point under guardrails.
    const nearEdge = thrill.visual !== "off" && dangerVisual.fall >= 0.15;
    const note = state.phase !== "running" ? ""
      : state.respawnNoticeSeconds > 0 ? "掉下去了！已回到安全点，护栏保护中，继续！"
      : nearEdge ? "危险边缘！再出去会掉落"
      : state.surface === "grass" ? "草地里好慢，快回赛道！"
      : state.surface === "shortcut" ? "木板桥近道！"
      : state.boostSeconds > 0 ? "加速！"
      : state.drifting && state.driftCharge >= 0.65 ? "松开漂移冲刺！" : "";
    if (note) {
      const alarming = state.respawnNoticeSeconds > 0 || nearEdge;
      // Shrink long notes to fit narrow phones instead of clipping.
      const noteSize = Math.min(
        clamp(Math.min(W, H) * (alarming ? 0.05 : 0.045), 18, alarming ? 38 : 34),
        (W - 28) / Math.max(1, note.length));
      pillText(note, W / 2, H * (state.multiplayer ? 0.25 : 0.17), noteSize,
        alarming ? "#a62b12" : state.surface === "grass" ? "#8a4b00" : "#14632f",
        alarming ? "#b91c1c" : state.surface === "grass" ? "#b97a06" : "#0f5a2e");
    }

    // Rank change notice (#28): big, brief, below the note line so
    // it never covers the road centre or the danger warnings.
    if (!state.multiplayer && state.phase === "running" && state.rankNoticeSeconds > 0) {
      const gained = state.rankDelta > 0;
      const label = gained
        ? `▲ 超越！第 ${R.racePosition(state)} 名`
        : `▼ 被超过了 · 第 ${R.racePosition(state)} 名`;
      ctx.save();
      ctx.globalAlpha = clamp(state.rankNoticeSeconds / 0.45, 0, 1);
      pillText(label, W / 2, H * 0.245,
        clamp(Math.min(W, H) * 0.05, 20, 40),
        gained ? "#14632f" : "#8a4b00", gained ? "#0f5a2e" : "#b97a06");
      ctx.restore();
    }

    if (state.drifting || state.driftCharge > 0.1) {
      const width = clamp(W * 0.28, 150, 280);
      const x = W / 2 - width / 2;
      const y = H - clamp(H * 0.16, 92, 132);
      hudPanel(x - 8, y - 24, width + 16, 42, 16);
      text(state.driftCharge >= 0.65 ? "漂移蓄力 · 满了，松开冲刺！" : "漂移蓄力",
        W / 2, y - 12, 13, "#fff6df", "center", 900);
      roundRect(x, y, width, 12, 6, "rgba(255,246,223,.4)");
      const driftFill = (width - 4) * clamp(state.driftCharge / 0.65, 0, 1);
      if (driftFill > 0) roundRect(x + 2, y + 2, Math.max(8, driftFill), 8, 4,
        state.driftCharge >= 0.65 ? "#3dff9a" : "#ffcf4d");
      for (let tick = 1; tick < 4; tick++) {
        roundRect(x + width * tick / 4 - 1, y + 1, 2, 10, 1, "rgba(12,48,32,.55)");
      }
    }

    // Sound-state indicator (#30): tension level, heartbeat rate and
    // whether audio is unlocked, so the sound is observable too.
    if (dangerAudio && state.phase === "running") {
      const audio = dangerAudio.getDebugState();
      const w = Math.min(216, W < 560 ? W - 216 : W - 24);
      const x = W / 2 - w / 2;
      const y = H - 88;
      hudPanel(x, y, w, 42, 16);
      const label = !audio.enabled ? "紧张音效 · 已关闭"
        : !audio.supported ? "紧张音效 · 浏览器不支持"
        : !audio.unlocked ? "紧张音效 · 点击后启用"
        : audio.paused ? "紧张音效 · 已暂停"
        : audio.params.effectiveLevel > 0.02
          ? `紧张音效（${Thrill.LEVEL_LABELS[thrill.audio]}）${Math.round(audio.params.effectiveLevel * 100)}% · 心跳 ${audio.params.heartbeatBpm}`
          : `紧张音效（${Thrill.LEVEL_LABELS[thrill.audio]}）0% · 安静`;
      text(label, W / 2, y + 13, W < 560 ? 11.5 : 13, "#ffffff", "center", 800);
      roundRect(x + 12, y + 27, w - 24, 7, 4, "rgba(255,246,223,.4)");
      if (audio.params.effectiveLevel > 0.01) {
        roundRect(x + 12, y + 27,
          (w - 24) * clamp(audio.params.effectiveLevel, 0, 1), 7, 4,
          audio.params.effectiveLevel > 0.65 ? "#ff5d47"
            : audio.params.effectiveLevel > 0.3 ? "#ffd166" : "#3dff9a");
      }
    }

    if (state.phase === "countdown") {
      const n = Math.ceil(state.countdown - 0.6);
      hudPanel(W / 2 - 96, H * 0.2 - 32, 192, 64, 32);
      for (let i = 0; i < 3; i++) {
        const lit = i < 3 - n + 1;
        circle(W / 2 + (i - 1) * 54, H * 0.2, 21, lit ? "#e6392f" : "rgba(255,246,223,.28)");
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#fff6df";
        ctx.beginPath();
        ctx.arc(W / 2 + (i - 1) * 54, H * 0.2, 21, 0, Math.PI * 2);
        ctx.stroke();
        if (lit) circle(W / 2 + (i - 1) * 54 - 7, H * 0.2 - 7, 6, "rgba(255,255,255,.75)");
      }
      const frac = 1 - ((state.countdown - 0.6) % 1);
      const scale = 1 + Math.max(0, 0.35 - frac) * 1.4;
      const countSize = clamp(Math.min(W, H) * 0.24, 80, 190) * scale;
      circle(W / 2, H * 0.38, countSize * 0.44, n > 0 ? "rgba(255,246,223,.95)" : "rgba(47,191,99,.96)");
      ctx.lineWidth = 5;
      ctx.strokeStyle = n > 0 ? "#5b3a1e" : "#0f5a2e";
      ctx.beginPath();
      ctx.arc(W / 2, H * 0.38, countSize * 0.44, 0, Math.PI * 2);
      ctx.stroke();
      text(n > 0 ? String(n) : "GO!", W / 2, H * 0.38 + 2,
        countSize * (n > 0 ? 0.72 : 0.46),
        n > 0 ? "#b02a12" : "#0d2f16", "center", 900);
    }
  }

  /* ---------------- overlays ---------------- */
  let shownPhase = "";
  function syncOverlay() {
    if (state.phase === shownPhase) return;
    shownPhase = state.phase;
    // Finished or back in the lobby: tension audio stops at once.
    if (dangerAudio && (state.phase === "ready" || state.phase === "finished")) {
      dangerAudio.stop();
    }
    const hint = document.getElementById("hint");
    hint.style.display = state.phase === "running" ? "" : "none";
    hint.textContent = state.multiplayer
      ? "← / → 或 A / D 转向 · 空格漂移/刹车"
      : "← / → 或 A / D 转向 · 空格漂移/刹车 · R 重新开始 · Q 画质";
    if (state.phase === "ready" && state.multiplayer) {
      overlay.hidden = true;
      statusEl.textContent = "在房间大厅等待开始";
    } else if (state.phase === "ready") {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">🐌 花园大奖赛 · 真 3D 赛道 · 6 只蜗牛</p>
        <h1>极速蜗牛</h1>
        <p class="lead">自动前进，先到终点者赢。靠走线、漂移、绿色加速箭头和木板桥近道取胜——冲进草地会慢得像真蜗牛。</p>
        <div class="keys">
          <span><b>← →</b> 或 <b>A D</b> 转向</span>
          <span><b>空格</b> 漂移/刹车</span>
          <span>手机按屏幕左/右，另有漂移按钮</span>
        </div>
        <p class="tip">弯道里按住漂移蓄力，松开就冲刺；发卡弯右侧有木板桥。桥边和悬崖弯道掉下去会回到最近的安全点继续，只损失一点时间。五只对手会全程紧追：失误会被超过，好走线、加速和近道能反超，左上角会报最近对手的差距。快掉下去或对手逼近时会有心跳和风声提醒，危险过去就安静下来。</p>`;
      startButton.hidden = false;
      restartButton.hidden = true;
      statusEl.textContent = "准备好后开始比赛";
    } else if (state.phase === "finished" && state.multiplayer) {
      overlay.hidden = true;
      statusEl.textContent = "正式名次以服务器结算为准";
    } else if (state.phase === "finished") {
      overlay.hidden = false;
      const place = state.finishPosition || R.racePosition(state);
      const medal = ["冠军！花园里最快的蜗牛", "第二名，就差一个弯", "第三名，站上花盆领奖台"][place - 1]
        || `第 ${place} 名完赛`;
      overlayCard.innerHTML = `
        <p class="kicker">🏁 到达终点</p>
        <h1 class="result">${medal}</h1>
        <p class="big-time">${fmt(state.elapsedMs)} 秒</p>
        <div class="keys">
          <span>➤ 绿色加速箭头 <b>${state.boostsHit.length} / 4</b></span>
          <span>🌉 木板桥近道 <b>${state.shortcutUsed ? "走过了" : "没走"}</b></span>
        </div>`;
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `到达终点，用时 ${fmt(state.elapsedMs)} 秒`;
    } else {
      overlay.hidden = true;
      statusEl.textContent = state.phase === "countdown" ? "倒计时" : "比赛中";
    }
  }

  /* ---------------- loop and input ---------------- */
  let last = null, accumulator = 0, lastFalls = 0;
  function render(dt = 0) {
    dangerVisual = dangerTracker.update(state, R, dt, {
      reducedMotion: params.has("reduced")
        || Thrill.visualParamsFor(thrill).reducedMotion,
      lowQuality: qualityMode === "low",
    });
    if (dangerAudio) dangerAudio.update(state, dt);
    if (renderer3d && !rendererFailed) renderer3d.render(state, clock, dt, dangerVisual);
    drawHud();
    syncOverlay();
  }
  function frame(now) {
    const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
    last = now;
    clock += dt;
    accumulator += dt;
    const step = 1 / 120;
    while (accumulator >= step) {
      state = R.stepRace(state, input(), step);
      accumulator -= step;
    }
    if ((state.falls || 0) !== lastFalls) {
      lastFalls = state.falls || 0;
      if (lastFalls) statusEl.textContent = "掉下去了，已回到安全点继续比赛";
    }
    render(dt);
    requestAnimationFrame(frame);
  }

  function begin() { active.clear(); shownPhase = ""; dangerTracker.reset(); }
  // AudioContext may only start from a user gesture: any tap/click
  // or key press unlocks it, gains stay at zero until danger.
  if (dangerAudio) {
    window.addEventListener("pointerdown", () => dangerAudio.unlock(), { passive: true });
    window.addEventListener("keydown", () => dangerAudio.unlock());
    document.addEventListener("visibilitychange", () =>
      dangerAudio.setPaused(document.hidden));
    window.addEventListener("pagehide", () => dangerAudio.stop());
  }
  /* ---------------- thrill settings (#31) ---------------- */
  const thrillButton = document.getElementById("thrill-button");
  const thrillPanel = document.getElementById("thrill-panel");
  const thrillSummary = document.getElementById("thrill-summary");
  function syncThrillUi() {
    document.querySelectorAll("[data-thrill-visual]").forEach((button) =>
      button.setAttribute("aria-pressed",
        String(button.dataset.thrillVisual === thrill.visual)));
    document.querySelectorAll("[data-thrill-audio]").forEach((button) =>
      button.setAttribute("aria-pressed",
        String(button.dataset.thrillAudio === thrill.audio)));
    thrillSummary.textContent =
      `现在：画面${Thrill.LEVEL_LABELS[thrill.visual]} · 声音${Thrill.LEVEL_LABELS[thrill.audio]}`
      + "，选择保存在这台设备上，刷新还在。";
  }
  // Apply one choice to both feedback sides at once.  Switching
  // visuals off clears the shown feedback immediately (strict 0,
  // no fade-out tail); audio off stops to exact silence inside
  // setSettings.  Switching back up restores from the live danger.
  function applyThrill(next, save = true) {
    thrill = Thrill.resolveThrillSettings({ ...thrill, ...(next || {}) });
    if (save) Thrill.saveSettings(thrill);
    dangerTracker.setTuning({
      intensity: Thrill.visualParamsFor(thrill).intensity,
    });
    if (thrill.visual === "off") dangerTracker.reset();
    if (dangerAudio) dangerAudio.setSettings(Thrill.audioParamsFor(thrill));
    syncThrillUi();
    render(0);
    return { ...thrill };
  }
  thrillButton.addEventListener("click", () => {
    thrillPanel.hidden = !thrillPanel.hidden;
    thrillButton.blur();
  });
  document.getElementById("thrill-close").addEventListener("click", (event) => {
    thrillPanel.hidden = true;
    event.currentTarget.blur();
  });
  document.querySelectorAll("[data-thrill-visual]").forEach((button) =>
    button.addEventListener("click", () => {
      applyThrill({ visual: button.dataset.thrillVisual });
      button.blur();
    }));
  document.querySelectorAll("[data-thrill-audio]").forEach((button) =>
    button.addEventListener("click", () => {
      applyThrill({ audio: button.dataset.thrillAudio });
      button.blur();
    }));
  syncThrillUi();

  startButton.addEventListener("click", () => { begin(); state = R.startRace(state); });
  restartButton.addEventListener("click", () => { begin(); state = R.startRace(R.restartRace()); });

  const keys = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right",
    d: "right", D: "right", " ": "drift" };
  window.addEventListener("keydown", (event) => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(event.target.tagName)) return;
    if (!state.multiplayer && (event.key === "Enter" || event.key === " ") && state.phase === "ready") {
      event.preventDefault(); begin(); state = R.startRace(state); return;
    }
    if (!state.multiplayer && (event.key === "r" || event.key === "R")) {
      begin(); state = R.startRace(R.restartRace()); return;
    }
    if (event.key === "q" || event.key === "Q") {
      const next = qualityModes[(qualityModes.indexOf(qualityMode) + 1) % qualityModes.length];
      hideQualityPrompt();
      setQuality(next, { save: true });
      return;
    }
    const control = keys[event.key];
    if (!control) return;
    event.preventDefault();
    active.add(`key:${control}`);
  });
  window.addEventListener("keyup", (event) => {
    const control = keys[event.key];
    if (control) active.delete(`key:${control}`);
  });
  window.addEventListener("blur", () => active.clear());

  document.querySelectorAll("[data-control]").forEach((button) => {
    const token = `button:${button.dataset.control}`;
    const release = () => { active.delete(token); button.classList.remove("down"); };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture?.(event.pointerId);
      active.add(token);
      button.classList.add("down");
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((name) =>
      button.addEventListener(name, release));
    button.addEventListener("contextmenu", (event) => event.preventDefault());
  });

  const screenPointers = new Map();
  hud.addEventListener("pointerdown", (event) => {
    if (state.phase !== "running" && state.phase !== "countdown") return;
    const token = `screen${event.pointerId}:${event.clientX < W / 2 ? "left" : "right"}`;
    screenPointers.set(event.pointerId, token);
    active.add(token);
  });
  const releaseScreen = (event) => {
    const token = screenPointers.get(event.pointerId);
    if (token) { active.delete(token); screenPointers.delete(event.pointerId); }
  };
  ["pointerup", "pointercancel"].forEach((name) => hud.addEventListener(name, releaseScreen));

  if (params.has("demo")) {
    state = { ...R.createRace(), phase: params.get("phase") || "running",
      position: Number(params.get("z") || 30000), playerX: Number(params.get("x") || 0),
      speed: Number(params.get("speed") || 8000), elapsedMs: Number(params.get("ms") || 18420),
      steer: Number(params.get("steer") || 0), drifting: params.has("drift"),
      driftCharge: params.has("drift") ? 0.8 : 0,
      boostSeconds: params.has("boost") ? 1.5 : 0,
      falls: params.has("notice") ? 1 : 0,
      respawnNoticeSeconds: params.has("notice") ? 2 : 0,
      guardZoneId: params.has("notice") ? "bridge" : null,
      countdown: Number(params.get("countdown") || 2.4) };
    state.surface = R.surfaceAt(state.position, state.playerX);
    // ?demo&pack puts the rivals in a tight chasing pack around the
    // player; ?rankup / ?rankdown show the rank-change notice.
    const offsets = params.has("lead")
      ? [-9800, -7600, -5600, -3800, -1500]
      : params.has("pack")
        ? [1100, 2400, -1300, -2900, 4300]
        : [2600, 6200, 11000, -4000, 17000];
    // Leading demo: nearest chaser tucked to the side so it stays
    // in frame behind the player instead of hiding the player.
    const lanes = params.has("lead")
      ? [-0.5, 0.45, -0.2, 0.6, -0.72]
      : [-0.5, 0.45, -0.2, 0.6, 0.1];
    state.rivals = state.rivals.map((rival, i) => ({ ...rival,
      position: state.position + offsets[i],
      x: lanes[i], speed: 7600 }));
    state.rank = R.racePosition(state);
    if (params.has("rankup") || params.has("rankdown")) {
      state.rankDelta = params.has("rankup") ? 1 : -1;
      state.rankNoticeSeconds = 1.6;
    }
    clock = 4.2;
  }

  window.TurboGame = {
    get state() { return state; },
    set state(value) { state = value; shownPhase = ""; },
    begin,
    get rendererReady() { return Boolean(renderer3d && !rendererFailed); },
    get rendererFailed() { return rendererFailed; },
    rendererStats: () => renderer3d ? renderer3d.stats() : null,
    setQuality,
    get qualityMode() { return qualityMode; },
    get qualityChoice() { return qualityChoice; },
    qualityPromptVisible: () => Boolean(qualityPromptEl && !qualityPromptEl.hidden),
    showQualityPrompt,
    danger: () => dangerVisual,
    setDangerTuning: (next) => dangerTracker.setTuning(next),
    thrillSettings: () => ({ ...thrill }),
    setThrillSettings: (next) => applyThrill(next),
    // Read-only audio debug state + the #31 settings hook.
    dangerAudio: () => dangerAudio ? dangerAudio.getDebugState() : null,
    setDangerAudioSettings: (settings) =>
      dangerAudio ? dangerAudio.setSettings(settings) : null,
    refreshDangerAudio: () => {
      if (!dangerAudio) return null;
      const debug = dangerAudio.update(state, 0.25, performance.now(), { force: true });
      render(0);
      return debug;
    },
  };

  loadRenderer().then(() => render(0));
  if (!params.has("still")) requestAnimationFrame(frame);
  else render(0);
})();
