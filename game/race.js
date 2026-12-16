(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboRace = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BOOSTS = [
    { progress: 0.18, lane: -0.4 },
    { progress: 0.45, lane: 0.3 },
    { progress: 0.76, lane: -0.2 },
  ];
  const CURVES = [[0.12, 0.34], [0.42, 0.62], [0.7, 0.88]];
  const SHORTCUT = { entry: 0.55, exit: 0.63, lane: 0.35 };
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function createRace() {
    return {
      phase: "ready", progress: 0, lane: 0, elapsedMs: 0,
      boostSeconds: 0, boostsHit: [], shortcutTaken: false,
      shortcutChecked: false,
    };
  }

  function startRace(state) {
    return state.phase === "ready" ? { ...state, phase: "running" } : state;
  }

  function restartRace() { return createRace(); }

  function idealLane(progress) {
    return Math.sin(progress * Math.PI * 5) * 0.55;
  }

  function stepRace(state, input = {}, dtSeconds = 0) {
    const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, 2) : 0;
    if (state.phase !== "running" || dt === 0) return state;

    const steering = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const lane = clamp(
      state.lane + steering * (input.drift ? 2.8 : 1.7) * dt, -1, 1
    );
    const inCurve = CURVES.some(([a, b]) => state.progress >= a && state.progress <= b);
    const linePenalty = 1 - Math.min(0.25, Math.abs(lane - idealLane(state.progress)) * 0.16);
    const driftFactor = input.drift ? (inCurve ? 1.08 : 0.76) : 1;
    const boostFactor = state.boostSeconds > 0 ? 1.6 : 1;
    let progress = state.progress + 0.036 * linePenalty * driftFactor * boostFactor * dt;
    let boostSeconds = Math.max(0, state.boostSeconds - dt);
    const boostsHit = [...state.boostsHit];

    BOOSTS.forEach((boost, index) => {
      if (!boostsHit.includes(index) && state.progress < boost.progress &&
          progress >= boost.progress && Math.abs(lane - boost.lane) <= 0.38) {
        boostsHit.push(index);
        boostSeconds = Math.max(boostSeconds, 2.5);
      }
    });

    let { shortcutTaken, shortcutChecked } = state;
    if (!shortcutChecked && state.progress < SHORTCUT.entry && progress >= SHORTCUT.entry) {
      shortcutChecked = true;
      if (lane >= SHORTCUT.lane) {
        shortcutTaken = true;
        progress = Math.max(progress, SHORTCUT.exit);
      }
    }

    progress = clamp(progress, 0, 1);
    return {
      ...state, progress, lane, boostSeconds, boostsHit,
      shortcutTaken, shortcutChecked,
      elapsedMs: state.elapsedMs + dt * 1000,
      phase: progress >= 1 ? "finished" : "running",
    };
  }

  return { BOOSTS, SHORTCUT, createRace, startRace, restartRace, stepRace, idealLane };
});
