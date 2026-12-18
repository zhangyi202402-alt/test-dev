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
  // Level 3 fork-choice level (#55): independent entry ?level=3,
  // a self-contained module (game/level3.js) on the coast section.
  // Minimal registration, decoupled from the level 1/2 work (#54);
  // serialising the five levels is #58.  Single-player only: a
  // room replaces the state with a multiplayer race as before.
  const Level3 = window.TurboLevel3;
  const level3Enabled = Boolean(Level3)
    && (params.get("level") === "3" || params.has("level3"));
  // Level 5 three-section comprehensive final (#57): independent
  // entry ?level=5, a self-contained module (game/level5.js)
  // combining the linked gates and periodic bridges over three
  // checkpointed sections.  Same minimal registration pattern;
  // single-player only, serialising the five levels is #58.
  const Level5 = window.TurboLevel5;
  const level5Enabled = Boolean(Level5)
    && (params.get("level") === "5" || params.has("level5"));
  const createInitialState = () => (level5Enabled
    ? Level5.createLevel5Race(R)
    : level3Enabled
      ? Level3.createLevel3Race(R) : R.createRace(raceOptions()));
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

  const qualityModes = ["auto", "high", "medium", "low"];
  let qualityMode = qualityModes.includes(params.get("quality"))
    ? params.get("quality") : "auto";
  function setQuality(mode) {
    if (!qualityModes.includes(mode)) return qualityMode;
    qualityMode = mode;
    if (renderer3d) renderer3d.setQualityMode(mode);
    statusEl.textContent = `画质：${{ auto: "自动", high: "高", medium: "中", low: "低" }[mode]}`;
    return qualityMode;
  }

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
        gateConfigs: level5Enabled ? Level5.GATES
          : level3Enabled ? Level3.GATES : [],
        bridgeConfigs: level5Enabled ? Level5.BRIDGES : [],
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
      ctx.fillStyle = "rgba(190,18,18,.92)";
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#fff";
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
    const levelState = state.level5 || state.level3;
    const progressStart = levelState ? levelState.startZ : 1600;
    const progressFinish = levelState ? levelState.finishZ : R.FINISH_Z;
    const progress = clamp(
      (state.position - progressStart) / (progressFinish - progressStart), 0, 1);
    const railW = Math.min(W * 0.52, 560);
    const railX = W / 2 - railW / 2;
    const railY = pad + 6;
    roundRect(railX - 8, railY - 9, railW + 16, 18, 9, "rgba(8,30,20,.5)");
    roundRect(railX, railY - 3, railW, 6, 3, "rgba(255,255,255,.35)");
    roundRect(railX, railY - 3, railW * progress, 6, 3, "#3dff9a");
    for (const rival of state.rivals) {
      circle(
        railX + railW * clamp(
          (rival.position - progressStart) / (progressFinish - progressStart), 0, 1),
        railY, 5, rival.color || "#3b82c4",
      );
    }
    circle(railX + railW * progress, railY, 7.5, "#e85d3f");
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#fff";
    ctx.beginPath();
    ctx.arc(railX + railW * progress, railY, 7.5, 0, Math.PI * 2);
    ctx.stroke();

    const big = clamp(Math.min(W, H) * 0.085, 34, 68);
    roundRect(pad - 8, pad + 14, big * 1.75, big * 1.42, 16, "rgba(8,30,20,.52)");
    roundRect(W - pad - big * 1.62, pad + 14, big * 1.7, big * 1.42, 16, "rgba(8,30,20,.52)");
    roundRect(W / 2 - big * 1.05, pad + 18, big * 2.1, big * 0.78, 14, "rgba(8,30,20,.52)");
    if (state.multiplayer) {
      text(`${state.rivals.length + 1}`, pad + big * 0.42, pad + big * 0.62, big, "#ffffff", "center", 900);
      text("人同局", pad + big * 0.42, pad + big * 1.22, 13, "rgba(255,255,255,.85)");
    } else {
      const rankFlash = state.rankNoticeSeconds > 0
        ? (state.rankDelta > 0 ? "#3dff9a" : "#ffd166") : "#ffffff";
      text(`${R.racePosition(state)}`, pad + big * 0.42, pad + big * 0.62, big, rankFlash, "center", 900);
      text("/ 6", pad + big * 1.02, pad + big * 0.78, big * 0.42, "rgba(255,255,255,.85)", "left", 800);
      text("名次", pad + big * 0.42, pad + big * 1.22, 13, "rgba(255,255,255,.85)");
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
        roundRect(pad - 8, y - size * 0.85, w, size * 1.7, size * 0.85, "rgba(8,30,20,.52)");
        circle(pad + 8, y, size * 0.34, nearest.color || "#3b82c4");
        text(label, pad + 8 + size * 0.62, y, size, "#ffffff", "left", 800);
      }
    }

    text(fmt(state.elapsedMs), W / 2, pad + 42, clamp(big * 0.62, 24, 42), "#ffffff", "center", 900);
    const kmh = Math.round(state.speed / R.MAX_SPEED * 118);
    text(`${kmh}`, W - pad - big * 0.82, pad + big * 0.62, big,
      state.boostSeconds > 0 ? "#3dff9a" : "#ffffff", "center", 900);
    text("km/h", W - pad - big * 0.82, pad + big * 1.22, 13, "rgba(255,255,255,.85)");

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
    const note = state.phase !== "running" ? ""
      : state.respawnNoticeSeconds > 0 ? "掉下去了！已回到安全点，护栏保护中，继续！"
      : checkpointNotice ? checkpointNotice
      : bridgeNotice ? bridgeNotice
      : gateNotice ? gateNotice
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
      text(note, W / 2, H * (state.multiplayer ? 0.25 : 0.17), noteSize,
        alarming || state.surface === "grass" ? "#ffd166" : "#3dff9a", "center", 900);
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
      text(label, W / 2, H * 0.245,
        clamp(Math.min(W, H) * 0.055, 22, 44),
        gained ? "#3dff9a" : "#ffd166", "center", 900);
      ctx.restore();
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
      roundRect(x, y, width, 11, 6, "rgba(10,35,22,.58)");
      roundRect(x + 2, y + 2, (width - 4) * clamp(state.driftCharge / 0.65, 0, 1), 7, 4,
        state.driftCharge >= 0.65 ? "#3dff9a" : "#ffcf4d");
    }

    // Sound-state indicator (#30): tension level, heartbeat rate and
    // whether audio is unlocked, so the sound is observable too.
    if (dangerAudio && state.phase === "running") {
      const audio = dangerAudio.getDebugState();
      const w = Math.min(216, W - 24);
      const x = W / 2 - w / 2;
      const y = H - 88;
      roundRect(x, y, w, 40, 12, "rgba(8,30,20,.55)");
      const label = !audio.enabled ? "紧张音效 · 已关闭"
        : !audio.supported ? "紧张音效 · 浏览器不支持"
        : !audio.unlocked ? "紧张音效 · 点击后启用"
        : audio.paused ? "紧张音效 · 已暂停"
        : audio.params.effectiveLevel > 0.02
          ? `紧张音效（${Thrill.LEVEL_LABELS[thrill.audio]}）${Math.round(audio.params.effectiveLevel * 100)}% · 心跳 ${audio.params.heartbeatBpm}`
          : `紧张音效（${Thrill.LEVEL_LABELS[thrill.audio]}）0% · 安静`;
      text(label, W / 2, y + 13, 13, "#ffffff", "center", 800);
      roundRect(x + 12, y + 26, w - 24, 7, 4, "rgba(255,255,255,.3)");
      if (audio.params.effectiveLevel > 0.01) {
        roundRect(x + 12, y + 26,
          (w - 24) * clamp(audio.params.effectiveLevel, 0, 1), 7, 4,
          audio.params.effectiveLevel > 0.65 ? "#ff5d47"
            : audio.params.effectiveLevel > 0.3 ? "#ffd166" : "#3dff9a");
      }
    }

    if (state.phase === "countdown") {
      const n = Math.ceil(state.countdown - 0.6);
      for (let i = 0; i < 3; i++) {
        circle(W / 2 + (i - 1) * 54, H * 0.2, 19,
          i < 3 - n + 1 ? "#e6392f" : "rgba(20,30,25,.65)");
      }
      const frac = 1 - ((state.countdown - 0.6) % 1);
      const scale = 1 + Math.max(0, 0.35 - frac) * 1.4;
      text(n > 0 ? String(n) : "GO!", W / 2, H * 0.38,
        clamp(Math.min(W, H) * 0.24, 80, 190) * scale,
        n > 0 ? "#ffffff" : "#3dff9a", "center", 900);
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
    // Level 3 is single-player: the room panel would only cover
    // the level card, so hide it while a level state is shown.
    const roomPanel = document.getElementById("multiplayer-panel");
    if (roomPanel) roomPanel.style.display = state.level3 || state.level5 ? "none" : "";
    const hint = document.getElementById("hint");
    hint.style.display = state.phase === "running" ? "" : "none";
    hint.textContent = state.multiplayer
      ? "← / → 或 A / D 转向 · 空格漂移/刹车"
      : state.level5
        ? "第5关三段综合：分流选路 → 升降桥时机 → 连续冲刺 · 段间有存档点 · R 重开本关"
        : state.level3
          ? "第3关：连压两块触发板保持快线，绕开一块换安全路线 · R 重开本关"
        : "← / → 或 A / D 转向 · 空格漂移/刹车 · R 重新开始 · Q 画质";
    if (state.phase === "ready" && state.multiplayer) {
      overlay.hidden = true;
      statusEl.textContent = "在房间大厅等待开始";
    } else if (state.phase === "ready" && state.level5) {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">三段综合 · 无新元素 · 压力 5/5</p>
        <h1>第5关 · 三段综合</h1>
        <p class="lead">三段一次跑完，只组合已经学过的元素。</p>
        <div class="keys">
          <span><b>段一 分流选路</b> 连压两板走木板桥，绕开一块换主路</span>
          <span><b>段二 升降桥时机</b> 绿灯快线、黄灯预警、红灯慢速带或桥头刹车等</span>
          <span><b>段三 连续冲刺</b> 崖门选内/外侧线，终局升降桥后吃加速带漂移冲线</span>
        </div>
        <p class="tip">段间有存档点，失败从当前段继续；结尾段无新教学，一次连续挑战。五只对手最强紧追。</p>`;
      startButton.hidden = false;
      restartButton.hidden = true;
      statusEl.textContent = "第5关准备好后开始";
    } else if (state.phase === "ready" && state.level3) {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">海岸桥梁 · 多岔路 · 压力 3/5</p>
        <h1>第3关 · 岔路选择</h1>
        <p class="lead">两道岔路都由联动分流门控制，你决定先开哪条：海岔门右开是木板桥近道、左开是主路发卡弯；崖岔门右开是悬崖外侧线、左开是内侧线。</p>
        <div class="keys">
          <span><b>连压两块触发板</b> 保持快线（木板桥 / 外侧线）</span>
          <span><b>绕开一块触发板</b> 从草地换安全路线（主路 / 内侧线）</span>
          <span>压一块换路、再压一块换回来，选错能改选</span>
        </div>
        <p class="tip">关着的门是软护栏，只会减速并把你导向开启一侧，不会卡死；掉下去回安全点继续。先开哪条、后开哪条由你决定，安全路线慢一点，快线要冒掉落的风险。五只对手中速紧追。</p>`;
      startButton.hidden = false;
      restartButton.hidden = true;
      statusEl.textContent = "第3关准备好后开始";
    } else if (state.phase === "ready") {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">花园大奖赛 · 真 3D 赛道 · 6 只蜗牛</p>
        <h1>极速蜗牛</h1>
        <p class="lead">自动前进，先到终点者赢。靠走线、漂移、绿色加速箭头和木板桥近道取胜——冲进草地会慢得像真蜗牛。</p>
        <div class="keys">
          <span><b>← →</b> 或 <b>A D</b> 转向</span>
          <span><b>空格</b> 漂移/刹车</span>
          <span>手机按屏幕左/右，另有漂移按钮</span>
        </div>
        <p class="tip">弯道里按住漂移蓄力，松开就冲刺；发卡弯右侧有木板桥。桥边和悬崖弯道掉下去会回到最近的安全点继续，只损失一点时间。五只对手会全程紧追：失误会被超过，好走线、加速和近道能反超，左上角会报最近对手的差距。快掉下去或对手逼近时会有心跳和风声提醒，危险过去就安静下来。</p>
        <p class="tip"><a href="?level=3">独立进入第3关 · 岔路选择（联动分流门）</a> · <a href="?level=5">独立进入第5关 · 三段综合（分流门+升降桥）</a></p>`;
      startButton.hidden = false;
      restartButton.hidden = true;
      statusEl.textContent = "准备好后开始比赛";
    } else if (state.phase === "finished" && state.multiplayer) {
      overlay.hidden = true;
      statusEl.textContent = "正式名次以服务器结算为准";
    } else if (state.phase === "finished" && state.level5) {
      overlay.hidden = false;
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
          <span>段一分流选路 <b>${sectionTime(1)}</b> · 海岔门 ${summary.seaRoute}（${summary.seaChoice}）</span>
          <span>段二升降桥时机 <b>${sectionTime(2)}</b> · 存档点 ${summary.checkpointsReached}/3</span>
          <span>段三连续冲刺 <b>${sectionTime(3)}</b> · 崖门 ${summary.cliffRoute}（${summary.cliffChoice}）</span>
          <span>加速箭头 <b>${summary.boostsHit} / 2</b> · 掉落 <b>${summary.falls} 次</b>（段一 ${summary.fallsBySection[1] || 0} / 段二 ${summary.fallsBySection[2] || 0} / 段三 ${summary.fallsBySection[3] || 0}）</span>
        </div>
        <p class="tip"><a href="?level=5">再跑一次第5关，换个选路和过桥时机</a> · <a href="?">回正式赛道</a></p>`;
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `第5关通关，第 ${place} 名，用时 ${fmt(summary.timeMs)} 秒`;
    } else if (state.phase === "finished" && state.level3) {
      overlay.hidden = false;
      const summary = Level3.level3Summary(state);
      const place = summary.place || R.racePosition(state);
      overlayCard.innerHTML = `
        <p class="kicker">第3关 · 岔路选择 · 通关</p>
        <h1 class="result">第 ${place} 名完赛</h1>
        <p class="big-time">${fmt(summary.timeMs)} 秒</p>
        <div class="keys">
          <span>海岔门 <b>${summary.seaRoute}</b>（${summary.seaChoice}）</span>
          <span>崖岔门 <b>${summary.cliffRoute}</b>（${summary.cliffChoice}）</span>
          <span>出口加速箭头 <b>${summary.boostHit ? "吃到了" : "没吃到"}</b></span>
          <span>掉落 <b>${summary.falls} 次</b></span>
        </div>
        <p class="tip"><a href="?level=3">再跑一次第3关，换个开启顺序</a> · <a href="?">回正式赛道</a></p>`;
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `第3关通关，第 ${place} 名，用时 ${fmt(summary.timeMs)} 秒`;
    } else if (state.phase === "finished") {
      overlay.hidden = false;
      const place = state.finishPosition || R.racePosition(state);
      const medal = ["冠军！花园里最快的蜗牛", "第二名，就差一个弯", "第三名，站上花盆领奖台"][place - 1]
        || `第 ${place} 名完赛`;
      overlayCard.innerHTML = `
        <p class="kicker">到达终点</p>
        <h1 class="result">${medal}</h1>
        <p class="big-time">${fmt(state.elapsedMs)} 秒</p>
        <div class="keys">
          <span>绿色加速箭头 <b>${state.boostsHit.length} / 4</b></span>
          <span>木板桥近道 <b>${state.shortcutUsed ? "走过了" : "没走"}</b></span>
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
  restartButton.addEventListener("click", () => { begin(); state = R.startRace(createInitialState()); });

  const keys = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right",
    d: "right", D: "right", " ": "drift" };
  window.addEventListener("keydown", (event) => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(event.target.tagName)) return;
    if (!state.multiplayer && (event.key === "Enter" || event.key === " ") && state.phase === "ready") {
      event.preventDefault(); begin(); state = R.startRace(state); return;
    }
    if (!state.multiplayer && (event.key === "r" || event.key === "R")) {
      begin(); state = R.startRace(createInitialState()); return;
    }
    if (event.key === "q" || event.key === "Q") {
      const next = qualityModes[(qualityModes.indexOf(qualityMode) + 1) % qualityModes.length];
      setQuality(next);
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
    state.surface = R.surfaceAt(state.position, state.playerX);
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
    get rendererReady() { return Boolean(renderer3d && !rendererFailed); },
    get rendererFailed() { return rendererFailed; },
    rendererStats: () => renderer3d ? renderer3d.stats() : null,
    setQuality,
    get qualityMode() { return qualityMode; },
    danger: () => dangerVisual,
    bridgeBeeps: () => bridgeBeeps,
    level3Summary: () => (state.level3 ? Level3.level3Summary(state) : null),
    level5Summary: () => (state.level5 ? Level5.level5Summary(state) : null),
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
