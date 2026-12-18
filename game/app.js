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
  const nextLevelButton = document.getElementById("next-level-button");
  const levelButtons = [1, 2, 3, 4, 5].map((id) =>
    document.getElementById(`level${id}-button`));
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
  // Linked split-gate validation scene (#52): ?gates enables the two
  // configured gate groups on the opening straights.  Without it the
  // formal track is unchanged; multiplayer never enables gates.
  const gatesEnabled = params.has("gates");
  // Periodic lifting-bridge validation scene (#53): ?bridge enables
  // the two configured bridges (default 8s cycle + a slower 10s
  // one) on the opening straights.  Without it the formal track is
  // unchanged; multiplayer never enables bridges (race.js forces
  // them off in a room even if asked).
  const bridgeEnabled = params.has("bridge");
  const raceOptions = () => ({
    linkedSwitches: gatesEnabled, periodicBridges: bridgeEnabled,
  });
  // Five-level campaign (#58): levels 1-2 are configuration in
  // levels.js (#54, own track geometry), levels 3-5 are
  // self-contained modules on formal-track sections (#55-#57).
  // campaign.js owns the 1->2->3->4->5 order, unlock progress and
  // the finish destination; each level keeps its independent
  // ?level=N entry.  Single-player only: a room replaces the
  // state with a multiplayer race on the formal track as before.
  const Levels = window.TurboLevels;
  const Level3 = window.TurboLevel3;
  const level3Enabled = Boolean(Level3)
    && (params.get("level") === "3" || params.has("level3"));
  const Level4 = window.TurboLevel4;
  const level4Enabled = Boolean(Level4)
    && (params.get("level") === "4" || params.has("level4"));
  const Level5 = window.TurboLevel5;
  const level5Enabled = Boolean(Level5)
    && (params.get("level") === "5" || params.has("level5"));
  const Campaign = window.TurboCampaign || null;
  let levelProgress = Campaign
    ? Campaign.loadProgress(Levels ? Levels.loadProgress() : null)
    : { completed: [], unlocked: 1 };
  const level12Param = Levels && !gatesEnabled && !bridgeEnabled
    ? Levels.levelById(params.get("level")) : null;
  const requestedLevel = level5Enabled ? 5
    : level4Enabled ? 4
    : level3Enabled ? 3
    : level12Param ? level12Param.id : null;
  function currentLevelNumber() {
    if (state.level) return state.level.id;
    if (state.level3) return 3;
    if (state.level4) return 4;
    if (state.level5) return 5;
    return null;
  }
  function createLevelState(id) {
    if (id === 3 && Level3) return Level3.createLevel3Race(R);
    if (id === 4 && Level4) return Level4.createLevel4Race(R);
    if (id === 5 && Level5) return Level5.createLevel5Race(R);
    return R.createRace({ level: id });
  }
  const createInitialState = () => (requestedLevel
    ? createLevelState(requestedLevel) : R.createRace(raceOptions()));
  const restartCurrentState = () => {
    const id = currentLevelNumber();
    return id ? createLevelState(id) : R.restartRace(raceOptions());
  };
  let state = createInitialState();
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

  /* The renderer draws one track; a level race carries its own,
   * so it gets a facade with that track's geometry, one scenery
   * theme and the level's gate configs (no periodic bridges).
   * The formal track facade is the race module itself. */
  function raceFacadeForState() {
    if (!state.level) return R;
    const track = state.track;
    const zone = window.TurboTrack3D.SCENERY_ZONES
      .find((item) => item.id === state.level.scene);
    const level = Levels.levelById(state.level.id);
    return {
      ...R,
      SEGMENTS: track.segments,
      TRACK: track,
      TRACK_LENGTH: track.segments.length * R.SEGMENT_LENGTH,
      FINISH_Z: track.finishZ,
      SAFE_POINTS: track.safePoints,
      DANGER_ZONES: track.dangerZones,
      NARROW_ZONES: track.narrowZones,
      SCENERY_ZONES: [{ ...zone, start: 0, end: track.segments.length }],
      GATE_CONFIGS: level ? level.gates : [],
      BRIDGE_CONFIGS: [],
    };
  }
  let rendererModule = null;
  let rendererTrackKey = null;
  function createRendererForState() {
    if (renderer3d && renderer3d.dispose) renderer3d.dispose();
    renderer3d = rendererModule.createRenderer({
      canvas,
      race: raceFacadeForState(),
      track3d: window.TurboTrack3D,
      qualityMode,
      gateConfigs: state.level5 ? Level5.GATES
        : state.level4 ? Level4.GATES
        : state.level3 ? Level3.GATES : [],
      bridgeConfigs: state.level5 ? Level5.BRIDGES
        : state.level4 ? Level4.BRIDGES : [],
      onQualityPrompt: showQualityPrompt,
      onContextLost: showWebglFallback,
      onContextRestored: () => {
        rendererFailed = false;
        document.body.classList.remove("webgl-unavailable");
        if (fallbackEl) fallbackEl.hidden = true;
        render(0);
      },
    });
    rendererTrackKey = currentLevelNumber()
      ? `level-${currentLevelNumber()}` : "formal";
    rendererFailed = false;
    renderer3d.resize(W, H);
  }
  /* Switching between the formal track and a level (menu, next
   * level, leaving a room) rebuilds the track meshes for the
   * state actually being raced; snail models are recreated by
   * the renderer's own entry point, styling untouched. */
  function ensureRendererForState() {
    if (!rendererModule || params.get("webgl") === "off") return;
    const key = currentLevelNumber()
      ? `level-${currentLevelNumber()}` : "formal";
    if (key !== rendererTrackKey) {
      rendererTrackKey = key;
      createRendererForState();
    }
  }

  async function loadRenderer() {
    if (params.get("webgl") === "off") {
      showWebglFallback();
      return;
    }
    try {
      rendererModule = await import("./renderer3d.js");
      createRendererForState();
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
    const levelState = state.level5 || state.level4 || state.level3;
    const progressStart = levelState ? levelState.startZ : R.startZOf(state);
    const progressFinish = levelState ? levelState.finishZ : R.finishZOf(state);
    const progress = clamp(
      (state.position - progressStart) / (progressFinish - progressStart), 0, 1);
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
      const rx = railX + railW * clamp((rival.position - progressStart) / (progressFinish - progressStart), 0, 1);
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
    if (state.level) {
      const label = `${state.level.name} · 压力 ${state.level.pressure}/5`;
      const size = clamp(big * 0.32, 12, 17);
      ctx.font = `800 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const w = ctx.measureText(label).width + 30;
      const pillY = pad + 24 + big * 0.78;
      hudPanel(W / 2 - w / 2, pillY, w, size * 1.7, size * 0.85);
      text(label, W / 2, pillY + size * 0.85, size, "#fff6df", "center", 800);
    }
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
    const gateNotice = state.linkedSwitches && state.linkedSwitches.noticeSeconds > 0
      ? state.linkedSwitches.notice : "";
    const bridgeNotice = state.periodicBridges
      && state.periodicBridges.noticeSeconds > 0
      ? state.periodicBridges.notice : "";
    const checkpointNotice = state.level5
      && state.level5.checkpointNoticeSeconds > 0
      ? `${Level5.SECTIONS[state.level5.section - 1].name}存档点已过 · 失败从本段继续`
      : "";
    const level4Notice = state.level4 && state.level4.noticeSeconds > 0
      ? state.level4.notice : "";
    const inTeachingZone = state.level && state.level.formalStartSegment
      && Math.floor(state.position / R.SEGMENT_LENGTH)
        < state.level.formalStartSegment;
    // Approach hints (#58 playtest tuning): the simulated
    // playtesters' failures clustered where a new rule first
    // appears (level 2 gates, level 4 teaching bridge), so the
    // rule is restated at the moment of approach, not only in
    // the overlay text and state pills.  Hints only -- no new
    // element, no physics change.
    const segmentNow = Math.floor(state.position / R.SEGMENT_LENGTH);
    const gateAhead = state.linkedSwitches
      ? state.linkedSwitches.groups.find((group) =>
        segmentNow >= group.gateSegment - 30
        && segmentNow < group.gateSegment)
      : null;
    const gateApproach = gateAhead
      ? `前方${gateAhead.label}联动门：压触发板翻转一开一关，看绿箭头走开着的门`
      : "";
    const bridgeAhead = state.periodicBridges
      ? state.periodicBridges.bridges.find((bridge) =>
        segmentNow >= bridge.bridgeSegment - 30
        && segmentNow < bridge.bridgeSegment
        && (bridge.phase === "low" || bridge.phase === "warning"))
      : null;
    const bridgeApproach = bridgeAhead
      ? (bridgeAhead.phase === "low"
        ? "前方升降桥红灯低位：桥头刹车等升起，或慢速带通过"
        : "前方升降桥黄灯预警：即将降下，抢行或桥头刹车等")
      : "";
    const note = state.phase !== "running" ? ""
      : level4Notice ? level4Notice
      : state.respawnNoticeSeconds > 0 ? "掉下去了！已回到安全点，护栏保护中，继续！"
      : checkpointNotice ? checkpointNotice
      : state.retryNoticeSeconds > 0 ? "已回到安全点，就近重试，继续！"
      : bridgeApproach ? bridgeApproach
      : gateApproach ? gateApproach
      : bridgeNotice ? bridgeNotice
      : gateNotice ? gateNotice
      : inTeachingZone ? "教学区：压过触发板，看清一开一关，再走开着的门"
      : state.surface === "bridge-low" ? "桥下慢速带：慢速通过，或桥头刹车等桥升起"
      : state.surface === "bridge-rising" ? "升降桥上升中，出口坡度减速"
      : state.surface === "bridge-warning" ? "升降桥预警：即将降下"
      : state.surface === "gate-closed" ? "这扇门关着，软护栏把你导向开启一侧"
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
      pillText(note, W / 2,
        H * (state.multiplayer ? 0.25 : state.level ? 0.215 : 0.17), noteSize,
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
      pillText(label, W / 2, H * (state.level ? 0.275 : 0.245),
        clamp(Math.min(W, H) * 0.05, 20, 40),
        gained ? "#14632f" : "#8a4b00", gained ? "#0f5a2e" : "#b97a06");
      ctx.restore();
    }

    // Level-4 objective pill (#56): teaching first, then the two
    // formal stages in order, so the goal is always readable.
    if (state.level4 && state.phase === "running") {
      const label = Level4.objectiveLabel(state);
      const size = Math.min(clamp(big * 0.34, 13, 19),
        (W - 60) / Math.max(1, label.length));
      ctx.font = `800 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const w = Math.min(W - 24, ctx.measureText(label).width + 36);
      const y = Math.max(pad + big * 1.42 + 58, H * 0.17 + 42);
      roundRect(W / 2 - w / 2, y - size * 0.9, w, size * 1.8, size * 0.9,
        "rgba(8,30,20,.55)");
      text(label, W / 2, y, size, "#ffffff", "center", 800);
    }

    // Linked-gate state pill (#52 validation): both groups' open
    // side stays readable, matching the doors and the switch notice.
    const gateGroups = state.linkedSwitches
      ? state.linkedSwitches.groups.filter((group) => !state.level5
        || group.section === Level5.SECTIONS[state.level5.section - 1].id)
      : [];
    if (gateGroups.length && state.phase === "running") {
      const label = gateGroups.map((group) =>
        `${group.label} ${group.openSide === "left" ? "左开右关" : "右开左关"}`).join(" · ");
      const size = clamp(big * 0.34, 13, 19);
      ctx.font = `800 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const w = Math.min(W - 24, ctx.measureText(label).width + 36);
      const y = H - clamp(H * 0.16, 92, 132) - 34;
      roundRect(W / 2 - w / 2, y - size * 0.9, w, size * 1.8, size * 0.9,
        "rgba(8,30,20,.55)");
      text(label, W / 2, y, size, "#ffffff", "center", 800);
    }

    // Periodic-bridge state pill (#53 validation): the nearest
    // bridge's phase, signal colour and seconds to the next change
    // stay readable, matching the bridge-head signal lights, so the
    // rhythm can be watched and predicted from the approach.
    if (state.periodicBridges && state.phase === "running" && R.PeriodicBridge) {
      const bridge = state.level5
        ? state.periodicBridges.bridges.find((item) =>
          item.section === Level5.SECTIONS[state.level5.section - 1].id)
        : R.PeriodicBridge.nearestBridge(
          state.periodicBridges, state.position);
      if (bridge) {
        const signal = R.PeriodicBridge.PHASE_SIGNALS[bridge.phase];
        const label = R.PeriodicBridge.bridgeStateLabel(bridge)
          + (W < 560 ? ""
            : bridge.phase === "warning" ? " · 即将降下"
            : bridge.phase === "low" ? " · 慢速带/等待"
            : bridge.phase === "rising" ? " · 快线恢复中" : " · 快线可通行");
        const size = clamp(big * 0.34, 13, 19);
        ctx.font = `800 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
        const w = Math.min(W - 24, ctx.measureText(label).width + 52);
        const y = H - clamp(H * 0.16, 92, 132)
          - (gateGroups.length ? 74 : 34) - (W < 560 ? 58 : 0);
        roundRect(W / 2 - w / 2, y - size * 0.9, w, size * 1.8, size * 0.9,
          "rgba(8,30,20,.55)");
        circle(W / 2 - w / 2 + 18, y, size * 0.42,
          signal === "green" ? "#2fa36b"
            : signal === "red" ? "#e6392f" : "#ffd166");
        text(label, W / 2 + 12, y, size, "#ffffff", "center", 800);
      }
    }

    // Level-5 section pill (#57): which of the three sections the
    // driver is in and its combination focus, above the gate pill.
    if (state.level5 && state.phase === "running") {
      const section = Level5.SECTIONS[state.level5.section - 1];
      const size = clamp(big * 0.34, 13, 19);
      ctx.font = `800 ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const fullLabel = `第5关 ${section.name} · ${section.focus}`;
      const label = ctx.measureText(fullLabel).width + 36 <= W - 24
        ? fullLabel : `第5关 ${section.name}`;
      const w = Math.min(W - 24, ctx.measureText(label).width + 36);
      const pillsBelow = (gateGroups.length ? 1 : 0)
        + (state.periodicBridges && state.periodicBridges.bridges.some(
          (item) => item.section
            === Level5.SECTIONS[state.level5.section - 1].id) ? 1 : 0);
      const y = H - clamp(H * 0.16, 92, 132)
        - (34 + pillsBelow * 37) - (W < 560 ? 58 : 0);
      roundRect(W / 2 - w / 2, y - size * 0.9, w, size * 1.8, size * 0.9,
        "rgba(8,30,20,.55)");
      text(label, W / 2, y, size, "#ffd166", "center", 800);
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
  function syncLevelButtons() {
    levelButtons.forEach((button, index) => {
      if (!button || !Campaign) return;
      const level = Campaign.LEVELS[index];
      const unlocked = Campaign.isUnlocked(levelProgress, level.id);
      const done = levelProgress.completed.includes(level.id);
      button.disabled = !unlocked;
      button.textContent = unlocked
        ? `${level.name}${done ? " · 已通关" : ""}`
        : `${level.name} · 先通关第${level.id - 1}关解锁`;
    });
  }
  /* Campaign entry (#58): only an unlocked level can be started
   * from the menu / next-level button, so the order 1->5 cannot
   * be skipped there.  The independent ?level=N entry stays as a
   * demo/replay path; finishing through it records the level but
   * campaign.js keeps `unlocked` at the first gap. */
  function startLevel(id) {
    if (!Campaign || !Campaign.isUnlocked(levelProgress, id)) return false;
    begin();
    state = R.startRace(createLevelState(id));
    shownPhase = "";
    statusEl.textContent = `${Campaign.levelById(id).name}，倒计时`;
    return true;
  }
  /* Record a finish once per shown overlay and point the
   * next-level button at the campaign destination: the next
   * level, or back to the menu summary after level 5. */
  function recordLevelFinish(id) {
    if (!Campaign || !id) return null;
    levelProgress = Campaign.saveProgress(
      Campaign.completeLevel(levelProgress, id));
    if (Levels && id <= 2) {
      Levels.saveProgress(Levels.completeLevel(
        Levels.loadProgress(), id));
    }
    syncLevelButtons();
    const next = Campaign.nextAfter(id);
    nextLevelButton.hidden = !next;
    if (next) nextLevelButton.textContent = next.label;
    restartButton.textContent = "重玩本关";
    return next;
  }
  /* Formal-track finish (single or multiplayer) also unlocks
   * level 2: the formal course is longer and harder than level 1,
   * so finishing it must never leave level 2 locked (2026-12-18
   * user report: finished, still could not enter level 2). */
  function recordFormalFinish() {
    if (!Campaign) return null;
    if (!levelProgress.completed.includes(1)) {
      levelProgress = Campaign.saveProgress(
        Campaign.completeLevel(levelProgress, 1));
      if (Levels) {
        Levels.saveProgress(Levels.completeLevel(
          Levels.loadProgress(), 1));
      }
    }
    syncLevelButtons();
    const next = Campaign.nextAfter(1);
    nextLevelButton.hidden = !next;
    if (next) nextLevelButton.textContent = next.label;
    return next;
  }

  function syncOverlay() {
    const shownKey = `${state.phase}:${currentLevelNumber() || 0}`
      + `:${state.multiplayer ? "room" : "solo"}`;
    if (shownKey === shownPhase) return;
    shownPhase = shownKey;
    // Finished or back in the lobby: tension audio stops at once.
    if (dangerAudio && (state.phase === "ready" || state.phase === "finished")) {
      dangerAudio.stop();
    }
    // Level 3 is single-player: the room panel would only cover
    // the level card, so hide it while a level state is shown.
    const roomPanel = document.getElementById("multiplayer-panel");
    if (roomPanel) roomPanel.style.display = currentLevelNumber() ? "none" : "";
    // Level entry belongs to the menu only.  Showing locked level
    // buttons on a formal-track finish made players think that
    // race should have unlocked level 2; a level finish instead
    // leads onward through the next-level button.
    const showLevelEntry = state.phase === "ready";
    for (const el of document.querySelectorAll(".level-actions, .level-guide")) {
      el.style.display = showLevelEntry ? "" : "none";
    }
    const hint = document.getElementById("hint");
    hint.style.display = state.phase === "running" ? "" : "none";
    hint.textContent = state.multiplayer
      ? "← / → 或 A / D 转向 · 空格漂移/刹车"
      : state.level5
        ? "第5关三段综合：分流选路 → 升降桥时机 → 连续冲刺 · 段间有存档点 · R 重开本关"
        : state.level4
          ? "第4关：看信号灯节奏过升降桥，中段存档补给 · R 重开本关"
          : state.level3
            ? "第3关：岔口靠转向选路，右木板桥快、左主路稳 · R 重开本关"
            : state.level
              ? "← / → 或 A / D 转向 · 空格漂移/刹车 · R 就近重试（回安全点） · Q 画质"
              : "← / → 或 A / D 转向 · 空格漂移/刹车 · R 重新开始 · Q 画质";
    syncLevelButtons();
    if (state.phase === "ready" && state.multiplayer) {
      overlay.hidden = true;
      statusEl.textContent = "在房间大厅等待开始";
    } else if (state.phase === "ready" && state.level5) {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">三段综合 · 无新元素 · 压力 5/5</p>
        <h1>第5关 · 三段综合</h1>
        <p class="lead">完整隧道赛道约 59 秒，三段一次跑完，只组合已经学过的元素。</p>
        <div class="keys">
          <span><b>段一 分流选路</b> 分流门走开边吃加速，岔口右转木板桥、左转主路</span>
          <span><b>段二 升降桥时机</b> 绿灯快线、黄灯预警、红灯慢速带或桥头刹车等</span>
          <span><b>段三 连续冲刺</b> 崖门走开边，终局升降桥后吃加速带漂移冲线</span>
        </div>
        <p class="tip">段间有存档点，失败从当前段继续；结尾段无新教学，一次连续挑战。五只对手最强紧追。</p>`;
      startButton.textContent = "开始第5关";
      startButton.hidden = false;
      nextLevelButton.hidden = true;
      restartButton.hidden = true;
      statusEl.textContent = "第5关准备好后开始";
    } else if (state.phase === "ready" && state.level4) {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">沙漠坡地 · 多层坡地 · 压力 4/5</p>
        <h1>第4关 · 周期变化</h1>
        <p class="lead">完整沙漠赛道约 59 秒。新规则只有周期升降桥：桥面按固定周期升起、降下。先在长绿灯教学桥看懂节奏——绿灯高位可通行、黄灯闪烁预警即将降下、红灯低位只剩桥下慢速带——再过正式桥与快周期桥。</p>
        <div class="keys">
          <span><b>前段教学</b> 看桥头信号灯和 HUD 倒计时过教学升降桥</span>
          <span><b>中段存档补给</b> 过存档点得加速补给，失败从中段继续</span>
          <span><b>正式目标 1/2</b> 正式升降桥：抢高位、桥头刹车等桥升起，或慢速带通过</span>
          <span><b>正式目标 2/2</b> 沙门：压板后走开着的一边吃加速，再过快周期升降桥</span>
        </div>
        <p class="tip">桥低位时直冲会落到桥下慢速带，不会掉落；冲出沙坡边缘会回到最近的存档点继续。五只对手强速紧追。</p>`;
      startButton.textContent = "开始第4关";
      startButton.hidden = false;
      nextLevelButton.hidden = true;
      restartButton.hidden = true;
      statusEl.textContent = "第4关准备好后开始";
    } else if (state.phase === "ready" && state.level3) {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">海岸桥梁 · 多岔路 · 压力 3/5</p>
        <h1>第3关 · 岔路选择</h1>
        <p class="lead">完整海岸赛道约 52 秒。岔口靠转向选路：右转上木板桥近道快但会掉落，左转走主路发卡弯稳一点、能漂移蓄力。</p>
        <div class="keys">
          <span><b>岔口右转</b> 木板桥近道（快，掉落回安全点）</span>
          <span><b>岔口左转</b> 主路发卡弯（稳，漂移蓄力）</span>
          <span>后面的联动门走开着的一边吃加速，悬崖弯与窄路前有安全点</span>
        </div>
        <p class="tip">关着的门是软护栏，只会减速并把你导向开启一侧，不会卡死；掉下去回最近安全点继续。快线冒掉落风险，稳线慢一点，由你决定。五只对手中速紧追。</p>`;
      startButton.textContent = "开始第3关";
      startButton.hidden = false;
      nextLevelButton.hidden = true;
      restartButton.hidden = true;
      statusEl.textContent = "第3关准备好后开始";
    } else if (state.phase === "ready" && state.level) {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">${state.level.sceneLabel} · 压力 ${state.level.pressure}/5</p>
        <h1>${state.level.name}</h1>
        <p class="lead">${state.level.intro}</p>
        <div class="keys">
          <span><b>← →</b> 或 <b>A D</b> 转向</span>
          <span><b>空格</b> 漂移/刹车</span>
          <span><b>R</b> 就近重试（回安全点）</span>
        </div>`;
      startButton.textContent = `开始${state.level.name.split(" · ")[0]}`;
      startButton.hidden = false;
      nextLevelButton.hidden = true;
      restartButton.hidden = true;
      statusEl.textContent = `${state.level.name}，准备好后开始`;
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
        <p class="tip">弯道里按住漂移蓄力，松开就冲刺；发卡弯右侧有木板桥。桥边和悬崖弯道掉下去会回到最近的安全点继续，只损失一点时间。五只对手会全程紧追：失误会被超过，好走线、加速和近道能反超，左上角会报最近对手的差距。快掉下去或对手逼近时会有心跳和风声提醒，危险过去就安静下来。</p>
        <p class="tip">五关按顺序解锁：通关一关开启下一关；也可独立进入 <a href="?level=3">第3关 · 岔路选择</a> · <a href="?level=4">第4关 · 周期变化</a> · <a href="?level=5">第5关 · 三段综合</a></p>`;
      startButton.textContent = "单机正式赛道（完赛解锁第2关）";
      startButton.hidden = false;
      nextLevelButton.hidden = true;
      restartButton.hidden = true;
      statusEl.textContent = "准备好后开始比赛";
    } else if (state.phase === "finished" && state.multiplayer) {
      recordFormalFinish();
      overlay.hidden = true;
      statusEl.textContent = "正式名次以服务器结算为准";
    } else if (state.phase === "finished" && state.level5) {
      overlay.hidden = false;
      recordLevelFinish(5);
      const summary = Level5.level5Summary(state);
      const place = summary.place || R.racePosition(state);
      const sectionTime = (n) => (summary.sectionTimesMs[n] === null
        || summary.sectionTimesMs[n] === undefined
        ? "—" : `${fmt(summary.sectionTimesMs[n])} 秒`);
      overlayCard.innerHTML = `
        <p class="kicker">第5关 · 三段综合 · 通关</p>
        <h1 class="result">第 ${place} 名完赛</h1>
        <p class="big-time">${fmt(summary.timeMs)} 秒</p>
        <div class="keys">
          <span>段一分流选路 <b>${sectionTime(1)}</b> · 岔口 ${summary.seaRoute}（${summary.seaChoice}）</span>
          <span>段二升降桥时机 <b>${sectionTime(2)}</b> · 存档点 ${summary.checkpointsReached}/3</span>
          <span>段三连续冲刺 <b>${sectionTime(3)}</b> · 崖门 ${summary.cliffRoute}（${summary.cliffChoice}）</span>
          <span>加速箭头 <b>${summary.boostsHit} 个</b> · 掉落 <b>${summary.falls} 次</b>（段一 ${summary.fallsBySection[1] || 0} / 段二 ${summary.fallsBySection[2] || 0} / 段三 ${summary.fallsBySection[3] || 0}）</span>
        </div>
        <p class="tip">五关进度 <b>${levelProgress.completed.length} / 5 已通关</b>${Campaign && Campaign.isCampaignComplete(levelProgress) ? " · 五关全部通关！" : " · 还差未通关的关卡，回菜单按顺序补上"}</p>
        <p class="tip"><a href="?level=5">再跑一次第5关，换个选路和过桥时机</a> · <a href="?">回正式赛道</a></p>`;
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `第5关通关，第 ${place} 名，用时 ${fmt(summary.timeMs)} 秒`;
    } else if (state.phase === "finished" && state.level4) {
      overlay.hidden = false;
      const summary = Level4.level4Summary(state);
      const place = summary.place || R.racePosition(state);
      overlayCard.innerHTML = `
        <p class="kicker">第4关 · 周期变化 · 通关</p>
        <h1 class="result">第 ${place} 名完赛</h1>
        <p class="big-time">${fmt(summary.timeMs)} 秒</p>
        <div class="keys">
          <span>教学升降桥进桥 <b>${summary.teachEntry}</b></span>
          <span>正式升降桥进桥 <b>${summary.formalEntry}</b></span>
          <span>中段存档补给 <b>${summary.checkpointReached ? "已存档" : "未到"}</b></span>
          <span>沙门 <b>${summary.gateRoute}</b>（${summary.gateChoice}）</span>
          <span>冲出沙坡 <b>${summary.falls} 次</b></span>
        </div>
        <p class="tip"><a href="?level=4">再跑一次第4关，换个过桥时机</a> · <a href="?">回正式赛道</a></p>`;
      recordLevelFinish(4);
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `第4关通关，第 ${place} 名，用时 ${fmt(summary.timeMs)} 秒`;
    } else if (state.phase === "finished" && state.level3) {
      overlay.hidden = false;
      const summary = Level3.level3Summary(state);
      const place = summary.place || R.racePosition(state);
      overlayCard.innerHTML = `
        <p class="kicker">第3关 · 岔路选择 · 通关</p>
        <h1 class="result">第 ${place} 名完赛</h1>
        <p class="big-time">${fmt(summary.timeMs)} 秒</p>
        <div class="keys">
          <span>岔口 <b>${summary.seaRoute}</b>（${summary.seaChoice}）</span>
          <span>悬崖线 <b>${summary.cliffRoute}</b>（${summary.cliffChoice}）</span>
          <span>出口加速箭头 <b>${summary.boostHit ? "吃到了" : "没吃到"}</b></span>
          <span>掉落 <b>${summary.falls} 次</b></span>
        </div>
        <p class="tip"><a href="?level=3">再跑一次第3关，换条岔路</a> · <a href="?">回正式赛道</a></p>`;
      recordLevelFinish(3);
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `第3关通关，第 ${place} 名，用时 ${fmt(summary.timeMs)} 秒`;
    } else if (state.phase === "finished") {
      overlay.hidden = false;
      if (state.level) recordLevelFinish(state.level.id);
      else recordFormalFinish();
      const place = state.finishPosition || R.racePosition(state);
      const medal = ["冠军！花园里最快的蜗牛", "第二名，就差一个弯", "第三名，站上花盆领奖台"][place - 1]
        || `第 ${place} 名完赛`;
      const gateFlips = state.gateFlipsTotal
        || (state.linkedSwitches
          ? state.linkedSwitches.groups.reduce((sum, g) => sum + g.flips, 0) : 0);
      overlayCard.innerHTML = `
        <p class="kicker">🏁 ${state.level ? `${state.level.name} · 通关` : "到达终点"}</p>
        <h1 class="result">${medal}</h1>
        <p class="big-time">${fmt(state.elapsedMs)} 秒</p>
        <div class="keys">
          <span>➤ 绿色加速箭头 <b>${state.boostsHit.length} / ${state.track.boostPads.length}</b></span>
          ${state.track.dangerZones.some((zone) => zone.id === "bridge")
            ? `<span>🌉 木板桥近道 <b>${state.shortcutUsed ? "走过了" : "没走"}</b></span>` : ""}
          ${state.linkedSwitches
            ? `<span>联动分流门触发 <b>${gateFlips} 次</b></span>` : ""}
        </div>
        ${state.level
          ? `<p class="finish-note">已通关${state.level.name}，下一关已解锁，点下方按钮进入。</p>`
          : `<p class="finish-note">正式赛道完赛，第2关已解锁，点下方按钮进入。</p>`}`;
      startButton.hidden = true;
      if (!state.level) restartButton.textContent = "重新开始";
      restartButton.hidden = false;
      statusEl.textContent = `到达终点，用时 ${fmt(state.elapsedMs)} 秒`;
    } else {
      overlay.hidden = true;
      statusEl.textContent = state.phase === "countdown" ? "倒计时" : "比赛中";
    }
  }

  /* ---------------- loop and input ---------------- */
  let last = null, accumulator = 0, lastFalls = 0;
  // Bridge warning beep (#53): two short tones when a nearby bridge
  // enters its warning phase, scaled by the #31 audio setting --
  // audio "off" (enabled false, volume 0) is exact silence, weak is
  // quieter than strong.  Visual signal/HUD carry the same warning,
  // so sound is never the only channel.
  let bridgeAudioCtx = null, bridgeBeeps = 0;
  const lastBridgePhases = new Map();
  function maybeBridgeBeep() {
    if (!state.periodicBridges || state.phase !== "running") return;
    for (const bridge of state.periodicBridges.bridges) {
      const prev = lastBridgePhases.get(bridge.id);
      lastBridgePhases.set(bridge.id, bridge.phase);
      if (prev === bridge.phase || bridge.phase !== "warning") continue;
      const segment = Math.floor(state.position / R.SEGMENT_LENGTH);
      if (segment < bridge.bridgeSegment - 70
          || segment >= bridge.bridgeSegment + bridge.zoneSegments + 10) continue;
      const audio = Thrill.audioParamsFor(thrill);
      if (!audio.enabled || audio.volume <= 0) continue;
      try {
        bridgeAudioCtx = bridgeAudioCtx
          || new (window.AudioContext || window.webkitAudioContext)();
        if (bridgeAudioCtx.state === "suspended") bridgeAudioCtx.resume();
        const t0 = bridgeAudioCtx.currentTime;
        for (const offset of [0, 0.22]) {
          const osc = bridgeAudioCtx.createOscillator();
          const gain = bridgeAudioCtx.createGain();
          osc.frequency.value = 880;
          gain.gain.setValueAtTime(0.12 * audio.volume, t0 + offset);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + offset + 0.16);
          osc.connect(gain).connect(bridgeAudioCtx.destination);
          osc.start(t0 + offset);
          osc.stop(t0 + offset + 0.18);
        }
        bridgeBeeps += 1;
      } catch (error) { /* sound is advisory; visuals already warn */ }
    }
  }
  function render(dt = 0) {
    ensureRendererForState();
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
      state = state.level5 && !state.multiplayer
        ? Level5.stepLevel5Race(R, state, input(), step)
        : state.level4 && !state.multiplayer
          ? Level4.stepLevel4Race(R, state, input(), step)
          : state.level3 && !state.multiplayer
            ? Level3.stepLevel3Race(R, state, input(), step)
            : R.stepRace(state, input(), step);
      accumulator -= step;
    }
    maybeBridgeBeep();
    if ((state.falls || 0) !== lastFalls) {
      lastFalls = state.falls || 0;
      if (lastFalls) statusEl.textContent = "掉下去了，已回到安全点继续比赛";
    }
    try {
      render(dt);
    } catch (error) {
      // A renderer build/render error must never freeze the game
      // on the finish card: fall back and keep the loop alive so
      // buttons and physics keep working.
      console.error("Turbo render failed", error);
      rendererFailed = true;
      showWebglFallback();
      try { syncOverlay(); } catch (ignored) { /* keep looping */ }
    }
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
  restartButton.addEventListener("click", () => { begin(); state = R.startRace(restartCurrentState()); });
  nextLevelButton.addEventListener("click", () => {
    const id = currentLevelNumber();
    if (!id) startLevel(2);
    else if (id < 5) startLevel(id + 1);
    else if (id === 5) { begin(); state = R.createRace(raceOptions()); shownPhase = ""; }
  });
  levelButtons.forEach((button, index) => {
    if (button) button.addEventListener("click", () => startLevel(index + 1));
  });

  const keys = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right",
    d: "right", D: "right", " ": "drift" };
  window.addEventListener("keydown", (event) => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(event.target.tagName)) return;
    if (!state.multiplayer && (event.key === "Enter" || event.key === " ") && state.phase === "ready") {
      event.preventDefault(); begin(); state = R.startRace(state); return;
    }
    if (!state.multiplayer && (event.key === "r" || event.key === "R")) {
      // In levels 1-2, R is the nearby retry: back to this
      // level's last safe point, never replaying the previous
      // level.  Levels 3-5 restart the level (their checkpoints
      // already soften falls inside the run).
      if (state.level && state.phase === "running") {
        state = R.retryFromSafePoint(state);
        statusEl.textContent = "已回到安全点，就近重试";
      } else {
        begin(); state = R.startRace(restartCurrentState());
      }
      return;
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
    state = { ...createInitialState(),
      phase: params.get("phase") || "running",
      position: Number(params.get("z") || 30000), playerX: Number(params.get("x") || 0),
      speed: Number(params.get("speed") || 8000), elapsedMs: Number(params.get("ms") || 18420),
      steer: Number(params.get("steer") || 0), drifting: params.has("drift"),
      driftCharge: params.has("drift") ? 0.8 : 0,
      boostSeconds: params.has("boost") ? 1.5 : 0,
      falls: params.has("notice") ? 1 : 0,
      respawnNoticeSeconds: params.has("notice") ? 2 : 0,
      guardZoneId: params.has("notice") ? "bridge" : null,
      countdown: Number(params.get("countdown") || 2.4) };
    state.surface = R.surfaceAt(state.position, state.playerX, state.track);
    // Level-5 demo poses (?level=5&demo&z=...): derive the section
    // and checkpoints from the posed position so the HUD pill and
    // finish summary match the scene being shown.
    if (state.level5 && Level5) {
      const segment = Math.floor(state.position / R.SEGMENT_LENGTH);
      const section = Level5.sectionAtSegment(segment);
      const checkpoints = {};
      const sectionEnteredMs = {};
      for (const item of Level5.SECTIONS) {
        if (item.number > section.number) break;
        checkpoints[item.number] = item.checkpointSegment;
        sectionEnteredMs[item.number] = (item.number - 1) * 5200;
      }
      state.level5 = { ...state.level5, section: section.number,
        checkpoints, sectionEnteredMs,
        routesTaken: { seaGate: segment > 452 ? "shortcut" : null,
          cliffGate: segment > 890 ? "inside" : null },
        choices: { seaGate: segment > 438 ? "press+press" : null,
          cliffGate: segment > 884 ? "press+press" : null },
        finishedMs: state.phase === "finished" ? state.elapsedMs : null };
      if (state.phase === "finished") state.finishPosition = 2;
    }
    // ?gates&open=right,left poses each group's open side for a
    // still screenshot; live driving flips them via the plates.
    if (state.linkedSwitches && params.get("open")) {
      const sides = params.get("open").split(",");
      state.linkedSwitches = { ...state.linkedSwitches,
        groups: state.linkedSwitches.groups.map((group, i) => ({
          ...group, openSide: sides[i] === "right" ? "right" : "left" })),
        notice: params.has("notice") ? "分流门切换：右开左关" : "",
        noticeSeconds: params.has("notice") ? 2 : 0 };
    }
    // ?bridge&bridgephase=warning|low|rising|high poses every
    // bridge mid-phase for a still screenshot; live driving cycles
    // them on pure time.  &notice shows the phase-change HUD note.
    if (state.periodicBridges && params.get("bridgephase") && R.PeriodicBridge) {
      const wanted = params.get("bridgephase");
      if (R.PeriodicBridge.PHASES.includes(wanted)) {
        state.periodicBridges = { ...state.periodicBridges,
          bridges: state.periodicBridges.bridges.map((bridge) => {
            const elapsed = bridge.durations[wanted] / 2;
            return { ...bridge, phase: wanted, phaseElapsed: elapsed,
              height01: R.PeriodicBridge.heightAt(bridge, wanted, elapsed) };
          }),
          notice: params.has("notice")
            ? R.PeriodicBridge.PHASE_NOTICES[wanted] : "",
          noticeSeconds: params.has("notice") ? 2 : 0 };
        // The bridge notice is the point of this pose; the generic
        // demo respawn notice would outrank it in the HUD.
        if (params.has("notice")) {
          state.respawnNoticeSeconds = 0;
          state.falls = 0;
          state.guardZoneId = null;
        }
        state.surface = R.PeriodicBridge.bridgeEffectAt(
          state.periodicBridges, state.position, state.playerX)?.surface
          || state.surface;
      }
    }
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
    startLevel,
    currentLevel: () => currentLevelNumber(),
    campaignNext: (id) => (Campaign ? Campaign.nextAfter(id) : null),
    levelProgress: () => ({
      completed: [...levelProgress.completed],
      unlocked: levelProgress.unlocked,
    }),
    get rendererReady() { return Boolean(renderer3d && !rendererFailed); },
    get rendererFailed() { return rendererFailed; },
    rendererStats: () => renderer3d ? renderer3d.stats() : null,
    setQuality,
    get qualityMode() { return qualityMode; },
    get qualityChoice() { return qualityChoice; },
    qualityPromptVisible: () => Boolean(qualityPromptEl && !qualityPromptEl.hidden),
    showQualityPrompt,
    danger: () => dangerVisual,
    bridgeBeeps: () => bridgeBeeps,
    level3Summary: () => (state.level3 ? Level3.level3Summary(state) : null),
    level5Summary: () => (state.level5 ? Level5.level5Summary(state) : null),
    level4Summary: () => (state.level4 ? Level4.level4Summary(state) : null),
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
