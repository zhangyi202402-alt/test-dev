(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboRace = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* Linked split gates (#52): pure rule in linked-switch.js, loaded
   * before this file in the page and required directly under node.
   * Optional at runtime so the formal track works exactly as before
   * when no gate groups are configured. */
  const LinkedSwitch = (typeof globalThis !== "undefined"
      && globalThis.TurboLinkedSwitch)
    || (typeof require === "function" ? require("./linked-switch.js") : null);

  /* Periodic lifting bridges (#53): pure rule in periodic-bridge.js,
   * same optional pattern as the linked gates above. */
  const PeriodicBridge = (typeof globalThis !== "undefined"
      && globalThis.TurboPeriodicBridge)
    || (typeof require === "function" ? require("./periodic-bridge.js") : null);

  /* Levels 1-2 (#54): pure configuration in levels.js -- layout,
   * element list, gates, weak rival tuning, unlock progress.  The
   * physics below stays the one engine; a level race just carries
   * its own track built from that configuration. */
  const Levels = (typeof globalThis !== "undefined"
      && globalThis.TurboLevels)
    || (typeof require === "function" ? require("./levels.js") : null);

  /*
   * Shared race model for desktop and mobile.
   *
   * The track is a real sequence of road segments (curve + height), not a
   * 0..1 progress bar.  The renderer projects those segments with a camera
   * behind the snail, and the physics below reads exactly the same segments:
   * bends push the snail outwards, grass is slow, boost pads have to be
   * driven over, and the shortcut is a narrow plank bridge that has to be
   * steered onto and across.  Issue #27 makes the front of the track
   * (the mountain, city and coast zones, segments 0-683 -- the first
   * "levels") a rollercoaster: repeated steep climbs and dives whose
   * grade really changes speed, plus narrow cliff stretches where the
   * road itself shrinks.  The desert and tunnel/finish zones from
   * segment 684 on keep their exact curve and height profile, and the
   * total length, finish and boost/shortcut positions never move, so
   * the room server's progress validation is untouched.  The one
   * deliberate exception is falling
   * (Issue #26): leaving the plank bridge, or running far off the road
   * on a cliff bend, puts the snail back at the last safe point it
   * actually passed (the start if none), with the clock still running.
   * Issue #28 makes the five local rivals actually chase: their pace
   * and a bounded, smooth rubber band (see RIVAL_TUNING) keep the
   * pack in sight on the rollercoaster front and all the way home,
   * so a mistake really costs places and a good line, boost or the
   * bridge really wins them back.  Remote snails in a room are
   * never touched by this.
   */

  const SEGMENT_LENGTH = 200;
  const ROAD_WIDTH = 2100;          // world units, centre line to edge
  const RUMBLE = 3;                 // segments per red/white rumble band
  const MAX_SPEED = 8600;
  const BOOST_SPEED = 11400;
  const OFFROAD_SPEED = 3100;
  const ACCELERATION = 3000;
  const COUNTDOWN_SECONDS = 3.6;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeIn = (a, b, t) => a + (b - a) * t * t;
  const easeInOut = (a, b, t) => a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5);

  /* ------------------------------------------------------------------ */
  /* Track construction                                                  */
  /* ------------------------------------------------------------------ */

  /*
   * Track construction from a spec (#54): the formal track below is
   * one spec, and each level (game/levels.js) is another -- same
   * road/boost/shortcut/narrow/safe-point construction, different
   * layout.  A spec lists road pieces ({straight:n,hill} or
   * {road:[enter,hold,leave,curve,hill]}), named marks between
   * them, boost pads, an optional plank shortcut between two
   * marks, narrow cliff stretches, extra safe points and signs.
   * The formal spec reproduces the pre-#54 track exactly (tests
   * lock its length, finish, boosts and safe points, and the room
   * server mirrors them), so multiplayer, results and the
   * leaderboard are untouched by levels existing.
   */
  const DEFAULT_TRACK_SPEC = {
    roads: [
      { straight: 18 },                                   // start straight
      { mark: "firstBoost" },
      { road: [28, 34, 28, 2.4, 24] },                    // steep climb, right
      { straight: 10, hill: -12 },                        // first dive
      { road: [26, 38, 26, -3.4, 12] },                   // left sweeper climbing
      { road: [22, 26, 22, 3.2, -22] },                   // S-bend right, plunging
      { mark: "secondBoost" },
      { road: [22, 30, 22, -2.6, 20] },                   // S-bend left, climbing hard
      { straight: 12, hill: -14 },                        // dive to the bridge
      { mark: "shortcutEntry" },
      { road: [30, 62, 30, 4.6, 10] },                    // long right hairpin: bridge cuts it
      { mark: "shortcutExit" },
      { straight: 10, hill: -12 },                        // dive off the hairpin
      { road: [26, 36, 26, -4.2, 13.923409434] },         // hard left climbing to segment 684
      { mark: "thirdBoost" },
      { road: [24, 28, 24, 2.8, -18] },                   // downhill right
      { road: [24, 34, 24, -3.6, 4] },                    // left
      { straight: 9, hill: 6 },
      { road: [28, 40, 28, 4.0, -10] },                   // final right
      { mark: "fourthBoost" },
      { road: [22, 26, 22, -2.2, 2] },
      { straight: 14 },                                   // run to the line
      { mark: "finish" },
      { straight: 26 },                                   // run-off so the line can be seen
    ],
    boosts: [
      { mark: "firstBoost", delta: 16, lane: -0.45 },
      { mark: "secondBoost", delta: 6, lane: 0.45 },
      { mark: "thirdBoost", delta: 4, lane: 0.0 },
      { mark: "fourthBoost", delta: 8, lane: -0.45 },
    ],
    shortcut: { entryMark: "shortcutEntry", exitMark: "shortcutExit" },
    narrowZones: [
      { id: "narrow-1", kind: "narrow", label: "窄路悬崖", startSeg: 205, endSeg: 238, halfWidth: 0.60 },
      { id: "narrow-2", kind: "narrow", label: "窄路悬崖", startSeg: 285, endSeg: 320, halfWidth: 0.60 },
      { id: "narrow-3", kind: "narrow", label: "窄路悬崖", startSeg: 630, endSeg: 660, halfWidth: 0.60 },
    ],
    safePoints: [],
    signs: [
      { mark: "shortcutEntry", delta: -26, offset: 1.7, text: "近道 →" },
      { mark: "shortcutEntry", delta: -8, offset: 1.55, text: "木板桥" },
      { at: 30, offset: -1.62, text: "过山车路段" },
      { at: 138, offset: 1.62, text: "陡坡俯冲" },
      { at: 402, offset: 1.62, text: "陡坡俯冲" },
      { at: 570, offset: -1.62, text: "陡坡俯冲" },
    ],
  };

  function buildTrack(spec) {
    const config = spec || DEFAULT_TRACK_SPEC;
    const segments = [];
    const marks = {};
    const lastY = () => (segments.length ? segments[segments.length - 1].y2 : 0);

    function addSegment(curve, y) {
      const n = segments.length;
      segments.push({
        index: n,
        curve,
        y1: lastY(),
        y2: y,
        z: n * SEGMENT_LENGTH,
        band: Math.floor(n / RUMBLE) % 2,
        sprites: [],
        boost: null,
        shortcut: null,
        roadHalfWidth: 1,   // #27 narrow cliff stretches shrink this
        narrowAmount: 0,    // 0 = full width, 1 = narrowest (renderer)
        finish: false,
        start: false,
      });
    }

    function addRoad(enter, hold, leave, curve, hill) {
      const startY = lastY();
      const endY = startY + (hill || 0) * SEGMENT_LENGTH;
      const total = enter + hold + leave;
      for (let n = 0; n < enter; n++)
        addSegment(easeIn(0, curve, n / enter), easeInOut(startY, endY, n / total));
      for (let n = 0; n < hold; n++)
        addSegment(curve, easeInOut(startY, endY, (enter + n) / total));
      for (let n = 0; n < leave; n++)
        addSegment(easeInOut(curve, 0, n / leave), easeInOut(startY, endY, (enter + hold + n) / total));
    }
    const straight = (n, hill) => addRoad(n, n, n, 0, hill || 0);
    const mark = (name) => { marks[name] = segments.length; };

    /*
     * #27 rollercoaster front (segments 0-683 of the formal track).
     * Only the hill heights change there: segment counts and curves
     * are exactly as before, and the climbs and dives sum to the
     * same +4000 the old profile reached at segment 684, so every
     * later segment keeps its old height.  Four peaks with steep
     * dives between them replace the old gentle undulation; the
     * hairpin the plank bridge cuts is untouched.  The last hill
     * is fractional on purpose: easing never quite reaches a
     * section's end height, and 13.923409434 lands segment 684 at
     * exactly its old height, so the back is unchanged.
     */
    for (const piece of config.roads) {
      if (piece.mark) mark(piece.mark);
      else if (piece.straight) straight(piece.straight, piece.hill || 0);
      else if (piece.road) addRoad(...piece.road);
    }

    const finishIndex = marks.finish;
    segments[finishIndex].finish = true;
    for (let n = 7; n < 9; n++) segments[n].start = true;

    /* Green boost pads: short strips in a specific lane. */
    const resolveAt = (item) => (Number.isFinite(item.at) ? item.at
      : marks[item.mark] + (item.delta || 0));
    const boostPads = (config.boosts || []).map((pad) => ({
      at: resolveAt(pad), lane: pad.lane,
    }));
    boostPads.forEach((pad, id) => {
      for (let n = 0; n < 7; n++) {
        const seg = segments[pad.at + n];
        if (seg) seg.boost = { id, lane: pad.lane, width: 0.42, row: n };
      }
    });

    /*
     * Shortcut: a plank bridge on the inside (right) of the hairpin.
     * It ramps away from the road, runs parallel and narrow, then rejoins.
     * Because it cuts the bend, distance along the race accrues faster
     * while you are actually on the planks -- but you still have to drive
     * every metre of it, and falling off puts you in slow grass.
     * Levels without an optional route simply omit it (level 2).
     */
    let shortcutRange = null;
    if (config.shortcut) {
      const s0 = marks[config.shortcut.entryMark] - 6;
      const s1 = marks[config.shortcut.exitMark] - 4;
      shortcutRange = { s0, s1 };
      for (let n = s0; n <= s1; n++) {
        const seg = segments[n];
        if (!seg) continue;
        const rampIn = clamp((n - s0) / 22, 0, 1);
        const rampOut = clamp((s1 - n) / 22, 0, 1);
        const out = Math.min(rampIn, rampOut);
        seg.shortcut = {
          center: lerp(0.62, 1.82, easeInOut(0, 1, out)),
          width: 0.5,
          core: out > 0.55,
        };
      }
    }

    /*
     * Narrow cliff stretches (#27), one per front zone of the
     * formal track.  The road tapers from full width to 0.60 over
     * ten segments, runs narrow through a bend that pushes the
     * snail outwards, then widens again.  Physics, the road mesh,
     * the cliff terrain and the missing guardrails all read
     * roadHalfWidth/narrowAmount, so what the driver sees is
     * exactly where the edge is.  Beyond a short shoulder
     * (halfWidth + 0.20) either side is a drop (#26 respawn).
     * Warm-up levels configure none.
     */
    const narrowZones = (config.narrowZones || []).map((zone) => ({ ...zone }));
    for (const zone of narrowZones) {
      zone.fallEndSeg = zone.endSeg;
      for (let n = zone.startSeg - 10; n <= zone.endSeg + 10; n++) {
        const seg = segments[n];
        if (!seg) continue;
        const taper = n < zone.startSeg ? (n - (zone.startSeg - 10)) / 10
          : n > zone.endSeg ? 1 - (n - zone.endSeg) / 10 : 1;
        seg.narrowAmount = Math.max(seg.narrowAmount, easeInOut(0, 1, clamp(taper, 0, 1)));
        seg.roadHalfWidth = lerp(1, zone.halfWidth, seg.narrowAmount);
      }
      zone.endSeg += 18; // guard protection until the road is wide again
    }

    /*
     * Falling and safe points (#26).  Danger is deliberately narrow so
     * ordinary grass stays recoverable: the core of the plank bridge
     * (off its outer edge is a drop; sliding off the inner edge just
     * lands back on the road), and the cliff bends where |curve| >= 3.9
     * away from the bridge (running beyond |x| = 1.55 on the outside of
     * the bend is a drop, the inside stays recoverable grass).  Safe
     * points sit before each danger zone, plus along the planks
     * themselves, so a fall only ever
     * rewinds a little progress; the start is the fallback when no
     * safe point has been passed yet.  A level with gentle curves
     * and no bridge/narrow stretches (level 2) has no fall zones
     * at all; its configured safe points are the nearby-retry
     * anchors instead.
     */
    const coreSegs = segments.filter((seg) => seg.shortcut && seg.shortcut.core);
    const bridgeZone = coreSegs.length ? {
      id: "bridge", kind: "bridge", label: "木板桥",
      startSeg: coreSegs[0].index, fallEndSeg: coreSegs[coreSegs.length - 1].index,
      endSeg: shortcutRange.s1, // guard protection lasts until the ramp rejoins the road
    } : null;
    const dangerZones = bridgeZone ? [bridgeZone] : [];
    let run = null;
    segments.forEach((seg) => {
      const hard = Math.abs(seg.curve) >= 3.9
        && !(bridgeZone && seg.index >= bridgeZone.startSeg && seg.index <= bridgeZone.fallEndSeg);
      if (hard && !run) run = { startSeg: seg.index, endSeg: seg.index };
      if (hard && run) run.endSeg = seg.index;
      if (!hard && run) { dangerZones.push(run); run = null; }
    });
    if (run) dangerZones.push(run);
    dangerZones.filter((zone) => !zone.id).forEach((zone, i) => {
      zone.id = `cliff-${i + 1}`;
      zone.kind = "cliff";
      zone.label = "悬崖弯道";
      zone.fallEndSeg = zone.endSeg;
      zone.endSeg += 18; // protection until the bend has eased off
    });
    dangerZones.push(...narrowZones);
    dangerZones.sort((a, b) => a.startSeg - b.startSeg);

    const safePoints = [{ id: "start", label: "起点", segment: 8, position: 1600, x: 0, zoneId: null }];
    const addSafe = (id, label, segment, x, zoneId) => safePoints.push({
      id, label, segment, position: segment * SEGMENT_LENGTH, x, zoneId,
    });
    if (bridgeZone) {
      addSafe("bridge-entry", "木板桥前安全点", marks[config.shortcut.entryMark] - 10, 0.35, "bridge");
      for (let seg = bridgeZone.startSeg + 19; seg <= bridgeZone.fallEndSeg - 25; seg += 25)
        addSafe(`bridge-${seg}`, "木板桥安全点", seg, segments[seg].shortcut.center, "bridge");
    }
    dangerZones.filter((z) => z.kind === "cliff").forEach((zone) =>
      addSafe(`${zone.id}-entry`, "悬崖弯道前安全点", zone.startSeg - 10, 0, zone.id));
    // A narrow stretch gets its own safe point before the taper,
    // unless one already sits just before it (narrow-3 reuses the
    // cliff-1 entry safe point a few segments earlier).
    narrowZones.forEach((zone) => {
      const at = zone.startSeg - 10;
      if (!safePoints.some((safe) => safe.segment <= at && at - safe.segment <= 15))
        addSafe(`${zone.id}-entry`, "窄路悬崖前安全点", at, 0, zone.id);
    });
    for (const safe of config.safePoints || [])
      addSafe(safe.id, safe.label, safe.segment, safe.x || 0, safe.zoneId || null);
    safePoints.sort((a, b) => a.position - b.position);

    decorate(segments, marks, finishIndex, safePoints, dangerZones, config);
    return {
      segments, marks, finishIndex, boostPads, safePoints, dangerZones,
      narrowZones, finishZ: finishIndex * SEGMENT_LENGTH, startZ: 1600,
    };
  }

  /* Deterministic garden scenery, so tests and screenshots are stable. */
  function decorate(segments, marks, finishIndex, safePoints, dangerZones, config) {
    let seed = 20261216;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const kinds = ["tree", "tree", "flower", "mushroom", "bush", "rock", "flower", "pot"];
    segments.forEach((seg, n) => {
      // Nothing stands on the cliff face beside a narrow stretch.
      if (seg.narrowAmount > 0.5) return;
      if (n % 4 === 0) {
        const side = rand() > 0.5 ? 1 : -1;
        seg.sprites.push({
          kind: kinds[Math.floor(rand() * kinds.length)],
          offset: side * (1.55 + rand() * 2.6),
          scale: 0.8 + rand() * 0.7,
          tint: Math.floor(rand() * 4),
        });
      }
      if (n % 9 === 4) {
        seg.sprites.push({
          kind: rand() > 0.45 ? "tree" : "mushroom",
          offset: (rand() > 0.5 ? 1 : -1) * (3.2 + rand() * 3),
          scale: 1.1 + rand() * 0.9,
          tint: Math.floor(rand() * 4),
        });
      }
      if (n % 6 === 0) {   // low garden fence posts hugging the road
        seg.sprites.push({ kind: "post", offset: -1.28, scale: 1, tint: 0 });
        if (!seg.shortcut) seg.sprites.push({ kind: "post", offset: 1.28, scale: 1, tint: 0 });
      }
    });
    const sign = (at, offset, text, kind) => {
      if (segments[at]) segments[at].sprites.push({ kind: kind || "sign", offset, scale: 1, tint: 0, text });
    };
    sign(4, -1.6, "GO!");
    sign(finishIndex - 30, -1.6, "终点");
    // Safe points and cliff warnings are signed where the driver can
    // still act on them: before the zone, and beside the planks.
    for (const safe of safePoints) {
      if (safe.id === "start") continue;
      sign(safe.segment, safe.x > 1.2 ? 2.62 : -1.58, "安全点");
    }
    for (const zone of dangerZones) {
      if (zone.id === "bridge") sign(zone.startSeg - 16, 1.62, "桥边会掉落");
      else if (zone.kind === "narrow")
        sign(zone.startSeg - 16, segments[zone.startSeg].curve > 0 ? -1.62 : 1.62, "窄路悬崖");
      else sign(zone.startSeg - 16, segments[zone.startSeg].curve > 0 ? -1.62 : 1.62, "悬崖弯道");
    }
    // Configured signs: shortcut, rollercoaster and level teaching
    // boards, placed by absolute segment or relative to a mark.
    for (const item of (config && config.signs) || []) {
      const at = Number.isFinite(item.at) ? item.at
        : marks[item.mark] + (item.delta || 0);
      sign(at, item.offset, item.text);
    }
    if (segments[finishIndex]) segments[finishIndex].sprites.push({ kind: "gantry", offset: 0, scale: 1, tint: 0 });
    if (segments[20]) segments[20].sprites.push({ kind: "gantry", offset: 0, scale: 1, tint: 1 });
  }

  const TRACK = buildTrack();
  const SEGMENTS = TRACK.segments;
  const FINISH_Z = TRACK.finishIndex * SEGMENT_LENGTH;
  const START_Z = 1600;
  const SAFE_POINTS = TRACK.safePoints;
  const DANGER_ZONES = TRACK.dangerZones;
  const NARROW_ZONES = TRACK.narrowZones;
  const FRONT_END_SEGMENT = 684;    // #27: desert/tunnel from here, unchanged
  const NARROW_SHOULDER = 0.20;     // slow lip beyond a narrow road, then a drop
  const STEEP_GRADE_DY = 75;        // per-segment rise that starts to matter;
                                    // the unchanged back never reaches it
  const CLIFF_EDGE_X = 1.55;        // beyond this on a cliff bend is a drop
  const RESPAWN_SPEED = 1800;       // back at the safe point, rolling slowly
  const GUARD_SPEED = 4800;         // guardrail protection caps speed too
  const RESPAWN_NOTICE_SECONDS = 2.4;
  const TRACK_LENGTH = SEGMENTS.length * SEGMENT_LENGTH;

  /* Built level tracks are cached: geometry is immutable, only
   * race state changes, so every attempt at a level shares it. */
  const levelTrackCache = new Map();
  function levelTrack(level) {
    const config = typeof level === "object" && level !== null
      ? level : (Levels ? Levels.levelById(level) : null);
    if (!config) return null;
    if (!levelTrackCache.has(config.id))
      levelTrackCache.set(config.id, buildTrack(config.trackSpec));
    return levelTrackCache.get(config.id);
  }
  function trackOf(state) { return (state && state.track) || TRACK; }
  function finishZOf(state) { return trackOf(state).finishZ; }
  function startZOf(state) { return trackOf(state).startZ; }

  /* Every geometry lookup takes the race's track; without one it
   * is the formal track, exactly as before levels existed. */
  function segmentAt(z, track) {
    const segments = (track || TRACK).segments;
    const i = clamp(Math.floor(z / SEGMENT_LENGTH), 0, segments.length - 1);
    return segments[i];
  }

  function surfaceAt(z, x, track) {
    const seg = segmentAt(z, track);
    if (seg.shortcut && Math.abs(x - seg.shortcut.center) <= seg.shortcut.width)
      return seg.shortcut.core ? "shortcut" : "ramp";
    return Math.abs(x) <= seg.roadHalfWidth ? "road" : "grass";
  }

  function safePointById(id, track) {
    const points = (track || TRACK).safePoints;
    return points.find((safe) => safe.id === id) || points[0];
  }

  /* The danger zone a snail at (z, x) has fallen in, or null.  Ordinary
   * grass is not a fall; only the bridge drop and cliff edges are. */
  function dangerZoneAt(z, x, track) {
    const seg = segmentAt(z, track);
    for (const zone of (track || TRACK).dangerZones) {
      if (seg.index < zone.startSeg || seg.index > zone.fallEndSeg) continue;
      if (zone.id === "bridge") {
        // Outer (right) edge only: the inner edge drops back to the road.
        if (seg.shortcut && x > seg.shortcut.center + seg.shortcut.width + 0.08)
          return zone;
      } else if (zone.kind === "narrow") {
        // Both edges are cliff: past the narrow shoulder is a drop.
        if (Math.abs(x) > seg.roadHalfWidth + NARROW_SHOULDER) return zone;
      } else {
        // Outside of the bend only, where the danger sign stands.
        const outside = seg.curve > 0 ? x < -CLIFF_EDGE_X : x > CLIFF_EDGE_X;
        if (outside) return zone;
      }
    }
    return null;
  }

  /*
   * Rollercoaster grade (#27).  Only grades steeper than anything on
   * the unchanged back of the track (|dy| > 75 per segment) change
   * speed, so desert/tunnel physics is bit-for-bit what it was: a
   * steep climb caps and slows the snail, a steep dive raises the
   * cap and shoves it forwards.  Returns a top-speed delta.
   */
  function gradeTopDelta(seg) {
    const dy = seg.y2 - seg.y1;
    if (dy > STEEP_GRADE_DY) return -Math.min(2600, (dy - STEEP_GRADE_DY) * 42);
    if (dy < -STEEP_GRADE_DY) return Math.min(1000, (-dy - STEEP_GRADE_DY) * 20);
    return 0;
  }

  /* ------------------------------------------------------------------ */
  /* Race state                                                          */
  /* ------------------------------------------------------------------ */

  const RIVAL_DEFS = [
    { name: "小蓝", color: "#3b82c4", shell: "#1d4e79", grid: 3100, lane: -0.5, pace: 0.91 },
    { name: "阿紫", color: "#9b5de5", shell: "#5b2a86", grid: 3100, lane: 0.5, pace: 0.935 },
    { name: "橙子", color: "#f08c2e", shell: "#a3540d", grid: 4500, lane: -0.5, pace: 0.96 },
    { name: "青青", color: "#2fa36b", shell: "#175c3a", grid: 4500, lane: 0.5, pace: 0.985 },
    { name: "粉粉", color: "#ef6fae", shell: "#9c3565", grid: 5900, lane: 0, pace: 1.01 },
  ];

  /*
   * Rival tuning (#28), in one place so playtest calibration (#32)
   * changes numbers here -- or passes rivalTuning to createRace --
   * instead of hunting through the physics.  paceScale multiplies
   * every rival's pace.  The rubber band is bounded and smooth: a
   * rival further than catchUpStart behind the player gains speed
   * up to catchUpMax at catchUpFull behind (and never more, however
   * far back it is); a rival that far ahead eases off by up to
   * easeOffMax instead of vanishing, but still races.  Inside the
   * start gaps there is no help at all, so overtaking is earned by
   * line, boost and bridge, and being overtaken is earned by
   * mistakes.  Rivals also lift for bends and for narrow cliff
   * stretches, and tuck towards the middle of a narrow road.
   */
  const RIVAL_TUNING = {
    paceScale: 1,
    // #32 playtest tuning: rivals run this much faster on the
    // rollercoaster front only (tapering back to 1 by segment 684),
    // so the first levels keep the pack on your tail without making
    // the unchanged desert/tunnel back any harder.
    frontPaceScale: 1.02,
    bendLiftPerCurve: 0.045,
    bendLiftMax: 0.24,
    narrowLiftMax: 0.08,
    catchUpStart: 3500,
    catchUpFull: 18000,
    catchUpMax: 0.20,
    easeOffStart: 3500,
    easeOffFull: 18000,
    easeOffMax: 0.12,
    accelFactor: 0.95,
    brakeRate: 5200,
    laneRate: 0.6,
  };
  const RANK_NOTICE_SECONDS = 1.6;

  /* Merge caller overrides over the defaults, clamped to sane ranges
   * so a tuning experiment can never produce teleporting rivals. */
  function resolveRivalTuning(overrides) {
    const t = { ...RIVAL_TUNING, ...(overrides || {}) };
    t.paceScale = clamp(Number(t.paceScale) || 1, 0.5, 1.5);
    t.frontPaceScale = clamp(Number(t.frontPaceScale) || 1, 0.5, 1.3);
    t.bendLiftPerCurve = clamp(Number(t.bendLiftPerCurve) || 0, 0, 0.3);
    t.bendLiftMax = clamp(Number(t.bendLiftMax) || 0, 0, 0.8);
    t.narrowLiftMax = clamp(Number(t.narrowLiftMax) || 0, 0, 0.5);
    t.catchUpStart = Math.max(0, Number(t.catchUpStart) || 0);
    t.catchUpFull = Math.max(t.catchUpStart + 1, Number(t.catchUpFull) || 0);
    t.catchUpMax = clamp(Number(t.catchUpMax) || 0, 0, 0.5);
    t.easeOffStart = Math.max(0, Number(t.easeOffStart) || 0);
    t.easeOffFull = Math.max(t.easeOffStart + 1, Number(t.easeOffFull) || 0);
    t.easeOffMax = clamp(Number(t.easeOffMax) || 0, 0, 0.5);
    t.accelFactor = clamp(Number(t.accelFactor) || 0.95, 0.1, 2);
    t.brakeRate = clamp(Number(t.brakeRate) || 5200, 500, 20000);
    t.laneRate = clamp(Number(t.laneRate) || 0.6, 0.05, 3);
    return t;
  }

  const smooth01 = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };

  /* Bounded rubber band for a rival gap (rival position - player). */
  function rubberBandFactor(gap, tuning) {
    const t = resolveRivalTuning(tuning);
    if (gap < -t.catchUpStart)
      return 1 + t.catchUpMax * smooth01((-gap - t.catchUpStart) / (t.catchUpFull - t.catchUpStart));
    if (gap > t.easeOffStart)
      return 1 - t.easeOffMax * smooth01((gap - t.easeOffStart) / (t.easeOffFull - t.easeOffStart));
    return 1;
  }

  /* The speed a rival is trying to hold right now. */
  function rivalTargetSpeed(rival, playerZ, tuning, track) {
    const t = resolveRivalTuning(tuning);
    const seg = segmentAt(rival.position, track);
    const bend = Math.abs(seg.curve);
    const frontPace = (!track || track === TRACK) && seg.index < FRONT_END_SEGMENT
      ? lerp(1, t.frontPaceScale,
          clamp((FRONT_END_SEGMENT - seg.index) / 60, 0, 1))
      : 1;
    let target = MAX_SPEED * rival.pace * t.paceScale * frontPace
      * (1 - Math.min(t.bendLiftMax, bend * t.bendLiftPerCurve))
      * (1 - t.narrowLiftMax * (seg.narrowAmount || 0))
      + gradeTopDelta(seg) * rival.pace * t.paceScale * frontPace;
    target *= rubberBandFactor(rival.position - playerZ, t);
    return Math.max(0, target);
  }

  function createRace(options = {}) {
    /* A level race (#54) carries its level config and its own
     * track; everything else -- physics, rivals, gates, safe
     * points -- is the shared engine.  Levels are single-player
     * only: a room always races the formal track, so a level
     * option in multiplayer is ignored, like gates/bridges. */
    const level = !options.multiplayer && options.level !== undefined
        && options.level !== null && Levels
      ? (typeof options.level === "object"
          ? options.level : Levels.levelById(options.level))
      : null;
    const track = level ? levelTrack(level) : TRACK;
    return {
      phase: "ready",            // ready | countdown | running | finished
      multiplayer: Boolean(options.multiplayer),
      level: level ? {
        id: level.id, name: level.name, scene: level.scene,
        sceneLabel: level.sceneLabel, pressure: level.pressure,
        elements: [...level.elements], newRules: [...level.newRules],
        firstNewElement: level.firstNewElement,
        formalStartSegment: level.formalStartSegment,
        intro: level.intro,
      } : null,
      track,
      position: track.startZ,
      playerX: 0,
      speed: 0,
      elapsedMs: 0,
      countdown: COUNTDOWN_SECONDS,
      boostSeconds: 0,
      boostsHit: [],
      drifting: false,
      driftCharge: 0,
      steer: 0,
      surface: "road",
      shortcutUsed: false,
      gateFlipsTotal: 0,
      finishPosition: null,
      // Falling (#26): last safe point actually passed, fall count for
      // the room server, and guardrail protection after a respawn.
      safePointId: "start",
      falls: 0,
      retries: 0,
      respawnNoticeSeconds: 0,
      retryNoticeSeconds: 0,
      guardZoneId: null,
      guardUntilZ: 0,
      guardMinX: -1.15,
      guardMaxX: 1.15,
      // Local rank tracking (#28): current place, how it just changed
      // (+1 = gained a place) and how long the HUD notice stays up.
      // Multiplayer places come from the server, so these stay null/0.
      rank: options.multiplayer ? null : 1 + RIVAL_DEFS.length,
      rankDelta: 0,
      rankNoticeSeconds: 0,
      rivalTuning: resolveRivalTuning(level
        ? { ...level.rivalTuning, ...(options.rivalTuning || {}) }
        : options.rivalTuning),
      // Linked split gates (#52) exist only when configured -- the
      // validation scene passes true / a config list.  The formal
      // track and multiplayer rooms pass nothing, so their physics,
      // server validation and results are unchanged.
      linkedSwitches: level
        ? (level.gates && level.gates.length && LinkedSwitch
            ? LinkedSwitch.createLinkedSwitches(level.gates) : null)
        : !options.multiplayer && options.linkedSwitches && LinkedSwitch
          ? LinkedSwitch.createLinkedSwitches(
              Array.isArray(options.linkedSwitches) ? options.linkedSwitches : undefined)
          : null,
      // Periodic lifting bridges (#53), same boundary: only when
      // configured (the ?bridge validation scene, or a level whose
      // config carries bridges -- levels 4-5 since the 2026-12-18
      // rewrite), never in a room, so server validation, results
      // and the leaderboard are unchanged.  Multiplayer forcing
      // off is locked by tests.  Levels 1-3 carry no bridges in
      // their config, so they never get the periodic rule.
      periodicBridges: level
        ? (level.bridges && level.bridges.length && PeriodicBridge
            ? PeriodicBridge.createPeriodicBridges(level.bridges) : null)
        : !options.multiplayer && options.periodicBridges && PeriodicBridge
          ? PeriodicBridge.createPeriodicBridges(
              Array.isArray(options.periodicBridges) ? options.periodicBridges : undefined)
          : null,
      // Same-race snails arrive from the room server, never from local AI.
      rivals: options.multiplayer ? []
        : RIVAL_DEFS.map((d) => ({ ...d, position: d.grid, x: d.lane, speed: 0, finishedMs: null })),
    };
  }

  function startRace(state) {
    return state.phase === "ready" ? { ...state, phase: "countdown" } : state;
  }
  function restartRace(options = {}) { return createRace(options); }

  /*
   * Nearby retry (#54): back to the last safe point passed in
   * this same race -- the level's own safe points, never the
   * previous level and never the start unless no safe point has
   * been passed.  The clock and rivals keep running, exactly like
   * a fall respawn; gates restore to their initial side.  This is
   * the failure recovery for a level with no fall zones (level 2)
   * and a voluntary reset everywhere else.
   */
  function retryFromSafePoint(state) {
    if (!state || state.phase !== "running") return state;
    const track = trackOf(state);
    const back = safePointById(state.safePointId, track);
    const next = {
      ...state,
      position: back.position,
      playerX: back.x,
      speed: RESPAWN_SPEED,
      boostSeconds: 0,
      driftCharge: 0,
      drifting: false,
      surface: surfaceAt(back.position, back.x, track),
      retries: (state.retries || 0) + 1,
      retryNoticeSeconds: RESPAWN_NOTICE_SECONDS,
      guardZoneId: null,
      guardUntilZ: 0,
    };
    if (next.linkedSwitches && LinkedSwitch)
      next.linkedSwitches = LinkedSwitch.resetLinkedSwitches(next.linkedSwitches);
    if (next.periodicBridges && PeriodicBridge)
      next.periodicBridges = PeriodicBridge.resetPeriodicBridges(next.periodicBridges);
    if (!state.multiplayer) {
      const rank = racePosition(next);
      if (rank !== state.rank) {
        next.rankDelta = (state.rank || rank) - rank;
        next.rankNoticeSeconds = RANK_NOTICE_SECONDS;
      }
      next.rank = rank;
    }
    return next;
  }

  function racePosition(state) {
    return 1 + state.rivals.filter((r) => r.position > state.position).length;
  }

  /* Nearest rival ahead of and behind the player, for the HUD gap
   * readout.  Gaps are in track units, always positive. */
  function rivalGaps(state) {
    let ahead = null, behind = null;
    for (const r of state.rivals) {
      const gap = r.position - state.position;
      if (gap > 0 && (!ahead || gap < ahead.gap)) ahead = { name: r.name, gap, color: r.color };
      if (gap <= 0 && (!behind || -gap < behind.gap)) behind = { name: r.name, gap: -gap, color: r.color };
    }
    const nearest = !ahead ? behind : !behind ? ahead
      : (ahead.gap <= behind.gap ? { ...ahead, direction: "ahead" } : { ...behind, direction: "behind" });
    if (nearest && !nearest.direction) nearest.direction = nearest === ahead ? "ahead" : "behind";
    return { ahead, behind, nearest };
  }

  function stepRival(rival, dt, playerZ, elapsedMs, tuning, track) {
    const t = resolveRivalTuning(tuning);
    const finishZ = (track || TRACK).finishZ;
    const target = rivalTargetSpeed(rival, playerZ, t, track);
    const speed = rival.speed < target
      ? Math.min(target, rival.speed + ACCELERATION * t.accelFactor * dt)
      : Math.max(target, rival.speed - t.brakeRate * dt);
    // Drift towards the inside of the next bend, keeping their own
    // lane bias -- but tuck inside the edges of a narrow cliff road
    // (#27) instead of driving the full width off the cliff.
    const ahead = segmentAt(rival.position + 2600, track);
    // Look well ahead for a narrowing road so the tuck towards the
    // middle starts before the taper, not on the cliff edge itself.
    let narrowest = 1;
    for (let d = 0; d <= 6500; d += 1300)
      narrowest = Math.min(narrowest, segmentAt(rival.position + d, track).roadHalfWidth);
    const laneLimit = Math.min(0.78, Math.max(0.3, narrowest - 0.26));
    const wanted = clamp(
      rival.lane * 0.55 + Math.sign(ahead.curve) * Math.min(0.55, Math.abs(ahead.curve) * 0.13),
      -laneLimit, laneLimit);
    const x = rival.x + clamp(wanted - rival.x, -t.laneRate * dt, t.laneRate * dt);
    // Staggered run-off caps (by grid slot) so finished rivals do
    // not pile onto one identical point past the line.
    const position = Math.min(rival.position + speed * dt, finishZ + 5000 + rival.grid);
    return {
      ...rival, speed, x, position,
      finishedMs: rival.finishedMs !== null ? rival.finishedMs
        : (position >= finishZ ? elapsedMs : null),
    };
  }

  /* Rivals may not drive through each other either: a follower tucked
   * right behind another snail in the same lane eases off and slides
   * sideways (gradually, never a teleport) until they separate. */
  function separateRivals(rivals, dt, tuning, track) {
    const t = resolveRivalTuning(tuning);
    const order = rivals.map((r, i) => i)
      .sort((a, b) => rivals[b].position - rivals[a].position);
    const out = rivals.map((r) => ({ ...r }));
    for (let k = 1; k < order.length; k++) {
      const follower = out[order[k]];
      for (let j = 0; j < k; j++) {
        const leader = out[order[j]];
        const dz = leader.position - follower.position;
        const dx = follower.x - leader.x;
        if (dz < 0 || dz >= 650 || Math.abs(dx) >= 0.34) continue;
        const side = dx !== 0 ? Math.sign(dx) : (follower.lane >= 0 ? 1 : -1);
        const seg = segmentAt(follower.position, track);
        const laneLimit = Math.min(0.85, Math.max(0.34, seg.roadHalfWidth - 0.18));
        follower.x = clamp(
          follower.x + side * Math.min(0.34 - Math.abs(dx), t.laneRate * 2 * dt),
          -laneLimit, laneLimit);
        follower.speed = Math.min(follower.speed, leader.speed + 200);
      }
    }
    return out;
  }

  function stepRace(state, input = {}, dtSeconds = 0) {
    const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, 0.25) : 0;
    if (dt === 0 || state.phase === "ready" || state.phase === "finished") return state;

    if (state.phase === "countdown") {
      const countdown = state.countdown - dt;
      return countdown <= 0
        ? { ...state, phase: "running", countdown: 0 }
        : { ...state, countdown };
    }

    const track = trackOf(state);
    const seg = segmentAt(state.position, track);
    // Guardrail protection after a respawn (#26) lasts until the snail
    // has left the danger zone it fell in, so the same drop cannot
    // chain; it clamps the line and caps speed instead of helping.
    const guardActive = Boolean(state.guardZoneId) && state.position < state.guardUntilZ;
    const steering = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const speedPct = state.speed / MAX_SPEED;
    const wantDrift = Boolean(input.drift && steering !== 0 && state.speed > 2600);
    const braking = Boolean(input.drift && steering === 0);

    /* Steering, bend force and drift */
    const grip = 0.35 + Math.min(1, speedPct * 1.5) * 0.65;
    let playerX = state.playerX
      + steering * (wantDrift ? 3.4 : 2.15) * grip * dt
      - seg.curve * 0.30 * speedPct * speedPct * (wantDrift ? 0.42 : 1) * dt;
    playerX = clamp(playerX, -2.6, 3.1);
    if (guardActive) playerX = clamp(playerX, state.guardMinX, state.guardMaxX);

    const surface = surfaceAt(state.position, playerX, track);
    let boostSeconds = Math.max(0, state.boostSeconds - dt);
    let driftCharge = state.driftCharge;
    if (wantDrift && surface !== "grass") driftCharge = Math.min(1.4, driftCharge + dt);
    if (!wantDrift && state.drifting) {
      if (driftCharge >= 0.65) boostSeconds = Math.max(boostSeconds, 1.1 + driftCharge * 0.5);
      driftCharge = 0;
    }
    if (!wantDrift) driftCharge = Math.max(0, driftCharge - dt * 2);

    /* Speed: automatic throttle, but grass, braking and bends all cost */
    let top = boostSeconds > 0 ? BOOST_SPEED : MAX_SPEED;
    if (surface !== "grass") top += gradeTopDelta(seg);   // #27 climb/dive
    if (surface === "grass") top = OFFROAD_SPEED;
    if (wantDrift) top = Math.min(top, MAX_SPEED * 0.93);
    if (guardActive) top = Math.min(top, GUARD_SPEED);
    let speed = state.speed;
    if (braking) speed -= 9000 * dt;
    else if (speed < top) speed = Math.min(top,
      speed + ((boostSeconds > 0 ? 7200 : ACCELERATION) + gradeTopDelta(seg) * 1.6) * dt);
    else speed = Math.max(top, speed - (surface === "grass" ? 8200 : 3600) * dt);
    // Scrubbing speed when you fight a bend without drifting.
    if (!wantDrift && Math.abs(seg.curve) > 3 && speed > MAX_SPEED * 0.82 && surface === "road")
      speed -= 1500 * dt;
    speed = clamp(speed, 0, BOOST_SPEED);

    /* Rival contact: you cannot drive through another snail.  In a room the
       other snails are real people interpolated by multiplayer.js, so this
       physics step neither moves them nor lets network jitter brake you. */
    let rivals = state.multiplayer ? state.rivals
      : separateRivals(
        state.rivals.map((r) => stepRival(r, dt, state.position, state.elapsedMs, state.rivalTuning, track)),
        dt, state.rivalTuning, track);
    for (const r of state.multiplayer ? [] : rivals) {
      if (Math.abs(r.position - state.position) < 620 && Math.abs(r.x - playerX) < 0.34) {
        if (speed > r.speed) speed = Math.max(r.speed * 0.99, speed - 6500 * dt);
        playerX = clamp(playerX + Math.sign(playerX - r.x || 1) * 1.6 * dt, -2.6, 3.1);
        if (guardActive) playerX = clamp(playerX, state.guardMinX, state.guardMaxX);
      }
    }

    const distanceFactor = surface === "shortcut" ? 1.42 : 1;
    const position = Math.min(state.position + speed * distanceFactor * dt, track.finishZ + 12000);
    const elapsedMs = state.elapsedMs + dt * 1000;

    /* Linked split gates (#52), validation scene only: pressing a
     * plate flips its pair (one open, one closed); the closed lane
     * is a soft guardrail -- grass speed and a bounded guide towards
     * the open side, never a fall or a trap. */
    let linkedSwitches = state.linkedSwitches || null;
    let gateSurface = null;
    if (linkedSwitches && LinkedSwitch) {
      const stepped = LinkedSwitch.stepLinkedSwitches(linkedSwitches,
        { position: state.position, x: state.playerX },
        { position, x: playerX }, dt);
      linkedSwitches = stepped.state;
      if (stepped.triggered.length)
        state = { ...state,
          gateFlipsTotal: (state.gateFlipsTotal || 0) + stepped.triggered.length };
      const effect = LinkedSwitch.gateEffectAt(linkedSwitches, position, playerX, dt);
      if (effect) {
        playerX = clamp(playerX + effect.guideDx, -2.6, 3.1);
        if (guardActive) playerX = clamp(playerX, state.guardMinX, state.guardMaxX);
        speed = Math.min(speed, OFFROAD_SPEED);
        gateSurface = "gate-closed";
      }
    }

    /* Periodic lifting bridges (#53), validation scene only: the
     * cycle advances on pure time; a dropped deck turns its zone
     * into the slow sand strip (grass pace, brake-and-wait is the
     * alternative), a rising deck is a partial slope, and a flush
     * deck is ordinary fast road.  The snail rides the deck up and
     * down (renderer lift) -- this rule never drops or traps it. */
    let periodicBridges = state.periodicBridges || null;
    let bridgeSurface = null;
    if (periodicBridges && PeriodicBridge) {
      periodicBridges = PeriodicBridge.stepPeriodicBridges(
        periodicBridges, dt, position).state;
      const effect = PeriodicBridge.bridgeEffectAt(periodicBridges, position, playerX);
      if (effect) {
        bridgeSurface = effect.surface;
        if (effect.slow) {
          const cap = OFFROAD_SPEED
            + (MAX_SPEED - OFFROAD_SPEED) * effect.speedCapFactor;
          // Sand-strip drag: strong decel towards the cap, like
          // grass, never a wall and never a sudden stop.
          if (speed > cap) speed = Math.max(cap, speed - 14000 * dt);
        }
      }
    }

    /* Boost pads have to be driven over, in their lane */
    const boostsHit = [...state.boostsHit];
    const landed = segmentAt(position, track);
    if (landed.boost && !boostsHit.includes(landed.boost.id)
        && Math.abs(playerX - landed.boost.lane) <= landed.boost.width) {
      boostsHit.push(landed.boost.id);
      boostSeconds = Math.max(boostSeconds, 2.4);
    }

    const finished = position >= track.finishZ;

    /* Safe points are earned by driving past them (plank points only
     * on the planks, see below). */
    let safePoint = safePointById(state.safePointId, track);
    for (const safe of track.safePoints) {
      if (safe.position <= safePoint.position || safe.position <= state.position
        || safe.position > position) continue;
      // Road safe points count when the line is crossed, even in the
      // grass beside it; plank safe points must be driven on the planks,
      // so the road around the hairpin never earns a bridge respawn.
      const onLine = safe.x > 1.2
        ? Math.abs(playerX - safe.x) <= 0.55 && surface !== "grass"
        : true;
      if (onLine) safePoint = safe;
    }

    const next = {
      ...state,
      position, playerX, speed, elapsedMs, boostSeconds, boostsHit, rivals,
      drifting: wantDrift, driftCharge, steer: steering,
      surface: bridgeSurface || gateSurface || surface,
      linkedSwitches,
      periodicBridges,
      shortcutUsed: state.shortcutUsed || surface === "shortcut",
      phase: finished ? "finished" : "running",
      safePointId: safePoint.id,
      respawnNoticeSeconds: Math.max(0, (state.respawnNoticeSeconds || 0) - dt),
      retryNoticeSeconds: Math.max(0, (state.retryNoticeSeconds || 0) - dt),
      guardZoneId: guardActive ? state.guardZoneId : null,
    };

    /* Rank changes (#28): any place gained or lost -- by overtaking,
     * being overtaken, or a fall rewinding the player -- raises a
     * short HUD notice.  Multiplayer rank is the server's, untouched. */
    if (!state.multiplayer) {
      const rank = racePosition(next);
      next.rank = rank;
      if (state.rank !== null && state.rank !== undefined && rank !== state.rank) {
        next.rankDelta = state.rank - rank;
        next.rankNoticeSeconds = RANK_NOTICE_SECONDS;
      } else {
        next.rankDelta = state.rankDelta || 0;
        next.rankNoticeSeconds = Math.max(0, (state.rankNoticeSeconds || 0) - dt);
      }
    }

    /* Falling (#26): back to the last safe point passed -- the start
     * when none has been -- with the clock, rivals and boost history
     * untouched.  Only this snail moves; AI and remote snails are
     * never respawned by local physics. */
    const fellIn = !finished && !guardActive ? dangerZoneAt(position, playerX, track) : null;
    if (fellIn) {
      const back = safePoint.position <= position ? safePoint : track.safePoints[0];
      const onPlanks = back.x > 1.2;
      next.position = back.position;
      next.playerX = back.x;
      next.speed = RESPAWN_SPEED;
      next.boostSeconds = 0;
      next.driftCharge = 0;
      next.drifting = false;
      next.surface = surfaceAt(back.position, back.x, track);
      next.falls = (state.falls || 0) + 1;
      next.respawnNoticeSeconds = RESPAWN_NOTICE_SECONDS;
      next.guardZoneId = fellIn.id;
      next.guardUntilZ = (fellIn.endSeg + 1) * SEGMENT_LENGTH;
      const guardHalf = fellIn.kind === "narrow" ? 0.48 : 1.15;
      next.guardMinX = onPlanks ? back.x - 0.42 : -guardHalf;
      next.guardMaxX = onPlanks ? back.x + 0.42 : guardHalf;
      next.lastFallZoneId = fellIn.id;
      // Falling back to the safe point restores the section's gates
      // to their configured initial side (#52 design table).
      if (next.linkedSwitches && LinkedSwitch)
        next.linkedSwitches = LinkedSwitch.resetLinkedSwitches(next.linkedSwitches);
      // Falling back also resets the bridge cycle to high/passable
      // (#53 design table), so the retry sees the open state first.
      if (next.periodicBridges && PeriodicBridge)
        next.periodicBridges = PeriodicBridge.resetPeriodicBridges(next.periodicBridges);
      if (!state.multiplayer) {
        const rankAfterFall = racePosition(next);
        if (rankAfterFall !== next.rank) {
          next.rankDelta = next.rank - rankAfterFall;
          next.rankNoticeSeconds = RANK_NOTICE_SECONDS;
          next.rank = rankAfterFall;
        }
      }
    }
    // Formal same-race placings are Issue #9, decided by the server.
    if (finished && !state.multiplayer) next.finishPosition = racePosition(next);
    return next;
  }

  return {
    SEGMENT_LENGTH, ROAD_WIDTH, MAX_SPEED, BOOST_SPEED, OFFROAD_SPEED,
    COUNTDOWN_SECONDS, SEGMENTS, TRACK, FINISH_Z, TRACK_LENGTH, START_Z,
    SAFE_POINTS, DANGER_ZONES, NARROW_ZONES, FRONT_END_SEGMENT,
    NARROW_SHOULDER, STEEP_GRADE_DY, gradeTopDelta,
    CLIFF_EDGE_X, RESPAWN_SPEED, GUARD_SPEED,
    segmentAt, surfaceAt, dangerZoneAt, safePointById,
    createRace, startRace, restartRace, stepRace, retryFromSafePoint,
    buildTrack, DEFAULT_TRACK_SPEC, levelTrack, trackOf, finishZOf, startZOf,
    racePosition, rivalGaps, RIVAL_DEFS, RIVAL_TUNING, RANK_NOTICE_SECONDS,
    resolveRivalTuning, rubberBandFactor, rivalTargetSpeed, stepRival,
    clamp, lerp, LinkedSwitch, PeriodicBridge, Levels,
  };
});
