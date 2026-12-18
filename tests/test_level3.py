"""Level 3 fork-choice, rewritten 2026-12-18 as a full course.

See docs/turbo-level-redesign-research.md. The fork is a physical
route choice (plank shortcut vs main hairpin) chosen by steering;
no bypassing trigger plates through grass.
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
        self.assertLess(html.index("race.js"), html.index("level3.js"))
        self.assertLess(html.index("level3.js"), html.index("app.js"))
        for text in ('level3Enabled', 'params.get("level") === "3"', 'createLevel3Race', 'stepLevel3Race', 'level3Summary', '第3关 · 岔路选择', '岔口靠转向选路', 'gateConfigs'):
            self.assertIn(text, app)
        for text in ("gateConfigs", "configGroups", "linked-gates-"):
            self.assertIn(text, renderer)
        self.assertNotIn('createSnailModel', level3)

@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class Level3LogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const L = require({json.dumps(str(ROOT / 'game' / 'level3.js'))});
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

const drive = makeDriver((s, input) => L.stepLevel3Race(race, s, input, 1 / 120));
const start = () => race.startRace(L.createLevel3Race(race));
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True,
                                capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_config_matches_design_table(self):
        # Rewritten 2026-12-18: own full coast course (~52s),
        # physical fork, two linked gates, cliff + narrow with
        # safe points before danger, no periodic bridge.
        self.run_js("""
assert.equal(L.LEVEL3.pressure, 3);
assert.deepEqual(L.FIRST_NEW_ELEMENTS, []);
assert.deepEqual([...L.ELEMENTS],
  ['E01','E02','E03','E04','E05','E07','E08','E09','E10','E12','E13','E14','E15']);
assert.equal(L.GATES.length, 2);
assert.ok(L.LEVEL3.finishSegment >= 2100,
  'full-length course, finish ' + L.LEVEL3.finishSegment);
const s = L.createLevel3Race(race);
assert.equal(s.periodicBridges, null, 'no periodic bridge in level 3');
assert.equal(s.linkedSwitches.groups.length, 2);
assert.equal(s.level.id, 3);
assert.ok(s.track.dangerZones.some(z => z.id === 'bridge'),
  'plank shortcut present');
assert.ok(s.track.narrowZones.length >= 1, 'narrow cliff present');
assert.ok(s.track.safePoints.length >= 5, 'safe points along the course');
// Warning signs before the fork and each gate.
const signs = L.LEVEL3.config.trackSpec.signs;
assert.ok(signs.some(x => x.text.includes('岔路')), 'fork signed');
for (const gate of L.GATES) {
  assert.ok(gate.gateSegment - gate.plateSegments[0] >= 20,
    'plate leaves lane-change distance');
  assert.ok(signs.some(x => x.at < gate.plateSegments[0]
    && x.at > gate.plateSegments[0] - 40), 'gate signed in advance');
}
assert.equal(race.createRace().level3, undefined, 'formal track has no level');
""")

    def test_both_fork_routes_finish(self):
        # Shortcut (right at the fork) and main road (left) both
        # complete; the shortcut is optional and faster.
        self.run_js("""
const main = drive((s, seg) => seg > 200 && seg < 360 ? -0.5 : gateLane(s, seg), start());
assert.equal(main.phase, 'finished', 'main road completes');
assert.equal(main.shortcutUsed, false);
const plank = drive((s, seg, segObj) => {
  if (seg > 215 && seg < 360 && segObj.shortcut) return segObj.shortcut.center;
  if (seg > 200 && seg < 360) return 0.9;
  return gateLane(s, seg);
}, start());
assert.equal(plank.phase, 'finished', 'shortcut completes');
assert.equal(plank.shortcutUsed, true);
assert.ok(plank.elapsedMs < main.elapsedMs, 'shortcut pays');
const summary = L.level3Summary(plank);
assert.equal(summary.seaRoute, '木板桥近道');
assert.ok(summary.timeMs > 40000, 'full-length level time');
""")

    def test_no_deadlock_states(self):
        # No steering, full left and full right all still finish
        # (soft gates, safe-point respawns, guardrails).
        self.run_js("""
for (const [name, tx] of [['centre', 0], ['left', -0.9], ['right', 0.9]]) {
  const s = drive(() => tx, start(), 240);
  assert.equal(s.phase, 'finished', name + ' line finishes');
}
const wrong = drive((s, seg) => -gateLane(s, seg) || 0.5, start());
assert.equal(wrong.phase, 'finished', 'closed gate side still finishes');
""")

    def test_fall_recovery(self):
        # Steering off the planks falls back to a safe point in
        # the same level and the run still completes.
        self.run_js("""
let s = start();
for (let i = 0; i < 120 * 60 && !s.falls; i++) {
  const seg = Math.floor(s.position / 200);
  const segObj = s.track.segments[Math.min(seg, s.track.segments.length - 1)];
  const tx = seg > 215 && seg < 300 && segObj.shortcut
    ? segObj.shortcut.center : seg >= 300 ? 3 : 0;
  s = L.stepLevel3Race(race, s,
    {left: s.playerX > tx + 0.06, right: s.playerX < tx - 0.06}, 1 / 120);
}
assert.ok(s.falls >= 1, 'fell off the planks');
assert.ok(Math.floor(s.position / 200) < 360,
  'respawned near the fork, seg ' + Math.floor(s.position / 200));
const done = drive((st, seg) => gateLane(st, seg), s);
assert.equal(done.phase, 'finished', 'completes after fall recovery');
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        self.run_js("""
const formal = race.createRace();
assert.equal(formal.level, null);
assert.equal(formal.track.finishIndex, 1077);
assert.equal(formal.periodicBridges, null);
const room = race.createRace({multiplayer: true, level: L.LEVEL3.config});
assert.equal(room.level, null, 'rooms never race a level');
assert.equal(room.track.finishIndex, 1077);
""")



if __name__ == "__main__":
    unittest.main()
