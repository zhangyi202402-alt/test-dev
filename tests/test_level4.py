"""Issue #56: level 4 periodic-change level.

Per the five-level design table (#51) level 4 is the desert
multi-layer level: the periodic lifting bridge (#53) appears for
the first time, taught at low pressure in the front section,
then a two-stage formal goal (formal bridge timing, then one
linked split gate recurring -- never stacked into the teaching
section), a mid checkpoint/supply point with failure recovery
from the middle, pressure 4/5, and the periodic rule as the only
first-appearance element.

The level is a self-contained module (game/level4.js) on the
existing desert section, entered independently with ?level=4.
These tests drive the real physics with a scripted steering
controller: a clean run, the gate's outside line, waiting vs
crawling at a low formal bridge, failures before and after the
mid checkpoint, and no-deadlock constant inputs.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class Level4PageTests(unittest.TestCase):
    def test_independent_entry_and_wiring(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        level4 = read("game", "level4.js")
        # Module loads after the race model, before the app.
        self.assertLess(html.index("race.js"), html.index("level4.js"))
        self.assertLess(html.index("level4.js"), html.index("app.js"))
        for text in ("level4Enabled", 'params.get("level") === "4"',
                     "createLevel4Race", "stepLevel4Race", "level4Summary",
                     "第4关 · 周期变化", "前段低压教学", "中段存档补给",
                     "正式目标 1/2", "正式目标 2/2", "bridgeConfigs",
                     "objectiveLabel"):
            self.assertIn(text, app)
        # Renderer builds the level's bridges from passed-in configs
        # and shows only the bridges the current race carries.
        for text in ("bridgeConfigs", "periodic-bridges-",
                     "configGroup.visible = Boolean(bridge)"):
            self.assertIn(text, renderer)
        # No snail造型 of its own in the level module -- it only
        # references the existing rendering/physics entry points.
        self.assertNotIn("createSnailModel", level4)
        self.assertNotIn("snail", level4.lower())


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class Level4LogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const L4 = require({json.dumps(str(ROOT / 'game' / 'level4.js'))});
const assert = require('node:assert/strict');
// Scripted driver: steer (drift-steer for big lane changes, as a
// player would) towards the planned line.  Inside gate line stays
// on the road through both plates; the outside line bypasses the
// first plate through the grass and presses the second.
function drive(plan = {{}}, from, maxSec = 90) {{
  let s = from || race.startRace(L4.createLevel4Race(race));
  const objectives = [];
  for (let i = 0; i < maxSec * 120 && s.phase !== 'finished'; i++) {{
    const seg = Math.floor(s.position / 200);
    const objective = L4.objectiveLabel(s);
    if (objectives[objectives.length - 1] !== objective)
      objectives.push(objective);
    let target = 0;
    if (plan.gate === 'outside') {{
      if (seg >= 820 && seg < 848) target = -1.35;
      else if (seg >= 848) target = -0.5;
    }} else if (seg >= 840) target = 0.5;
    const err = target - s.playerX;
    const input = {{left: err < -0.07, right: err > 0.07, drift: false}};
    const curve = race.SEGMENTS[Math.min(seg, 1154)].curve;
    if (Math.abs(curve) > 2.6 && (input.left || input.right))
      input.drift = true;
    if (plan.waitFormal && seg >= 796 && seg < 806
        && s.periodicBridges.bridges[1].phase === 'low') {{
      input.left = input.right = false; input.drift = true;
    }}
    s = L4.stepLevel4Race(race, s, input, 1 / 120);
  }}
  s.objectives = objectives;
  return s;
}}
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_config_matches_design_table(self):
        # Acceptance 4: old elements only, first new element is
        # exactly the periodic bridge, pressure 4/5, layout order
        # teach -> checkpoint -> formal bridge -> gate -> finish,
        # and no linked gate in the teaching section.
        self.run_js("""
assert.equal(L4.LEVEL4.pressure, 4);
assert.deepEqual([...L4.FIRST_NEW_ELEMENTS], ['周期升降桥']);
assert.deepEqual([...L4.ELEMENTS],
  ['E01','E02','E03','E04','E05','E07','E09','E10','E11','E14','E15']);
const [teach, formal] = L4.BRIDGES;
const gate = L4.GATES[0];
assert.ok(L4.LEVEL4.startSegment < teach.bridgeSegment);
assert.ok(teach.bridgeSegment + teach.zoneSegments
  < L4.CHECKPOINT_SEGMENT, 'teaching bridge before the checkpoint');
assert.ok(L4.CHECKPOINT_SEGMENT < formal.bridgeSegment,
  'checkpoint before the formal bridge');
assert.ok(formal.bridgeSegment + formal.zoneSegments
  < gate.plateSegments[0], 'gate only in the second formal stage');
assert.ok(gate.gateSegment + gate.zoneSegments
  < L4.LEVEL4.finishSegment);
assert.ok(gate.plateSegments[0] > L4.CHECKPOINT_SEGMENT,
  'no linked gate stacked into the teaching section');
// Desert section, entry boost pad inside, level line before the
// formal finish and before the tunnel cliff bend.
assert.equal(L4.LEVEL4.startSegment, 684);
assert.ok(L4.LEVEL4.finishSegment <= 884);
assert.ok(L4.LEVEL4.finishZ < race.FINISH_Z);
// Strong rivals: above level 3's medium, not stacked speed.
assert.ok(L4.RIVAL_TUNING.paceScale > 0.96
  && L4.RIVAL_TUNING.paceScale <= 1.0);
const s = L4.createLevel4Race(race);
assert.equal(s.position, L4.LEVEL4.startZ);
assert.equal(s.periodicBridges.bridges.length, 2);
assert.deepEqual(s.periodicBridges.bridges.map(b => b.phase),
  ['high', 'high'], 'cycles start high/passable');
assert.equal(s.linkedSwitches.groups.length, 1);
assert.equal(s.linkedSwitches.groups[0].openSide, 'right');
assert.equal(race.createRace().level4, undefined,
  'formal track has no level');
""")

    def test_teaching_then_two_stage_goal_finishes(self):
        # Acceptance 1+2: independently enterable and completable;
        # the objective order is teach -> checkpoint -> formal
        # stage 1 -> formal stage 2 -> finish, the teaching bridge
        # is met passable (warning) and the checkpoint supply is
        # banked on the way.
        self.run_js("""
const s = drive();
assert.equal(s.phase, 'finished');
assert.equal(s.falls, 0);
const summary = L4.level4Summary(s);
assert.equal(summary.teachEntry, '黄灯预警',
  'teaching bridge met in warning: green seen, then yellow');
assert.ok(['高位绿灯', '黄灯预警'].includes(summary.formalEntry),
  'clean run rushes the formal bridge: ' + summary.formalEntry);
assert.equal(summary.checkpointReached, true);
assert.equal(summary.supplyTaken, true);
assert.equal(summary.gateRoute, '内侧快线');
assert.equal(summary.gateChoice, '连压两板（保持内侧）');
assert.ok(summary.boostHit, 'entry boost pad hit');
assert.ok(s.finishPosition <= 3, 'clean run places well: '
  + s.finishPosition);
const joined = s.objectives.join('|');
const order = ['前段教学', '中段存档补给点', '正式目标 1/2',
  '正式目标 2/2', '冲向终点'].map((t) => joined.indexOf(t));
assert.ok(order.every((v, i) => v >= 0
  && (i === 0 || v > order[i - 1])),
  'objective order: ' + joined);
// Outside gate line also finishes, slower than the inside line.
const outside = drive({gate: 'outside'});
assert.equal(outside.phase, 'finished');
assert.equal(L4.level4Summary(outside).gateRoute, '外侧安全线');
assert.equal(L4.level4Summary(outside).gateChoice,
  '绕开第一板换外侧');
assert.ok(outside.elapsedMs > s.elapsedMs,
  'outside safe line costs time');
""")

    def test_periodic_prompt_and_timing_choice(self):
        # Acceptance 1: the cycle is prompted (signal label +
        # phase-change notice near the bridge) and the phase met
        # changes the outcome: meeting the formal bridge low
        # costs real time versus rushing it in warning, and both
        # low-phase choices (crawl the sand strip, or brake at
        # the head and wait for the rise) still finish.
        self.run_js("""
const PB = race.PeriodicBridge;
let s = {...race.startRace(L4.createLevel4Race(race)),
  phase: 'running', position: 800 * 200, speed: 8000,
  level4: {...L4.createLevel4Race(race).level4,
    checkpointReached: true, supplyTaken: true}};
// Pose the formal bridge late-low (0.25s of low left).
const pose = (state) => ({...state, periodicBridges: {
  ...state.periodicBridges,
  bridges: state.periodicBridges.bridges.map((b, i) => i === 1
    ? {...b, phase: 'low', phaseElapsed: b.durations.low - 0.25,
       height01: 0} : b)}});
const label = PB.bridgeStateLabel(pose(s).periodicBridges.bridges[1]);
assert.ok(label.includes('低位') && label.includes('红灯')
  && label.includes('0.3s'), 'prompt label: ' + label);
// Phase change near the bridge raises the HUD notice.
let stepped = PB.stepPeriodicBridges(pose(s).periodicBridges,
  0.3, s.position);
assert.ok(stepped.state.notice.includes('上升'),
  'notice: ' + stepped.state.notice);
const crawl = drive({}, pose(s));
assert.equal(crawl.phase, 'finished');
assert.equal(L4.level4Summary(crawl).formalEntry, '低位红灯');
const waited = drive({waitFormal: true}, pose(s));
assert.equal(waited.phase, 'finished',
  'brake-and-wait at the bridge head also finishes');
// Same approach met in warning (rush) is faster than met low:
// the cycle phase changes the action timing and the result.
const rushPose = {...s, periodicBridges: {
  ...s.periodicBridges,
  bridges: s.periodicBridges.bridges.map((b, i) => i === 1
    ? {...b, phase: 'warning', phaseElapsed: 0, height01: 1} : b)}};
const rush = drive({}, rushPose);
assert.equal(rush.phase, 'finished');
assert.ok(rush.elapsedMs < crawl.elapsedMs,
  'warning rush beats low crawl: ' + rush.elapsedMs
  + ' vs ' + crawl.elapsedMs);
""")

    def test_failure_before_and_after_checkpoint(self):
        # Acceptance 3 + test requirement: fail once before the
        # mid checkpoint (respawn at the level start, cycles reset
        # high) and once after it (respawn at the checkpoint, not
        # the start); both retries still finish.
        self.run_js("""
// Before the checkpoint: steer off the desert slope edge.
let s = race.startRace(L4.createLevel4Race(race));
for (let i = 0; i < 120 * 30 && !s.falls; i++) {
  const seg = Math.floor(s.position / 200);
  s = L4.stepLevel4Race(race, s, seg > 690 ? {right: true} : {}, 1 / 120);
}
assert.equal(s.falls, 1);
assert.equal(Math.floor(s.position / 200), L4.LEVEL4.startSegment,
  'pre-checkpoint failure returns to the level start');
assert.equal(s.level4.checkpointReached, false);
assert.ok(s.level4.notice.includes('起点'), s.level4.notice);
assert.deepEqual(s.periodicBridges.bridges.map(b => b.phase),
  ['high', 'high'], 'bridge cycles reset to high/passable');
assert.equal(s.linkedSwitches.groups[0].openSide, 'right',
  'gate restored to its initial side');
s = drive({}, s);
assert.equal(s.phase, 'finished', 'retry after early failure finishes');
assert.equal(L4.level4Summary(s).respawns, 1);

// After the checkpoint: bank it, then steer off the edge.
let c = race.startRace(L4.createLevel4Race(race));
for (let i = 0; i < 120 * 30 && !c.falls; i++) {
  const seg = Math.floor(c.position / 200);
  const err = 0 - c.playerX;
  const input = seg > 790 ? {left: true}
    : {left: err < -0.07, right: err > 0.07,
       drift: Math.abs(race.SEGMENTS[Math.min(seg, 1154)].curve) > 2.6};
  c = L4.stepLevel4Race(race, c, input, 1 / 120);
}
assert.equal(c.falls, 1);
assert.equal(c.level4.checkpointReached, true);
assert.equal(Math.floor(c.position / 200), L4.CHECKPOINT_SEGMENT,
  'post-checkpoint failure continues from the middle');
assert.ok(c.level4.notice.includes('中段存档点'), c.level4.notice);
assert.deepEqual(c.periodicBridges.bridges.map(b => b.phase),
  ['high', 'high']);
c = drive({}, c);
assert.equal(c.phase, 'finished', 'retry from checkpoint finishes');
assert.equal(L4.level4Summary(c).checkpointReached, true);
""")

    def test_no_deadlock_states(self):
        # No steering, full left and full right all still finish:
        # guardrails after a slope-edge respawn run to the next
        # save point, so even constant steering makes progress.
        self.run_js("""
for (const input of [{}, {left: true}, {right: true}]) {
  let s = race.startRace(L4.createLevel4Race(race));
  for (let i = 0; i < 120 * 120 && s.phase !== 'finished'; i++)
    s = L4.stepLevel4Race(race, s, input, 1 / 120);
  assert.equal(s.phase, 'finished', JSON.stringify(input));
  assert.ok(s.position >= L4.LEVEL4.finishZ);
}
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        self.run_js("""
assert.equal(race.createRace().periodicBridges, null);
assert.equal(race.createRace({multiplayer: true,
  periodicBridges: L4.BRIDGES,
  linkedSwitches: L4.GATES}).periodicBridges, null,
  'multiplayer never enables level bridges');
assert.equal(race.createRace({multiplayer: true,
  linkedSwitches: L4.GATES}).linkedSwitches, null);
// Level step on a non-level state is plain race physics.
let s = {...race.createRace(), phase: 'running', speed: 6000};
s = L4.stepLevel4Race(race, s, {}, 1 / 120);
assert.ok(s.position > 1600 && !s.level4);
""")


if __name__ == "__main__":
    unittest.main()
