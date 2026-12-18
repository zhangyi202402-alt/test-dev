"""Issue #57: level 5 three-section comprehensive final.

Per the five-level design table (#51) level 5 is the 5/5 final:
three sections with different combination focuses (linked-gate
route choice, periodic-bridge timing, then a continuous finale
combining only learned elements), covering old elements plus
both learned rules with no first-appearance element, a
checkpoint/save point between sections so failure retries the
current section, and no new teaching or exploration section in
the finale.

The level is a self-contained module (game/level5.js) entered
independently with ?level=5, reusing linked-switch.js (#52),
periodic-bridge.js (#53) and the existing race physics/rendering.

These tests drive the real physics with a scripted steering
controller through all route combinations, fail once in each
section and check the checkpoint recovery, and verify the
element inventory has no new element.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class Level5PageTests(unittest.TestCase):
    def test_independent_entry_and_wiring(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        level5 = read("game", "level5.js")
        # Module loads after the race model, before the app.
        self.assertLess(html.index("race.js"), html.index("level5.js"))
        self.assertLess(html.index("level5.js"), html.index("app.js"))
        for text in ("level5Enabled", 'params.get("level") === "5"',
                     "createLevel5Race", "stepLevel5Race", "level5Summary",
                     "第5关 · 三段综合", "段一 分流选路", "段二 升降桥时机",
                     "段三 连续冲刺", "存档点", "bridgeConfigs",
                     "checkpointNotice"):
            self.assertIn(text, app)
        # Renderer builds the level's bridges from passed-in configs
        # and shows only the bridges the current race carries (the
        # validation bridges must not leak into the level).
        for text in ("bridgeConfigs", "periodic-bridges-",
                     "item.configGroup.visible = Boolean(bridge)"):
            self.assertIn(text, renderer)
        # Only the gate/bridge builders' signs go in config
        # groups; the scenery signs stay in their own group.
        self.assertEqual(2, renderer.count("configGroup.add(sign)"))
        self.assertIn("group.add(sign)", renderer)
        # No snail造型 of its own -- character styling stays with
        # the renderer's existing entry point.
        self.assertNotIn("createSnailModel", level5)
        self.assertNotIn("snail", level5.lower())


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class Level5LogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const L5 = require({json.dumps(str(ROOT / 'game' / 'level5.js'))});
const assert = require('node:assert/strict');
// Scripted driver: steer (drift-steer for big lane changes, as a
// player would) towards the planned route's line.  Fast/inside
// routes stay on the road through both plates; the safe/outside
// routes bypass the first plate through the grass.
function targetX(s, plan) {{
  const seg = Math.floor(s.position / 200);
  const segObj = race.SEGMENTS[Math.min(seg, race.SEGMENTS.length - 1)];
  if (seg < 416) return plan.sea === 'main' ? -1.3 : 0;
  if (seg < 438) return plan.sea === 'shortcut' ? 0.6 : -0.3;
  if (seg < 566 && plan.sea === 'shortcut' && segObj.shortcut)
    return segObj.shortcut.center;
  if (seg < 820) return 0;              // bridge, narrow/cliff, desert
  if (seg < 852) return plan.cliff === 'outside' ? -1.3 : 0.2;
  if (seg < 872) return plan.cliff === 'outside' ? -0.4 : 0.3;
  if (seg < 948) return plan.cliff === 'outside' ? -0.5 : 0.3;
  if (seg < 985) return -0.45;          // finale bridge + boost pad
  return 0;
}}
function drive(plan, from, maxSec = 120) {{
  let s = from || race.startRace(L5.createLevel5Race(race));
  const surfaces = new Set();
  const sectionsSeen = new Set();
  for (let i = 0; i < maxSec * 120 && s.phase !== 'finished'; i++) {{
    const seg = Math.floor(s.position / 200);
    const err = targetX(s, plan) - s.playerX;
    const input = {{left: err < -0.07, right: err > 0.07, drift: false}};
    const curve = race.SEGMENTS[Math.min(seg, 1154)].curve;
    if ((Math.abs(curve) > 2.6 || Math.abs(err) > 0.6)
        && s.surface !== 'shortcut' && (input.left || input.right))
      input.drift = true;
    s = L5.stepLevel5Race(race, s, input, 1 / 120);
    surfaces.add(s.surface);
    if (s.level5) sectionsSeen.add(s.level5.section);
  }}
  s.surfacesSeen = [...surfaces];
  s.sectionsSeen = [...sectionsSeen].sort();
  return s;
}}
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_config_matches_design_table(self):
        # Acceptance 2: old elements + linked gate + periodic
        # bridge, no first-appearance element, pressure 5/5.
        self.run_js("""
assert.equal(L5.LEVEL5.pressure, 5);
assert.deepEqual(L5.FIRST_NEW_ELEMENTS, []);
assert.deepEqual([...L5.ELEMENTS],
  ['E01','E02','E03','E04','E05','E07','E08','E09','E10',
   'E11','E12','E13','E14','E15','E16']);
assert.deepEqual([...L5.NEW_RULES], ['联动分流门', '周期升降桥']);
assert.equal(L5.GATES.length, 2);
assert.equal(L5.BRIDGES.length, 2);
for (const gate of L5.GATES) assert.equal(gate.plateSegments.length, 2);
const s = L5.createLevel5Race(race);
assert.equal(s.position, L5.LEVEL5.startZ);
assert.equal(s.linkedSwitches.groups.length, 2);
assert.equal(s.periodicBridges.bridges.length, 2);
assert.deepEqual(s.periodicBridges.bridges.map(b => b.phase),
  ['high', 'high'], 'bridges start passable');
assert.equal(race.createRace().level5, undefined, 'formal track has no level');
// Strongest rivals, not stacked speed: pace above formal.
assert.ok(L5.RIVAL_TUNING.paceScale > 1, 'strongest chase for 5/5');
""")

    def test_three_sections_distinct_combinations(self):
        # Acceptance 1+4: three sections, different combination
        # focuses, checkpoints between them, finale continuous
        # (no checkpoint inside it) combining only learned rules.
        self.run_js("""
assert.equal(L5.SECTIONS.length, 3);
const [s1, s2, s3] = L5.SECTIONS;
assert.deepEqual([...s1.rules], ['联动分流门']);
assert.deepEqual([...s2.rules], ['周期升降桥']);
assert.deepEqual([...s3.rules], ['联动分流门', '周期升降桥']);
assert.equal(new Set(L5.SECTIONS.map(s => s.focus)).size, 3,
  'each section has its own combination focus');
// Sections tile the level with a checkpoint at each entrance.
assert.equal(s1.startSegment, L5.LEVEL5.startSegment);
assert.equal(s1.endSegment, s2.startSegment);
assert.equal(s2.endSegment, s3.startSegment);
assert.equal(s3.endSegment, L5.LEVEL5.finishSegment);
assert.equal(s2.checkpointSegment, s2.startSegment);
assert.equal(s3.checkpointSegment, s3.startSegment);
assert.equal(s3.finale, true);
// Gates/bridges sit in the sections that claim them; the finale
// gate and bridge are inside section 3, with no checkpoint or
// teaching stretch between them and the finish.
for (const gate of L5.GATES) {
  const section = L5.SECTIONS.find(x => x.id === gate.section);
  assert.ok(gate.gateSegment >= section.startSegment
    && gate.gateSegment < section.endSegment, gate.id);
}
for (const bridge of L5.BRIDGES) {
  const section = L5.SECTIONS.find(x => x.id === bridge.section);
  assert.ok(bridge.bridgeSegment >= section.startSegment
    && bridge.bridgeSegment + bridge.zoneSegments <= section.endSegment,
    bridge.id);
}
assert.ok(!L5.SECTIONS.some(s => s.checkpointSegment > s3.startSegment),
  'no checkpoint inside the finale');
// Every section element is an old element from the inventory;
// together they cover the level list, nothing new appears.
const covered = new Set(L5.SECTIONS.flatMap(s => s.elements));
for (const code of covered) assert.ok(L5.ELEMENTS.includes(code), code);
for (const code of ['E07','E08','E12','E13','E16'])
  assert.ok(covered.has(code), 'covered ' + code);
""")

    def test_all_route_combinations_finish(self):
        # Acceptance 1: independently enterable and completable in
        # every gate-route combination, through all three sections
        # and both checkpoints, hitting both boost pads.
        self.run_js("""
for (const plan of [{sea: 'shortcut', cliff: 'inside'},
                    {sea: 'main', cliff: 'outside'},
                    {sea: 'shortcut', cliff: 'outside'},
                    {sea: 'main', cliff: 'inside'}]) {
  const s = drive(plan);
  assert.equal(s.phase, 'finished', JSON.stringify(plan));
  assert.equal(s.level5.routesTaken.seaGate, plan.sea);
  assert.equal(s.level5.routesTaken.cliffGate, plan.cliff);
  assert.equal(s.falls, 0, JSON.stringify(plan));
  assert.deepEqual(s.sectionsSeen, [1, 2, 3]);
  const summary = L5.level5Summary(s);
  assert.equal(summary.checkpointsReached, 3);
  assert.equal(summary.boostsHit, 2);
  for (const n of [1, 2, 3])
    assert.ok(summary.sectionTimesMs[n] > 0, 'section ' + n + ' timed');
  assert.ok(s.position >= L5.LEVEL5.finishZ);
}
const fast = drive({sea: 'shortcut', cliff: 'inside'});
const safe = drive({sea: 'main', cliff: 'inside'});
assert.ok(fast.elapsedMs < safe.elapsedMs,
  'route choice matters: ' + fast.elapsedMs + ' vs ' + safe.elapsedMs);
assert.ok(fast.surfacesSeen.some(x => x.startsWith('bridge-')),
  'periodic bridge surface driven: ' + fast.surfacesSeen);
""")

    def test_bridge_timing_low_and_wait(self):
        # Section 2 focus: arriving while the bridge is low means
        # the slow sand strip (still completable), and braking at
        # the bridge head waits for the rise back to high.
        self.run_js("""
function posed(phase) {
  const base = race.startRace(L5.createLevel5Race(race));
  const bridges = base.periodicBridges.bridges.map((b, i) => i ? b : {
    ...b, phase, phaseElapsed: b.durations[phase] / 2,
    height01: race.PeriodicBridge.heightAt(b, phase, b.durations[phase] / 2),
  });
  return { ...base, phase: 'running', position: 570 * 200, playerX: 0,
    speed: 8000, safePointId: 'bridge-entry',
    level5: { ...base.level5, section: 2,
      checkpoints: {1: 388, 2: 576}, sectionEnteredMs: {1: 0, 2: 0} },
    periodicBridges: { ...base.periodicBridges, bridges } };
}
// Low bridge: slow strip surface, speed capped, then finish.
let s = posed('low');
const surfaces = new Set();
for (let i = 0; i < 120 * 10 && Math.floor(s.position / 200) < 620; i++) {
  s = L5.stepLevel5Race(race, s, {}, 1 / 120);
  surfaces.add(s.surface);
}
assert.ok(surfaces.has('bridge-low'), 'low deck is the slow strip');
s = drive({sea: 'shortcut', cliff: 'inside'}, s);
assert.equal(s.phase, 'finished', 'low-bridge run still finishes');
// Brake-and-wait: holding brake before the bridge head lets the
// cycle come back to high without entering the zone.
let w = posed('low');
w = { ...w, position: 578 * 200, speed: 0 };
for (let i = 0; i < 120 * 10
     && w.periodicBridges.bridges[0].phase !== 'high'; i++)
  w = L5.stepLevel5Race(race, w, {drift: true}, 1 / 120);
assert.equal(w.periodicBridges.bridges[0].phase, 'high',
  'waiting brings the fast line back');
assert.ok(Math.floor(w.position / 200) < 584, 'waited before the bridge');
""")

    def test_fail_once_in_each_section_recovers_at_checkpoint(self):
        # Acceptance 3 + test requirement: fail once in every
        # section; respawn stays in the current section at/after
        # its checkpoint, gates/bridges reset to the readable
        # state, and the retry still completes the level.
        self.run_js("""
const cases = [
  // Section 1: off the plank shortcut.
  { section: 1, at: 500, x: 1.82, safe: 'bridge-495',
    checkpoints: {1: 388} },
  // Section 2: off the narrow cliff stretch.
  { section: 2, at: 640, x: 0.5, safe: 'cliff-1-entry',
    checkpoints: {1: 388, 2: 576} },
  // Section 3: off the tunnel cliff bend.
  { section: 3, at: 920, x: -0.5, safe: 'cliff-2-entry',
    checkpoints: {1: 388, 2: 576, 3: 836} },
];
for (const c of cases) {
  const base = race.startRace(L5.createLevel5Race(race));
  let s = { ...base, phase: 'running', position: c.at * 200,
    playerX: c.x, speed: 8000, safePointId: c.safe,
    level5: { ...base.level5, section: c.section,
      checkpoints: c.checkpoints,
      sectionEnteredMs: {1: 0, 2: 0, 3: 0} } };
  // Drive outwards off the edge until the fall lands.
  const out = c.section === 3 ? {left: true} : {right: true};
  for (let i = 0; i < 240 && !s.falls; i++)
    s = L5.stepLevel5Race(race, s, out, 1 / 120);
  assert.equal(s.falls, 1, 'section ' + c.section + ' fall');
  const section = L5.SECTIONS[c.section - 1];
  const respawnSeg = Math.floor(s.position / 200);
  assert.ok(respawnSeg >= section.checkpointSegment
    && respawnSeg < section.endSegment,
    'section ' + c.section + ' respawn ' + respawnSeg
      + ' inside [' + section.checkpointSegment + ','
      + section.endSegment + ')');
  assert.equal(s.level5.section, c.section);
  assert.equal(s.level5.fallsBySection[c.section], 1);
  assert.deepEqual(s.linkedSwitches.groups.map(g => g.openSide),
    ['right', 'right'], 'gates restored to initial sides');
  assert.deepEqual(s.periodicBridges.bridges.map(b => b.phase),
    ['high', 'high'], 'bridge cycles reset to passable');
  s = drive({sea: 'main', cliff: 'inside'}, s);
  assert.equal(s.phase, 'finished',
    'retry after section ' + c.section + ' fall finishes');
}
""")

    def test_no_deadlock_states(self):
        # No steering, full left and full right all still finish
        # (soft guardrails + checkpoints, never a trap), however
        # badly the gates and bridges are taken.
        self.run_js("""
for (const input of [{}, {left: true}, {right: true}]) {
  let s = race.startRace(L5.createLevel5Race(race));
  for (let i = 0; i < 180 * 120 && s.phase !== 'finished'; i++)
    s = L5.stepLevel5Race(race, s, input, 1 / 120);
  assert.equal(s.phase, 'finished', JSON.stringify(input));
  assert.ok(s.position >= L5.LEVEL5.finishZ);
}
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        self.run_js("""
assert.equal(race.createRace().linkedSwitches, null);
assert.equal(race.createRace().periodicBridges, null);
const room = race.createRace({multiplayer: true,
  linkedSwitches: L5.GATES, periodicBridges: L5.BRIDGES});
assert.equal(room.linkedSwitches, null, 'rooms never enable level gates');
assert.equal(room.periodicBridges, null, 'rooms never enable level bridges');
// Level step on a non-level state is plain race physics.
let s = {...race.createRace(), phase: 'running', speed: 6000};
s = L5.stepLevel5Race(race, s, {}, 1 / 120);
assert.ok(s.position > 1600 && !s.level5);
""")


if __name__ == "__main__":
    unittest.main()
