(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevel4 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Level 4 -- periodic-change level (#56), per the five-level
   * design table (docs/turbo-five-levels-design.md, #51): desert
   * slopes, target pressure 4/5, and the periodic lifting bridge
   * (#53) as the only first-appearance element.  It is a
   * self-contained level module on the existing track's desert
   * section (downhill right bend, long left bend, short straight
   * into the final right bend), entered independently with
   * ?level=4.  It reuses the existing race physics, the #53
   * periodic-bridge rule and the #52 linked split-gate rule
   * as-is -- no new engine, no new key.
   *
   * Layout, in driving order:
   *
   *   前段教学 (low pressure): the 教学升降桥 on the gentle entry
   *   of the downhill bend.  Its cycle is short (5s) and starts
   *   high, so a driver who simply drives the line sees the
   *   signal turn green -> yellow flashing on the approach and
   *   crosses while it is still passable; the HUD pill counts
   *   down every phase and the bridge-head signal matches it.
   *   There is no gate, no cliff and no fall in this section --
   *   the worst outcome is the slow sand strip.  The periodic
   *   rule is the only new thing here; the linked gate is NOT
   *   stacked into the teaching section.
   *
   *   中段存档/补给: crossing segment 770 (start of the left
   *   bend) banks the checkpoint and grants a supply boost.
   *   From then on a failure respawns at the checkpoint, never
   *   back at the level start.
   *
   *   两段式正式目标, after the rhythm is understood:
   *   stage 1 is the 正式升降桥 in the long left bend -- judge
   *   the phase from the signal/HUD and rush the high deck,
   *   brake at the bridge head and wait for it to rise, or
   *   crawl the low sand strip; stage 2 is one linked split
   *   gate (沙岔门, a recurrence from level 2/3, not a new
   *   element) on the straight into the final bend: staying on
   *   the road through both plates keeps the inside fast line
   *   open, bypassing exactly one plate through the grass opens
   *   the safe outside line at grass-speed cost.
   *
   * Failure in this level is running off the desert slope edge
   * (|x| beyond DESERT_EDGE_X, well past the slow grass): the
   * racer tumbles down the slope and returns to the last save
   * point (level start before the checkpoint, the checkpoint
   * after it) with guardrail protection, and the bridges/gate
   * reset to their initial state (bridge cycle back to
   * high/passable), exactly the E14 recovery the other levels
   * use.  Pressure 4/5 comes from strong rivals (formal-track
   * pace, above level 3's medium), the bridge timing decision
   * in a bend, and the gate choice -- not from more obstacles
   * or higher speed.
   *
   * Registration is deliberately minimal and decoupled from the
   * level 1/2 work (#54): this module only exposes a config plus
   * create/step/summary helpers; app.js wires ?level=4 to them.
   * Serialising all five levels into one progression is #58.
   */

  const SEGMENT_LENGTH = 200;      // must match race.js
  const START_SEGMENT = 684;       // desert section entry, boost pad at 688
  const FINISH_SEGMENT = 884;      // desert exit, before the tunnel cliff bend
  const CHECKPOINT_SEGMENT = 770;  // mid save/supply point, left-bend entry
  const BOOST_PAD_ID = 2;          // race.js boostPads[2], segment 688
  const SUPPLY_BOOST_SECONDS = 1.4;
  // Past the slow grass is the slope edge: a failure (E14), not a
  // shortcut.  The road edge is |x| = 1, grass slows from there.
  const DESERT_EDGE_X = 2.05;

  const BRIDGES = Object.freeze([
    Object.freeze({
      id: "level4-teach-bridge", label: "教学升降桥", color: "#1f8a9e",
      section: "level4", bridgeSegment: 712, zoneSegments: 12,
      // Short teaching cycle: green on the approach, yellow
      // flashing as you reach it, still passable -- the rhythm
      // is visible in one pass without waiting a full cycle.
      durations: Object.freeze({ high: 1.4, warning: 0.9, low: 1.8, rising: 0.9 }),
      drop: 0.9,
    }),
    Object.freeze({
      id: "level4-formal-bridge", label: "正式升降桥", color: "#d97706",
      section: "level4", bridgeSegment: 806, zoneSegments: 16,
      // A clean run meets it in warning and must rush; a slower
      // run meets it low and chooses crawl vs brake-and-wait.
      durations: Object.freeze({ high: 3.6, warning: 0.9, low: 1.7, rising: 0.8 }),
      drop: 1.0,
    }),
  ]);

  /* One linked gate, only in the second formal stage -- never in
   * the teaching section.  Starts on the inside (right) fast
   * line; pressing both plates keeps it there, bypassing one
   * opens the safe outside (left) line. */
  const GATES = Object.freeze([
    Object.freeze({
      id: "level4-desert-gate", label: "沙岔门", color: "#9b5de5",
      section: "level4", plateSegments: Object.freeze([848, 856]),
      gateSegment: 864, zoneSegments: 10, initialOpen: "right",
    }),
  ]);

  const ROUTES = Object.freeze({
    "level4-desert-gate": Object.freeze({
      left: "外侧安全线", right: "内侧快线",
    }),
  });

  const ELEMENTS = Object.freeze([
    "E01", "E02", "E03", "E04", "E05", "E07", "E09", "E10",
    "E11", "E14", "E15",
  ]);
  const FIRST_NEW_ELEMENTS = Object.freeze(["周期升降桥"]);
  const PRESSURE = 4;              // of 5, per the design table

  /* Strong rivals (E15): formal-track pace, above level 3's
   * medium 0.96; the front-only boost of the formal track does
   * not apply out here in the desert. */
  const RIVAL_TUNING = Object.freeze({ paceScale: 1.0, frontPaceScale: 1.0 });

  const LEVEL4 = Object.freeze({
    id: "level-4",
    number: 4,
    name: "第4关 · 周期变化",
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
  });

  const segmentOf = (position) => Math.floor(position / SEGMENT_LENGTH);
  const crossed = (from, to, segment) =>
    segmentOf(from) < segment && segmentOf(to) >= segment;

  /*
   * The objective the HUD shows, derived from where the racer is
   * so it is always in step with the road (and with demo poses):
   * teach the cycle first, then the two formal stages in order.
   */
  function objectiveLabel(state) {
    const segment = segmentOf(state.position);
    if (segment < BRIDGES[0].bridgeSegment + BRIDGES[0].zoneSegments)
      return "前段教学：看信号灯和倒计时，绿灯过桥、黄灯预警、红灯桥下慢速带";
    if (segment < CHECKPOINT_SEGMENT)
      return "教学完成：到中段存档补给点";
    if (segment < BRIDGES[1].bridgeSegment + BRIDGES[1].zoneSegments)
      return "正式目标 1/2：正式升降桥——抢高位、桥头刹车等桥升起，或慢速带通过";
    if (segment < GATES[0].gateSegment + GATES[0].zoneSegments)
      return "正式目标 2/2：沙岔门——连压两板走内侧快线，绕开一块开外侧安全线";
    return "冲向终点";
  }

  /*
   * Fresh level-4 race on the shared race model.  `race` is the
   * TurboRace API (window.TurboRace in the page, require() in
   * tests), so this module never copies physics.  The player and
   * the rival grid move to the level start.
   */
  function createLevel4Race(race) {
    const base = race.createRace({
      periodicBridges: BRIDGES.map((bridge) => ({
        ...bridge, durations: { ...bridge.durations },
      })),
      linkedSwitches: GATES.map((gate) => ({ ...gate })),
      rivalTuning: { ...RIVAL_TUNING },
    });
    const startZ = LEVEL4.startZ;
    return {
      ...base,
      position: startZ,
      playerX: 0,
      rivals: base.rivals.map((rival) => ({
        ...rival,
        position: startZ + (rival.grid - race.START_Z),
      })),
      level4: {
        id: LEVEL4.id,
        name: LEVEL4.name,
        startZ,
        finishZ: LEVEL4.finishZ,
        checkpointZ: LEVEL4.checkpointZ,
        checkpointReached: false,
        supplyTaken: false,
        // Phase each bridge was in when the racer entered it, and
        // the gate choice/route actually taken, for the summary.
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

  /* Failure recovery (E14): back to the last save point -- the
   * mid checkpoint once banked, else the level start -- with
   * guardrail protection, and bridges/gate reset to their
   * initial state so the retry sees the bridge high/passable. */
  function respawn(race, state, level4) {
    const atCheckpoint = level4.checkpointReached;
    const backZ = atCheckpoint ? LEVEL4.checkpointZ : LEVEL4.startZ;
    let next = {
      ...state,
      position: backZ,
      playerX: 0,
      speed: race.RESPAWN_SPEED,
      boostSeconds: 0,
      driftCharge: 0,
      drifting: false,
      surface: race.surfaceAt(backZ, 0),
      falls: (state.falls || 0) + 1,
      respawnNoticeSeconds: 2.2,
      guardZoneId: "level4-desert-edge",
      // Guardrails run to the next save point (checkpoint, then
      // finish), so even a driver who keeps steering into the
      // slope edge still makes progress instead of looping.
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

  /*
   * One physics step of level 4: delegate to race.stepRace, then
   * bank the mid checkpoint/supply, record bridge entries and
   * the gate choice, turn a desert-edge exit into a save-point
   * respawn, and finish at the level line instead of the formal
   * track's.  Pure like stepRace: the input state is not mutated.
   */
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

    // A physics fall (none is placed in the desert, but never let
    // a respawn leave the level) counts as a level failure too.
    const physicsFell = (next.falls || 0) > (prev.falls || 0);
    const offDesertEdge = prev.phase === "running"
      && next.phase === "running"
      && Math.abs(next.playerX) >= DESERT_EDGE_X
      && segmentOf(next.position) >= START_SEGMENT
      && segmentOf(next.position) < FINISH_SEGMENT;
    if (physicsFell || offDesertEdge) {
      // stepRace already counted a physics fall; respawn() counts
      // its own, so undo that one first to avoid double-counting.
      const base = physicsFell
        ? { ...next, falls: (next.falls || 1) - 1 } : next;
      return respawn(race, base, level4);
    }

    if (prev.phase === "running" && next.phase === "running") {
      // Mid checkpoint + supply: banked once, on crossing.
      if (!level4.checkpointReached
          && crossed(prev.position, next.position, CHECKPOINT_SEGMENT)) {
        level4 = { ...level4, checkpointReached: true, supplyTaken: true,
          notice: "中段存档点：已存档，补给加速！失败从这里继续",
          noticeSeconds: 2.2 };
        next = { ...next, boostSeconds:
          Math.max(next.boostSeconds, SUPPLY_BOOST_SECONDS) };
      }
      // Bridge entry phases: what the timing decision met.
      const bridges = next.periodicBridges
        ? next.periodicBridges.bridges : [];
      if (crossed(prev.position, next.position, BRIDGES[0].bridgeSegment)
          && bridges[0])
        level4 = { ...level4, teachEntryPhase: bridges[0].phase };
      if (crossed(prev.position, next.position, BRIDGES[1].bridgeSegment)
          && bridges[1])
        level4 = { ...level4, formalEntryPhase: bridges[1].phase };
      // Gate plate choice, same parity rule as level 3.
      for (const [index, segment] of GATES[0].plateSegments.entries()) {
        if (!crossed(prev.position, next.position, segment)) continue;
        const parts = (level4.gateChoice || "").split("+").filter(Boolean);
        parts[index] = Math.abs(next.playerX) <= 1 ? "press" : "bypass";
        level4 = { ...level4, gateChoice: parts.join("+") };
      }
      if (crossed(prev.position, next.position,
          GATES[0].gateSegment + GATES[0].zoneSegments))
        level4 = { ...level4,
          gateRoute: next.playerX < 0 ? "outside" : "inside" };
    }

    next = { ...next, level4 };

    if (next.phase === "running" && next.position >= LEVEL4.finishZ) {
      next = {
        ...next,
        phase: "finished",
        finishPosition: race.racePosition(next),
        level4: { ...level4, finishedMs: next.elapsedMs },
      };
    }
    return next;
  }

  const PHASE_LABELS = Object.freeze({
    high: "高位绿灯", warning: "黄灯预警", low: "低位红灯", rising: "上升中",
  });
  const ROUTE_LABELS = Object.freeze({
    outside: "外侧安全线", inside: "内侧快线",
  });
  const CHOICE_LABELS = Object.freeze({
    "press+press": "连压两板（保持内侧）",
    "bypass+press": "绕开第一板换外侧",
    "press+bypass": "绕开第二板换外侧",
    "bypass+bypass": "草地绕开两板",
  });

  /* Finish-panel summary: place/time come from the race state,
   * the timing story from what the driver actually met/did. */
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
      boostHit: (state.boostsHit || []).includes(BOOST_PAD_ID),
      falls: state.falls || 0,
      respawns: level4.respawns || 0,
    };
  }

  return {
    LEVEL4, BRIDGES, GATES, ROUTES, ELEMENTS, FIRST_NEW_ELEMENTS, PRESSURE,
    RIVAL_TUNING, BOOST_PAD_ID, CHECKPOINT_SEGMENT, DESERT_EDGE_X,
    SUPPLY_BOOST_SECONDS, PHASE_LABELS, ROUTE_LABELS, CHOICE_LABELS,
    objectiveLabel, createLevel4Race, stepLevel4Race, level4Summary,
  };
});
