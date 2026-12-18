"""Issue #55: level 3 fork-choice level.

Per the five-level design table (#51) level 3 is the coast
multi-fork level: at least two routes controlled by the linked
split gate (#52), the player decides the opening order, a wrong
choice can trigger the switch again and change route with no
deadlock, elements are old elements plus the linked gate only
(no first-appearance element, no periodic bridge), pressure 3/5
without stacking obstacles or speed.

The level is a self-contained module (game/level3.js) on the
existing coast section, entered independently with ?level=3.
Each gate group has two trigger plates: pressing one flips the
open route, pressing the second flips it back (change your
mind / re-trigger), and bypassing exactly one plate through the
grass opens the safe route at grass-speed cost.  Staying on the
road through both plates keeps the fast route (plank shortcut /
cliff outside line).

These tests drive the real physics with a scripted steering
controller in both opening orders and both mixes, change the
choice mid-course, and check the no-deadlock states (no steering,
full left, full right, falls at both forks) all still finish.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class Level3PageTests(unittest.TestCase):
    def test_independent_entry_and_wiring(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        level3 = read("game", "level3.js")
        # Module loads after the race model, before the app.
        self.assertLess(html.index("race.js"), html.index("level3.js"))
        self.assertLess(html.index("level3.js"), html.index("app.js"))
        for text in ("level3Enabled", 'params.get("level") === "3"',
                     "createLevel3Race", "stepLevel3Race", "level3Summary",
                     "第3关 · 岔路选择", "连压两块触发板", "绕开一块",
                     "选错能改选", "gateConfigs"):
            self.assertIn(text, app)
        # Renderer builds the level's gates from passed-in configs
        # and shows only the groups the current race carries.
        for text in ("gateConfigs", "configGroups", "linked-gates-"):
            self.assertIn(text, renderer)
        # No new element in the level module: no periodic bridge
        # (level 4's first appearance), no snail造型 of its own --
        # it only references the existing rendering entry.
        self.assertNotIn("periodic", level3.lower().replace(
            "no periodic bridge", ""))
        self.assertNotIn("createSnailModel", level3)
        self.assertNotIn("snail", level3.lower())


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class Level3LogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const L3 = require({json.dumps(str(ROOT / 'game' / 'level3.js'))});
const assert = require('node:assert/strict');
// Scripted driver: steer (drift-steer for big lane changes, as a
// player would) towards the planned route's line.  Safe routes
// bypass the first plate through the grass and press the second;
// fast routes stay on the road through both plates.
function targetX(s, plan) {{
  const seg = Math.floor(s.position / 200);
  const segObj = race.SEGMENTS[Math.min(seg, race.SEGMENTS.length - 1)];
  if (seg < 416) return plan.sea === 'main' ? -1.3 : 0;
  if (seg < 438) return plan.sea === 'shortcut' ? 0.6 : -0.3;
  if (seg < 566 && plan.sea === 'shortcut' && segObj.shortcut)
    return segObj.shortcut.center;
  if (seg < 452) return -0.5;
  if (seg < 566) return 0.3;
  if (seg < 590) return plan.cliff === 'inside' ? -1.3 : 0;
  if (seg < 610) return plan.cliff === 'outside' ? 0.4 : -0.3;
  if (seg < 620) return plan.cliff === 'outside' ? 0.5 : -0.5;
  return 0;
}}
function drive(plan, from, maxSec = 90) {{
  let s = from || race.startRace(L3.createLevel3Race(race));
  const trace = [];
  let prev = s.linkedSwitches.groups.map(g => g.openSide).join(',');
  for (let i = 0; i < maxSec * 120 && s.phase !== 'finished'; i++) {{
    const seg = Math.floor(s.position / 200);
    const err = targetX(s, plan) - s.playerX;
    const input = {{left: err < -0.07, right: err > 0.07, drift: false}};
    const curve = race.SEGMENTS[Math.min(seg, 1154)].curve;
    if ((Math.abs(curve) > 2.6 || Math.abs(err) > 0.6)
        && s.surface !== 'shortcut' && (input.left || input.right))
      input.drift = true;
    s = L3.stepLevel3Race(race, s, input, 1 / 120);
    const now = s.linkedSwitches.groups.map(g => g.openSide).join(',');
    if (now !== prev) {{ trace.push([Math.floor(s.position / 200), now]); prev = now; }}
  }}
  s.gateTrace = trace;
  return s;
}}
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_config_matches_design_table(self):
        # Acceptance 4: old elements + linked gate only, no first
        # new element, pressure 3/5, two differently configured
        # gate groups on the coast section.
        self.run_js("""
assert.equal(L3.LEVEL3.pressure, 3);
assert.deepEqual(L3.FIRST_NEW_ELEMENTS, []);
assert.deepEqual([...L3.ELEMENTS],
  ['E01','E02','E03','E04','E05','E07','E08','E09','E10','E12','E13','E14','E15']);
assert.equal(L3.GATES.length, 2);
const [sea, cliff] = L3.GATES;
assert.notEqual(sea.color, cliff.color);
assert.equal(sea.plateSegments.length, 2, 'two plates: re-trigger to change route');
assert.equal(cliff.plateSegments.length, 2);
assert.ok(sea.gateSegment < cliff.gateSegment, 'sea fork before cliff fork');
// Coast section: shortcut hairpin and narrow cliff inside the level.
assert.ok(L3.LEVEL3.startSegment < race.TRACK.marks.shortcutEntry);
assert.ok(L3.LEVEL3.finishSegment > 688, 'exit boost pad inside the level');
assert.ok(L3.LEVEL3.finishZ < race.FINISH_Z, 'level line before formal finish');
// Medium rivals, not stacked speed: pace scaled below formal.
assert.ok(L3.RIVAL_TUNING.paceScale < 1 && L3.RIVAL_TUNING.paceScale > 0.9);
const s = L3.createLevel3Race(race);
assert.equal(s.position, L3.LEVEL3.startZ);
assert.equal(s.periodicBridges, null, 'no periodic bridge in level 3');
assert.equal(s.linkedSwitches.groups.length, 2);
assert.deepEqual(s.linkedSwitches.groups.map(g => g.openSide), ['right', 'right'],
  'both forks start on the fast route');
assert.equal(race.createRace().level3, undefined, 'formal track has no level');
""")

    def test_both_opening_orders_finish(self):
        # Acceptance 1+2: independently enterable and completable;
        # risky order (shortcut, then outside) and safe order
        # (main, then inside) both finish, with the route choice
        # really changing time and place.
        self.run_js("""
const risky = drive({sea: 'shortcut', cliff: 'outside'});
assert.equal(risky.phase, 'finished');
assert.deepEqual(risky.level3.routesTaken, {seaGate: 'shortcut', cliffGate: 'outside'});
assert.deepEqual(risky.level3.choices,
  {seaGate: 'press+press', cliffGate: 'press+press'});
assert.equal(risky.falls, 0);
assert.ok(risky.shortcutUsed);
assert.ok(L3.level3Summary(risky).boostHit, 'exit boost pad hit');
const safe = drive({sea: 'main', cliff: 'inside'});
assert.equal(safe.phase, 'finished');
assert.deepEqual(safe.level3.routesTaken, {seaGate: 'main', cliffGate: 'inside'});
assert.deepEqual(safe.level3.choices,
  {seaGate: 'bypass+press', cliffGate: 'bypass+press'});
assert.equal(safe.falls, 0);
assert.ok(!safe.shortcutUsed);
assert.ok(risky.elapsedMs < safe.elapsedMs,
  'opening order changes the outcome: risky ' + risky.elapsedMs
  + ' vs safe ' + safe.elapsedMs);
assert.ok(risky.finishPosition < safe.finishPosition,
  'risky order places better, safe order still finishes');
""")

    def test_mixed_orders_and_midcourse_change(self):
        # Acceptance 2+3: either mix finishes, and changing the
        # plan at the second fork (mid-course) works both ways.
        self.run_js("""
for (const plan of [{sea: 'shortcut', cliff: 'inside'},
                    {sea: 'main', cliff: 'outside'}]) {
  const s = drive(plan);
  assert.equal(s.phase, 'finished', JSON.stringify(plan));
  assert.equal(s.level3.routesTaken.seaGate, plan.sea);
  assert.equal(s.level3.routesTaken.cliffGate, plan.cliff);
  assert.equal(s.falls, 0);
}
""")

    def test_retrigger_changes_route_before_fork(self):
        # Acceptance 3: pressing the first plate flips the open
        # route, pressing the second flips it back -- a wrong
        # first press is corrected by triggering again, and
        # bypassing one plate keeps the flipped (safe) route.
        self.run_js("""
// Stay on the road: sea gate flips left at plate 1, back right
// at plate 2, and the shortcut is taken.
const fast = drive({sea: 'shortcut', cliff: 'outside'});
assert.deepEqual(fast.gateTrace.slice(0, 2),
  [[416, 'left,right'], [428, 'right,right']],
  'flip then flip back: ' + JSON.stringify(fast.gateTrace));
assert.equal(fast.level3.routesTaken.seaGate, 'shortcut');
// Bypass plate 1, press plate 2: exactly one flip, main road.
const safe = drive({sea: 'main', cliff: 'inside'});
assert.deepEqual(safe.gateTrace.filter(t => t[0] < 500),
  [[428, 'left,right']], 'one flip opens the main road');
assert.equal(safe.level3.routesTaken.seaGate, 'main');
assert.equal(safe.phase, 'finished');
""")

    def test_no_deadlock_states(self):
        # Acceptance 3: no steering, full left and full right all
        # still finish (soft guardrails + safe points, never a
        # trap), however badly the forks are taken.
        self.run_js("""
for (const input of [{}, {left: true}, {right: true}]) {
  let s = race.startRace(L3.createLevel3Race(race));
  for (let i = 0; i < 120 * 120 && s.phase !== 'finished'; i++)
    s = L3.stepLevel3Race(race, s, input, 1 / 120);
  assert.equal(s.phase, 'finished', JSON.stringify(input));
  assert.ok(s.position >= L3.LEVEL3.finishZ);
}
""")

    def test_fall_recovery_at_both_forks(self):
        # Acceptance 3: falling at the shortcut and at the cliff
        # returns to the safe point inside the level with gates
        # restored, and the retry still finishes.
        self.run_js("""
// Fall off the plank shortcut.
let s = {...race.startRace(L3.createLevel3Race(race)), phase: 'running',
  position: 500 * 200, playerX: 1.82, speed: 8000, safePointId: 'bridge-495'};
for (let i = 0; i < 240 && !s.falls; i++)
  s = L3.stepLevel3Race(race, s, {right: true}, 1 / 120);
assert.equal(s.falls, 1);
assert.ok(s.position >= L3.LEVEL3.startZ, 'respawn stays in the level');
assert.deepEqual(s.linkedSwitches.groups.map(g => g.openSide), ['right', 'right'],
  'gates restored to initial sides');
s = drive({sea: 'main', cliff: 'inside'}, s);
assert.equal(s.phase, 'finished', 'retry after bridge fall finishes');
// Fall off the narrow cliff stretch.
let c = {...race.startRace(L3.createLevel3Race(race)), phase: 'running',
  position: 640 * 200, playerX: 0.5, speed: 8000, safePointId: 'cliff-1-entry'};
for (let i = 0; i < 240 && !c.falls; i++)
  c = L3.stepLevel3Race(race, c, {right: true}, 1 / 120);
assert.equal(c.falls, 1);
assert.equal(Math.floor(c.position / 200), 612, 'cliff safe point');
assert.deepEqual(c.linkedSwitches.groups.map(g => g.openSide), ['right', 'right']);
c = drive({sea: 'shortcut', cliff: 'inside'}, c);
assert.equal(c.phase, 'finished', 'retry after cliff fall finishes');
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        self.run_js("""
assert.equal(race.createRace().linkedSwitches, null);
assert.equal(race.createRace({multiplayer: true,
  linkedSwitches: L3.GATES}).linkedSwitches, null,
  'multiplayer never enables level gates');
// Level step on a non-level state is plain race physics.
let s = {...race.createRace(), phase: 'running', speed: 6000};
s = L3.stepLevel3Race(race, s, {}, 1 / 120);
assert.ok(s.position > 1600 && !s.level3);
""")


if __name__ == "__main__":
    unittest.main()
