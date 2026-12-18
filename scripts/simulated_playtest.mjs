#!/usr/bin/env node
/*
 * Simulated playtesters for the five-level campaign (#58).
 *
 * There is no human playtester in this environment, so this
 * script drives the REAL physics (race.js + level3/4/5 step
 * functions, exactly as the page does) with scripted drivers of
 * three skill levels and many random seeds, and records per
 * level where each run fails or gets stuck:
 *
 *   - fall            dropped off, back to a safe point
 *   - gate-closed     entered a linked gate's closed half
 *                     (counted once per gate encounter)
 *   - bridge-low      entered a periodic bridge while it was low
 *                     (counted once per bridge encounter)
 *   - grass           seconds spent slowed in the grass
 *   - stuck           seconds below 15% speed while running
 *                     (excluding countdown / bridge waiting)
 *
 * Driver model (assumptions, stated so the numbers are not
 * mistaken for human data): steering aims at the route line with
 * per-profile noise, deadband and reaction delay; drift is used
 * in curves with per-profile probability.  Rule understanding is
 * a per-encounter probability: a driver who understands the
 * linked gate aims for the open half, one who does not aims at
 * the centre/closed half; a driver who understands the periodic
 * bridge brakes before a low/warning bridge, one who does not
 * drives straight in.  Understanding rises after each failure
 * in the same level (learning by failing, as a player would).
 *
 * --hint=weak models the pre-#58 hints (overlay text + state
 * pills only); --hint=strong models the #58 approach hints
 * ("前方X门：左开右关，走左边开着的门" / bridge approach note)
 * by raising the understanding probabilities.  That mapping is
 * a modelling assumption, NOT a measured human effect -- the
 * report (docs/turbo-five-levels-playtest.md) says so plainly.
 *
 * Usage: node scripts/simulated_playtest.mjs [--hint=weak|strong]
 *        [--seeds=12] [--json]
 */
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const R = require("../game/race.js");
const Level3 = require("../game/level3.js");
const Level4 = require("../game/level4.js");
const Level5 = require("../game/level5.js");
const Campaign = require("../game/campaign.js");

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const [key, value] = arg.replace(/^--/, "").split("=");
  return [key, value === undefined ? true : value];
}));
const hintMode = args.hint === "strong" ? "strong" : "weak";
const seedCount = Math.max(1, Number(args.seeds || 12));

const PROFILES = {
  "熟练": {
    noise: 0.05, deadband: 0.05, delaySteps: 2, driftUse: 0.9,
    gateUnderstand: { weak: 0.95, strong: 0.98 },
    bridgeUnderstand: { weak: 0.95, strong: 0.98 },
    lapseEverySeconds: 9, lapseSeconds: 0.25,
  },
  "普通": {
    noise: 0.16, deadband: 0.10, delaySteps: 8, driftUse: 0.5,
    gateUnderstand: { weak: 0.72, strong: 0.90 },
    bridgeUnderstand: { weak: 0.68, strong: 0.88 },
    lapseEverySeconds: 5, lapseSeconds: 0.4,
  },
  "新手": {
    noise: 0.34, deadband: 0.18, delaySteps: 16, driftUse: 0.15,
    gateUnderstand: { weak: 0.35, strong: 0.78 },
    bridgeUnderstand: { weak: 0.30, strong: 0.75 },
    lapseEverySeconds: 3.2, lapseSeconds: 0.55,
  },
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createLevel(id) {
  if (id === 3) return Level3.createLevel3Race(R);
  if (id === 4) return Level4.createLevel4Race(R);
  if (id === 5) return Level5.createLevel5Race(R);
  return R.createRace({ level: id });
}
function stepLevel(id, state, input, dt) {
  if (id === 3) return Level3.stepLevel3Race(R, state, input, dt);
  if (id === 4) return Level4.stepLevel4Race(R, state, input, dt);
  if (id === 5) return Level5.stepLevel5Race(R, state, input, dt);
  return R.stepRace(state, input, dt);
}

const LANE = { left: -0.5, right: 0.5 };

function runOnce(levelId, profileName, seed) {
  const profile = PROFILES[profileName];
  // Separate streams so a different rule decision does not
  // reshuffle the steering noise (keeps weak/strong comparable).
  const rand = rng(seed * 7919 + levelId * 104729
    + profileName.length * 1299709);
  const decideRand = rng(seed * 15485863 + levelId * 32452843
    + profileName.length * 49979693);
  let state = R.startRace(createLevel(levelId));
  const queue = [];
  const events = [];
  const gateDecisions = new Map();   // group id -> understood?
  const bridgeDecisions = new Map(); // bridge id -> understood?
  const countedGates = new Set();
  const countedBridges = new Set();
  let gateFailures = 0;
  let bridgeFailures = 0;
  let grassSeconds = 0;
  let gateClosedSeconds = 0;
  let bridgeLowSeconds = 0;
  let stuckSeconds = 0;
  let waiting = false;
  let grassRun = 0;
  let waitRun = 0;
  const countedWaits = new Set();
  let stuckRun = 0;
  const countedStuck = new Set();
  // Attention lapses: brief wrong/no steering, the main way a
  // human actually falls off a cliff bend or misses a gate half
  // (white steering noise alone is cancelled by the controller).
  let lapseUntilStep = -1;
  let lapseDirection = 0;
  let nextLapseStep = Math.floor(
    profile.lapseEverySeconds * 120 * (0.5 + decideRand()));

  const understand = (base, failuresSoFar) =>
    decideRand() < Math.min(0.98, base + failuresSoFar * 0.22);

  for (let i = 0; i < 240 * 120 && state.phase !== "finished"; i++) {
    const segment = Math.floor(state.position / R.SEGMENT_LENGTH);
    const track = state.track || R.TRACK;
    const segObj = track.segments[
      Math.min(segment, track.segments.length - 1)];
    let target = segObj.shortcut ? segObj.shortcut.center : 0;
    waiting = false;

    // Linked gates: commit to a half before the gate zone.  The
    // decision is made once per gate (the driver reads the pill /
    // approach hint, or does not) and held through the zone.
    if (state.linkedSwitches) {
      for (const group of state.linkedSwitches.groups) {
        if (segment >= group.gateSegment
            - (hintMode === "strong" ? 30 : 16)
            && segment < group.gateSegment + group.zoneSegments) {
          if (!gateDecisions.has(group.id)) {
            gateDecisions.set(group.id, understand(
              profile.gateUnderstand[hintMode], gateFailures));
          }
          const openLane = LANE[group.openSide];
          // Commit to a half only after the last trigger plate:
          // pressing a plate flips the pair, so choosing a side
          // before it is exactly the mistake the teaching zone
          // warns about.  Before the plate, stay on the road so
          // the plate actually flips.
          const lastPlate = Math.max(...group.plateSegments);
          if (segment > lastPlate) {
            target = gateDecisions.get(group.id)
              ? openLane
              : (decideRand() < 0.5 ? 0 : -openLane);
          }
          // On the plank shortcut the route line wins over the
          // gate half (the shortcut is the open route there).
          if (segObj.shortcut && gateDecisions.get(group.id)) {
            target = segObj.shortcut.center;
          }
        }
      }
    }

    // Periodic bridges: brake-and-wait before a low/warning
    // bridge if the rhythm is understood; otherwise drive in.
    if (state.periodicBridges) {
      for (const bridge of state.periodicBridges.bridges) {
        const approach = segment >= bridge.bridgeSegment
          - (hintMode === "strong" ? 34 : 22)
          && segment < bridge.bridgeSegment;
        if (!approach) continue;
        if (!bridgeDecisions.has(bridge.id)) {
          bridgeDecisions.set(bridge.id, understand(
            profile.bridgeUnderstand[hintMode], bridgeFailures));
        }
        if (bridgeDecisions.get(bridge.id)
            && (bridge.phase === "low" || bridge.phase === "warning")) {
          waiting = true;
        }
      }
    }

    const err = (target + (rand() * 2 - 1) * profile.noise)
      - state.playerX;
    const input = {
      left: err < -profile.deadband,
      right: err > profile.deadband,
      drift: false,
    };
    if ((Math.abs(segObj.curve) > 2.6 || Math.abs(err) > 0.6)
        && state.surface !== "shortcut"
        && (input.left || input.right)
        && rand() < profile.driftUse) {
      input.drift = true;
    }
    if (i >= nextLapseStep && state.phase === "running") {
      lapseUntilStep = i + Math.floor(profile.lapseSeconds * 120);
      lapseDirection = decideRand() < 0.5 ? -1 : 1;
      nextLapseStep = i + Math.floor(
        profile.lapseEverySeconds * 120 * (0.6 + decideRand() * 0.8));
    }
    if (i < lapseUntilStep && !waiting) {
      input.left = lapseDirection < 0;
      input.right = lapseDirection > 0;
      input.drift = false;
    }
    if (waiting) {
      // Brake: drift key with no steering, as the game teaches.
      input.left = false; input.right = false; input.drift = true;
    }
    queue.push(input);
    const applied = queue.length > profile.delaySteps
      ? queue.shift() : { left: false, right: false, drift: false };

    const prevFalls = state.falls || 0;
    const prevSegment = segment;
    state = stepLevel(levelId, state, applied, 1 / 120);
    const nowSegment = Math.floor(state.position / R.SEGMENT_LENGTH);

    if ((state.falls || 0) > prevFalls) {
      events.push({ kind: "fall", segment: prevSegment,
        zone: state.lastFallZoneId || "edge" });
    }
    if (state.surface === "gate-closed" && state.linkedSwitches) {
      for (const group of state.linkedSwitches.groups) {
        if (nowSegment >= group.gateSegment
            && nowSegment < group.gateSegment + group.zoneSegments
            && !countedGates.has(group.id)) {
          countedGates.add(group.id);
          gateFailures += 1;
          events.push({ kind: "gate-closed", segment: nowSegment,
            zone: group.label });
        }
      }
    }
    if (state.surface === "bridge-low" && state.periodicBridges) {
      for (const bridge of state.periodicBridges.bridges) {
        // Only entering in the low phase counts as a failure;
        // being ridden down mid-crossing is the designed
        // teaching moment, not a driver mistake.
        if (nowSegment >= bridge.bridgeSegment
            && nowSegment < bridge.bridgeSegment + 2
            && !countedBridges.has(bridge.id)) {
          countedBridges.add(bridge.id);
          bridgeFailures += 1;
          events.push({ kind: "bridge-low", segment: nowSegment,
            zone: bridge.label || bridge.id });
        }
      }
    }
    if (waiting) {
      waitRun += 1 / 120;
      if (waitRun >= 1.2 && state.periodicBridges) {
        const bridge = state.periodicBridges.bridges.find((b) =>
          nowSegment < b.bridgeSegment
          && nowSegment >= b.bridgeSegment - 40);
        if (bridge && !countedWaits.has(bridge.id)) {
          countedWaits.add(bridge.id);
          events.push({ kind: "stuck-wait", segment: nowSegment,
            zone: `${bridge.label || bridge.id}桥头等待` });
        }
      }
    } else waitRun = 0;
    if (state.surface === "grass") {
      grassSeconds += 1 / 120;
      grassRun += 1 / 120;
      if (grassRun >= 0.8 && !waiting
          && !countedStuck.has(`grass-${nowSegment}`)) {
        countedStuck.add(`grass-${nowSegment}`);
        events.push({ kind: "stuck-grass", segment: nowSegment,
          zone: "草地卡住" });
        grassRun = -2; // one event per continuous episode
      }
    } else if (grassRun > 0) grassRun = 0;
    if (state.surface === "gate-closed") gateClosedSeconds += 1 / 120;
    if (state.surface === "bridge-low") bridgeLowSeconds += 1 / 120;
    if (state.phase === "running" && !waiting
        && state.speed < R.MAX_SPEED * 0.15
        && state.surface !== "gate-closed"
        && state.surface !== "bridge-low") {
      stuckSeconds += 1 / 120;
    }
  }

  const failures = events.length;
  return {
    level: levelId,
    profile: profileName,
    seed,
    finished: state.phase === "finished",
    timeSeconds: +(state.elapsedMs / 1000).toFixed(2),
    place: state.finishPosition || null,
    failures,
    stuckEvents: events.filter((e) => e.kind.startsWith("stuck")).length,
    falls: events.filter((e) => e.kind === "fall").length,
    gateClosed: gateFailures,
    bridgeLow: bridgeFailures,
    grassSeconds: +grassSeconds.toFixed(2),
    gateClosedSeconds: +gateClosedSeconds.toFixed(2),
    bridgeLowSeconds: +bridgeLowSeconds.toFixed(2),
    stuckSeconds: +stuckSeconds.toFixed(2),
    events,
  };
}

const runs = [];
for (const levelId of Campaign.ORDER) {
  for (const profileName of Object.keys(PROFILES)) {
    for (let seed = 1; seed <= seedCount; seed++) {
      runs.push(runOnce(levelId, profileName, seed));
    }
  }
}

function summarise(levelId) {
  const levelRuns = runs.filter((r) => r.level === levelId);
  const avg = (key) => +(levelRuns.reduce((sum, r) => sum + r[key], 0)
    / levelRuns.length).toFixed(3);
  const byProfile = {};
  for (const profileName of Object.keys(PROFILES)) {
    const subset = levelRuns.filter((r) => r.profile === profileName);
    byProfile[profileName] = {
      runs: subset.length,
      finished: subset.filter((r) => r.finished).length,
      avgFailures: +(subset.reduce((s, r) => s + r.failures, 0)
        / subset.length).toFixed(3),
      avgTimeSeconds: +(subset.reduce((s, r) => s + r.timeSeconds, 0)
        / subset.length).toFixed(2),
      avgPlace: +(subset.reduce((s, r) => s + (r.place || 6), 0) / subset.length).toFixed(2),
    };
  }
  const eventCounts = {};
  for (const run of levelRuns) {
    for (const event of run.events) {
      const key = `${event.kind}@${event.zone}(段${event.segment})`;
      eventCounts[key] = (eventCounts[key] || 0) + 1;
    }
  }
  return {
    level: levelId,
    name: Campaign.levelById(levelId).name,
    runs: levelRuns.length,
    finished: levelRuns.filter((r) => r.finished).length,
    avgFailures: avg("failures"),
    avgStuckEvents: avg("stuckEvents"),
    avgFalls: avg("falls"),
    avgGateClosed: avg("gateClosed"),
    avgBridgeLow: avg("bridgeLow"),
    avgGrassSeconds: avg("grassSeconds"),
    avgGateClosedSeconds: avg("gateClosedSeconds"),
    avgBridgeLowSeconds: avg("bridgeLowSeconds"),
    avgStuckSeconds: avg("stuckSeconds"),
    avgTimeSeconds: avg("timeSeconds"),
    avgPlace: +(levelRuns.reduce((sum, r) => sum + (r.place || 6), 0) / levelRuns.length).toFixed(2),
    byProfile,
    topEvents: Object.entries(eventCounts)
      .sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([event, count]) => ({ event, count })),
  };
}

const summary = Campaign.ORDER.map(summarise);
const result = {
  hintMode,
  seedsPerProfile: seedCount,
  profiles: Object.keys(PROFILES),
  note: "模拟试玩者（脚本驾驶真实物理），非真人试玩",
  summary,
  acceptance: {
    level1BelowLevel4: summary[0].avgFailures < summary[3].avgFailures,
    level1BelowLevel5: summary[0].avgFailures < summary[4].avgFailures,
    level2BelowLevel4: summary[1].avgFailures < summary[3].avgFailures,
    level2BelowLevel5: summary[1].avgFailures < summary[4].avgFailures,
  },
};

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`模拟试玩者（非真人） hint=${hintMode} seeds/profile=${seedCount}`);
  for (const level of summary) {
    console.log(
      `${level.name}: 完成 ${level.finished}/${level.runs}`
      + ` 平均失败+卡住 ${level.avgFailures} (卡住 ${level.avgStuckEvents})`
      + ` (掉落 ${level.avgFalls} / 关门 ${level.avgGateClosed}`
      + ` / 桥低位 ${level.avgBridgeLow})`
      + ` 草地 ${level.avgGrassSeconds}s 关门内 ${level.avgGateClosedSeconds}s`
      + ` 桥低位内 ${level.avgBridgeLowSeconds}s 卡住 ${level.avgStuckSeconds}s`
      + ` 平均用时 ${level.avgTimeSeconds}s 平均名次 ${level.avgPlace}`);
    for (const [profile, data] of Object.entries(level.byProfile)) {
      console.log(`  ${profile}: 完成 ${data.finished}/${data.runs}`
        + ` 平均失败+卡住 ${data.avgFailures} 平均用时 ${data.avgTimeSeconds}s 平均名次 ${data.avgPlace}`);
    }
    if (level.topEvents.length) {
      console.log("  失败位置: "
        + level.topEvents.map((e) => `${e.event}×${e.count}`).join(" · "));
    }
  }
  console.log("验收 第1、2关平均失败低于第4、5关:",
    Object.values(result.acceptance).every(Boolean) ? "满足" : "不满足",
    JSON.stringify(result.acceptance));
}
