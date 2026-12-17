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
    snailDescriptors,
  };
});
