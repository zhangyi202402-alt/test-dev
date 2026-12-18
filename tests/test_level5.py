"""Level 5 comprehensive final, rewritten 2026-12-18 as a full course.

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

class Level5PageTests(unittest.TestCase):
    def test_independent_entry_and_wiring(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        level5 = read("game", "level5.js")
        self.assertLess(html.index("race.js"), html.index("level5.js"))
        self.assertLess(html.index("level5.js"), html.index("app.js"))
        for text in ('level5Enabled', 'params.get("level") === "5"', 'createLevel5Race', 'stepLevel5Race', 'level5Summary', '第5关 · 三段综合', '完整隧道赛道', 'bridgeConfigs'):
            self.assertIn(text, app)
        for text in ("gateConfigs", "configGroups", "linked-gates-"):
            self.assertIn(text, renderer)
        self.assertNotIn('createSnailModel', level5)

@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class Level5LogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const L = require({json.dumps(str(ROOT / 'game' / 'level5.js'))});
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

const drive = makeDriver((s, input) => L.stepLevel5Race(race, s, input, 1 / 120));
const start = () => race.startRace(L.createLevel5Race(race));
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True,
                                capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_config_matches_design_table(self):
        # Rewritten 2026-12-18: own full tunnel course (~65s),
        # three sections combining learned elements only.
        self.run_js("""
assert.equal(L.LEVEL5.pressure, 5);
assert.deepEqual(L.FIRST_NEW_ELEMENTS, []);
assert.equal(L.SECTIONS.length, 3);
assert.equal(L.GATES.length, 2);
assert.equal(L.BRIDGES.length, 2);
assert.ok(L.LEVEL5.finishSegment >= 2600,
  'full-length course, finish ' + L.LEVEL5.finishSegment);
assert.equal(L.sectionAtSegment(100).number, 1);
assert.equal(L.sectionAtSegment(1000).number, 2);
assert.equal(L.sectionAtSegment(2000).number, 3);
const s = L.createLevel5Race(race);
assert.equal(s.level.id, 5);
assert.equal(s.periodicBridges.bridges.length, 2);
assert.equal(s.linkedSwitches.groups.length, 2);
assert.ok(s.track.dangerZones.some(z => z.id === 'bridge'));
assert.ok(s.track.narrowZones.length >= 1);
""")

    def test_all_route_combinations_finish(self):
        self.run_js("""
const main = drive((s, seg) => seg > 340 && seg < 500 ? -0.5 : gateLane(s, seg), start());
assert.equal(main.phase, 'finished', 'main-road combination finishes');
const plank = drive((s, seg, segObj) => {
  if (seg > 355 && seg < 500 && segObj.shortcut) return segObj.shortcut.center;
  if (seg > 340 && seg < 500) return 0.9;
  return gateLane(s, seg);
}, start());
assert.equal(plank.phase, 'finished', 'shortcut combination finishes');
assert.equal(plank.shortcutUsed, true);
const summary = L.level5Summary(plank);
assert.equal(summary.checkpointsReached, 3);
assert.ok(summary.sectionTimesMs[1] > 0
  && summary.sectionTimesMs[2] > 0
  && summary.sectionTimesMs[3] > 0, 'all section times recorded');
assert.ok(summary.timeMs > 50000, 'full-length level time');
""")

    def test_bridge_timing_low_and_wait(self):
        self.run_js("""
const straightIn = drive(() => 0, start(), 300);
assert.equal(straightIn.phase, 'finished', 'straight-in finishes');
let s = start();
for (let i = 0; i < 120 * 300 && s.phase !== 'finished'; i++) {
  const seg = Math.floor(s.position / 200);
  const bridge = s.periodicBridges.bridges.find(b =>
    seg >= b.bridgeSegment - 30 && seg < b.bridgeSegment);
  const wait = bridge && (bridge.phase === 'low'
    || bridge.phase === 'warning');
  const tx = gateLane(s, seg);
  s = L.stepLevel5Race(race, s, wait
    ? {left: false, right: false, drift: true}
    : {left: s.playerX > tx + 0.07, right: s.playerX < tx - 0.07,
       drift: false}, 1 / 120);
}
assert.equal(s.phase, 'finished', 'brake-and-wait finishes');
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
const room = race.createRace({multiplayer: true, level: L.LEVEL5.config});
assert.equal(room.level, null, 'rooms never race a level');
assert.equal(room.periodicBridges, null);
assert.equal(room.linkedSwitches, null);
""")



if __name__ == "__main__":
    unittest.main()
