(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboDangerAudio = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Danger-moment tension audio (#30).  Sound only: this module reads
   * the race state and never writes it, so track, rivals and falling
   * rules are untouched.  Everything is synthesised with WebAudio
   * (heartbeat thumps, a low pulse and filtered wind noise); there
   * are no audio assets.  The AudioContext is only created/resumed
   * from unlock(), which the page calls from a user gesture.
   *
   * Settings are centralised here so #31 can wire a settings UI to
   * setSettings({ enabled, intensity, volume }) without touching the
   * synthesis code: intensity scales how strong the tension feels,
   * volume scales loudness, and both are clamped to safe ranges.
   */

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const finiteOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);

  const TUNING = Object.freeze({
    // Hard ceiling for the master gain, however settings are set.
    maxMasterGain: 0.18,
    // Rival tension starts inside this gap (track units; the HUD
    // reads 260 units as about a metre, so ~10 m) and is capped
    // below edge danger unless the rival is really on top of you.
    rivalWarnGap: 2600,
    rivalCloseGap: 700,
    rivalLevelCap: 0.65,
    rivalCloseLevelCap: 0.85,
    // Edge tension starts this far (in lateral x) before the exact
    // fall threshold of each danger-zone kind.
    narrowWarnMargin: 0.46,
    bridgeWarnMargin: 0.55,
    cliffWarnMargin: 0.70,
    // Heartbeat rate range across the tension level.
    heartbeatMinBpm: 62,
    heartbeatMaxBpm: 132,
    heartbeatMinLevel: 0.18,
    // Parameter updates are throttled; level smoothing rises fast
    // enough to warn, then falls back to silence once safe.
    updateIntervalMs: 90,
    attackRate: 4.5,   // per second, exponential approach upwards
    releaseRate: 2.2,  // per second, exponential approach downwards
  });

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    intensity: 0.85, // 0..1, how strong the tension mapping feels
    volume: 0.6,     // 0..1, scaled under TUNING.maxMasterGain
  });

  function resolveSettings(partial) {
    const p = partial && typeof partial === "object" ? partial : {};
    return {
      enabled: p.enabled === undefined ? DEFAULT_SETTINGS.enabled : Boolean(p.enabled),
      intensity: clamp(finiteOr(p.intensity, DEFAULT_SETTINGS.intensity), 0, 1),
      volume: clamp(finiteOr(p.volume, DEFAULT_SETTINGS.volume), 0, 1),
    };
  }

  /*
   * Pure danger judgement, shared shape for audio now and any visual
   * feedback later: given a race state (and the race module for zone
   * geometry) return a 0..1 level plus where it came from.  Edge
   * danger mirrors the exact fall thresholds in race.js
   * dangerZoneAt(), starting a margin before them; guardrail
   * protection after a respawn counts as safe.  Rival danger uses
   * the nearest rival in either direction.
   */
  function dangerLevel(state, race) {
    const idle = { level: 0, edge: 0, rival: 0, source: null,
      zoneId: null, nearestGap: null, direction: null };
    if (!state || state.phase !== "running") return idle;

    let edge = 0;
    let zoneId = null;
    const zones = state.track ? state.track.dangerZones
      : race && race.DANGER_ZONES;
    if (race && Array.isArray(zones) && !state.guardZoneId) {
      const seg = typeof race.segmentAt === "function"
        ? race.segmentAt(state.position, state.track) : null;
      const segIndex = seg ? seg.index
        : Math.floor(state.position / (race.SEGMENT_LENGTH || 200));
      const x = finiteOr(state.playerX, 0);
      for (const zone of zones) {
        if (segIndex < zone.startSeg || segIndex > zone.fallEndSeg) continue;
        let level = 0;
        if (zone.id === "bridge") {
          if (seg && seg.shortcut) {
            const fallX = seg.shortcut.center + seg.shortcut.width + 0.08;
            level = clamp((x - (fallX - TUNING.bridgeWarnMargin))
              / TUNING.bridgeWarnMargin, 0, 1);
          }
        } else if (zone.kind === "narrow") {
          const half = seg ? seg.roadHalfWidth : (zone.halfWidth || 0.6);
          const fallX = half + (race.NARROW_SHOULDER ?? 0.20);
          level = clamp((Math.abs(x) - (fallX - TUNING.narrowWarnMargin))
            / TUNING.narrowWarnMargin, 0, 1);
        } else if (seg) {
          const outside = (seg.curve > 0 ? -1 : 1) * x;
          const fallX = race.CLIFF_EDGE_X ?? 1.55;
          level = clamp((outside - (fallX - TUNING.cliffWarnMargin))
            / TUNING.cliffWarnMargin, 0, 1);
        }
        if (level > edge) { edge = level; zoneId = zone.id; }
      }
    }

    let rival = 0;
    let nearestGap = null;
    let direction = null;
    const rivals = Array.isArray(state.rivals) ? state.rivals : [];
    for (const other of rivals) {
      const gap = finiteOr(other.position, NaN) - state.position;
      if (!Number.isFinite(gap)) continue;
      if (nearestGap === null || Math.abs(gap) < nearestGap) {
        nearestGap = Math.abs(gap);
        direction = gap > 0 ? "ahead" : "behind";
      }
    }
    if (nearestGap !== null && nearestGap < TUNING.rivalWarnGap) {
      const raw = 1 - nearestGap / TUNING.rivalWarnGap;
      const cap = nearestGap < TUNING.rivalCloseGap
        ? TUNING.rivalCloseLevelCap : TUNING.rivalLevelCap;
      rival = Math.min(cap, raw * 0.92);
    }

    const level = clamp(Math.max(edge, rival)
      + 0.25 * Math.min(edge, rival), 0, 1);
    const source = level <= 0 ? null
      : edge > 0 && rival > 0 ? "both" : edge > 0 ? "edge" : "rival";
    return { level, edge, rival, source, zoneId, nearestGap, direction };
  }

  /*
   * Pure mapping from tension level + settings to synthesis
   * parameters.  Level 0 is silence (normal racing stays quiet);
   * every gain is bounded, and the master gain can never exceed
   * TUNING.maxMasterGain whatever the settings say.
   */
  function audioParamsForLevel(level, settings) {
    const s = resolveSettings(settings);
    const effective = s.enabled
      ? clamp(finiteOr(level, 0), 0, 1) * s.intensity : 0;
    const masterGain = Math.min(TUNING.maxMasterGain,
      TUNING.maxMasterGain * s.volume) * (effective > 0 ? 1 : 0);
    return {
      level: clamp(finiteOr(level, 0), 0, 1),
      effectiveLevel: effective,
      enabled: s.enabled,
      masterGain,
      heartbeatBpm: Math.round(TUNING.heartbeatMinBpm
        + (TUNING.heartbeatMaxBpm - TUNING.heartbeatMinBpm) * effective),
      heartbeatGain: effective < TUNING.heartbeatMinLevel ? 0
        : clamp(0.25 + 0.75 * effective, 0, 1),
      pulseHz: 46 + 38 * effective,
      pulseGain: clamp(0.55 * effective * effective, 0, 0.55),
      windGain: clamp(0.5 * effective, 0, 0.5),
      windFilterHz: 320 + 900 * effective,
    };
  }

  /* Exponential smoothing: warn quickly, calm down without a click,
   * and snap the last trace to exact silence. */
  function smoothLevel(previous, target, dtSeconds) {
    const prev = clamp(finiteOr(previous, 0), 0, 1);
    const goal = clamp(finiteOr(target, 0), 0, 1);
    const dt = clamp(finiteOr(dtSeconds, 0), 0, 0.5);
    if (dt === 0) return prev;
    const rate = goal > prev ? TUNING.attackRate : TUNING.releaseRate;
    const next = prev + (goal - prev) * (1 - Math.exp(-rate * dt));
    return Math.abs(next - goal) < 0.01 ? goal : clamp(next, 0, 1);
  }

  function shouldUpdate(lastMs, nowMs, intervalMs) {
    if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs)) return true;
    return nowMs - lastMs >= (intervalMs ?? TUNING.updateIntervalMs);
  }

  function setParam(param, value, ctx) {
    if (!param) return;
    try {
      if (typeof param.setTargetAtTime === "function") {
        param.setTargetAtTime(value, ctx.currentTime || 0, 0.06);
        return;
      }
    } catch (error) { /* fall through to direct assignment */ }
    try { param.value = value; } catch (error) { /* silent degrade */ }
  }

  /*
   * Controller.  Options: { race, settings, AudioContextCtor, now }
   * -- the constructor and clock are injectable for tests.  Every
   * WebAudio call is guarded: unsupported or failing browsers simply
   * stay silent and never throw into the game loop.
   */
  /*
   * When the page passes the shared danger module (#29, opts.danger),
   * audio judges danger with exactly the same signal as the visuals
   * -- same fall thresholds, same rival-closing rule -- mapped to
   * this module's debug shape.  Standalone use keeps the judgement
   * above so the module still works on its own.
   */
  function sharedDangerLevel(danger, state, race) {
    const d = danger.dangerLevel(state, race, { intensity: 1 });
    return {
      level: d.level,
      edge: d.fall,
      rival: d.rival,
      source: d.reason === "fall" ? "edge" : d.reason,
      zoneId: d.zoneId,
      nearestGap: d.gap,
      direction: d.reason === "rival" || d.reason === "both"
        ? "behind" : null,
    };
  }

  function createDangerAudio(options) {
    const opts = options && typeof options === "object" ? options : {};
    const race = opts.race || null;
    const judge = opts.danger && typeof opts.danger.dangerLevel === "function"
      ? (state) => sharedDangerLevel(opts.danger, state, race)
      : (state) => dangerLevel(state, race);
    const now = typeof opts.now === "function"
      ? opts.now : () => Date.now();
    let settings = resolveSettings(opts.settings);
    let ctx = null;
    let nodes = null;
    let supported = true;
    let unlocked = false;
    let paused = false;
    let level = 0;
    let target = judge(null);
    let params = audioParamsForLevel(0, settings);
    let lastUpdateMs = null;
    let nextBeatMs = 0;
    let heartbeatCount = 0;
    let updateCount = 0;

    function audioContextCtor() {
      if (opts.AudioContextCtor !== undefined) return opts.AudioContextCtor;
      if (typeof globalThis !== "undefined") {
        return globalThis.AudioContext || globalThis.webkitAudioContext || null;
      }
      return null;
    }

    function buildGraph() {
      const master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);

      const pulse = ctx.createOscillator();
      pulse.type = "sine";
      pulse.frequency.value = params.pulseHz;
      const pulseGain = ctx.createGain();
      pulseGain.gain.value = 0;
      pulse.connect(pulseGain);
      pulseGain.connect(master);
      pulse.start();

      // Looped white noise through a bandpass reads as wind; the
      // filter opens up as tension rises.
      const seconds = 2;
      const buffer = ctx.createBuffer(1,
        Math.max(1, Math.floor((ctx.sampleRate || 44100) * seconds)),
        ctx.sampleRate || 44100);
      const data = buffer.getChannelData(0);
      let seed = 20261217;
      for (let i = 0; i < data.length; i++) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        data[i] = (seed / 2147483648) * 2 - 1;
      }
      const wind = ctx.createBufferSource();
      wind.buffer = buffer;
      wind.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = "bandpass";
      windFilter.frequency.value = params.windFilterHz;
      windFilter.Q.value = 0.7;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      wind.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      wind.start();
      return { master, pulse, pulseGain, windFilter, windGain };
    }

    /* Call only from a user gesture (click / tap / key). */
    function unlock() {
      if (unlocked) {
        if (ctx && ctx.state === "suspended" && !paused) {
          try { ctx.resume(); } catch (error) { /* stay silent */ }
        }
        return unlocked;
      }
      const Ctor = audioContextCtor();
      if (!Ctor) { supported = false; return false; }
      try {
        ctx = new Ctor();
        nodes = buildGraph();
        unlocked = true;
        supported = true;
        if (ctx.state === "suspended" && !paused) ctx.resume();
      } catch (error) {
        supported = false;
        unlocked = false;
        ctx = null;
        nodes = null;
      }
      return unlocked;
    }

    function thump(strength, delaySeconds) {
      if (!ctx || !nodes) return;
      try {
        const startAt = (ctx.currentTime || 0) + (delaySeconds || 0);
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(64, startAt);
        osc.frequency.exponentialRampToValueAtTime(38, startAt + 0.16);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(
          Math.max(0.0002, 0.9 * strength), startAt + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.22);
        osc.connect(gain);
        gain.connect(nodes.master);
        osc.start(startAt);
        osc.stop(startAt + 0.25);
      } catch (error) { /* one missed beat is fine */ }
    }

    function applyParams() {
      if (!ctx || !nodes) return;
      const audible = unlocked && !paused && settings.enabled;
      setParam(nodes.master.gain, audible ? params.masterGain : 0, ctx);
      setParam(nodes.pulseGain.gain, audible ? params.pulseGain : 0, ctx);
      setParam(nodes.pulse.frequency, params.pulseHz, ctx);
      setParam(nodes.windGain.gain, audible ? params.windGain : 0, ctx);
      setParam(nodes.windFilter.frequency, params.windFilterHz, ctx);
    }

    /*
     * Feed the current race state.  Throttled to
     * TUNING.updateIntervalMs unless forced; dt is the real elapsed
     * time so smoothing stays honest under throttling.  Any phase
     * other than running (ready / countdown / finished / lobby)
     * targets silence.
     */
    function update(state, dtSeconds, nowMs, updateOptions) {
      const at = Number.isFinite(nowMs) ? nowMs : now();
      const force = Boolean(updateOptions && updateOptions.force);
      if (!force && !shouldUpdate(lastUpdateMs, at)) return getDebugState();
      const elapsed = lastUpdateMs === null
        ? clamp(finiteOr(dtSeconds, 0), 0, 0.5)
        : clamp((at - lastUpdateMs) / 1000, 0, 0.5);
      lastUpdateMs = at;
      updateCount += 1;
      target = judge(state);
      level = paused || !settings.enabled
        ? smoothLevel(level, 0, Math.max(elapsed, 0.09))
        : smoothLevel(level, target.level, Math.max(elapsed, 0.09));
      params = audioParamsForLevel(level, settings);
      applyParams();
      if (unlocked && !paused && settings.enabled
          && params.heartbeatGain > 0 && at >= nextBeatMs) {
        thump(params.heartbeatGain, 0);
        if (params.effectiveLevel > 0.55) {
          thump(params.heartbeatGain * 0.6, 0.16); // lub-dub
        }
        heartbeatCount += 1;
        nextBeatMs = at + 60000 / params.heartbeatBpm;
      }
      return getDebugState();
    }

    /* Background tab / page hidden: silence and suspend. */
    function setPaused(value) {
      paused = Boolean(value);
      if (paused) {
        level = 0;
        params = audioParamsForLevel(0, settings);
        applyParams();
        if (ctx && ctx.state === "running") {
          try { ctx.suspend(); } catch (error) { /* silent */ }
        }
      } else if (ctx && ctx.state === "suspended" && unlocked) {
        try { ctx.resume(); } catch (error) { /* silent */ }
      }
      return getDebugState();
    }

    /* Race over / back to lobby: back to silence immediately. */
    function stop() {
      level = 0;
      target = judge(null);
      params = audioParamsForLevel(0, settings);
      applyParams();
      return getDebugState();
    }

    function setSettings(partial) {
      settings = resolveSettings({ ...settings, ...(partial || {}) });
      if (!settings.enabled) stop();
      else {
        params = audioParamsForLevel(level, settings);
        applyParams();
      }
      return { ...settings };
    }

    function getDebugState() {
      return {
        supported,
        unlocked,
        paused,
        enabled: settings.enabled,
        settings: { ...settings },
        level,
        targetLevel: target.level,
        edge: target.edge,
        rival: target.rival,
        source: target.source,
        zoneId: target.zoneId,
        nearestGap: target.nearestGap,
        direction: target.direction,
        params: { ...params },
        heartbeatCount,
        updateCount,
        contextState: ctx ? (ctx.state || "unknown") : null,
      };
    }

    return { unlock, update, setPaused, stop, setSettings, getDebugState };
  }

  return {
    TUNING, DEFAULT_SETTINGS, resolveSettings,
    dangerLevel, audioParamsForLevel, smoothLevel, shouldUpdate,
    createDangerAudio,
  };
});
