(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevel5 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Level 5 -- three-section comprehensive final, rewritten
   * 2026-12-18 per docs/turbo-level-redesign-research.md.  Its
   * own full tunnel course (finish segment 2686, ~65 seconds),
   * not a slice of the formal track.  Only learned elements,
   * combined: section 1 linked gate + physical fork (plank
   * shortcut vs main hairpin, chosen by steering), section 2
   * periodic bridge + cliff bend + narrow stretch, section 3
   * gate + faster bridge + sprint finale.  Section checkpoints
   * are save points; a fall returns to the nearest safe point
   * inside the section.  Strongest rivals, but no new rule and
   * no unavoidable obstacle.
   */

  const SEGMENT_LENGTH = 200;
  const START_SEGMENT = 8;
  const FINISH_SEGMENT = 2686;
  const FORK_SEGMENT = 408;

  const GATES = Object.freeze([
    Object.freeze({
      id: "level5-gate-1", label: "分流门", color: "#c92a42",
      section: "level5-s1", plateSegments: Object.freeze([226]),
      gateSegment: 248, zoneSegments: 12, initialOpen: "left",
    }),
    Object.freeze({
      id: "level5-cliff-gate", label: "崖门", color: "#e8a13a",
      section: "level5-s3", plateSegments: Object.freeze([1456]),
      gateSegment: 1478, zoneSegments: 12, initialOpen: "right",
    }),
  ]);
  const BRIDGES = Object.freeze([
    Object.freeze({
      id: "level5-bridge-1", label: "升降桥", color: "#1f8a9e",
      section: "level5-s2", bridgeSegment: 734, zoneSegments: 14,
      durations: Object.freeze({ high: 4.6, warning: 0.9, low: 1.8, rising: 0.8 }),
      drop: 0.9,
    }),
    Object.freeze({
      id: "level5-bridge-2", label: "终局升降桥", color: "#7c5cbf",
      section: "level5-s3", bridgeSegment: 1612, zoneSegments: 14,
      durations: Object.freeze({ high: 3, warning: 0.8, low: 1.8, rising: 0.8 }),
      drop: 1.0,
    }),
  ]);
  const SECTIONS = Object.freeze([
    Object.freeze({
      id: "level5-s1", number: 1, name: "段一 · 分流选路",
      focus: "联动分流门加岔口选路：木板桥近道对主路发卡弯",
      startSegment: START_SEGMENT, endSegment: 700,
      checkpointSegment: START_SEGMENT,
      elements: Object.freeze(["E01", "E02", "E03", "E08", "E09", "E10", "E11", "E14", "E15"]),
      rules: Object.freeze(["联动分流门"]),
    }),
    Object.freeze({
      id: "level5-s2", number: 2, name: "段二 · 升降桥时机",
      focus: "周期升降桥时机接悬崖弯道、窄路与加速带",
      startSegment: 700, endSegment: 1440,
      checkpointSegment: 700,
      elements: Object.freeze(["E01", "E02", "E03", "E04", "E07", "E09", "E10", "E12", "E13", "E14", "E15"]),
      rules: Object.freeze(["周期升降桥"]),
    }),
    Object.freeze({
      id: "level5-s3", number: 3, name: "段三 · 连续冲刺",
      focus: "分流门、升降桥、加速带与漂移一次连续组合",
      startSegment: 1440, endSegment: FINISH_SEGMENT,
      checkpointSegment: 1440,
      elements: Object.freeze(["E01", "E02", "E03", "E04", "E05", "E07", "E09", "E10", "E13", "E14", "E15", "E16"]),
      rules: Object.freeze(["联动分流门", "周期升降桥"]),
      finale: true,
    }),
  ]);
  const ROUTES = Object.freeze({
    "level5-gate-1": Object.freeze({ left: "开门侧加速线", right: "开门侧加速线" }),
    "level5-cliff-gate": Object.freeze({ left: "开门侧加速线", right: "开门侧加速线" }),
  });
  const ELEMENTS = Object.freeze([
    "E01", "E02", "E03", "E04", "E05", "E07", "E08", "E09", "E10",
    "E11", "E12", "E13", "E14", "E15", "E16",
  ]);
  const NEW_RULES = Object.freeze(["联动分流门", "周期升降桥"]);
  const FIRST_NEW_ELEMENTS = Object.freeze([]);
  const PRESSURE = 5;
  const RIVAL_TUNING = Object.freeze({
    paceScale: 1.06, frontPaceScale: 1.0,
    catchUpMax: 0.22, easeOffMax: 0.08,
  });

  const CONFIG = Object.freeze({
    id: 5,
    name: "第5关 · 三段综合",
    scene: "tunnel-festival",
    sceneLabel: "隧道与终点看台（完整赛道）",
    pressure: PRESSURE,
    elements: ELEMENTS,
    newRules: NEW_RULES,
    firstNewElement: null,
    formalStartSegment: null,
    gates: GATES,
    bridges: BRIDGES,
    rivalTuning: RIVAL_TUNING,
    intro: "完整隧道赛道，约 65 秒，三段只组合学过的元素：分流门与岔口选路、"
      + "升降桥时机接悬崖窄路、崖门加终局升降桥连续冲刺。段间有存档点，五只对手最强紧追。",
    trackSpec: Object.freeze({
      roads: Object.freeze([
        { straight: 16 },
        { road: [18, 24, 18, 2.4, 10] },
        { straight: 8 },
        { road: [18, 24, 18, -2.8, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, 2.6, 4] },
        { straight: 8 },
        { straight: 12 },
        { mark: "shortcutEntry" },
        { road: [24, 44, 24, 4.2, 8] },
        { mark: "shortcutExit" },
        { straight: 10, hill: -8 },
        { straight: 10 },
        { road: [20, 30, 20, -2.8, 8] },
        { straight: 8 },
        { road: [16, 20, 16, 3.1999999999999997, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, 2.8, 4] },
        { straight: 8 },
        { straight: 12 },
        { road: [20, 30, 20, 4.2, 10] },
        { straight: 8 },
        { road: [18, 24, 18, 2.6, -6] },
        { straight: 8 },
        { road: [22, 30, 22, 2.8, 24] },
        { straight: 10, hill: -12 },
        { road: [20, 26, 20, -2.8, -18] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, 3.0, 8] },
        { straight: 8 },
        { road: [16, 20, 16, -2.6, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, -3.0, 4] },
        { straight: 8 },
        { straight: 20 },
        { road: [16, 22, 16, 3.0, 4] },
        { straight: 8 },
        { straight: 12 },
        { road: [16, 20, 16, 3.0, 6] },
        { straight: 10 },
        { road: [16, 20, 16, -3.0, -6] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, -3.0, 8] },
        { straight: 8 },
        { road: [16, 20, 16, 3.4, -8] },
        { straight: 6 },
        { road: [22, 30, 22, -2.8, 24] },
        { straight: 10, hill: -12 },
        { road: [20, 26, 20, 2.8, -18] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, 3.0, 8] },
        { straight: 8 },
        { road: [16, 20, 16, -2.6, -8] },
        { straight: 6 },
        { straight: 12 },
        { road: [16, 20, 16, -3.0, 6] },
        { straight: 10 },
        { road: [16, 20, 16, 3.0, -6] },
        { straight: 8 },
        { mark: "finish" },
        { straight: 10 },
      ]),
      boosts: Object.freeze([
        { at: 120, lane: -0.45 },
        { at: 282, lane: 0.45 },
        { at: 1246, lane: 0.45 },
        { at: 1512, lane: -0.45 },
        { at: 2150, lane: -0.45 },
      ]),
      shortcut: Object.freeze({
      entryMark: "shortcutEntry", exitMark: "shortcutExit",
    }),
      narrowZones: Object.freeze([
        { id: "narrow-986", kind: "narrow", label: "窄路悬崖", startSeg: 986, endSeg: 1022, halfWidth: 0.60 },
      ]),
      safePoints: Object.freeze([
        { id: "level5-a", label: "隧道安全点", segment: 560, x: 0 },
        { id: "level5-checkpoint-2", label: "段二存档点", segment: 700, x: 0 },
        { id: "level5-b", label: "隧道安全点", segment: 1150, x: 0 },
        { id: "level5-checkpoint-3", label: "段三存档点", segment: 1440, x: 0 },
        { id: "level5-c", label: "隧道安全点", segment: 1950, x: 0 },
        { id: "level5-d", label: "隧道安全点", segment: 2400, x: 0 },
      ]),
      signs: Object.freeze([
        { at: 214, offset: -1.62, text: "分流门" },
        { at: 354, offset: 1.62, text: "岔路：右木板桥快" },
        { at: 354, offset: -1.62, text: "左主路稳" },
        { at: 704, offset: -1.62, text: "升降桥" },
        { at: 842, offset: 1.62, text: "悬崖弯道" },
        { at: 1444, offset: -1.62, text: "崖门" },
        { at: 1582, offset: -1.62, text: "终局升降桥" },
      ]),
    }),
  });

  const LEVEL5 = Object.freeze({
    id: "level-5",
    number: 5,
    name: CONFIG.name,
    scene: "隧道与终点看台",
    pressure: PRESSURE,
    startSegment: START_SEGMENT,
    finishSegment: FINISH_SEGMENT,
    startZ: START_SEGMENT * SEGMENT_LENGTH,
    finishZ: FINISH_SEGMENT * SEGMENT_LENGTH,
    gates: GATES,
    bridges: BRIDGES,
    sections: SECTIONS,
    routes: ROUTES,
    elements: ELEMENTS,
    newRules: NEW_RULES,
    firstNewElements: FIRST_NEW_ELEMENTS,
    rivalTuning: RIVAL_TUNING,
    config: CONFIG,
  });

  const segmentOf = (position) => Math.floor(position / SEGMENT_LENGTH);
  const crossed = (from, to, segment) =>
    segmentOf(from) < segment && segmentOf(to) >= segment;

  function sectionAtSegment(segment) {
    return SECTIONS.find((section) =>
      segment >= section.startSegment && segment < section.endSegment)
      || SECTIONS[SECTIONS.length - 1];
  }

  function createLevel5Race(race) {
    const base = race.createRace({ level: CONFIG });
    return {
      ...base,
      level5: {
        id: LEVEL5.id,
        name: LEVEL5.name,
        startZ: base.position,
        finishZ: LEVEL5.finishZ,
        section: 1,
        sectionStartMs: 0,
        sectionTimesMs: {},
        checkpointsReached: 1,
        checkpointNoticeSeconds: 0,
        seaRoute: null,
        seaChoice: null,
        cliffRoute: null,
        cliffChoice: null,
        fallsBySection: {},
        finishedMs: null,
      },
    };
  }

  function stepLevel5Race(race, state, input, dtSeconds) {
    if (!state.level5) return race.stepRace(state, input, dtSeconds);
    const prev = state;
    let next = race.stepRace(state, input, dtSeconds);
    if (next === prev) return next;
    const level5 = {
      ...next.level5,
      sectionTimesMs: { ...next.level5.sectionTimesMs },
      fallsBySection: { ...next.level5.fallsBySection },
      checkpointNoticeSeconds: Math.max(0,
        (next.level5.checkpointNoticeSeconds || 0)
        - (Number.isFinite(dtSeconds) ? dtSeconds : 0)),
    };
    if ((next.falls || 0) > (prev.falls || 0)) {
      const section = sectionAtSegment(segmentOf(prev.position)).number;
      level5.fallsBySection[section] =
        (level5.fallsBySection[section] || 0) + 1;
    }
    if (prev.phase === "running") {
      if (crossed(prev.position, next.position, FORK_SEGMENT)) {
        const shortcut = next.surface === "shortcut"
          || next.surface === "ramp" || next.playerX > 1;
        level5.seaRoute = shortcut ? "shortcut" : "main";
        level5.seaChoice = shortcut ? "fork-right" : "fork-left";
      }
      const cliffGate = GATES[1];
      if (crossed(prev.position, next.position,
          cliffGate.gateSegment + cliffGate.zoneSegments)) {
        level5.cliffRoute = next.playerX < 0 ? "inside" : "outside";
        level5.cliffChoice = next.playerX < 0 ? "fork-left" : "fork-right";
      }
      for (const section of SECTIONS.slice(1)) {
        if (crossed(prev.position, next.position, section.startSegment)) {
          level5.sectionTimesMs[section.number - 1] =
            next.elapsedMs - level5.sectionStartMs;
          level5.sectionStartMs = next.elapsedMs;
          level5.section = section.number;
          level5.checkpointsReached = Math.max(
            level5.checkpointsReached, section.number);
          level5.checkpointNoticeSeconds = 2.2;
        }
      }
    }
    next = { ...next, level5 };
    if (next.phase === "finished" && level5.finishedMs === null) {
      level5.sectionTimesMs[3] = next.elapsedMs - level5.sectionStartMs;
      level5.finishedMs = next.elapsedMs;
      next = { ...next, level5 };
    }
    return next;
  }

  const ROUTE_LABELS = Object.freeze({
    shortcut: "木板桥近道", main: "主路发卡弯",
    inside: "左侧线", outside: "右侧线",
  });
  const CHOICE_LABELS = Object.freeze({
    "fork-right": "岔口右转选快线",
    "fork-left": "岔口左转选稳线",
  });

  function level5Summary(state) {
    const level5 = state.level5 || {};
    const groups = state.linkedSwitches ? state.linkedSwitches.groups : [];
    return {
      name: LEVEL5.name,
      place: state.finishPosition || null,
      timeMs: level5.finishedMs !== null && level5.finishedMs !== undefined
        ? level5.finishedMs : state.elapsedMs,
      sectionTimesMs: level5.sectionTimesMs || {},
      checkpointsReached: level5.checkpointsReached || 0,
      seaRoute: ROUTE_LABELS[level5.seaRoute] || "未判定",
      seaChoice: CHOICE_LABELS[level5.seaChoice] || "未判定",
      cliffRoute: ROUTE_LABELS[level5.cliffRoute] || "未判定",
      cliffChoice: CHOICE_LABELS[level5.cliffChoice] || "未判定",
      gateFlips: groups.reduce((sum, group) => sum + group.flips, 0),
      boostsHit: (state.boostsHit || []).length,
      falls: state.falls || 0,
      fallsBySection: level5.fallsBySection || {},
    };
  }

  return {
    LEVEL5, GATES, BRIDGES, SECTIONS, ROUTES, ELEMENTS, NEW_RULES,
    FIRST_NEW_ELEMENTS, PRESSURE, RIVAL_TUNING,
    ROUTE_LABELS, CHOICE_LABELS, sectionAtSegment,
    createLevel5Race, stepLevel5Race, level5Summary,
  };
});
