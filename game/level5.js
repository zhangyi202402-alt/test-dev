(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevel5 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Level 5 -- three-section comprehensive final (#57), per the
   * five-level design table (docs/turbo-five-levels-design.md,
   * #51): target pressure 5/5, no first-appearance element, no
   * new teaching or exploration section.  It is a self-contained
   * level module entered independently with ?level=5, reusing the
   * existing race physics, the #52 linked split-gate rule and the
   * #53 periodic lifting-bridge rule as-is -- no new engine, no
   * new key, and no character styling of its own (that stays with
   * the renderer's existing entry point).
   *
   * The three sections run over the track's iconic stretches and
   * end at the formal finish line by the grandstand, each with a
   * different combination focus:
   *
   *   Section 1, gate route choice (segments 388-575): the sea
   *   gate before the hairpin -- right open is the plank-bridge
   *   shortcut (fast, fall risk), left open is the main hairpin
   *   road (safe, drift-charge bend).  Two trigger plates, as in
   *   level 3: staying on the road through both keeps the fast
   *   route, bypassing exactly one through the grass opens the
   *   safe route at grass-speed cost, and pressing the second
   *   plate flips the pair back, so a changed mind still works.
   *
   *   Checkpoint at segment 576 (the dive straight after the
   *   hairpin exit), then section 2, bridge timing (576-835):
   *   a periodic lifting bridge on the dive, then the cliff bend
   *   and narrow cliff stretch, the exit boost pad and the desert
   *   bends.  Read the signal: green is the fast line, yellow is
   *   about to drop, red is the slow sand strip -- crawl through
   *   it or brake at the bridge head and wait for the rise.
   *
   *   Checkpoint at segment 836 (the straight before the climb),
   *   then section 3, the continuous finale (836-1077): climb,
   *   the cliff gate choosing the inside or outside line into the
   *   tunnel cliff bend, a faster-cycling lifting bridge, the
   *   last boost pad and the final drift bend to the grandstand
   *   finish.  Only elements already learned, combined in one
   *   unbroken challenge -- no checkpoint, teaching or exploring
   *   inside the section; a fall still returns to the nearest
   *   safe point (E14) inside the section.
   *
   * Between sections the checkpoint is the save point: crossing
   * it records the section start, and a fall never respawns the
   * driver before the latest checkpoint reached, so failure
   * retries the current section, never the whole level.  Falling
   * also restores the gates to their initial sides and resets
   * the bridge cycles to high/passable (race.js, per #52/#53),
   * so every retry starts from the readable state.
   *
   * Pressure 5/5 comes from the strongest chasing rivals (E15,
   * with contact E16), the combination density and the short
   * finale -- not from higher top speed or stacked obstacles,
   * and the sections are each one combination, not repeated
   * travelling: gate choice, bridge timing, then everything at
   * once.  Registration is deliberately minimal and decoupled
   * from the level 1/2 (#54) and level 4 (#56) work: this module
   * only exposes a config plus create/step/summary helpers;
   * app.js wires ?level=5 to them.  Serialising all five levels
   * into one progression is #58.
   */

  const SEGMENT_LENGTH = 200;      // must match race.js
  const START_SEGMENT = 388;       // dive straight before the hairpin
  const FINISH_SEGMENT = 1077;     // the formal finish / grandstand
  const BOOST_PAD_IDS = Object.freeze([2, 3]); // segments 688, 973

  const GATES = Object.freeze([
    Object.freeze({
      id: "level5-sea-gate", label: "海岔门", color: "#c92a42",
      section: "level5-s1", plateSegments: Object.freeze([416, 428]),
      gateSegment: 438, zoneSegments: 12, initialOpen: "right",
    }),
    Object.freeze({
      id: "level5-cliff-gate", label: "崖门", color: "#e8a13a",
      section: "level5-s3", plateSegments: Object.freeze([852, 864]),
      gateSegment: 872, zoneSegments: 12, initialOpen: "right",
    }),
  ]);

  const BRIDGES = Object.freeze([
    Object.freeze({
      id: "level5-bridge-1", label: "升降桥", color: "#1f8a9e",
      section: "level5-s2", bridgeSegment: 584, zoneSegments: 14,
      durations: Object.freeze({ high: 4, warning: 1, low: 2, rising: 1 }),
      drop: 0.9,
    }),
    Object.freeze({
      id: "level5-bridge-2", label: "终局升降桥", color: "#7c5cbf",
      section: "level5-s3", bridgeSegment: 948, zoneSegments: 16,
      // Faster cycle in the finale: the same rule, tighter timing.
      durations: Object.freeze({ high: 3, warning: 1, low: 2, rising: 1 }),
      drop: 1.0,
    }),
  ]);

  /* The three sections.  `checkpointSegment` is the save point at
   * the section entrance (the level start for section 1); the
   * finale deliberately has no checkpoint inside it.  Element
   * codes are the old-element inventory in the design table. */
  const SECTIONS = Object.freeze([
    Object.freeze({
      id: "level5-s1", number: 1, name: "段一 · 分流选路",
      focus: "联动分流门选路：木板桥近道对主路发卡弯",
      startSegment: START_SEGMENT, endSegment: 576,
      checkpointSegment: START_SEGMENT,
      elements: Object.freeze(["E01", "E02", "E03", "E08", "E09", "E10", "E11", "E14", "E15"]),
      rules: Object.freeze(["联动分流门"]),
    }),
    Object.freeze({
      id: "level5-s2", number: 2, name: "段二 · 升降桥时机",
      focus: "周期升降桥时机接悬崖弯道、窄路与加速带",
      startSegment: 576, endSegment: 836,
      checkpointSegment: 576,
      elements: Object.freeze(["E01", "E02", "E03", "E04", "E07", "E09", "E10", "E12", "E13", "E14", "E15"]),
      rules: Object.freeze(["周期升降桥"]),
    }),
    Object.freeze({
      id: "level5-s3", number: 3, name: "段三 · 连续冲刺",
      focus: "分流门、升降桥、悬崖、加速带与漂移一次连续组合",
      startSegment: 836, endSegment: FINISH_SEGMENT,
      checkpointSegment: 836,
      elements: Object.freeze(["E01", "E02", "E03", "E04", "E05", "E07", "E09", "E10", "E13", "E14", "E15", "E16"]),
      rules: Object.freeze(["联动分流门", "周期升降桥"]),
      finale: true,
    }),
  ]);

  /* Route each gate side opens, for the overlay / HUD / summary.
   * Only old elements plus the two learned rules: shortcut (E08),
   * main hairpin drift bend (E03/E10), inside/outside cliff lines
   * (E13).  No first-appearance element in this level. */
  const ROUTES = Object.freeze({
    "level5-sea-gate": Object.freeze({
      left: "主路发卡弯", right: "木板桥近道",
    }),
    "level5-cliff-gate": Object.freeze({
      left: "悬崖外侧线", right: "悬崖内侧线",
    }),
  });

  /* Exactly the level-5 row of the design table. */
  const ELEMENTS = Object.freeze([
    "E01", "E02", "E03", "E04", "E05", "E07", "E08", "E09", "E10",
    "E11", "E12", "E13", "E14", "E15", "E16",
  ]);
  const NEW_RULES = Object.freeze(["联动分流门", "周期升降桥"]);
  const FIRST_NEW_ELEMENTS = Object.freeze([]);
  const PRESSURE = 5;              // of 5, per the design table

  /* Strongest chasing rivals (E15): pace above the formal track
   * and a firmer rubber band, so a mistake in any section costs
   * places and the finale is hunted all the way to the line.
   * Top speed and obstacle count are untouched. */
  const RIVAL_TUNING = Object.freeze({
    paceScale: 1.05, frontPaceScale: 1.02,
    catchUpMax: 0.24, easeOffMax: 0.08,
  });

  const LEVEL5 = Object.freeze({
    id: "level-5",
    number: 5,
    name: "第5关 · 三段综合",
    scene: "标志性场景复杂版 · 隧道与终点看台收尾",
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
  });

  const segmentOf = (position) => Math.floor(position / SEGMENT_LENGTH);
  const crossed = (from, to, segment) =>
    segmentOf(from) < segment && segmentOf(to) >= segment;

  function sectionAtSegment(segment) {
    return SECTIONS.find((section) =>
      segment >= section.startSegment && segment < section.endSegment)
      || SECTIONS[SECTIONS.length - 1];
  }

  /*
   * Fresh level-5 race on the shared race model.  `race` is the
   * TurboRace API (window.TurboRace in the page, require() in
   * tests), so this module never copies physics.  The player and
   * the rival grid move to the level start; the first safe point
   * is the plank-bridge entry the driver passes before any danger
   * zone, exactly as on the formal track.
   */
  function createLevel5Race(race) {
    const base = race.createRace({
      linkedSwitches: GATES.map((gate) => ({ ...gate })),
      periodicBridges: BRIDGES.map((bridge) => ({
        ...bridge, durations: { ...bridge.durations },
      })),
      rivalTuning: { ...RIVAL_TUNING },
    });
    const startZ = LEVEL5.startZ;
    return {
      ...base,
      position: startZ,
      playerX: 0,
      safePointId: "bridge-entry",
      rivals: base.rivals.map((rival) => ({
        ...rival,
        position: startZ + (rival.grid - race.START_Z),
      })),
      level5: {
        id: LEVEL5.id,
        name: LEVEL5.name,
        startZ,
        finishZ: LEVEL5.finishZ,
        section: 1,
        // Save points actually reached, by section number: section
        // 1's checkpoint is the level start itself.
        checkpoints: { 1: START_SEGMENT },
        checkpointNoticeSeconds: 0,
        sectionEnteredMs: { 1: 0 },
        fallsBySection: { 1: 0, 2: 0, 3: 0 },
        // Per gate: plate choices ("press+press" keeps the fast /
        // inside route, exactly one bypass flips it) and the route
        // actually taken.
        choices: { seaGate: null, cliffGate: null },
        routesTaken: { seaGate: null, cliffGate: null },
        finishedMs: null,
      },
    };
  }

  /*
   * One physics step of level 5: delegate to race.stepRace, then
   * track sections/checkpoints, keep a fall respawn inside the
   * current section (never before the latest checkpoint), and
   * record the finish.  Pure like stepRace: the input state is
   * not mutated.
   */
  function stepLevel5Race(race, state, input, dtSeconds) {
    if (!state.level5) return race.stepRace(state, input, dtSeconds);
    const prev = state;
    let next = race.stepRace(state, input, dtSeconds);
    if (next === prev) return next;
    const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;

    const level5 = {
      ...next.level5,
      checkpoints: { ...next.level5.checkpoints },
      sectionEnteredMs: { ...next.level5.sectionEnteredMs },
      fallsBySection: { ...next.level5.fallsBySection },
      choices: { ...next.level5.choices },
      routesTaken: { ...next.level5.routesTaken },
      checkpointNoticeSeconds: Math.max(
        0, (next.level5.checkpointNoticeSeconds || 0) - dt),
    };
    const fell = (next.falls || 0) > (prev.falls || 0);

    if (fell) {
      const fallSection = sectionAtSegment(segmentOf(prev.position));
      level5.fallsBySection[fallSection.number] += 1;
      // Forget the route that led to the fall so the retry (gates
      // and bridge cycles already restored by race.js) records
      // its own.
      if (next.lastFallZoneId === "bridge") level5.routesTaken.seaGate = null;
      else if (fallSection.number === 3) level5.routesTaken.cliffGate = null;
      // Failure retries the current section: never respawn before
      // the latest checkpoint reached, and never leave the level.
      const checkpointSegments = Object.values(level5.checkpoints);
      const floorSegment = Math.max(START_SEGMENT, ...checkpointSegments);
      if (next.position < floorSegment * SEGMENT_LENGTH) {
        next = {
          ...next,
          position: floorSegment * SEGMENT_LENGTH,
          playerX: 0,
          speed: race.RESPAWN_SPEED,
          guardZoneId: null,
          surface: race.surfaceAt(floorSegment * SEGMENT_LENGTH, 0),
        };
      }
      level5.section = sectionAtSegment(segmentOf(next.position)).number;
    } else if (prev.phase === "running") {
      // Plate choice: on the road (|x| <= 1) the plate flips its
      // pair; in the grass beside it the pair keeps its side.
      const plateChoice = (segment) => {
        if (!crossed(prev.position, next.position, segment)) return null;
        return Math.abs(next.playerX) <= 1 ? "press" : "bypass";
      };
      for (const [key, gate] of [["seaGate", GATES[0]], ["cliffGate", GATES[1]]]) {
        gate.plateSegments.forEach((segment, index) => {
          const choice = plateChoice(segment);
          if (!choice) return;
          const parts = (level5.choices[key] || "").split("+").filter(Boolean);
          parts[index] = choice;
          level5.choices[key] = parts.join("+");
        });
      }
      // Route actually taken, judged where the routes have split:
      // on/near the planks past the sea gate, and by lane at the
      // cliff gate exit into the tunnel cliff bend.
      if (crossed(prev.position, next.position, 452)) {
        level5.routesTaken.seaGate =
          next.surface === "shortcut" || next.surface === "ramp"
            || next.playerX > 1 ? "shortcut" : "main";
      }
      if (crossed(prev.position, next.position, 890)) {
        level5.routesTaken.cliffGate = next.playerX < 0 ? "outside" : "inside";
      }
      // Section checkpoints between sections: crossing one saves
      // the new section start and raises the HUD notice.
      for (const section of SECTIONS.slice(1)) {
        if (crossed(prev.position, next.position, section.checkpointSegment)
            && !level5.checkpoints[section.number]) {
          level5.checkpoints[section.number] = section.checkpointSegment;
          level5.sectionEnteredMs[section.number] = next.elapsedMs;
          level5.checkpointNoticeSeconds = 2.4;
        }
      }
      level5.section = sectionAtSegment(segmentOf(next.position)).number;
    }

    next = { ...next, level5 };

    if (next.phase === "running" && next.position >= LEVEL5.finishZ) {
      next = {
        ...next,
        phase: "finished",
        finishPosition: race.racePosition(next),
        level5: { ...level5, finishedMs: next.elapsedMs },
      };
    } else if (next.phase === "finished" && level5.finishedMs === null) {
      // race.js finishes at the same formal line; stamp the level
      // time on that step too.
      next = { ...next, level5: { ...level5, finishedMs: next.elapsedMs } };
    }
    return next;
  }

  const ROUTE_LABELS = Object.freeze({
    shortcut: "木板桥近道", main: "主路发卡弯",
    inside: "悬崖内侧线", outside: "悬崖外侧线",
  });
  const CHOICE_LABELS = Object.freeze({
    "press+press": "连压两板（保持原路线）",
    "bypass+press": "绕开第一板换路线",
    "press+bypass": "绕开第二板换路线",
    "bypass+bypass": "草地绕开两板",
  });

  /* Finish-panel summary: place/time from the race state, the
   * three-section story from what the driver actually did. */
  function level5Summary(state) {
    const level5 = state.level5 || {};
    const groups = state.linkedSwitches ? state.linkedSwitches.groups : [];
    const sectionTimesMs = {};
    const entered = level5.sectionEnteredMs || {};
    const endMs = level5.finishedMs !== null && level5.finishedMs !== undefined
      ? level5.finishedMs : state.elapsedMs;
    for (const section of SECTIONS) {
      const start = entered[section.number];
      if (start === undefined) { sectionTimesMs[section.number] = null; continue; }
      const nextStart = entered[section.number + 1];
      sectionTimesMs[section.number] =
        (nextStart !== undefined ? nextStart : endMs) - start;
    }
    return {
      name: LEVEL5.name,
      place: state.finishPosition || null,
      timeMs: endMs,
      section: level5.section || 1,
      checkpointsReached: Object.keys(level5.checkpoints || {}).length,
      sectionTimesMs,
      fallsBySection: { ...(level5.fallsBySection || {}) },
      seaRoute: ROUTE_LABELS[level5.routesTaken?.seaGate] || "未判定",
      cliffRoute: ROUTE_LABELS[level5.routesTaken?.cliffGate] || "未判定",
      seaChoice: CHOICE_LABELS[level5.choices?.seaGate] || "未判定",
      cliffChoice: CHOICE_LABELS[level5.choices?.cliffGate] || "未判定",
      gateFlips: groups.reduce((sum, group) => sum + group.flips, 0),
      shortcutUsed: Boolean(state.shortcutUsed),
      boostsHit: BOOST_PAD_IDS.filter(
        (id) => (state.boostsHit || []).includes(id)).length,
      falls: state.falls || 0,
    };
  }

  return {
    LEVEL5, GATES, BRIDGES, SECTIONS, ROUTES, ELEMENTS, NEW_RULES,
    FIRST_NEW_ELEMENTS, PRESSURE, RIVAL_TUNING, BOOST_PAD_IDS,
    ROUTE_LABELS, CHOICE_LABELS, sectionAtSegment,
    createLevel5Race, stepLevel5Race, level5Summary,
  };
});
