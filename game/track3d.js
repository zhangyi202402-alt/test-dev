(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TurboTrack3D = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * Read-only mapping from the shared race model to a real 3D world.
   *
   * race.js remains the only source of truth for position, lateral x,
   * speed, boost pads and the shortcut.  This module only turns those
   * values into metres: one race segment is 2 m long, the road edge
   * (x = +/-1) is 21 m from the centre line, and segment height is
   * scaled by the same 0.01 factor as the other world units.
   */

  const SCALE = 0.01;
  const SEGMENT_METRES = 2;
  const ROAD_HALF_WIDTH = 21;
  const HEADING_PER_CURVE = 0.0062;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  function createWorld(race) {
    const segments = race.SEGMENTS;
    const points = [{ x: 0, y: segments[0].y1 * SCALE, z: 0, heading: 0 }];
    let heading = 0;

    for (const segment of segments) {
      const previous = points[points.length - 1];
      const nextHeading = heading + segment.curve * HEADING_PER_CURVE;
      const middleHeading = (heading + nextHeading) / 2;
      points.push({
        x: previous.x + Math.sin(middleHeading) * SEGMENT_METRES,
        y: segment.y2 * SCALE,
        z: previous.z - Math.cos(middleHeading) * SEGMENT_METRES,
        heading: nextHeading,
      });
      heading = nextHeading;
    }

    function frameAt(position) {
      const clamped = clamp(position, 0, race.TRACK_LENGTH - 1);
      const index = clamp(Math.floor(clamped / race.SEGMENT_LENGTH), 0, segments.length - 1);
      const fraction = clamp((clamped - index * race.SEGMENT_LENGTH) / race.SEGMENT_LENGTH, 0, 1);
      const a = points[index];
      const b = points[index + 1];
      const headingHere = lerp(a.heading, b.heading, fraction);
      return {
        index,
        fraction,
        center: {
          x: lerp(a.x, b.x, fraction),
          y: lerp(a.y, b.y, fraction),
          z: lerp(a.z, b.z, fraction),
        },
        heading: headingHere,
        forward: { x: Math.sin(headingHere), z: -Math.cos(headingHere) },
        right: { x: Math.cos(headingHere), z: Math.sin(headingHere) },
        segment: segments[index],
      };
    }

    function pointAt(position, lateralX = 0, lift = 0) {
      const frame = frameAt(position);
      const offset = lateralX * ROAD_HALF_WIDTH;
      return {
        x: frame.center.x + frame.right.x * offset,
        y: frame.center.y + lift,
        z: frame.center.z + frame.right.z * offset,
        heading: frame.heading,
        forward: frame.forward,
        right: frame.right,
        segment: frame.segment,
      };
    }

    const boostPads = race.TRACK.boostPads.map((pad) => ({
      ...pad,
      ...pointAt(pad.at * race.SEGMENT_LENGTH, pad.lane),
      segment: pad.at,
      width: race.SEGMENTS[pad.at].boost.width,
    }));

    const shortcut = [];
    segments.forEach((segment) => {
      if (!segment.shortcut) return;
      shortcut.push({
        ...pointAt(segment.index * race.SEGMENT_LENGTH, segment.shortcut.center),
        segment: segment.index,
        center: segment.shortcut.center,
        width: segment.shortcut.width,
        core: segment.shortcut.core,
      });
    });

    const anchor = (segment) => ({
      ...pointAt(segment * race.SEGMENT_LENGTH, 0),
      segment,
    });

    return {
      points,
      frameAt,
      pointAt,
      boostPads,
      shortcut,
      start: anchor(8),
      finish: anchor(race.TRACK.finishIndex),
    };
  }

  /*
   * Issue #21 scenery layout.  This is a pure, deterministic plan: the
   * renderer turns it into instanced meshes, while tests can prove zone
   * coverage, density and clearance without a GPU.  Offsets use the same
   * lateral units as race.js (road edge = +/-1, shortcut bridge on the
   * right around +1.82).  Decorations never feed back into physics.
   */
  // #44 candy palette: each zone keeps its identity, shoulders are
  // warm sand/cream so the road edge reads against every ground.
  const SCENERY_ZONES = [
    { id: "mountain", label: "山地弯道", start: 0, end: 240, ground: "#67b04c", shoulder: "#d9b77c" },
    { id: "city", label: "城市街道", start: 240, end: 444, ground: "#cbb9a3", shoulder: "#e8dcc8" },
    { id: "coast", label: "海岸桥梁", start: 444, end: 684, ground: "#ecd9a8", shoulder: "#d9b77c" },
    { id: "desert", label: "沙漠坡地", start: 684, end: 885, ground: "#eebd7d", shoulder: "#c98d4b" },
    { id: "tunnel-festival", label: "隧道与终点看台", start: 885, end: 1155, ground: "#74b95e", shoulder: "#d9b77c" },
  ];

  /* A level track (#54) is one scenery theme end to end, so the
   * renderer passes its single-zone list; the formal track uses
   * the five zones above, unchanged. */
  function zoneAt(segment, zones) {
    const list = zones && zones.length ? zones : SCENERY_ZONES;
    const index = clamp(Math.floor(segment), 0, list[list.length - 1].end - 1);
    return list.find((zone) => index >= zone.start && index < zone.end)
      || list[list.length - 1];
  }

  function createSceneryPlan(race) {
    let seed = 20261217;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const plan = [];
    const clearOffset = (segment, offset) => {
      let result = offset;
      const sign = result < 0 ? -1 : 1;
      if (race.TRACK.boostPads.some((pad) => Math.abs(segment - pad.at) < 12)) {
        result = sign * Math.max(Math.abs(result), 2.3);
      }
      if (race.SEGMENTS[segment] && race.SEGMENTS[segment].shortcut && result > 0) {
        result = Math.max(result, 3.05);
      }
      if (Math.abs(segment - race.TRACK.finishIndex) < 8) {
        result = sign * Math.max(Math.abs(result), 2.45);
      }
      return result;
    };
    const add = (kind, segment, offset, scale = 1, variant = 0) => {
      if (segment < 0 || segment >= race.SEGMENTS.length) return;
      plan.push({
        kind,
        segment,
        offset: kind === "tunnel-arch" ? 0 : clearOffset(segment, offset),
        scale,
        variant,
        zone: zoneAt(segment, race.SCENERY_ZONES).id,
      });
    };
    const side = (segment, salt = 0) => ((segment + salt) % 2 === 0 ? -1 : 1);

    for (let segment = 0; segment < race.SEGMENTS.length; segment++) {
      // #27: nothing stands on the cliff face beside a narrow stretch.
      if (race.SEGMENTS[segment].narrowAmount > 0.5) continue;
      const zone = zoneAt(segment, race.SCENERY_ZONES).id;
      const jitter = rand();
      if (zone === "mountain") {
        if (segment % 3 === 0) add("pine", segment, side(segment) * (1.65 + jitter * 1.5), 0.9 + jitter * 0.8, segment % 3);
        if (segment % 5 === 2) add("tree", segment, -side(segment) * (2.1 + jitter * 1.7), 0.85 + jitter * 0.6, segment % 4);
        if (segment % 7 === 3) add("rock", segment, side(segment, 1) * (1.55 + jitter), 0.8 + jitter, segment % 3);
        if (segment % 18 === 6) add("mountain", segment, side(segment) * (5.2 + jitter * 1.6), 1.1 + jitter * 0.7, segment % 4);
        if (segment % 24 === 10) add("lamp", segment, -side(segment) * 1.48, 1, segment % 2);
        if (segment === 28 || segment === 42) add("spectator-stand", segment, -2.75, 1, segment);
      } else if (zone === "city") {
        if (segment % 4 === 0) add("building", segment, side(segment) * (2.55 + jitter * 1.25), 0.85 + jitter * 1.15, segment % 6);
        if (segment % 9 === 4) add("building", segment, -side(segment) * (4.15 + jitter * 1.5), 1.35 + jitter * 1.25, (segment + 2) % 6);
        if (segment % 6 === 1) add("lamp", segment, side(segment) * 1.45, 1, segment % 2);
        if (segment % 5 === 3) add("tree", segment, -side(segment) * (1.72 + jitter * 0.55), 0.72 + jitter * 0.35, segment % 4);
        if (segment % 16 === 8) add("spectator-stand", segment, side(segment) * 2.65, 0.9, segment);
        if (segment % 12 === 6) add("signpost", segment, -side(segment) * 1.52, 1, segment % 4);
      } else if (zone === "coast") {
        if (segment % 4 === 0) add("palm", segment, side(segment) * (1.72 + jitter * 1.15), 0.9 + jitter * 0.55, segment % 3);
        if (segment % 6 === 2) add("lamp", segment, -side(segment) * 1.46, 1, segment % 2);
        if (segment % 8 === 5) add("rock", segment, side(segment, 1) * (2.25 + jitter * 1.4), 0.9 + jitter * 0.8, segment % 3);
        if (segment % 15 === 7) add("buoy", segment, side(segment) * (3.7 + jitter * 1.8), 0.9 + jitter * 0.5, segment % 3);
        if (segment % 36 === 12) add("mountain", segment, -side(segment) * (5.8 + jitter), 0.72 + jitter * 0.45, segment % 4);
        if (segment === 452 || segment === 628) add("spectator-stand", segment, -2.8, 1, segment);
      } else if (zone === "desert") {
        if (segment % 4 === 1) add("cactus", segment, side(segment) * (1.68 + jitter * 1.35), 0.85 + jitter * 0.65, segment % 3);
        if (segment % 6 === 3) add("rock", segment, -side(segment) * (1.72 + jitter * 1.2), 0.8 + jitter * 0.9, segment % 3);
        if (segment % 13 === 6) add("dune", segment, side(segment) * (3.9 + jitter * 1.8), 1 + jitter * 0.9, segment % 4);
        if (segment % 18 === 9) add("mountain", segment, -side(segment) * (5.4 + jitter * 1.2), 0.95 + jitter * 0.6, segment % 4);
        if (segment % 12 === 4) add("signpost", segment, side(segment) * 1.55, 1, segment % 4);
        if (segment % 24 === 14) add("lamp", segment, -side(segment) * 1.48, 1, segment % 2);
      } else {
        const inTunnel = segment >= 892 && segment <= 1004;
        if (inTunnel && segment % 8 === 4) add("tunnel-arch", segment, 0, 1, segment % 3);
        if (inTunnel && segment % 6 === 1) add("lamp", segment, side(segment) * 1.45, 1, segment % 2);
        if (!inTunnel && segment % 4 === 0) add("tree", segment, side(segment) * (1.78 + jitter * 1.25), 0.85 + jitter * 0.55, segment % 4);
        if (!inTunnel && segment % 7 === 3) add("building", segment, -side(segment) * (3.15 + jitter * 1.5), 0.9 + jitter * 0.9, segment % 6);
        if (!inTunnel && segment % 6 === 2) add("lamp", segment, -side(segment) * 1.46, 1, segment % 2);
        if (segment % 17 === 8) add("mountain", segment, side(segment) * (5.1 + jitter * 1.4), 1 + jitter * 0.6, segment % 4);
        if ([1049, 1064, 1089, 1108].includes(segment)) {
          add("spectator-stand", segment, side(segment) * 2.62, 1.05, segment);
        }
      }
    }
    return plan;
  }

  function createSceneryMarkers(race) {
    const dangerSigns = [];
    let lastDanger = -100;
    race.SEGMENTS.forEach((segment) => {
      if (Math.abs(segment.curve) < 3.2 || segment.index - lastDanger < 42) return;
      // Put the chevron on the outside of the bend, where a driver looks.
      dangerSigns.push({
        segment: segment.index,
        offset: segment.curve > 0 ? -1.48 : 1.48,
        direction: segment.curve > 0 ? 1 : -1,
      });
      lastDanger = segment.index;
    });
    // #27 narrow cliff stretches get their own warning boards before
    // the taper, on the outside of the bend.
    const narrowSigns = (race.NARROW_ZONES || []).map((zone) => ({
      segment: zone.startSeg - 14,
      offset: race.SEGMENTS[zone.startSeg].curve > 0 ? -1.55 : 1.55,
      label: "窄路悬崖",
    }));
    return {
      dangerSigns,
      narrowSigns,
      boostPads: race.TRACK.boostPads.map((pad) => pad.at),
      shortcutEntry: race.TRACK.marks.shortcutEntry ?? null,
      finish: race.TRACK.finishIndex,
    };
  }

  function snailDescriptors(state) {
    const player = {
      key: "player",
      kind: "player",
      name: "你",
      position: state.position,
      x: state.playerX,
      speed: state.speed,
      steer: state.steer || 0,
      drifting: Boolean(state.drifting),
      boostSeconds: state.boostSeconds || 0,
      surface: state.surface || "road",
      connected: true,
      color: "#e85d3f",
      shell: "#a93418",
    };
    const rivals = (state.rivals || []).map((rival, index) => ({
      key: rival.id || `rival-${rival.grid ?? index}-${rival.name || index}`,
      kind: state.multiplayer ? "remote" : "ai",
      name: rival.name || "朋友",
      position: rival.position,
      x: rival.x,
      speed: rival.speed || 0,
      steer: 0,
      drifting: false,
      boostSeconds: 0,
      surface: "road",
      connected: rival.connected !== false,
      color: rival.color || "#3b82c4",
      shell: rival.shell || rival.color || "#1d4e79",
    }));
    return [player, ...rivals];
  }

  return {
    SCALE,
    SEGMENT_METRES,
    ROAD_HALF_WIDTH,
    HEADING_PER_CURVE,
    createWorld,
    SCENERY_ZONES,
    zoneAt,
    createSceneryPlan,
    createSceneryMarkers,
    snailDescriptors,
  };
});
