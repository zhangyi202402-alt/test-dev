"""Level 4 periodic bridges, rewritten 2026-12-18 as a full course.

See docs/turbo-level-redesign-research.md.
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
        self.assertLess(html.index("race.js"), html.index("level4.js"))
        self.assertLess(html.index("level4.js"), html.index("app.js"))
        for text in ('level4Enabled', 'params.get("level") === "4"', 'createLevel4Race', 'stepLevel4Race', 'level4Summary', '第4关 · 周期变化', '长绿灯教学桥', 'bridgeConfigs'):
            self.assertIn(text, app)
        for text in ("gateConfigs", "configGroups", "linked-gates-"):
            self.assertIn(text, renderer)
        self.assertNotIn('createSnailModel', level4)

@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class Level4LogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const L = require({json.dumps(str(ROOT / 'game' / 'level4.js'))});
const assert = require('node:assert/strict');

function makeDriver(stepFn) {{
  return function drive(targetFn, from, maxSec = 180) {{
    let s = from;
    for (let i = 0; i < maxSec * 120 && s.phase !== 'finished'; i++) {{
      const seg = Math.floor(s.position / 200);
      const segObj = s.track.segments[Math.min(seg, s.track.segments.length - 1)];
      const err = targetFn(s, seg, segObj) - s.playerX;
      const input = {{left: err < -0.07, right: err > 0.07, drift: false}};
      if ((Math.abs(segObj.curve) > 2.6 || Math.abs(err) > 0.6)
          && s.surface !== 'shortcut' && (input.left || input.right))
        input.drift = true;
      s = stepFn(s, input);
    }}
    return s;
  }};
}}
const gateLane = (s, seg) => {{
  if (!s.linkedSwitches) return 0;
  for (const group of s.linkedSwitches.groups) {{
    if (seg > group.plateSegments[0] && seg < group.gateSegment + 40)
      return group.openSide === 'left' ? -0.45 : 0.45;
  }}
  return 0;
}};

const drive = makeDriver((s, input) => L.stepLevel4Race(race, s, input, 1 / 120));
const start = () => race.startRace(L.createLevel4Race(race));
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True,
                                capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_config_matches_design_table(self):
        # Rewritten 2026-12-18: own full desert course (~59s),
        # teaching bridge with long green, practice, formal and
        # fast-cycle bridges, one linked gate, mid checkpoint.
        self.run_js("""
assert.equal(L.LEVEL4.pressure, 4);
assert.deepEqual(L.FIRST_NEW_ELEMENTS, ['周期升降桥']);
assert.equal(L.BRIDGES.length, 4);
assert.equal(L.GATES.length, 1);
assert.ok(L.LEVEL4.finishSegment >= 2400,
  'full-length course, finish ' + L.LEVEL4.finishSegment);
assert.ok(L.BRIDGES[0].durations.high >= 6,
  'teaching bridge has a long green phase');
for (let i = 1; i < L.BRIDGES.length; i++)
  assert.ok(L.BRIDGES[i].bridgeSegment
      - L.BRIDGES[i - 1].bridgeSegment >= 250, 'bridges not stacked');
const signs = L.LEVEL4.config.trackSpec.signs;
for (const bridge of L.BRIDGES)
  assert.ok(signs.some(x => x.at < bridge.bridgeSegment
    && x.at > bridge.bridgeSegment - 45), 'bridge signed in advance');
const s = L.createLevel4Race(race);
assert.equal(s.periodicBridges.bridges.length, 4);
assert.equal(s.level.id, 4);
assert.ok(L.LEVEL4.checkpointSegment > L.BRIDGES[1].bridgeSegment
  && L.LEVEL4.checkpointSegment < L.BRIDGES[2].bridgeSegment,
  'checkpoint between practice and formal bridges');
""")

    def test_teaching_then_formal_bridges_finish(self):
        self.run_js("""
const s = drive((st, seg) => gateLane(st, seg), start());
assert.equal(s.phase, 'finished', 'level 4 completes');
const summary = L.level4Summary(s);
assert.equal(summary.checkpointReached, true);
assert.ok(summary.timeMs > 45000, 'full-length level time');
assert.notEqual(summary.teachEntry, '未判定');
""")

    def test_bridge_timing_low_and_wait(self):
        # Driving straight in never deadlocks: low bridge is a
        # slow strip.  Braking at a low bridge and waiting also
        # completes.
        self.run_js("""
const straightIn = drive(() => 0, start(), 240);
assert.equal(straightIn.phase, 'finished', 'straight-in finishes');
let s = start();
for (let i = 0; i < 120 * 240 && s.phase !== 'finished'; i++) {
  const seg = Math.floor(s.position / 200);
  const bridge = s.periodicBridges.bridges.find(b =>
    seg >= b.bridgeSegment - 30 && seg < b.bridgeSegment);
  const wait = bridge && (bridge.phase === 'low'
    || bridge.phase === 'warning');
  const tx = gateLane(s, seg);
  s = L.stepLevel4Race(race, s, wait
    ? {left: false, right: false, drift: true}
    : {left: s.playerX > tx + 0.07, right: s.playerX < tx - 0.07,
       drift: false}, 1 / 120);
}
assert.equal(s.phase, 'finished', 'brake-and-wait finishes');
""")

    def test_failure_before_and_after_checkpoint(self):
        # Desert-edge exit respawns at the start before the
        # checkpoint and at the checkpoint after it.
        self.run_js("""
let s = start();
for (let i = 0; i < 120 * 60 && !s.level4.respawns; i++)
  s = L.stepLevel4Race(race, s, {left: false, right: true}, 1 / 120);
assert.ok(s.level4.respawns >= 1, 'edge exit respawned');
assert.ok(Math.floor(s.position / 200) < 100, 'back near start');
let t = drive((st, seg) => gateLane(st, seg), start(), 60);
assert.equal(t.level4.checkpointReached, true);
const respawnsBefore = t.level4.respawns;
for (let i = 0; i < 120 * 60
     && t.level4.respawns === respawnsBefore
     && t.phase !== 'finished'; i++)
  t = L.stepLevel4Race(race, t, {left: true, right: false}, 1 / 120);
if (t.phase !== 'finished') {
  assert.ok(Math.floor(t.position / 200)
      >= L.LEVEL4.checkpointSegment - 5,
    'respawned at checkpoint, seg ' + Math.floor(t.position / 200));
}
const done = drive((st, seg) => gateLane(st, seg), t);
assert.equal(done.phase, 'finished', 'completes after recovery');
""")

    def test_no_deadlock_states(self):
        self.run_js("""
for (const [name, tx] of [['centre', 0], ['left', -0.9], ['right', 0.9]]) {
  const s = drive(() => tx, start(), 300);
  assert.equal(s.phase, 'finished', name + ' line finishes');
}
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        self.run_js("""
const formal = race.createRace();
assert.equal(formal.level, null);
assert.equal(formal.track.finishIndex, 1077);
assert.equal(formal.periodicBridges, null);
const room = race.createRace({multiplayer: true, level: L.LEVEL4.config});
assert.equal(room.level, null, 'rooms never race a level');
assert.equal(room.periodicBridges, null);
""")



if __name__ == "__main__":
    unittest.main()
