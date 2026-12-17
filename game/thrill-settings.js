(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboThrillSettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  /*
   * Thrill settings (#31): one place that turns the player's choice
   * into the knobs #29 (visuals) and #30 (audio) already expose.
   * Visual and audio are separate three-step choices -- strong /
   * weak / off -- so each can be checked and changed on its own.
   * "off" is strict: visual intensity 0 and audio disabled with
   * intensity and volume 0, so every feedback output is exactly 0.
   * Only the feedback strength changes; track, rivals, falling and
   * placings are never touched.  The choice persists in
   * localStorage; a first visit with prefers-reduced-motion starts
   * on weak visuals, and the player can still change it.
   */

  const STORAGE_KEY = "turbo-thrill-settings-v1";
  const LEVELS = Object.freeze(["strong", "weak", "off"]);
  const LEVEL_LABELS = Object.freeze({ strong: "强", weak: "弱", off: "关" });

  /* Level -> feedback parameters.  Weak visuals keep a faint static
   * vignette and marker (reducedMotion: no shake, FOV or pulse) at
   * a little over half intensity; weak audio is quieter, slower
   * hearted and softer than strong on every gain. */
  const VISUAL_PARAMS = Object.freeze({
    strong: Object.freeze({ intensity: 1, reducedMotion: false }),
    weak: Object.freeze({ intensity: 0.55, reducedMotion: true }),
    off: Object.freeze({ intensity: 0, reducedMotion: true }),
  });
  const AUDIO_PARAMS = Object.freeze({
    strong: Object.freeze({ enabled: true, intensity: 0.85, volume: 0.6 }),
    weak: Object.freeze({ enabled: true, intensity: 0.35, volume: 0.25 }),
    off: Object.freeze({ enabled: false, intensity: 0, volume: 0 }),
  });

  const isLevel = (value) => LEVELS.includes(value);

  /*
   * resolveThrillSettings(partial, { reducedMotion }) ->
   *   { visual, audio } with defaults filled in.  Unknown or
   *   missing values fall back to strong, except a missing visual
   *   choice under prefers-reduced-motion, which starts weak.
   *   An explicit stored choice always wins over the system hint.
   */
  function resolveThrillSettings(partial, options) {
    const p = partial && typeof partial === "object" ? partial : {};
    const reduced = Boolean(options && options.reducedMotion);
    return {
      visual: isLevel(p.visual) ? p.visual : reduced ? "weak" : "strong",
      audio: isLevel(p.audio) ? p.audio : "strong",
    };
  }

  function visualParamsFor(settings) {
    return { ...VISUAL_PARAMS[resolveThrillSettings(settings).visual] };
  }
  function audioParamsFor(settings) {
    return { ...AUDIO_PARAMS[resolveThrillSettings(settings).audio] };
  }

  /* Storage is injectable for tests; in the page it is the
   * browser's localStorage.  Every access is guarded: private
   * mode or a full quota must never break the game. */
  function defaultStorage() {
    try { return root.localStorage || null; } catch (error) { return null; }
  }

  function loadSettings(storage, options) {
    const store = storage === undefined ? defaultStorage() : storage;
    let saved = null;
    try {
      const raw = store ? store.getItem(STORAGE_KEY) : null;
      saved = raw ? JSON.parse(raw) : null;
    } catch (error) { saved = null; }
    return resolveThrillSettings(saved, options);
  }

  function saveSettings(settings, storage) {
    const resolved = resolveThrillSettings(settings);
    const store = storage === undefined ? defaultStorage() : storage;
    try {
      if (store) store.setItem(STORAGE_KEY, JSON.stringify(resolved));
    } catch (error) { /* the choice still applies this session */ }
    return resolved;
  }

  return {
    STORAGE_KEY, LEVELS, LEVEL_LABELS,
    VISUAL_PARAMS, AUDIO_PARAMS,
    resolveThrillSettings, visualParamsFor, audioParamsFor,
    loadSettings, saveSettings,
  };
});
