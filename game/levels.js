(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboLevels = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  /*
   * Levels 1-2, the warm-up / teaching pair (#54), built exactly to
   * the five-level design table (docs/turbo-five-levels-design.md,
   * #51): both target pressure 2/5, neither introduces the periodic
   * rule, and the only first-time new element anywhere in the pair
   * is the linked split gate in level 2.
   *
   * A level is pure configuration for the existing engine, never a
   * second engine: race.js builds the level's track from
   * `trackSpec` with the same road/boost/shortcut/safe-point
   * construction as the formal track, linked-switch.js supplies
   * the gate rule, and the 3D renderer draws whatever track the
   * race state carries.  Nothing here defines how a snail looks --
   * character styling stays with the renderer's existing entry
   * point (see the PR note about unifying on the #43 standard once
   * the beautification batch lands on main).
   *
   * Element codes (E01...) are the old-element inventory in the
   * design table; tests lock each level's list to that table.
   */

  const STORAGE_KEY = "turbo-level-progress-v1";

  /* Weak chasing rivals for pressure 2/5: the pack is present and
   * mistakes still cost places, but nobody is hunted down.  No
   * extra speed or obstacle count is used to make pressure. */
  const WEAK_RIVAL_TUNING = Object.freeze({
    paceScale: 0.93,
    frontPaceScale: 1,
    catchUpMax: 0.10,
    easeOffMax: 0.08,
  });

  const LEVELS = Object.freeze([
    Object.freeze({
      id: 1,
      name: "第1关 · 山地热身",
      scene: "mountain",
      sceneLabel: "山地弯道（熟悉场景新布局）",
      pressure: 2,
      /* Only old elements, per the table: no new rule at all.  The
       * one optional route is the plank-bridge shortcut (E08)
       * against the safe main road around the hairpin. */
      elements: Object.freeze([
        "E01", "E02", "E03", "E04", "E05", "E07",
        "E08", "E09", "E10", "E11", "E14", "E15",
      ]),
      newRules: Object.freeze([]),
      firstNewElement: null,
      gates: Object.freeze([]),
      formalStartSegment: null,
      rivalTuning: WEAK_RIVAL_TUNING,
      intro: "只练熟悉的元素：走线、漂移蓄力、绿色加速箭头，"
        + "发卡弯右侧有木板桥近道，也可以走安全主路。掉下去会回到最近的安全点。",
      trackSpec: Object.freeze({
        roads: Object.freeze([
          { straight: 18 },
          { mark: "firstBoost" },
          { road: [24, 30, 24, 2.2, 22] },     // steep climb, right
          { straight: 8, hill: -12 },          // dive
          { road: [20, 26, 20, -2.8, 10] },    // left sweeper
          { straight: 6, hill: -6 },
          { mark: "shortcutEntry" },
          { road: [26, 54, 26, 4.4, 8] },      // hairpin: bridge cuts it
          { mark: "shortcutExit" },
          { straight: 8, hill: -10 },
          { road: [18, 22, 18, -2.4, 6] },
          { mark: "finish" },
          { straight: 10 },
        ]),
        boosts: Object.freeze([
          { at: 70, lane: -0.45 },
          { at: 384, lane: 0.45 },
        ]),
        shortcut: Object.freeze({
          entryMark: "shortcutEntry", exitMark: "shortcutExit",
        }),
        narrowZones: Object.freeze([]),
        safePoints: Object.freeze([
          { id: "level1-mid", label: "山地安全点", segment: 150, x: 0 },
        ]),
        signs: Object.freeze([
          { at: 30, offset: -1.62, text: "过山车路段" },
          { at: 138, offset: 1.62, text: "陡坡俯冲" },
          { mark: "shortcutEntry", delta: -26, offset: 1.7, text: "近道 →" },
          { mark: "shortcutEntry", delta: -8, offset: 1.55, text: "木板桥" },
        ]),
      }),
    }),
    Object.freeze({
      id: 2,
      name: "第2关 · 城市联动门",
      scene: "city",
      sceneLabel: "城市街道（完整赛道）",
      pressure: 2,
      /* Rewritten 2026-12-18 per docs/turbo-level-redesign-research.md:
       * a full ~45-second city course (finish segment 1870), not a
       * 9-second gate demo.  Structure: warm-up with no obstacles,
       * one teaching gate on a safe straight, then practice gates
       * alternating with bends/hills (sawtooth pacing), a final gate
       * and a sprint.  Gates are ~330 segments apart with a sign
       * 34 segments before each plate and 22 segments from plate to
       * gate to change lanes; the boost pad sits behind the side
       * the plate opens, so reading the state is the reward.  No
       * shortcut, narrow or cliff stretches: the wide city road has
       * no fall zones, a closed gate is only a soft guardrail. */
      elements: Object.freeze([
        "E01", "E02", "E03", "E04", "E05",
        "E07", "E09", "E10", "E14", "E15",
      ]),
      newRules: Object.freeze(["联动分流门"]),
      firstNewElement: "联动分流门",
      formalStartSegment: 330,
      gates: Object.freeze([
        Object.freeze({
          id: "level2-teach", label: "教学门", color: "#f08c2e",
          section: "level2-teach", plateSegments: Object.freeze([226]),
          gateSegment: 248, zoneSegments: 12, initialOpen: "left",
        }),
        Object.freeze({
          id: "level2-blue", label: "蓝门", color: "#3b82c4",
          section: "level2-formal", plateSegments: Object.freeze([558]),
          gateSegment: 580, zoneSegments: 12, initialOpen: "right",
        }),
        Object.freeze({
          id: "level2-purple", label: "紫门", color: "#9b5de5",
          section: "level2-formal", plateSegments: Object.freeze([890]),
          gateSegment: 912, zoneSegments: 12, initialOpen: "left",
        }),
        Object.freeze({
          id: "level2-orange", label: "橙门", color: "#e4572e",
          section: "level2-formal", plateSegments: Object.freeze([1222]),
          gateSegment: 1244, zoneSegments: 12, initialOpen: "right",
        }),
        Object.freeze({
          id: "level2-final", label: "终局门", color: "#c92a42",
          section: "level2-formal", plateSegments: Object.freeze([1554]),
          gateSegment: 1576, zoneSegments: 12, initialOpen: "left",
        }),
      ]),
      rivalTuning: Object.freeze({
        paceScale: 0.98, frontPaceScale: 1,
        catchUpMax: 0.14, easeOffMax: 0.08,
      }),
      intro: "完整城市赛道，约 45 秒：先热身，再在安全直道学联动分流门——"
        + "压过触发板，两扇门一开一关，走开着的一边，加速箭头在开门后。"
        + "后面四道门和弯道、坡道交替出现，看清一开一关再选边。",
      trackSpec: Object.freeze({
        roads: Object.freeze([
          { straight: 16 },
          { road: [18, 24, 18, 2.0, 10] },
          { straight: 8 },
          { road: [18, 24, 18, -2.4, -8] },
          { straight: 6 },
          { straight: 20 },
          { road: [16, 22, 16, 2.0, 4] },
          { straight: 8 },
          { straight: 10 },
          { road: [20, 30, 20, 2.4, 8] },
          { straight: 8 },
          { road: [16, 20, 16, -2.0, -8] },
          { straight: 6 },
          { straight: 20 },
          { road: [16, 22, 16, -2.4, 4] },
          { straight: 8 },
          { road: [22, 30, 22, 2.4, 24] },
          { straight: 10, hill: -12 },
          { road: [20, 26, 20, -2.4, -18] },
          { straight: 8 },
          { straight: 20 },
          { road: [16, 22, 16, 2.6, 4] },
          { straight: 8 },
          { straight: 10 },
          { road: [20, 30, 20, -2.8, 8] },
          { straight: 8 },
          { road: [16, 20, 16, 3.1999999999999997, -8] },
          { straight: 6 },
          { straight: 20 },
          { road: [16, 22, 16, -2.6, 4] },
          { straight: 8 },
          { straight: 12 },
          { road: [16, 20, 16, 2.8, 6] },
          { straight: 10 },
          { road: [16, 20, 16, -2.8, -6] },
          { straight: 8 },
          { straight: 20 },
          { road: [16, 22, 16, 2.8, 4] },
          { straight: 8 },
          { straight: 12 },
          { road: [16, 20, 16, -2.6, 6] },
          { straight: 10 },
          { road: [16, 20, 16, 2.6, -6] },
          { straight: 8 },
          { mark: "finish" },
          { straight: 10 },
        ]),
        boosts: Object.freeze([
          { at: 120, lane: -0.45 },
          { at: 282, lane: 0.45 },
          { at: 614, lane: -0.45 },
          { at: 946, lane: 0.45 },
          { at: 1278, lane: -0.45 },
          { at: 1610, lane: 0.45 },
        ]),
        shortcut: null,
        narrowZones: Object.freeze([
          // none
        ]),
        safePoints: Object.freeze([
          { id: "level2-a", label: "城市安全点", segment: 470, x: 0 },
          { id: "level2-b", label: "城市安全点", segment: 1030, x: 0 },
          { id: "level2-c", label: "城市安全点", segment: 1450, x: 0 },
        ]),
        signs: Object.freeze([
          { at: 214, offset: -1.62, text: "教学门：压板看一开一关" },
          { at: 546, offset: -1.62, text: "蓝门" },
          { at: 878, offset: -1.62, text: "紫门" },
          { at: 1210, offset: -1.62, text: "橙门" },
          { at: 1542, offset: -1.62, text: "终局门" },
        ]),
      }),
    }),
  ]);

  function levelById(id) {
    return LEVELS.find((level) => level.id === Number(id)) || null;
  }

  /* ---------------- progress / unlock ----------------
   * Level 1 is always open; finishing a level unlocks the next.
   * Progress persists on this device (same injectable-storage
   * pattern as thrill-settings.js); corrupt or unavailable storage
   * falls back to a fresh record and never breaks the game. */
  function resolveProgress(partial) {
    const p = partial && typeof partial === "object" ? partial : {};
    const completed = Array.isArray(p.completed)
      ? [...new Set(p.completed.map(Number))]
        .filter((id) => LEVELS.some((level) => level.id === id))
        .sort((a, b) => a - b)
      : [];
    const unlocked = Math.max(
      1,
      ...completed.map((id) => id + 1),
      Number.isFinite(Number(p.unlocked)) ? Number(p.unlocked) : 1,
    );
    return {
      completed,
      unlocked: Math.min(unlocked, LEVELS[LEVELS.length - 1].id + 1),
    };
  }

  function isUnlocked(progress, id) {
    return Number(id) <= resolveProgress(progress).unlocked
      && Boolean(levelById(id));
  }

  /* Completing a level records it and unlocks the next one;
   * completing the last level here unlocks nothing beyond it yet
   * (#55 builds level 3), it just records the finish. */
  function completeLevel(progress, id) {
    const current = resolveProgress(progress);
    if (!levelById(id)) return current;
    return resolveProgress({
      completed: [...current.completed, Number(id)],
      unlocked: Math.max(current.unlocked, Number(id) + 1),
    });
  }

  function defaultStorage() {
    try { return root.localStorage || null; } catch (error) { return null; }
  }

  function loadProgress(storage) {
    const store = storage === undefined ? defaultStorage() : storage;
    let saved = null;
    try {
      const raw = store ? store.getItem(STORAGE_KEY) : null;
      saved = raw ? JSON.parse(raw) : null;
    } catch (error) { saved = null; }
    return resolveProgress(saved);
  }

  function saveProgress(progress, storage) {
    const resolved = resolveProgress(progress);
    const store = storage === undefined ? defaultStorage() : storage;
    try {
      if (store) store.setItem(STORAGE_KEY, JSON.stringify(resolved));
    } catch (error) { /* the unlock still applies this session */ }
    return resolved;
  }

  return {
    STORAGE_KEY, LEVELS, WEAK_RIVAL_TUNING, levelById,
    resolveProgress, isUnlocked, completeLevel,
    loadProgress, saveProgress,
  };
});
