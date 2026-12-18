(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevel3 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Level 3 -- fork-choice level (#55), per the five-level design
   * table (docs/turbo-five-levels-design.md, #51): coast bridges,
   * multi-fork layout, target pressure 3/5, no first-appearance
   * element.  It is a self-contained level module on the existing
   * track's coast section (hairpin + plank shortcut, then the
   * cliff bend and narrow cliff stretch, boost pad at the exit),
   * entered independently with ?level=3.  It reuses the existing
   * race physics and the #52 linked split-gate rule as-is -- no
   * new engine, no new key, no periodic bridge (that is level 4's
   * first-appearance element and stays out of this level).
   *
   * Two forks, each controlled by one linked gate group:
   *
   *   海岔门 (sea gate, before the hairpin): left open is the main
   *   hairpin road (safe, long, drift-charge bend), right open is
   *   the plank-bridge shortcut (fast, fall risk).
   *
   *   崖岔门 (cliff gate, before the cliff bend): left open is the
   *   inside line into the narrow cliff stretch, right open is
   *   the outside line hugging the cliff edge.
   *
   * Each group has two trigger plates before its gate, and both
   * start on the fast, risky side (shortcut / outside line).
   * Pressing one plate flips which route is open; pressing the
   * second flips it back, so a driver who changes their mind --
   * or bypassed the first plate by mistake -- triggers the
   * switch again and changes route before committing to the
   * fork.  Staying on the road through both plates keeps the
   * fast route; opening the safe route (main road / inside
   * line) means bypassing exactly one plate through the grass
   * beside it (slow, E09), a deliberate, visible cost for
   * safety.  So at each fork the player decides which route to
   * open, and in which order across the two forks: risky order
   * (shortcut, then outside line), safe order (main road, then
   * inside line), or either mix.  Every combination can finish:
   * a closed gate is only a soft guardrail (slow + guide, #52),
   * and a fall returns to the safe point with the gates
   * restored to their initial sides and guardrail protection
   * for the retry.  There is no state with no way forward.
   * Pressure 3/5 comes from medium rivals (E15) and the
   * route trade-offs, not from more obstacles or higher speed:
   * rival pace is scaled slightly below the formal track's.
   *
   * Registration is deliberately minimal and decoupled from the
   * level 1/2 work (#54): this module only exposes a config plus
   * create/step/summary helpers; app.js wires ?level=3 to them.
   * Serialising all five levels into one progression is #58.
   */

  const SEGMENT_LENGTH = 200;      // must match race.js
  const START_SEGMENT = 388;       // dive straight before the hairpin
  const FINISH_SEGMENT = 700;      // just past the exit boost pad (688)
  const BOOST_PAD_ID = 2;          // race.js boostPads[2], segment 688

  const GATES = Object.freeze([
    Object.freeze({
      id: "level3-sea-gate", label: "海岔门", color: "#f08c2e",
      section: "level3", plateSegments: Object.freeze([416, 428]),
      gateSegment: 438, zoneSegments: 12, initialOpen: "right",
    }),
    Object.freeze({
      id: "level3-cliff-gate", label: "崖岔门", color: "#9b5de5",
      section: "level3", plateSegments: Object.freeze([590, 600]),
      gateSegment: 610, zoneSegments: 10, initialOpen: "right",
    }),
  ]);

  /* Route each gate side opens, for the overlay / HUD / summary.
   * Only old elements plus the linked gate: shortcut (E08), main
   * hairpin drift bend (E03/E10), inside/outside cliff lines
   * (E12/E13).  No first-appearance element in this level. */
  const ROUTES = Object.freeze({
    "level3-sea-gate": Object.freeze({
      left: "主路发卡弯", right: "木板桥近道",
    }),
    "level3-cliff-gate": Object.freeze({
      left: "悬崖内侧线", right: "悬崖外侧线",
    }),
  });

  const ELEMENTS = Object.freeze([
    "E01", "E02", "E03", "E04", "E05", "E07", "E08", "E09", "E10",
    "E12", "E13", "E14", "E15",
  ]);
  const FIRST_NEW_ELEMENTS = Object.freeze([]);
  const PRESSURE = 3;              // of 5, per the design table

  /* Medium rivals (E15): a touch below formal-track pace, so the
   * pressure is the route decision, not raw speed. */
  const RIVAL_TUNING = Object.freeze({ paceScale: 0.96, frontPaceScale: 1.0 });

  const LEVEL3 = Object.freeze({
    id: "level-3",
    number: 3,
    name: "第3关 · 岔路选择",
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
  });

  /*
   * Fresh level-3 race on the shared race model.  `race` is the
   * TurboRace API (window.TurboRace in the page, require() in
   * tests), so this module never copies physics.  The player and
   * the rival grid move to the level start; the first safe point
   * is the plank-bridge entry the driver passes before any danger
   * zone, exactly as on the formal track.
   */
  function createLevel3Race(race) {
    const base = race.createRace({
      linkedSwitches: GATES.map((gate) => ({ ...gate })),
      rivalTuning: { ...RIVAL_TUNING },
    });
    const startZ = LEVEL3.startZ;
    return {
      ...base,
      position: startZ,
      playerX: 0,
      safePointId: "bridge-entry",
      rivals: base.rivals.map((rival) => ({
        ...rival,
        position: startZ + (rival.grid - race.START_Z),
      })),
      level3: {
        id: LEVEL3.id,
        name: LEVEL3.name,
        startZ,
        finishZ: LEVEL3.finishZ,
        // Per fork: did the driver press the plate or bypass it
        // through the grass, and which route they actually took.
        choices: { seaGate: null, cliffGate: null },
        routesTaken: { seaGate: null, cliffGate: null },
        finishedMs: null,
      },
    };
  }

  const segmentOf = (position) => Math.floor(position / SEGMENT_LENGTH);
  const crossed = (from, to, segment) =>
    segmentOf(from) < segment && segmentOf(to) >= segment;

  /*
   * One physics step of level 3: delegate to race.stepRace, then
   * record fork choices/routes, keep a fall respawn inside the
   * level, and finish at the level line instead of the formal
   * track's.  Pure like stepRace: the input state is not mutated.
   */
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
    const fell = (next.falls || 0) > (prev.falls || 0);

    if (fell) {
      // A fall reopens the safe retry (gates already restored by
      // race.js); forget the route that led to the fall so the
      // retry records its own.  Respawn never leaves the level.
      if (next.lastFallZoneId === "bridge") level3.routesTaken.seaGate = null;
      else level3.routesTaken.cliffGate = null;
      if (next.position < LEVEL3.startZ) {
        next = {
          ...next,
          position: LEVEL3.startZ,
          playerX: 0,
          speed: race.RESPAWN_SPEED,
          guardZoneId: null,
        };
      }
    } else if (prev.phase === "running") {
      // Plate choice: on the road (|x| <= 1) the plate flips its
      // pair; in the grass beside it the pair keeps its side.
      const plateChoice = (segment) => {
        if (!crossed(prev.position, next.position, segment)) return null;
        return Math.abs(next.playerX) <= 1 ? "press" : "bypass";
      };
      // Record both plates ("press+press", "bypass+press", ...):
      // the parity is the decision -- exactly one press opens the
      // safe route, two presses flip back to the fast route.
      for (const [key, gate] of [["seaGate", GATES[0]], ["cliffGate", GATES[1]]]) {
        gate.plateSegments.forEach((segment, index) => {
          const choice = plateChoice(segment);
          if (!choice) return;
          const parts = (level3.choices[key] || "").split("+").filter(Boolean);
          parts[index] = choice;
          level3.choices[key] = parts.join("+");
        });
      }
      // Route actually taken, judged where the routes have split:
      // on/near the planks past the sea gate, and by lane at the
      // cliff gate exit.
      if (crossed(prev.position, next.position, 452)) {
        level3.routesTaken.seaGate =
          next.surface === "shortcut" || next.surface === "ramp"
            || next.playerX > 1 ? "shortcut" : "main";
      }
      if (crossed(prev.position, next.position, 620)) {
        level3.routesTaken.cliffGate = next.playerX < 0 ? "inside" : "outside";
      }
    }

    next = { ...next, level3 };

    if (next.phase === "running" && next.position >= LEVEL3.finishZ) {
      next = {
        ...next,
        phase: "finished",
        finishPosition: race.racePosition(next),
        level3: { ...level3, finishedMs: next.elapsedMs },
      };
    }
    return next;
  }

  const ROUTE_LABELS = Object.freeze({
    shortcut: "木板桥近道", main: "主路发卡弯",
    inside: "悬崖内侧线", outside: "悬崖外侧线",
  });
  const CHOICE_LABELS = Object.freeze({
    "press+press": "连压两板（保持快线）",
    "bypass+press": "绕开第一板换安全路线",
    "press+bypass": "绕开第二板换安全路线",
    "bypass+bypass": "草地绕开两板",
  });

  /* Finish-panel summary: place/time come from the race state,
   * the route story from what the driver actually did. */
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
      boostHit: (state.boostsHit || []).includes(BOOST_PAD_ID),
      falls: state.falls || 0,
    };
  }

  return {
    LEVEL3, GATES, ROUTES, ELEMENTS, FIRST_NEW_ELEMENTS, PRESSURE,
    RIVAL_TUNING, BOOST_PAD_ID, ROUTE_LABELS, CHOICE_LABELS,
    createLevel3Race, stepLevel3Race, level3Summary,
  };
});
