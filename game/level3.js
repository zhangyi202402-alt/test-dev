(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevel3 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Level 3 -- fork-choice level, rewritten 2026-12-18 per
   * docs/turbo-level-redesign-research.md.  It is now its own full
   * coast course (finish segment 2216, ~52 seconds), not a slice
   * of the formal track.  The fork is a physical route choice at
   * a signed junction: right onto the plank-bridge shortcut
   * (fast, fall risk) or left around the main hairpin (safe,
   * drift-charge bend) -- chosen by steering, never by bypassing
   * a trigger plate through the grass.  Two linked gates later
   * in the course practise the level-2 rule with a boost behind
   * the open side; a cliff bend and a narrow stretch sit between
   * them with safe points before each danger.  No periodic
   * bridge: that is level 4's first-appearance element.
   */

  const SEGMENT_LENGTH = 200;      // must match race.js
  const START_SEGMENT = 8;
  const FINISH_SEGMENT = 2216;
  const FORK_SEGMENT = 270;        // where the routes have split
  const CLIFF_SEGMENT = 900;       // lane judged after the cliff bend

  const GATES = Object.freeze([
    Object.freeze({
      id: "level3-sea-gate", label: "海门", color: "#f08c2e",
      section: "level3", plateSegments: Object.freeze([578]),
      gateSegment: 600, zoneSegments: 12, initialOpen: "left",
    }),
    Object.freeze({
      id: "level3-cliff-gate", label: "崖门", color: "#9b5de5",
      section: "level3", plateSegments: Object.freeze([1124]),
      gateSegment: 1146, zoneSegments: 12, initialOpen: "right",
    }),
  ]);

  const ROUTES = Object.freeze({
    "level3-sea-gate": Object.freeze({
      left: "开门侧加速线", right: "开门侧加速线",
    }),
    "level3-cliff-gate": Object.freeze({
      left: "开门侧加速线", right: "开门侧加速线",
    }),
  });

  const ELEMENTS = Object.freeze([
    "E01", "E02", "E03", "E04", "E05", "E07", "E08", "E09", "E10",
    "E12", "E13", "E14", "E15",
  ]);
  const FIRST_NEW_ELEMENTS = Object.freeze([]);
  const PRESSURE = 3;
  const RIVAL_TUNING = Object.freeze({ paceScale: 1.0, frontPaceScale: 1.0 });

  /* Engine config: race.createRace({ level: CONFIG }) builds this
   * level's own track from trackSpec, exactly like levels 1-2. */
  const CONFIG = Object.freeze({
    id: 3,
    name: "第3关 · 岔路选择",
    scene: "coast",
    sceneLabel: "海岸桥梁（完整赛道）",
    pressure: PRESSURE,
    elements: ELEMENTS,
    newRules: Object.freeze([]),
    firstNewElement: null,
    formalStartSegment: null,
    gates: GATES,
    rivalTuning: RIVAL_TUNING,
    intro: "完整海岸赛道，约 52 秒。岔口靠转向选路：右转上木板桥近道快但会掉落，"
      + "左转走主路发卡弯稳一点。后面两道联动门走开着的一边吃加速，悬崖弯和窄路前都有安全点。",
    trackSpec: Object.freeze({
      roads: Object.freeze([
        { straight: 16 },
        { road: [18, 24, 18, 2.2, 10] },
        { straight: 8 },
        { road: [18, 24, 18, -2.6, -8] },
        { straight: 6 },
        { straight: 12 },
        { mark: "shortcutEntry" },
        { road: [24, 44, 24, 4.2, 8] },
        { mark: "shortcutExit" },
        { straight: 10, hill: -8 },
        { straight: 10 },
        { road: [20, 30, 20, 2.6, 8] },
        { straight: 8 },
        { road: [16, 20, 16, -2.2, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, -2.6, 4] },
        { straight: 8 },
        { straight: 12 },
        { road: [20, 30, 20, 4.2, 10] },
        { straight: 8 },
        { road: [18, 24, 18, 2.6, -6] },
        { straight: 8 },
        { road: [22, 30, 22, 2.6, 24] },
        { straight: 10, hill: -12 },
        { road: [20, 26, 20, -2.6, -18] },
        { straight: 8 },
        { straight: 20 },
        { road: [16, 22, 16, 2.8, 4] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, -2.8, 8] },
        { straight: 8 },
        { road: [16, 20, 16, 3.1999999999999997, -8] },
        { straight: 6 },
        { straight: 12 },
        { road: [16, 20, 16, 2.8, 6] },
        { straight: 10 },
        { road: [16, 20, 16, -2.8, -6] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, 2.8, 8] },
        { straight: 8 },
        { road: [16, 20, 16, -2.4, -8] },
        { straight: 6 },
        { road: [22, 30, 22, -2.6, 24] },
        { straight: 10, hill: -12 },
        { road: [20, 26, 20, 2.6, -18] },
        { straight: 8 },
        { straight: 12 },
        { road: [16, 20, 16, -2.8, 6] },
        { straight: 10 },
        { road: [16, 20, 16, 2.8, -6] },
        { straight: 8 },
        { mark: "finish" },
        { straight: 10 },
      ]),
      boosts: Object.freeze([
        { at: 120, lane: -0.45 },
        { at: 634, lane: 0.45 },
        { at: 1180, lane: -0.45 },
        { at: 1634, lane: 0.45 },
        { at: 1980, lane: -0.45 },
      ]),
      shortcut: Object.freeze({
      entryMark: "shortcutEntry", exitMark: "shortcutExit",
    }),
      narrowZones: Object.freeze([
        { id: "narrow-848", kind: "narrow", label: "窄路悬崖", startSeg: 848, endSeg: 884, halfWidth: 0.60 },
      ]),
      safePoints: Object.freeze([
        { id: "level3-a", label: "海岸安全点", segment: 420, x: 0 },
        { id: "level3-b", label: "海岸安全点", segment: 1000, x: 0 },
        { id: "level3-c", label: "海岸安全点", segment: 1450, x: 0 },
        { id: "level3-d", label: "海岸安全点", segment: 1900, x: 0 },
      ]),
      signs: Object.freeze([
        { at: 216, offset: 1.62, text: "岔路：右木板桥快" },
        { at: 216, offset: -1.62, text: "左主路稳" },
        { at: 566, offset: -1.62, text: "海门：走开着的一边" },
        { at: 704, offset: 1.62, text: "悬崖弯道" },
        { at: 1112, offset: -1.62, text: "崖门" },
      ]),
    }),
  });

  const LEVEL3 = Object.freeze({
    id: "level-3",
    number: 3,
    name: CONFIG.name,
    scene: "海岸桥梁",
    pressure: PRESSURE,
    startSegment: START_SEGMENT,
    finishSegment: FINISH_SEGMENT,
    startZ: START_SEGMENT * SEGMENT_LENGTH,
    finishZ: FINISH_SEGMENT * SEGMENT_LENGTH,
    gates: GATES,
    routes: ROUTES,
    elements: ELEMENTS,
    firstNewElements: FIRST_NEW_ELEMENTS,
    rivalTuning: RIVAL_TUNING,
    config: CONFIG,
  });

  function createLevel3Race(race) {
    const base = race.createRace({ level: CONFIG });
    return {
      ...base,
      level3: {
        id: LEVEL3.id,
        name: LEVEL3.name,
        startZ: base.position,
        finishZ: LEVEL3.finishZ,
        choices: { seaGate: null, cliffGate: null },
        routesTaken: { seaGate: null, cliffGate: null },
        finishedMs: null,
      },
    };
  }

  const segmentOf = (position) => Math.floor(position / SEGMENT_LENGTH);
  const crossed = (from, to, segment) =>
    segmentOf(from) < segment && segmentOf(to) >= segment;

  function stepLevel3Race(race, state, input, dtSeconds) {
    if (!state.level3) return race.stepRace(state, input, dtSeconds);
    const prev = state;
    let next = race.stepRace(state, input, dtSeconds);
    if (next === prev) return next;
    const level3 = {
      ...next.level3,
      choices: { ...next.level3.choices },
      routesTaken: { ...next.level3.routesTaken },
    };
    if (prev.phase === "running") {
      // The fork choice itself: on/near the planks past the
      // junction means the shortcut, otherwise the main road.
      if (crossed(prev.position, next.position, FORK_SEGMENT)) {
        const shortcut = next.surface === "shortcut"
          || next.surface === "ramp" || next.playerX > 1;
        level3.routesTaken.seaGate = shortcut ? "shortcut" : "main";
        level3.choices.seaGate = shortcut ? "fork-right" : "fork-left";
      }
      if (crossed(prev.position, next.position, CLIFF_SEGMENT)) {
        level3.routesTaken.cliffGate = next.playerX < 0 ? "inside" : "outside";
        level3.choices.cliffGate = next.playerX < 0 ? "fork-left" : "fork-right";
      }
    }
    next = { ...next, level3 };
    if (next.phase === "finished" && level3.finishedMs === null) {
      next = { ...next, level3: { ...level3, finishedMs: next.elapsedMs } };
    }
    return next;
  }

  const ROUTE_LABELS = Object.freeze({
    shortcut: "木板桥近道", main: "主路发卡弯",
    inside: "悬崖内侧线", outside: "悬崖外侧线",
  });
  const CHOICE_LABELS = Object.freeze({
    "fork-right": "岔口右转选快线",
    "fork-left": "岔口左转选稳线",
  });

  function level3Summary(state) {
    const level3 = state.level3 || {};
    const groups = state.linkedSwitches ? state.linkedSwitches.groups : [];
    return {
      name: LEVEL3.name,
      place: state.finishPosition || null,
      timeMs: level3.finishedMs !== null && level3.finishedMs !== undefined
        ? level3.finishedMs : state.elapsedMs,
      seaRoute: ROUTE_LABELS[level3.routesTaken?.seaGate] || "未判定",
      cliffRoute: ROUTE_LABELS[level3.routesTaken?.cliffGate] || "未判定",
      seaChoice: CHOICE_LABELS[level3.choices?.seaGate] || "未判定",
      cliffChoice: CHOICE_LABELS[level3.choices?.cliffGate] || "未判定",
      gateFlips: groups.reduce((sum, group) => sum + group.flips, 0),
      shortcutUsed: Boolean(state.shortcutUsed),
      boostHit: (state.boostsHit || []).length > 0,
      falls: state.falls || 0,
    };
  }

  return {
    LEVEL3, GATES, ROUTES, ELEMENTS, FIRST_NEW_ELEMENTS, PRESSURE,
    RIVAL_TUNING, ROUTE_LABELS, CHOICE_LABELS,
    createLevel3Race, stepLevel3Race, level3Summary,
  };
});
