(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLinkedSwitch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Linked switch rule (#52): the "linked split gate" fixed by the
   * five-level design table (docs/turbo-five-levels-design.md, #51).
   *
   * A fork carries a pair of same-colour gates (left / right) and a
   * trigger plate on the road before them.  Exactly one gate is open
   * at any moment; driving over the plate flips both at once, which
   * changes which route is open.  The closed gate is a soft guardrail:
   * it slows the snail to grass speed and guides it towards the open
   * side -- it never drops or traps the snail.  Steering over the
   * plate is the only action; there is no new key.  Pressing a plate
   * again flips the pair back, and falling back to a safe point or
   * restarting the section restores every gate in that section to
   * its configured initial side.  Without a trigger the gates never
   * change on their own.
   *
   * This module is pure logic shared by race.js (physics), the 3D
   * renderer (gate panels, plates, signs) and the tests.  A level
   * configures as many gate groups as it needs -- id, colour, plate
   * positions, gate position, initial open side, section -- and
   * reuses this one state machine; no per-level copy of the rule.
   *
   * Positions use race.js units: segment index for gates/plates,
   * lateral x where the road edge is +/-1 (left lane centre -0.5,
   * right lane centre +0.5).
   */

  const SEGMENT_LENGTH = 200;      // must match race.js
  const LANE_CENTER = { left: -0.5, right: 0.5 };
  const LANE_HALF_WIDTH = 0.42;    // each gate covers its half of the road,
                          // with a centre-line tolerance (#58: riding
                          // the middle line is not a closed-gate hit)
  const NOTICE_SECONDS = 2.2;      // HUD "分流门切换：左开右关"
  const PLATE_FLASH_SECONDS = 0.9; // pressed-plate feedback
  const ANIM_SECONDS = 0.55;       // both doors swing together
  // Soft guardrail guidance: lateral pull towards the open lane
  // centre while inside the closed lane, per second.  Strong enough
  // to clear the closed half within the gate zone, gentle enough to
  // feel like a guardrail, never a teleport.
  const GUIDE_RATE = 2.4;   // #58 tolerance: guide out of the closed
                          // half faster, less time slowed (was 1.5)

  const otherSide = (side) => (side === "left" ? "right" : "left");
  const sideLabel = (side) => (side === "left" ? "左" : "右");
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  /*
   * Minimal validation scene for #52 (not a formal level; #54/#55
   * build those).  Two differently coloured groups on the existing
   * track's opening straights, enabled only when a race is created
   * with linked switches (the ?gates demo entry in app.js), so the
   * formal single-player track, multiplayer rooms, results and the
   * leaderboard are untouched.  Each group has a plate before its
   * gates and a second plate after them, so one drive can flip the
   * pair, pass through, then press again and flip it back -- the
   * "press again to change route" recovery from the design table,
   * in a form an auto-forward snail can actually use.
   */
  const VALIDATION_GATES = Object.freeze([
    Object.freeze({
      id: "gate-orange", label: "橙门", color: "#f08c2e", section: "validation",
      plateSegments: Object.freeze([30, 52]), gateSegment: 38,
      zoneSegments: 10, initialOpen: "left",
    }),
    Object.freeze({
      id: "gate-purple", label: "紫门", color: "#9b5de5", section: "validation",
      plateSegments: Object.freeze([148, 170]), gateSegment: 156,
      zoneSegments: 10, initialOpen: "right",
    }),
  ]);

  function normalizeConfig(config, index) {
    const c = config || {};
    const plateSegments = (Array.isArray(c.plateSegments) ? c.plateSegments
      : [c.plateSegment]).filter((n) => Number.isFinite(n));
    return {
      id: String(c.id || `gate-${index + 1}`),
      label: String(c.label || `分流门${index + 1}`),
      color: String(c.color || "#f08c2e"),
      section: String(c.section || "default"),
      plateSegments,
      gateSegment: Number.isFinite(c.gateSegment) ? c.gateSegment : 0,
      zoneSegments: Number.isFinite(c.zoneSegments) && c.zoneSegments > 0
        ? c.zoneSegments : 10,
      initialOpen: c.initialOpen === "right" ? "right" : "left",
    };
  }

  /* Fresh state for a list of gate-group configs (defaults to the
   * validation scene).  Each group remembers its config so reset
   * can restore the configured initial side without the caller
   * keeping a second copy. */
  function createLinkedSwitches(configs) {
    const list = (Array.isArray(configs) && configs.length
      ? configs : VALIDATION_GATES).map(normalizeConfig);
    return {
      groups: list.map((config) => ({
        ...config,
        openSide: config.initialOpen,
        flips: 0,
        anim: 1,               // 1 = doors settled in openSide
        plateFlashSeconds: 0,
        onPlate: false,        // edge trigger: staying on a plate
                               // must not flip repeatedly
      })),
      notice: "",
      noticeSeconds: 0,
      lastTriggeredId: null,
    };
  }

  function gateStateLabel(group) {
    return `${sideLabel(group.openSide)}开${sideLabel(otherSide(group.openSide))}关`;
  }

  /* Is (position, x) on any of this group's trigger plates?  A plate
   * spans its segment and the full road width, so steering onto it
   * is the only requirement, exactly like a boost pad's lane check
   * but for the whole fork approach. */
  function onPlate(group, position, x) {
    if (Math.abs(x) > 1) return false;
    const segment = Math.floor(position / SEGMENT_LENGTH);
    return group.plateSegments.includes(segment);
  }

  /*
   * Advance every group by one physics step.  `from`/`to` are the
   * snail's {position, x} before/after this step; a plate flips its
   * pair on the entering edge only, so one press is one flip however
   * long the snail sits on the plate, and leaving then pressing
   * again flips it back.  Returns { state, triggered } where
   * triggered lists the groups flipped this step.  Pure: the input
   * state is not mutated, and with no plate press the open sides
   * never change.
   */
  function stepLinkedSwitches(state, from, to, dtSeconds) {
    const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
    const triggered = [];
    const groups = state.groups.map((group) => {
      const wasOn = onPlate(group, from.position, from.x);
      const isOn = onPlate(group, to.position, to.x);
      const next = {
        ...group,
        onPlate: isOn,
        anim: clamp01(group.anim + (ANIM_SECONDS > 0 ? dt / ANIM_SECONDS : 1)),
        plateFlashSeconds: Math.max(0, group.plateFlashSeconds - dt),
      };
      if (isOn && !wasOn) {
        next.openSide = otherSide(group.openSide);
        next.flips = group.flips + 1;
        next.anim = 0;
        next.plateFlashSeconds = PLATE_FLASH_SECONDS;
        triggered.push(next);
      }
      return next;
    });
    const last = triggered[triggered.length - 1];
    return {
      state: {
        groups,
        notice: last ? `分流门切换：${gateStateLabel(last)}` : state.notice,
        noticeSeconds: last ? NOTICE_SECONDS
          : Math.max(0, state.noticeSeconds - dt),
        lastTriggeredId: last ? last.id : state.lastTriggeredId,
      },
      triggered,
    };
  }

  /*
   * Soft-guardrail effect at (position, x): if the snail is inside a
   * group's closed lane within the gate zone, it is slowed (the
   * caller caps speed to grass speed) and guided towards the open
   * lane centre.  Returns null on the open side / outside zones, so
   * the open gate is ordinary road.  Guidance is a bounded lateral
   * step, so the snail always escapes the closed half -- no trap,
   * and this rule never causes a fall.
   */
  function gateEffectAt(state, position, x, dtSeconds) {
    const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
    const segment = Math.floor(position / SEGMENT_LENGTH);
    for (const group of state.groups) {
      if (segment < group.gateSegment
          || segment >= group.gateSegment + group.zoneSegments) continue;
      const closedSide = otherSide(group.openSide);
      const closedCenter = LANE_CENTER[closedSide];
      if (Math.abs(x - closedCenter) > LANE_HALF_WIDTH) continue;
      const target = LANE_CENTER[group.openSide];
      const pull = Math.sign(target - x)
        * Math.min(Math.abs(target - x), GUIDE_RATE * dt);
      return {
        groupId: group.id, closedSide, openSide: group.openSide,
        slow: true, guideDx: pull,
      };
    }
    return null;
  }

  /*
   * Failure / restart recovery: restore gates to their configured
   * initial side.  With a section id only that section resets (the
   * design table's "本段所有分流门恢复初始"); without one, all do.
   * Flip counts restart too, so a retried section reads as fresh.
   */
  function resetLinkedSwitches(state, section) {
    return {
      groups: state.groups.map((group) => (
        section && group.section !== section ? group : {
          ...group,
          openSide: group.initialOpen,
          flips: 0,
          anim: 1,
          plateFlashSeconds: 0,
          onPlate: false,
        })),
      notice: "",
      noticeSeconds: 0,
      lastTriggeredId: null,
    };
  }

  return {
    SEGMENT_LENGTH, LANE_CENTER, LANE_HALF_WIDTH,
    NOTICE_SECONDS, PLATE_FLASH_SECONDS, ANIM_SECONDS, GUIDE_RATE,
    VALIDATION_GATES,
    createLinkedSwitches, stepLinkedSwitches, gateEffectAt,
    resetLinkedSwitches, gateStateLabel, onPlate, otherSide,
  };
});
