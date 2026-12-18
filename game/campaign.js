(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboCampaign = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  /*
   * Five-level campaign serialisation (#58).
   *
   * The levels themselves stay where #54-#57 built them (levels
   * 1-2 configuration in levels.js, levels 3-5 self-contained
   * modules); this module only owns the order they are played in,
   * which of them are unlocked, and where a finish leads next.
   * It adds no level and no element.
   *
   * Order is strict: level 1 is always open, finishing a level
   * unlocks exactly the next one, and finishing level 5 leads
   * back to the menu with a campaign summary instead of a dead
   * end.  Each level keeps its independent ?level=N entry (demo /
   * screenshot / replay), but a finish reached by jumping ahead
   * through that entry does not unlock past the gap: `unlocked`
   * is always the first not-yet-completed level in order, so the
   * campaign itself can never be skipped.
   *
   * Progress persists on this device.  A pre-#58 levels 1-2
   * record (levels.js loadProgress) is merged in on first load so
   * nobody loses the level-2 unlock they already earned.
   */

  const STORAGE_KEY = "turbo-campaign-progress-v1";

  const LEVELS = Object.freeze([
    Object.freeze({ id: 1, name: "第1关 · 山地热身", pressure: 2 }),
    Object.freeze({ id: 2, name: "第2关 · 城市联动门", pressure: 2 }),
    Object.freeze({ id: 3, name: "第3关 · 岔路选择", pressure: 3 }),
    Object.freeze({ id: 4, name: "第4关 · 周期变化", pressure: 4 }),
    Object.freeze({ id: 5, name: "第5关 · 三段综合", pressure: 5 }),
  ]);
  const ORDER = Object.freeze(LEVELS.map((level) => level.id));
  const LAST_LEVEL = ORDER[ORDER.length - 1];

  function levelById(id) {
    return LEVELS.find((level) => level.id === Number(id)) || null;
  }

  /* The next destination after finishing `id`: the following
   * level, or the menu summary after level 5.  Never null for a
   * real level, so a finish always has somewhere to go. */
  function nextAfter(id) {
    const level = levelById(id);
    if (!level) return null;
    if (level.id === LAST_LEVEL) {
      return Object.freeze({ kind: "menu", label: "回五关菜单 · 看总结" });
    }
    const next = levelById(level.id + 1);
    return Object.freeze({
      kind: "level", id: next.id, label: `进入${next.name}`,
    });
  }

  function resolveProgress(partial) {
    const p = partial && typeof partial === "object" ? partial : {};
    const completed = Array.isArray(p.completed)
      ? [...new Set(p.completed.map(Number))]
        .filter((id) => Boolean(levelById(id)))
        .sort((a, b) => a - b)
      : [];
    // Sequential unlock: the first level in order that is not
    // completed yet.  Completing 1..5 gives unlocked 6 (all open,
    // campaign done); completing only level 5 by a direct entry
    // still leaves unlocked at 1 -- no skipping.
    const firstOpen = ORDER.find((id) => !completed.includes(id));
    return {
      completed,
      unlocked: firstOpen === undefined ? LAST_LEVEL + 1 : firstOpen,
    };
  }

  function isUnlocked(progress, id) {
    return Boolean(levelById(id))
      && Number(id) <= resolveProgress(progress).unlocked;
  }

  function isCampaignComplete(progress) {
    return resolveProgress(progress).completed.length === ORDER.length;
  }

  function completeLevel(progress, id) {
    const current = resolveProgress(progress);
    if (!levelById(id)) return current;
    return resolveProgress({
      completed: [...current.completed, Number(id)],
    });
  }

  function defaultStorage() {
    try { return root.localStorage || null; } catch (error) { return null; }
  }

  /* `legacy` is an optional pre-#58 levels 1-2 progress record;
   * its completions are merged so an earned unlock survives. */
  function loadProgress(legacy, storage) {
    const store = storage === undefined ? defaultStorage() : storage;
    let saved = null;
    try {
      const raw = store ? store.getItem(STORAGE_KEY) : null;
      saved = raw ? JSON.parse(raw) : null;
    } catch (error) { saved = null; }
    const merged = resolveProgress(saved);
    if (legacy && Array.isArray(legacy.completed)) {
      return resolveProgress({
        completed: [...merged.completed, ...legacy.completed],
      });
    }
    return merged;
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
    STORAGE_KEY, LEVELS, ORDER, LAST_LEVEL, levelById, nextAfter,
    resolveProgress, isUnlocked, isCampaignComplete, completeLevel,
    loadProgress, saveProgress,
  };
});
