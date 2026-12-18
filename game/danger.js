(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboDanger = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  /*
   * Danger sensing for Issue #29 (visual tension feedback), kept as a
   * pure, reusable module: dangerLevel(state, race) only reads race
   * state and returns how dangerous this moment is (0..1) and why.
   * It never changes physics, placings or server judgement, so the
   * sound feedback (#30) can reuse the same signal, and the settings
   * screen (#31) only has to expose DANGER_TUNING.intensity.
   *
   * Two sources, each 0..1 before weighting:
   *  - fall:  how close the snail is to a real drop threshold (narrow
   *    cliff edge, plank-bridge outer edge, cliff-bend outside), using
   *    exactly the thresholds race.js falls by.  Guardrail protection
   *    after a respawn means no fall danger, so feedback clears.
   *  - rival: a rival (local AI or a remote snail in a room) tucked
   *    in behind or alongside, closer and closing faster = tenser.
   * direction says which side the threat is on (-1 left, +1 right,
   * 0 directly behind / centred) so feedback can point at it.
   */

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth01 = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };

  /* All strength knobs in one place (#31 exposes intensity). */
  const DANGER_TUNING = {
    intensity: 1,          // master strength, 0 = off
    fallWeight: 1,
    // #32 playtest tuning: simulated playtests (docs/turbo-playtest-
    // tuning.md) showed a close chaser and a near edge barely
    // registered for ordinary/skilled lines, so rival danger counts
    // in full, a chaser starts to count further back, and the edge
    // warning starts a little earlier.  Caps below are unchanged,
    // and #31 weak/off still scales or silences all of it.
    rivalWeight: 1,
    edgeWarnDistance: 0.55, // lateral distance to the drop where warning starts
    rivalWarnGap: 3400,    // track units behind where a chaser starts to count
    rivalFullGap: 300,     // gap at which rival proximity is full
    attackRate: 9,         // smoothing per second when danger rises
    releaseRate: 2.6,      // ...and when it clears (always decays to 0)
    maxVignette: 0.6,     // edge darkening/red alpha cap (centre stays clear)
    maxShake: 0.38,        // camera shake cap, same units as effects3d shake
    maxFov: 2.6,           // extra camera FOV degrees at full danger
    pulseHz: 2.1,          // vignette pulse rate at full danger
    reducedMotionScale: 0.3, // vignette scale under prefers-reduced-motion
  };

  function resolveDangerTuning(overrides) {
    const t = { ...DANGER_TUNING, ...(overrides || {}) };
    t.intensity = clamp(Number(t.intensity) || 0, 0, 1.5);
    t.fallWeight = clamp(Number(t.fallWeight) || 0, 0, 1.5);
    t.rivalWeight = clamp(Number(t.rivalWeight) || 0, 0, 1.5);
    t.edgeWarnDistance = clamp(Number(t.edgeWarnDistance) || 0.5, 0.05, 2);
    t.rivalWarnGap = Math.max(1, Number(t.rivalWarnGap) || 2800);
    t.rivalFullGap = clamp(Number(t.rivalFullGap) || 0, 0, t.rivalWarnGap - 1);
    t.attackRate = clamp(Number(t.attackRate) || 9, 0.1, 30);
    t.releaseRate = clamp(Number(t.releaseRate) || 2.6, 0.1, 30);
    t.maxVignette = clamp(Number(t.maxVignette) || 0, 0, 0.85);
    t.maxShake = clamp(Number(t.maxShake) || 0, 0, 1);
    t.maxFov = clamp(Number(t.maxFov) || 0, 0, 8);
    t.pulseHz = clamp(Number(t.pulseHz) || 0, 0, 6);
    t.reducedMotionScale = clamp(Number(t.reducedMotionScale) || 0, 0, 1);
    return t;
  }

  /* Lateral distance to the drop in one zone, and which side it is on.
   * Negative distance means already past the threshold (falling). */
  function fallDistance(state, race, zone, seg) {
    const x = state.playerX;
    if (zone.id === "bridge") {
      if (!seg.shortcut) return null;
      // Outer edge only; the inner edge drops back onto the road.
      return { distance: seg.shortcut.center + seg.shortcut.width + 0.08 - x, direction: 1 };
    }
    if (zone.kind === "narrow") {
      const threshold = seg.roadHalfWidth + (race.NARROW_SHOULDER || 0.2);
      return { distance: threshold - Math.abs(x), direction: x < 0 ? -1 : 1 };
    }
    // Cliff bend: only the outside of the bend is a drop.
    const edge = race.CLIFF_EDGE_X || 1.55;
    return seg.curve > 0
      ? { distance: edge + x, direction: -1 }
      : { distance: edge - x, direction: 1 };
  }

  function fallDanger(state, race, t) {
    if (state.guardZoneId) return { level: 0, direction: 0, zoneId: null };
    const seg = race.segmentAt(state.position, state.track);
    // Also look a little ahead so entering a narrow stretch already
    // near the edge warns before the taper finishes, scaled down
    // until the snail is actually in the zone.
    const probes = [
      { seg, scale: 1 },
      { seg: race.segmentAt(state.position + 1300, state.track), scale: 0.55 },
    ];
    let best = { level: 0, direction: 0, zoneId: null };
    for (const { seg: probeSeg, scale } of probes) {
      for (const zone of (state.track ? state.track.dangerZones : race.DANGER_ZONES)) {
        if (probeSeg.index < zone.startSeg || probeSeg.index > zone.fallEndSeg) continue;
        const hit = fallDistance(state, race, zone, probeSeg);
        if (!hit) continue;
        // On the road far from the planks is not bridge danger.
        if (zone.id === "bridge" && state.playerX < probeSeg.shortcut.center - 1.1) continue;
        const proximity = smooth01(1 - hit.distance / t.edgeWarnDistance);
        // Speed makes the same edge tenser, but crawling on the lip
        // still warns.
        const speedFactor = clamp(0.45 + 0.55 * (state.speed || 0) / (race.MAX_SPEED || 8600), 0.45, 1);
        const level = proximity * speedFactor * scale;
        if (level > best.level)
          best = { level, direction: hit.direction, zoneId: zone.id };
      }
    }
    return best;
  }

  function rivalDanger(state, t) {
    let best = { level: 0, direction: 0, name: null, gap: null };
    for (const rival of state.rivals || []) {
      if (rival.connected === false) continue; // a dropped remote is no threat
      const gap = state.position - rival.position; // >0: rival behind
      if (gap > t.rivalWarnGap || gap < -350) continue; // far behind or clear ahead
      // The pack (#28) races nose-to-tail at matched speed, so mere
      // closeness is only a faint background tension; a chaser that
      // is actually closing -- you braked, hit grass, or it has the
      // run on you -- is what spikes the feedback.  Alongside counts
      // a little more, a rival already clear ahead not at all.
      const closing = (rival.speed || 0) - (state.speed || 0);
      const proximity = smooth01(
        (t.rivalWarnGap - Math.max(0, gap)) / (t.rivalWarnGap - t.rivalFullGap));
      let threat = 0.15 + 0.85 * smooth01(closing / 900);
      if (Math.abs(gap) < 350) threat = Math.max(threat, 0.3 + 0.7 * smooth01(closing / 900));
      if (gap < 0) threat = Math.min(threat, 0.45);
      const dx = (rival.x || 0) - state.playerX;
      const lateral = clamp(1.15 - Math.abs(dx) * 0.35, 0.45, 1);
      const level = proximity * threat * lateral;
      if (level > best.level) {
        best = {
          level,
          direction: Math.abs(dx) < 0.22 ? 0 : Math.sign(dx),
          name: rival.name || null,
          gap: Math.max(0, Math.round(gap)),
        };
      }
    }
    return best;
  }

  /*
   * dangerLevel(state, race?, tuning?) ->
   *   { level, fall, rival, reason, direction, zoneId, rivalName, gap }
   * level/fall/rival are 0..1; reason is "fall" | "rival" | "both" | null.
   */
  function dangerLevel(state, race, tuning) {
    const t = resolveDangerTuning(tuning);
    const empty = {
      level: 0, fall: 0, rival: 0, reason: null,
      direction: 0, zoneId: null, rivalName: null, gap: null,
    };
    const R = race || root.TurboRace;
    if (!state || state.phase !== "running" || !R || t.intensity === 0) return empty;
    const fall = fallDanger(state, R, t);
    const rival = rivalDanger(state, t);
    const fallLevel = clamp(fall.level * t.fallWeight, 0, 1);
    const rivalLevel = clamp(rival.level * t.rivalWeight, 0, 1);
    // The worse threat dominates; both at once is a little worse.
    const combined = clamp(
      Math.max(fallLevel, rivalLevel) + 0.25 * Math.min(fallLevel, rivalLevel), 0, 1);
    const level = clamp(combined * t.intensity, 0, 1);
    if (level <= 0) return empty;
    const reason = fallLevel > 0.05 && rivalLevel > 0.05 ? "both"
      : fallLevel >= rivalLevel ? "fall" : "rival";
    return {
      level,
      fall: fallLevel,
      rival: rivalLevel,
      reason,
      direction: reason === "rival" ? rival.direction : fall.direction,
      zoneId: fall.zoneId,
      rivalName: rival.name,
      gap: rival.gap,
    };
  }

  /*
   * Stateful smoothing + visual mapping for the renderer/HUD.  The
   * displayed level rises fast, decays steadily to exactly 0 when the
   * danger clears (no lingering shake), and every output is capped.
   * Reduced motion keeps a faint static vignette only; low quality
   * keeps the same cheap 2D vignette with less camera movement and
   * adds no particles or passes.
   */
  function createDangerTracker(tuning) {
    let t = resolveDangerTuning(tuning);
    let shown = 0;
    let last = dangerLevel(null);
    return {
      get tuning() { return t; },
      setTuning(next) { t = resolveDangerTuning({ ...t, ...(next || {}) }); return t; },
      get level() { return shown; },
      get danger() { return last; },
      reset() { shown = 0; last = dangerLevel(null); },
      update(state, race, dt, options = {}) {
        last = dangerLevel(state, race, t);
        const target = last.level;
        if (!(dt > 0)) {
          shown = target; // still/demo frames show the true level at once
        } else {
          const rate = target > shown ? t.attackRate : t.releaseRate;
          shown += (target - shown) * (1 - Math.exp(-dt * rate));
          if (target === 0 && shown < 0.012) shown = 0;
          shown = clamp(shown, 0, 1);
        }
        const reduced = Boolean(options.reducedMotion);
        const low = options.qualityTier === "low" || options.lowQuality;
        const level = shown;
        return {
          ...last,
          level,
          target,
          vignette: t.maxVignette * Math.pow(level, 1.15)
            * (reduced ? t.reducedMotionScale : 1),
          shake: reduced ? 0 : t.maxShake * level * level * (low ? 0.5 : 1),
          fov: reduced ? 0 : t.maxFov * level * (low ? 0.6 : 1),
          pulseHz: reduced ? 0 : t.pulseHz * (0.55 + 0.45 * level),
          reducedMotion: reduced,
        };
      },
    };
  }

  return { DANGER_TUNING, resolveDangerTuning, dangerLevel, createDangerTracker };
});
