(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevel4 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Level 4 -- periodic-bridge level, rewritten 2026-12-18 per
   * docs/turbo-level-redesign-research.md.  Its own full desert
   * course (finish segment 2452, ~59 seconds), not a slice of
   * the formal track.  The new rule is taught first on a bridge
   * with a long green phase, practised on a normal cycle, then
   * combined with a linked gate after the mid checkpoint, and
   * finished with a faster cycle.  Bridges are ~330-530
   * segments apart with a sign before each; a low bridge is a
   * slow strip, never a fall or a dead end.  Running far off
   * the desert edge (|x| >= 2.05) respawns at the last save
   * point with guardrail protection.
   */

  const SEGMENT_LENGTH = 200;
  const START_SEGMENT = 8;
  const FINISH_SEGMENT = 2452;
  const CHECKPOINT_SEGMENT = 1068;
  const SUPPLY_BOOST_SECONDS = 1.4;
  const DESERT_EDGE_X = 2.05;

  const BRIDGES = Object.freeze([
    Object.freeze({
      id: "level4-teach-bridge", label: "教学升降桥", color: "#1f8a9e",
      section: "level4", bridgeSegment: 244, zoneSegments: 14,
      durations: Object.freeze({ high: 9, warning: 1.2, low: 2, rising: 1 }),
      drop: 0.9,
    }),
    Object.freeze({
      id: "level4-bridge-2", label: "升降桥", color: "#2a9d8f",
      section: "level4", bridgeSegment: 576, zoneSegments: 14,
      durations: Object.freeze({ high: 6.5, warning: 1, low: 2, rising: 1 }),
      drop: 0.9,
    }),
    Object.freeze({
      id: "level4-formal-bridge", label: "正式升降桥", color: "#d97706",
      section: "level4", bridgeSegment: 1102, zoneSegments: 14,
      durations: Object.freeze({ high: 5.2, warning: 0.9, low: 1.8, rising: 0.8 }),
      drop: 1.0,
    }),
    Object.freeze({
      id: "level4-fast-bridge", label: "快周期升降桥", color: "#c92a42",
      section: "level4", bridgeSegment: 1572, zoneSegments: 14,
      durations: Object.freeze({ high: 3.4, warning: 0.8, low: 1.8, rising: 0.8 }),
      drop: 1.0,
    }),
  ]);
  const GATES = Object.freeze([
    Object.freeze({
      id: "level4-desert-gate", label: "沙门", color: "#9b5de5",
      section: "level4", plateSegments: Object.freeze([1222]),
      gateSegment: 1244, zoneSegments: 12, initialOpen: "right",
    }),
  ]);
  const ROUTES = Object.freeze({
    "level4-desert-gate": Object.freeze({
      left: "开门侧加速线", right: "开门侧加速线",
    }),
  });
  const ELEMENTS = Object.freeze([
    "E01", "E02", "E03", "E04", "E05", "E07", "E09", "E10",
    "E11", "E14", "E15",
  ]);
  const FIRST_NEW_ELEMENTS = Object.freeze(["周期升降桥"]);
  const PRESSURE = 4;
  const RIVAL_TUNING = Object.freeze({ paceScale: 1.02, frontPaceScale: 1.0 });

  const CONFIG = Object.freeze({
    id: 4,
    name: "第4关 · 周期变化",
    scene: "desert",
    sceneLabel: "沙漠坡地（完整赛道）",
    pressure: PRESSURE,
    elements: ELEMENTS,
    newRules: Object.freeze(["周期升降桥"]),
    firstNewElement: "周期升降桥",
    formalStartSegment: null,
    gates: GATES,
    bridges: BRIDGES,
    rivalTuning: RIVAL_TUNING,
    intro: "完整沙漠赛道，约 59 秒。新规则只有周期升降桥：先在长绿灯教学桥看懂节奏——"
      + "绿灯高位可通行、黄灯预警即将降下、红灯低位只剩桥下慢速带——再过正式桥和快周期桥，"
      + "中段有存档补给，沙门走开着的一边吃加速。",
    trackSpec: Object.freeze({
      roads: Object.freeze([
        { straight: 16 },
        { road: [18, 24, 18, 2.4, 10] },
        { straight: 8 },
        { road: [18, 24, 18, -2.6, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, 2.2, 4] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, 2.6, 8] },
        { straight: 8 },
        { road: [16, 20, 16, -2.2, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, -2.6, 4] },
        { straight: 8 },
        { road: [22, 30, 22, 2.6, 24] },
        { straight: 10, hill: -12 },
        { road: [20, 26, 20, -2.6, -18] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, -2.8, 8] },
        { straight: 8 },
        { road: [16, 20, 16, 3.1999999999999997, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, 2.8, 4] },
        { straight: 8 },
        { straight: 20 },
        { road: [16, 22, 16, -2.8, 4] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, 2.8, 8] },
        { straight: 8 },
        { road: [16, 20, 16, -2.4, -8] },
        { straight: 6 },
        { straight: 20 },
        { road: [16, 22, 16, -3.0, 4] },
        { straight: 8 },
        { straight: 12 },
        { road: [16, 20, 16, 3.0, 6] },
        { straight: 10 },
        { road: [16, 20, 16, -3.0, -6] },
        { straight: 8 },
        { straight: 10 },
        { road: [20, 30, 20, -2.8, 8] },
        { straight: 8 },
        { road: [16, 20, 16, 3.1999999999999997, -8] },
        { straight: 6 },
        { road: [22, 30, 22, 2.8, 24] },
        { straight: 10, hill: -12 },
        { road: [20, 26, 20, -2.8, -18] },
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
        { at: 120, lane: 0.45 },
        { at: 874, lane: -0.45 },
        { at: 1278, lane: -0.45 },
        { at: 1900, lane: 0.45 },
      ]),
      shortcut: null,
      narrowZones: Object.freeze([
        // none
      ]),
      safePoints: Object.freeze([
        { id: "level4-a", label: "沙漠安全点", segment: 470, x: 0 },
        { id: "level4-checkpoint", label: "中段存档点", segment: 1068, x: 0 },
        { id: "level4-b", label: "沙漠安全点", segment: 1450, x: 0 },
        { id: "level4-c", label: "沙漠安全点", segment: 2050, x: 0 },
      ]),
      signs: Object.freeze([
        { at: 214, offset: -1.62, text: "教学升降桥：看信号灯" },
        { at: 546, offset: -1.62, text: "升降桥" },
        { at: 1072, offset: -1.62, text: "正式升降桥" },
        { at: 1210, offset: -1.62, text: "沙门" },
        { at: 1542, offset: -1.62, text: "快周期升降桥" },
      ]),
    }),
  });

  const LEVEL4 = Object.freeze({
    id: "level-4",
    number: 4,
    name: CONFIG.name,
    scene: "沙漠坡地",
    pressure: PRESSURE,
    startSegment: START_SEGMENT,
    finishSegment: FINISH_SEGMENT,
    checkpointSegment: CHECKPOINT_SEGMENT,
    startZ: START_SEGMENT * SEGMENT_LENGTH,
    finishZ: FINISH_SEGMENT * SEGMENT_LENGTH,
    checkpointZ: CHECKPOINT_SEGMENT * SEGMENT_LENGTH,
    bridges: BRIDGES,
    gates: GATES,
    routes: ROUTES,
    elements: ELEMENTS,
    firstNewElements: FIRST_NEW_ELEMENTS,
    rivalTuning: RIVAL_TUNING,
    config: CONFIG,
  });

  const segmentOf = (position) => Math.floor(position / SEGMENT_LENGTH);
  const crossed = (from, to, segment) =>
    segmentOf(from) < segment && segmentOf(to) >= segment;

  function objectiveLabel(state) {
    const segment = segmentOf(state.position);
    if (segment < BRIDGES[0].bridgeSegment + BRIDGES[0].zoneSegments)
      return "前段教学：看信号灯和倒计时，绿灯过桥、黄灯预警、红灯桥下慢速带";
    if (segment < CHECKPOINT_SEGMENT)
      return "练习升降桥节奏，到中段存档补给点";
    if (segment < BRIDGES[2].bridgeSegment + BRIDGES[2].zoneSegments)
      return "正式目标 1/2：正式升降桥——抢高位、桥头刹车等桥升起，或慢速带通过";
    if (segment < GATES[0].gateSegment + GATES[0].zoneSegments)
      return "正式目标 2/2：沙门——压板后走开着的一边吃加速";
    if (segment < BRIDGES[3].bridgeSegment + BRIDGES[3].zoneSegments)
      return "快周期升降桥：节奏更快，看清信号再进桥";
    return "冲向终点";
  }

  function createLevel4Race(race) {
    const base = race.createRace({ level: CONFIG });
    return {
      ...base,
      level4: {
        id: LEVEL4.id,
        name: LEVEL4.name,
        startZ: base.position,
        finishZ: LEVEL4.finishZ,
        checkpointZ: LEVEL4.checkpointZ,
        checkpointReached: false,
        supplyTaken: false,
        teachEntryPhase: null,
        formalEntryPhase: null,
        gateChoice: null,
        gateRoute: null,
        respawns: 0,
        notice: "",
        noticeSeconds: 0,
        finishedMs: null,
      },
    };
  }

  function respawn(race, state, level4) {
    const atCheckpoint = level4.checkpointReached;
    const backZ = atCheckpoint ? LEVEL4.checkpointZ : state.track.startZ;
    let next = {
      ...state,
      position: backZ,
      playerX: 0,
      speed: race.RESPAWN_SPEED,
      boostSeconds: 0,
      driftCharge: 0,
      drifting: false,
      surface: race.surfaceAt(backZ, 0, state.track),
      falls: (state.falls || 0) + 1,
      respawnNoticeSeconds: 2.2,
      guardZoneId: "level4-desert-edge",
      guardUntilZ: atCheckpoint ? LEVEL4.finishZ : LEVEL4.checkpointZ,
      guardMinX: -1.15,
      guardMaxX: 1.15,
      lastFallZoneId: "level4-desert-edge",
    };
    if (next.periodicBridges && race.PeriodicBridge)
      next = { ...next, periodicBridges:
        race.PeriodicBridge.resetPeriodicBridges(next.periodicBridges) };
    if (next.linkedSwitches && race.LinkedSwitch)
      next = { ...next, linkedSwitches:
        race.LinkedSwitch.resetLinkedSwitches(next.linkedSwitches) };
    if (!next.multiplayer) {
      const rank = race.racePosition(next);
      if (rank !== next.rank) {
        next = { ...next, rank, rankDelta: (next.rank || rank) - rank,
          rankNoticeSeconds: race.RANK_NOTICE_SECONDS };
      }
    }
    return {
      ...next,
      level4: {
        ...level4,
        teachEntryPhase: atCheckpoint ? level4.teachEntryPhase : null,
        formalEntryPhase: null,
        gateChoice: null,
        gateRoute: null,
        respawns: level4.respawns + 1,
        notice: atCheckpoint
          ? "冲出沙坡了！已回到中段存档点继续"
          : "冲出沙坡了！已回到本关起点继续",
        noticeSeconds: 2.2,
      },
    };
  }

  function stepLevel4Race(race, state, input, dtSeconds) {
    if (!state.level4) return race.stepRace(state, input, dtSeconds);
    const prev = state;
    let next = race.stepRace(state, input, dtSeconds);
    if (next === prev) return next;
    let level4 = {
      ...next.level4,
      noticeSeconds: Math.max(0, (next.level4.noticeSeconds || 0)
        - (Number.isFinite(dtSeconds) ? dtSeconds : 0)),
    };
    if (level4.noticeSeconds <= 0) level4.notice = "";
    const physicsFell = (next.falls || 0) > (prev.falls || 0);
    const offDesertEdge = prev.phase === "running"
      && next.phase === "running"
      && Math.abs(next.playerX) >= DESERT_EDGE_X
      && segmentOf(next.position) < FINISH_SEGMENT;
    if (physicsFell || offDesertEdge) {
      const base = physicsFell
        ? { ...next, falls: (next.falls || 1) - 1 } : next;
      return respawn(race, base, level4);
    }
    if (prev.phase === "running" && next.phase === "running") {
      if (!level4.checkpointReached
          && crossed(prev.position, next.position, CHECKPOINT_SEGMENT)) {
        level4 = { ...level4, checkpointReached: true, supplyTaken: true,
          notice: "中段存档点：已存档，补给加速！失败从这里继续",
          noticeSeconds: 2.2 };
        next = { ...next, boostSeconds:
          Math.max(next.boostSeconds, SUPPLY_BOOST_SECONDS) };
      }
      const bridges = next.periodicBridges
        ? next.periodicBridges.bridges : [];
      if (crossed(prev.position, next.position, BRIDGES[0].bridgeSegment)
          && bridges[0])
        level4 = { ...level4, teachEntryPhase: bridges[0].phase };
      if (crossed(prev.position, next.position, BRIDGES[2].bridgeSegment)
          && bridges[2])
        level4 = { ...level4, formalEntryPhase: bridges[2].phase };
      if (crossed(prev.position, next.position, GATES[0].plateSegments[0]))
        level4 = { ...level4,
          gateChoice: Math.abs(next.playerX) <= 1 ? "press" : "bypass" };
      if (crossed(prev.position, next.position,
          GATES[0].gateSegment + GATES[0].zoneSegments))
        level4 = { ...level4,
          gateRoute: next.playerX < 0 ? "outside" : "inside" };
    }
    next = { ...next, level4 };
    if (next.phase === "finished" && level4.finishedMs === null) {
      next = { ...next, level4: { ...level4, finishedMs: next.elapsedMs } };
    }
    return next;
  }

  const PHASE_LABELS = Object.freeze({
    high: "高位绿灯", warning: "黄灯预警", low: "低位红灯", rising: "上升中",
  });
  const ROUTE_LABELS = Object.freeze({
    outside: "左侧线", inside: "右侧线",
  });
  const CHOICE_LABELS = Object.freeze({
    press: "压板后走开门侧",
    bypass: "绕开触发板",
  });

  function level4Summary(state) {
    const level4 = state.level4 || {};
    const groups = state.linkedSwitches ? state.linkedSwitches.groups : [];
    return {
      name: LEVEL4.name,
      place: state.finishPosition || null,
      timeMs: level4.finishedMs !== null && level4.finishedMs !== undefined
        ? level4.finishedMs : state.elapsedMs,
      teachEntry: PHASE_LABELS[level4.teachEntryPhase] || "未判定",
      formalEntry: PHASE_LABELS[level4.formalEntryPhase] || "未判定",
      gateRoute: ROUTE_LABELS[level4.gateRoute] || "未判定",
      gateChoice: CHOICE_LABELS[level4.gateChoice] || "未判定",
      checkpointReached: Boolean(level4.checkpointReached),
      supplyTaken: Boolean(level4.supplyTaken),
      gateFlips: groups.reduce((sum, group) => sum + group.flips, 0),
      boostHit: (state.boostsHit || []).length > 0,
      falls: state.falls || 0,
      respawns: level4.respawns || 0,
    };
  }

  return {
    LEVEL4, BRIDGES, GATES, ROUTES, ELEMENTS, FIRST_NEW_ELEMENTS, PRESSURE,
    RIVAL_TUNING, CHECKPOINT_SEGMENT, DESERT_EDGE_X,
    SUPPLY_BOOST_SECONDS, PHASE_LABELS, ROUTE_LABELS, CHOICE_LABELS,
    objectiveLabel, createLevel4Race, stepLevel4Race, level4Summary,
  };
});
