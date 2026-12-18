"""Issue #52: linked switch rule as the linked split gate.

The five-level design table (#51) fixed the form: a fork with a pair
of same-colour gates and a trigger plate; pressing the plate opens
one gate and closes the other, the closed gate is a soft guardrail
(slow + guide, never a fall or a trap), pressing again reverses the
pair, and falling / restarting restores the section's initial state.
This covers the pure rule (game/linked-switch.js), its integration
into race physics (validation scene only -- the formal track and
multiplayer are untouched) and the page wiring (HUD notice, ?gates
entry, renderer doors/plates).
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class LinkedSwitchPageTests(unittest.TestCase):
    def test_page_wiring_and_feedback_exist(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        # Rule module loads before the race model that consumes it.
        self.assertLess(html.index("linked-switch.js"), html.index("race.js"))
        for text in ("gatesEnabled", "分流门切换", "左开右关", "右开左关",
                     "软护栏把你导向开启一侧", "linkedSwitches: gatesEnabled"):
            self.assertIn(text, app)
        for text in ("buildLinkedGates", "linked-gate-door-", "linked-gate-plate",
                     "linked-gate-banner", "触发板", "联动分流门"):
            self.assertIn(text, renderer)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class LinkedSwitchLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const LS = require({json.dumps(str(ROOT / 'game' / 'linked-switch.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace({{linkedSwitches:true}}),
  phase:'running', speed:6000, ...patch}});
const drive = (s, seconds, input={{}}) => {{
  for (let i=0;i<seconds*120 && s.phase==='running';i++)
    s = race.stepRace(s, typeof input==='function' ? input(s) : input, 1/120);
  return s;
}};
const sides = (s) => s.linkedSwitches.groups.map(g => g.openSide);
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_trigger_opens_one_closes_other_with_feedback(self):
        # Acceptance 1: pressing the plate flips both gates at once
        # and the notice matches the new state.
        self.run_js("""
let s = running();
assert.deepEqual(sides(s), ['left', 'right'], 'configured initials');
assert.equal(s.linkedSwitches.groups[0].label, '橙门');
// Drive onto the orange plate (segment 30): exactly one flip.
// By position, not fixed seconds: #58 centre-line tolerance
// changed the approach speed.
while (s.position <= 31 * 200) s = race.stepRace(s, {}, 1/120);
assert.ok(s.position > 30 * 200, 'reached the plate');
assert.deepEqual(sides(s), ['right', 'right'],
  'orange flipped to right-open, purple untouched');
assert.equal(s.linkedSwitches.groups[0].flips, 1);
assert.equal(s.linkedSwitches.notice, '分流门切换：右开左关');
assert.ok(s.linkedSwitches.noticeSeconds > 0, 'HUD feedback is up');
// Staying on the plate does not flip again (edge trigger).
let t = LS.createLinkedSwitches();
const on = {position: 30 * 200 + 50, x: 0};
t = LS.stepLinkedSwitches(t, {position: 29 * 200, x: 0}, on, 1/120).state;
assert.equal(t.groups[0].openSide, 'right');
for (let i = 0; i < 240; i++)
  t = LS.stepLinkedSwitches(t, on, on, 1/120).state;
assert.equal(t.groups[0].flips, 1, 'one press, one flip');
""")

    def test_same_rule_configures_two_groups(self):
        # Acceptance 2: two differently configured groups (colour,
        # position, initial side) share the one state machine; a
        # third ad-hoc config works without new logic.
        self.run_js("""
const [a, b] = LS.VALIDATION_GATES;
assert.notEqual(a.color, b.color);
assert.notEqual(a.gateSegment, b.gateSegment);
assert.notEqual(a.initialOpen, b.initialOpen);
let s = LS.createLinkedSwitches([
  {id:'x', label:'甲门', color:'#111111', plateSegments:[5],
   gateSegment:9, initialOpen:'left', section:'s1'},
  {id:'y', label:'乙门', color:'#222222', plateSegments:[50],
   gateSegment:58, initialOpen:'right', section:'s2'},
  {id:'z', label:'丙门', color:'#333333', plateSegments:[90],
   gateSegment:99, initialOpen:'left', section:'s2'},
]);
const press = (seg) => LS.stepLinkedSwitches(s,
  {position:(seg-1)*200, x:0}, {position:seg*200+10, x:0}, 1/120).state;
s = press(50);
assert.deepEqual(s.groups.map(g => g.openSide), ['left','left','left'],
  'only the pressed group flipped');
s = press(90);
assert.deepEqual(s.groups.map(g => g.openSide), ['left','left','right']);
// Section reset only touches its own section.
s = LS.resetLinkedSwitches(s, 's2');
assert.deepEqual(s.groups.map(g => g.openSide), ['left','right','left']);
""")

    def test_fall_and_restart_restore_initial_state(self):
        # Acceptance 3: after flipping both groups, a fall back to
        # the safe point and a section restart both restore initials.
        self.run_js("""
// Flip orange, then fall on the bridge: gates back to initial.
let s = running();
while (s.position <= 31 * 200) s = race.stepRace(s, {}, 1/120);
assert.deepEqual(sides(s), ['right', 'right']);
s = {...s, position: 96000, playerX: 1.82, speed: 8000,
     safePointId: 'bridge-470'};
for (let i = 0; i < 240 && !s.falls; i++)
  s = race.stepRace(s, {right: true}, 1/120);
assert.equal(s.falls, 1);
assert.deepEqual(sides(s), ['left', 'right'], 'fall restores initials');
assert.equal(s.linkedSwitches.groups[0].flips, 0);
// Restarting the section (R key path) also restores initials.
let r = running();
while (r.position <= 31 * 200) r = race.stepRace(r, {}, 1/120);
assert.deepEqual(sides(r), ['right', 'right']);
r = race.restartRace({linkedSwitches: true});
assert.deepEqual(sides(r), ['left', 'right']);
""")

    def test_retrigger_reverses_and_no_trigger_no_change(self):
        # Acceptance 4: the second plate flips the pair back; with
        # no plate press the gates never change on their own.
        self.run_js("""
// Full validation drive through both groups' plates: each pair
// flips, then flips back at its second plate.
let s = running();
const seen = [];
let prev = sides(s).join(',');
for (let i = 0; i < 120 * 25 && Math.floor(s.position / 200) < 175; i++) {
  s = race.stepRace(s, {}, 1/120);
  const now = sides(s).join(',');
  if (now !== prev) { seen.push([Math.floor(s.position / 200), now]); prev = now; }
}
assert.deepEqual(seen.map(x => x[1]),
  ['right,right', 'left,right', 'left,left', 'left,right'],
  'orange flip, orange back, purple flip, purple back: ' + JSON.stringify(seen));
assert.deepEqual(s.linkedSwitches.groups.map(g => g.flips), [2, 2]);
// No trigger, no change: idle steps away from plates keep state.
let t = LS.createLinkedSwitches();
for (let i = 0; i < 120 * 10; i++)
  t = LS.stepLinkedSwitches(t, {position: 1000, x: 0},
    {position: 1000, x: 0}, 1/120).state;
assert.deepEqual(t.groups.map(g => g.openSide), ['left', 'right']);
assert.equal(t.noticeSeconds, 0);
""")

    def test_closed_gate_is_soft_guardrail_never_trap_or_fall(self):
        # Design table: closed side slows to grass speed and guides
        # to the open side; the snail always gets through, no fall.
        self.run_js("""
// Orange initial left-open: drive the closed right lane through
// the gate zone without steering.
let s = {...running(), position: 37 * 200, playerX: 0.5, speed: 8600};
let minSpeed = Infinity, sawClosed = false;
for (let i = 0; i < 120 * 6 && Math.floor(s.position / 200) < 52; i++) {
  s = race.stepRace(s, {right: true}, 1/120);  // fight the guide
  if (s.surface === 'gate-closed') {
    sawClosed = true;
    minSpeed = Math.min(minSpeed, s.speed);
    assert.ok(s.speed <= race.OFFROAD_SPEED + 1,
      'closed lane caps at grass speed, got ' + s.speed);
  }
}
assert.ok(sawClosed, 'closed lane registered');
assert.equal(s.falls, 0, 'soft guardrail never drops the snail');
assert.ok(Math.floor(s.position / 200) >= 48,
  'snail got through the gate zone, not trapped');
// Open side is ordinary road: no slow, no guide.
const open = LS.gateEffectAt(LS.createLinkedSwitches(), 40 * 200, -0.5, 1/120);
assert.equal(open, null);
const closed = LS.gateEffectAt(LS.createLinkedSwitches(), 40 * 200, 0.5, 1/120);
assert.ok(closed && closed.slow && closed.guideDx < 0,
  'guide pulls towards the open (left) side');
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        # Gates exist only in the validation scene: default and
        # multiplayer races carry no linked switches at all.
        self.run_js("""
assert.equal(race.createRace().linkedSwitches, null);
assert.equal(race.createRace({multiplayer: true,
  linkedSwitches: true}).linkedSwitches, null,
  'multiplayer never enables gates');
let s = {...race.createRace(), phase: 'running', speed: 6000};
s = drive(s, 3);
assert.equal(s.linkedSwitches, null);
assert.ok(s.position > 38 * 200, 'formal track drives through freely');
""")


if __name__ == "__main__":
    unittest.main()
