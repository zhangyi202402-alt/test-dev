(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboRace = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Shared race model for desktop and mobile.
   *
   * The track is a real sequence of road segments (curve + height), not a
   * 0..1 progress bar.  The renderer projects those segments with a camera
   * behind the snail, and the physics below reads exactly the same segments:
   * bends push the snail outwards, grass is slow, boost pads have to be
   * driven over, and the shortcut is a narrow plank bridge that has to be
   * steered onto and across.  Nothing teleports.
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

  function buildTrack() {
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

    straight(18);                                   // start straight
    mark("firstBoost");
    addRoad(28, 34, 28, 2.4, 12);                   // gentle right, climbing
    straight(10, 4);
    addRoad(26, 38, 26, -3.4, -8);                  // left sweeper downhill
    addRoad(22, 26, 22, 3.2, 6);                    // S-bend right
    mark("secondBoost");
    addRoad(22, 30, 22, -2.6, -14);                 // S-bend left, dropping
    straight(12);
    mark("shortcutEntry");
    addRoad(30, 62, 30, 4.6, 10);                   // long right hairpin: bridge cuts it
    mark("shortcutExit");
    straight(10, -6);
    addRoad(26, 36, 26, -4.2, 16);                  // hard left over a crest
    mark("thirdBoost");
    addRoad(24, 28, 24, 2.8, -18);                  // downhill right
    addRoad(24, 34, 24, -3.6, 4);                   // left
    straight(9, 6);
    addRoad(28, 40, 28, 4.0, -10);                  // final right
    mark("fourthBoost");
    addRoad(22, 26, 22, -2.2, 2);
    straight(14);                                   // run to the line
    mark("finish");
    straight(26);                                   // run-off so the line can be seen

    const finishIndex = marks.finish;
    segments[finishIndex].finish = true;
    for (let n = 7; n < 9; n++) segments[n].start = true;

    /* Green boost pads: short strips in a specific lane. */
    const boostPads = [
      { at: marks.firstBoost + 16, lane: -0.45 },
      { at: marks.secondBoost + 6, lane: 0.45 },
      { at: marks.thirdBoost + 4, lane: 0.0 },
      { at: marks.fourthBoost + 8, lane: -0.45 },
    ];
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
     */
    const s0 = marks.shortcutEntry - 6;
    const s1 = marks.shortcutExit - 4;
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

    decorate(segments, marks, finishIndex);
    return { segments, marks, finishIndex, boostPads };
  }

  /* Deterministic garden scenery, so tests and screenshots are stable. */
  function decorate(segments, marks, finishIndex) {
    let seed = 20261216;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const kinds = ["tree", "tree", "flower", "mushroom", "bush", "rock", "flower", "pot"];
    segments.forEach((seg, n) => {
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
    sign(marks.shortcutEntry - 26, 1.7, "近道 →");
    sign(marks.shortcutEntry - 8, 1.55, "木板桥");
    sign(4, -1.6, "GO!");
    sign(finishIndex - 30, -1.6, "终点");
    if (segments[finishIndex]) segments[finishIndex].sprites.push({ kind: "gantry", offset: 0, scale: 1, tint: 0 });
    if (segments[20]) segments[20].sprites.push({ kind: "gantry", offset: 0, scale: 1, tint: 1 });
  }

  const TRACK = buildTrack();
  const SEGMENTS = TRACK.segments;
  const FINISH_Z = TRACK.finishIndex * SEGMENT_LENGTH;
  const TRACK_LENGTH = SEGMENTS.length * SEGMENT_LENGTH;

  function segmentAt(z) {
    const i = clamp(Math.floor(z / SEGMENT_LENGTH), 0, SEGMENTS.length - 1);
    return SEGMENTS[i];
  }

  function surfaceAt(z, x) {
    const seg = segmentAt(z);
    if (seg.shortcut && Math.abs(x - seg.shortcut.center) <= seg.shortcut.width)
      return seg.shortcut.core ? "shortcut" : "ramp";
    return Math.abs(x) <= 1 ? "road" : "grass";
  }

  /* ------------------------------------------------------------------ */
  /* Race state                                                          */
  /* ------------------------------------------------------------------ */

  const RIVAL_DEFS = [
    { name: "小蓝", color: "#3b82c4", shell: "#1d4e79", grid: 3100, lane: -0.5, pace: 0.85 },
    { name: "阿紫", color: "#9b5de5", shell: "#5b2a86", grid: 3100, lane: 0.5, pace: 0.88 },
    { name: "橙子", color: "#f08c2e", shell: "#a3540d", grid: 4500, lane: -0.5, pace: 0.91 },
    { name: "青青", color: "#2fa36b", shell: "#175c3a", grid: 4500, lane: 0.5, pace: 0.94},
    { name: "粉粉", color: "#ef6fae", shell: "#9c3565", grid: 5900, lane: 0, pace: 0.97 },
  ];

  function createRace(options = {}) {
    return {
      phase: "ready",            // ready | countdown | running | finished
      multiplayer: Boolean(options.multiplayer),
      position: 1600,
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
      finishPosition: null,
      // Same-race snails arrive from the room server, never from local AI.
      rivals: options.multiplayer ? []
        : RIVAL_DEFS.map((d) => ({ ...d, position: d.grid, x: d.lane, speed: 0, finishedMs: null })),
    };
  }

  function startRace(state) {
    return state.phase === "ready" ? { ...state, phase: "countdown" } : state;
  }
  function restartRace() { return createRace(); }

  function racePosition(state) {
    return 1 + state.rivals.filter((r) => r.position > state.position).length;
  }

  function stepRival(rival, dt, playerZ, elapsedMs) {
    const seg = segmentAt(rival.position);
    // Rivals lift for bends, so a brave line through a corner gains real time.
    const bend = Math.abs(seg.curve);
    let target = MAX_SPEED * rival.pace * (1 - Math.min(0.38, bend * 0.085));
    const gap = rival.position - playerZ;
    if (gap > 26000) target *= 0.94;          // mild catch-up, not a rubber band
    if (gap < -26000) target *= 1.05;
    const speed = rival.speed < target
      ? Math.min(target, rival.speed + ACCELERATION * 0.92 * dt)
      : Math.max(target, rival.speed - 5200 * dt);
    // Drift towards the inside of the next bend, keeping their own lane bias.
    const ahead = segmentAt(rival.position + 2600);
    const wanted = clamp(rival.lane * 0.55 + Math.sign(ahead.curve) * Math.min(0.55, Math.abs(ahead.curve) * 0.13), -0.78, 0.78);
    const x = rival.x + clamp(wanted - rival.x, -0.55 * dt, 0.55 * dt);
    const position = Math.min(rival.position + speed * dt, FINISH_Z + 9000);
    return {
      ...rival, speed, x, position,
      finishedMs: rival.finishedMs !== null ? rival.finishedMs
        : (position >= FINISH_Z ? elapsedMs : null),
    };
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

    const seg = segmentAt(state.position);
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

    const surface = surfaceAt(state.position, playerX);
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
    if (surface === "grass") top = OFFROAD_SPEED;
    if (wantDrift) top = Math.min(top, MAX_SPEED * 0.93);
    let speed = state.speed;
    if (braking) speed -= 9000 * dt;
    else if (speed < top) speed = Math.min(top, speed + (boostSeconds > 0 ? 7200 : ACCELERATION) * dt);
    else speed = Math.max(top, speed - (surface === "grass" ? 8200 : 3600) * dt);
    // Scrubbing speed when you fight a bend without drifting.
    if (!wantDrift && Math.abs(seg.curve) > 3 && speed > MAX_SPEED * 0.82 && surface === "road")
      speed -= 1500 * dt;
    speed = clamp(speed, 0, BOOST_SPEED);

    /* Rival contact: you cannot drive through another snail.  In a room the
       other snails are real people interpolated by multiplayer.js, so this
       physics step neither moves them nor lets network jitter brake you. */
    let rivals = state.multiplayer ? state.rivals
      : state.rivals.map((r) => stepRival(r, dt, state.position, state.elapsedMs));
    for (const r of state.multiplayer ? [] : rivals) {
      if (Math.abs(r.position - state.position) < 620 && Math.abs(r.x - playerX) < 0.34) {
        if (speed > r.speed) speed = Math.max(r.speed * 0.99, speed - 6500 * dt);
        playerX = clamp(playerX + Math.sign(playerX - r.x || 1) * 1.6 * dt, -2.6, 3.1);
      }
    }

    const distanceFactor = surface === "shortcut" ? 1.42 : 1;
    const position = Math.min(state.position + speed * distanceFactor * dt, FINISH_Z + 12000);
    const elapsedMs = state.elapsedMs + dt * 1000;

    /* Boost pads have to be driven over, in their lane */
    const boostsHit = [...state.boostsHit];
    const landed = segmentAt(position);
    if (landed.boost && !boostsHit.includes(landed.boost.id)
        && Math.abs(playerX - landed.boost.lane) <= landed.boost.width) {
      boostsHit.push(landed.boost.id);
      boostSeconds = Math.max(boostSeconds, 2.4);
    }

    const finished = position >= FINISH_Z;
    const next = {
      ...state,
      position, playerX, speed, elapsedMs, boostSeconds, boostsHit, rivals,
      drifting: wantDrift, driftCharge, steer: steering, surface,
      shortcutUsed: state.shortcutUsed || surface === "shortcut",
      phase: finished ? "finished" : "running",
    };
    // Formal same-race placings are Issue #9, decided by the server.
    if (finished && !state.multiplayer) next.finishPosition = racePosition(next);
    return next;
  }

  return {
    SEGMENT_LENGTH, ROAD_WIDTH, MAX_SPEED, BOOST_SPEED, OFFROAD_SPEED,
    COUNTDOWN_SECONDS, SEGMENTS, TRACK, FINISH_Z, TRACK_LENGTH,
    segmentAt, surfaceAt, createRace, startRace, restartRace, stepRace,
    racePosition, clamp, lerp,
  };
});
