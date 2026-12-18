(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboPeriodicBridge = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Periodic-change rule (#53): the "periodic lifting bridge" fixed
   * by the five-level design table (docs/turbo-five-levels-design.md,
   * #51).
   *
   * A bridge deck rises and falls on a fixed time cycle, independent
   * of the player, so the rhythm can be watched and predicted:
   * high (deck flush with the road, fast line open) -> warning
   * (signal flashes yellow, deck trembles, still passable) -> low
   * (deck dropped, the fast line is broken and a slow sand strip
   * shows under it: crawl through slowly or brake at the bridge
   * head and wait) -> rising (deck climbs back, exit slope only
   * slows you) -> high again.  Default cycle is 8 seconds:
   * 4 high + 1 warning + 2 low + 1 rising.  A snail already on the
   * deck rides it up and down; the bridge never drops or traps it.
   * Falling back to a safe point or restarting the section resets
   * the cycle to its initial phase -- high, passable -- so a retry
   * always starts by seeing the open state.
   *
   * This module is pure logic shared by race.js (physics), the 3D
   * renderer (deck, sand strip, signal lights, sign) and the tests.
   * A level configures as many bridges as it needs -- id, label,
   * colour, bridge position, zone length, the four phase durations,
   * drop height, section -- and reuses this one state machine; no
   * per-level copy of the rule.
   *
   * Positions use race.js units: segment index for the bridge zone,
   * lateral x where the road edge is +/-1.  Heights are a 0..1
   * fraction (1 = flush/high, 0 = fully dropped); the renderer
   * scales it by the configured drop in metres (kept near a metre
   * so the rising deck visibly emerges through the sand strip
   * instead of staying hidden under the road mesh until flush).
   */

  const SEGMENT_LENGTH = 200;      // must match race.js
  const NOTICE_SECONDS = 2.2;      // HUD phase-change notice
  const PHASES = Object.freeze(["high", "warning", "low", "rising"]);
  const DEFAULT_DURATIONS = Object.freeze({
    high: 4, warning: 1, low: 2, rising: 1,
  });
  // The deck eases down over the first part of the low phase (the
  // warning phase is the advance notice; the drop itself is a
  // transition, never a teleport under the snail).
  const LOWER_FRACTION = 0.4;      // of the low phase, capped below
  const LOWER_MAX_SECONDS = 0.6;
  // How far before the bridge head a phase change still raises a
  // HUD notice, in segments: close enough to act on, not spam from
  // the other end of the track.
  const NOTICE_APPROACH_SEGMENTS = 70;

  const PHASE_LABELS = Object.freeze({
    high: "高位", warning: "预警", low: "低位", rising: "上升中",
  });
  // Bridge-head signal: green passable, yellow flashing warning
  // (and solid yellow while rising), red low.  Matches the deck.
  const PHASE_SIGNALS = Object.freeze({
    high: "green", warning: "yellow", low: "red", rising: "yellow",
  });
  const SIGNAL_LABELS = Object.freeze({
    green: "绿灯", yellow: "黄灯", red: "红灯",
  });
  const PHASE_NOTICES = Object.freeze({
    high: "升降桥高位：快线可通行",
    warning: "升降桥预警：即将降下",
    low: "升降桥低位：桥下慢速带，或桥头刹车等待",
    rising: "升降桥上升中：快线即将恢复",
  });

  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const easeInOut01 = (t) => {
    const c = clamp01(t);
    return c * c * (3 - 2 * c);
  };
  const nextPhase = (phase) =>
    PHASES[(PHASES.indexOf(phase) + 1) % PHASES.length];

  /*
   * Minimal validation scene for #53 (not a formal level; #56 builds
   * level 4).  Two bridges on the existing track's opening straights
   * with different cycle timings, zone lengths and drops, enabled
   * only when a race is created with periodic bridges (the ?bridge
   * demo entry in app.js), so the formal single-player track,
   * multiplayer rooms, results and the leaderboard are untouched.
   * The first uses the design table's default 8-second cycle; the
   * second runs a slower 10-second cycle to prove the timing is
   * configuration, not copied logic.
   */
  const VALIDATION_BRIDGES = Object.freeze([
    Object.freeze({
      id: "bridge-teal", label: "升降桥", color: "#1f8a9e",
      section: "validation", bridgeSegment: 34, zoneSegments: 14,
      durations: DEFAULT_DURATIONS, drop: 0.9,
    }),
    Object.freeze({
      id: "bridge-violet", label: "蓝紫升降桥", color: "#7c5cbf",
      section: "validation", bridgeSegment: 148, zoneSegments: 16,
      durations: Object.freeze({ high: 5, warning: 1.5, low: 2.5, rising: 1 }),
      drop: 1.0,
    }),
  ]);

  function normalizeDurations(durations) {
    const d = durations || {};
    const out = {};
    for (const phase of PHASES) {
      const value = Number(d[phase]);
      out[phase] = Number.isFinite(value) && value > 0
        ? Math.max(0.1, value) : DEFAULT_DURATIONS[phase];
    }
    return out;
  }

  function normalizeConfig(config, index) {
    const c = config || {};
    return {
      id: String(c.id || `bridge-${index + 1}`),
      label: String(c.label || `升降桥${index + 1}`),
      color: String(c.color || "#1f8a9e"),
      section: String(c.section || "default"),
      bridgeSegment: Number.isFinite(c.bridgeSegment) ? c.bridgeSegment : 0,
      zoneSegments: Number.isFinite(c.zoneSegments) && c.zoneSegments > 0
        ? c.zoneSegments : 12,
      durations: normalizeDurations(c.durations),
      drop: Number.isFinite(c.drop) && c.drop > 0 ? c.drop : 0.9,
    };
  }

  function cycleSeconds(bridge) {
    return PHASES.reduce((sum, phase) => sum + bridge.durations[phase], 0);
  }

  /* Deck height fraction for a phase at `elapsed` seconds into it.
   * High and warning sit flush; low eases down then rests dropped;
   * rising eases back up to flush exactly as the next high begins. */
  function heightAt(bridge, phase, elapsed) {
    if (phase === "high" || phase === "warning") return 1;
    if (phase === "low") {
      const lower = Math.min(LOWER_MAX_SECONDS,
        bridge.durations.low * LOWER_FRACTION);
      return 1 - easeInOut01(lower > 0 ? elapsed / lower : 1);
    }
    return easeInOut01(bridge.durations.rising > 0
      ? elapsed / bridge.durations.rising : 1);
  }

  function freshBridge(config) {
    return {
      ...config,
      phase: "high",            // initial phase is always high/passable
      phaseElapsed: 0,
      height01: 1,
      cycles: 0,                // completed full cycles
    };
  }

  /* Fresh state for a list of bridge configs (defaults to the
   * validation scene).  Each bridge remembers its config so reset
   * can restore the initial phase without a second copy. */
  function createPeriodicBridges(configs) {
    const list = (Array.isArray(configs) && configs.length
      ? configs : VALIDATION_BRIDGES).map(normalizeConfig);
    return {
      bridges: list.map(freshBridge),
      notice: "",
      noticeSeconds: 0,
      lastChangedId: null,
    };
  }

  function phaseRemaining(bridge) {
    return Math.max(0, bridge.durations[bridge.phase] - bridge.phaseElapsed);
  }

  function bridgeStateLabel(bridge) {
    return `${bridge.label} ${PHASE_LABELS[bridge.phase]}·`
      + `${SIGNAL_LABELS[PHASE_SIGNALS[bridge.phase]]} `
      + `${phaseRemaining(bridge).toFixed(1)}s`;
  }

  /* Is the player close enough to this bridge for a phase change to
   * be worth a HUD notice?  Without a position (pure-rule tests)
   * every change counts. */
  function nearBridge(bridge, position) {
    if (!Number.isFinite(position)) return true;
    const segment = Math.floor(position / SEGMENT_LENGTH);
    return segment >= bridge.bridgeSegment - NOTICE_APPROACH_SEGMENTS
      && segment < bridge.bridgeSegment + bridge.zoneSegments + 10;
  }

  /*
   * Advance every bridge by dt seconds of pure cycle time.  Phase
   * boundaries carry their remainder, so observing many cycles
   * never drifts from the configured period, and a large dt can
   * cross several phases (or whole cycles) in one step.  Returns
   * { state, changed } where changed lists bridges that entered a
   * new phase this step (with their new phase), for HUD/sound
   * feedback.  Pure: the input state is not mutated.
   */
  function stepPeriodicBridges(state, dtSeconds, playerPosition) {
    const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
    const changed = [];
    const bridges = state.bridges.map((bridge) => {
      let { phase, phaseElapsed, cycles } = bridge;
      let remaining = dt;
      let entered = null;
      // Bounded loop: each pass consumes a whole phase, and dt is
      // one physics step in the game; the cap only guards a caller
      // passing an absurd dt from spinning forever.
      for (let guard = 0; guard < 64; guard++) {
        const left = bridge.durations[phase] - phaseElapsed;
        if (remaining < left - 1e-9) {
          phaseElapsed += remaining;
          remaining = 0;
          break;
        }
        remaining -= left;
        phase = nextPhase(phase);
        phaseElapsed = 0;
        entered = phase;
        if (phase === "high") cycles += 1;
        if (remaining <= 0) break;
      }
      if (remaining > 0) phaseElapsed += remaining;
      const next = {
        ...bridge, phase, phaseElapsed, cycles,
        height01: heightAt(bridge, phase, phaseElapsed),
      };
      if (entered) changed.push(next);
      return next;
    });
    const noticed = changed.filter((b) => nearBridge(b, playerPosition));
    const last = noticed[noticed.length - 1];
    return {
      state: {
        bridges,
        notice: last ? PHASE_NOTICES[last.phase] : state.notice,
        noticeSeconds: last ? NOTICE_SECONDS
          : Math.max(0, state.noticeSeconds - dt),
        lastChangedId: last ? last.id : state.lastChangedId,
      },
      changed,
    };
  }

  /*
   * Passability effect at (position, x): inside a bridge zone the
   * deck height decides the action condition.  Flush (high/warning)
   * is ordinary fast road -- no effect.  Dropped (low) is the slow
   * sand strip under the bridge; rising is a partial slope.  The
   * caller caps speed by speedCapFactor (1 = full speed, the low
   * end is grass speed); waiting at the bridge head with the brake
   * is always the alternative, and nothing here can drop or trap
   * the snail.  Returns null outside zones / flush.
   */
  function bridgeEffectAt(state, position, x) {
    const segment = Math.floor(position / SEGMENT_LENGTH);
    for (const bridge of state.bridges) {
      if (segment < bridge.bridgeSegment
          || segment >= bridge.bridgeSegment + bridge.zoneSegments) continue;
      if (Math.abs(x) > 1.05) continue;
      const height01 = bridge.height01;
      return {
        bridgeId: bridge.id,
        phase: bridge.phase,
        height01,
        onBridge: true,
        slow: height01 < 0.98,
        // Smooth cap between grass pace (dropped) and full pace
        // (flush); race.js maps the factor onto its speed range.
        speedCapFactor: easeInOut01(height01),
        surface: `bridge-${bridge.phase}`,
      };
    }
    return null;
  }

  /* Renderer lift (metres above the road surface) for a snail at
   * (position, x): on the flush deck it rides the deck top, on the
   * dropped deck it rests on the sand strip, and in between it
   * rides the deck down/up -- never floating, never sunk.  Null
   * off-bridge, so the formal track renders exactly as before. */
  const DECK_TOP_LIFT = 0.55;
  function bridgeLiftAt(state, position, x) {
    if (!state) return null;
    const effect = bridgeEffectAt(state, position, x);
    return effect ? DECK_TOP_LIFT * effect.height01 : null;
  }

  /* The bridge the HUD should talk about: the one the player is on,
   * else the next one ahead, else the last one passed. */
  function nearestBridge(state, position) {
    if (!state || !state.bridges.length) return null;
    const segment = Math.floor(position / SEGMENT_LENGTH);
    const on = state.bridges.find((b) => segment >= b.bridgeSegment
      && segment < b.bridgeSegment + b.zoneSegments);
    if (on) return on;
    const ahead = state.bridges
      .filter((b) => b.bridgeSegment > segment)
      .sort((a, b) => a.bridgeSegment - b.bridgeSegment)[0];
    return ahead || state.bridges[state.bridges.length - 1];
  }

  /*
   * Failure / restart recovery: reset cycles to the initial phase
   * (high, passable).  With a section id only that section resets;
   * without one, all do.  Cycle counts restart too, so a retried
   * section reads as fresh.
   */
  function resetPeriodicBridges(state, section) {
    return {
      bridges: state.bridges.map((bridge) => (
        section && bridge.section !== section ? bridge : freshBridge(bridge))),
      notice: "",
      noticeSeconds: 0,
      lastChangedId: null,
    };
  }

  return {
    SEGMENT_LENGTH, NOTICE_SECONDS, PHASES, DEFAULT_DURATIONS,
    PHASE_LABELS, PHASE_SIGNALS, SIGNAL_LABELS, PHASE_NOTICES,
    NOTICE_APPROACH_SEGMENTS, DECK_TOP_LIFT,
    VALIDATION_BRIDGES,
    createPeriodicBridges, stepPeriodicBridges, bridgeEffectAt,
    bridgeLiftAt, nearestBridge, resetPeriodicBridges,
    bridgeStateLabel, phaseRemaining, cycleSeconds, heightAt, nextPhase,
  };
});
