import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "game" / "index.html").read_text(encoding="utf-8")


class RacePageTests(unittest.TestCase):
    def test_page_wires_shared_race_and_controls(self):
        for text in (
            'src="race.js"', 'src="app.js"', 'id="start-button"',
            'id="restart-button"', 'data-control="left"',
            'data-control="drift"', 'data-control="right"',
            'id="race-status"', 'id="race-time"', 'id="snail"',
            'id="race-path"', "重新开始",
        ):
            self.assertIn(text, HTML)

    def test_scope_excludes_later_issues(self):
        code = HTML
        for name in ("race.js", "app.js"):
            path = ROOT / "game" / name
            if path.exists():
                code += path.read_text(encoding="utf-8")
        lowered = code.lower()
        for text in ("websocket", "localstorage", "cloudflare", "排行榜", "房间码", "fetch("):
            self.assertNotIn(text, lowered)


@unittest.skipUnless(shutil.which("node"), "node is used locally to exercise the shared JS rules")
class RaceLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const assert = require('node:assert/strict');
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_start_auto_forward_controls_finish_and_restart(self):
        self.run_js("""
let s = race.createRace();
assert.equal(s.phase, 'ready');
s = race.stepRace(s, {}, 1);
assert.equal(s.progress, 0, 'ready race must not move');
s = race.startRace(s);
assert.equal(s.phase, 'running');
const before = s.progress;
s = race.stepRace(s, {}, 1);
assert.ok(s.progress > before, 'snail advances automatically');
s = race.stepRace(s, {left:true}, .25);
assert.ok(s.lane < 0);
s = race.stepRace(s, {right:true}, .5);
assert.ok(s.lane > 0);
for (let i=0; i<10000 && s.phase==='running'; i++) s = race.stepRace(s, {}, .1);
assert.equal(s.phase, 'finished');
assert.equal(s.progress, 1);
assert.ok(s.elapsedMs > 0);
const finished = {...s};
s = race.stepRace(s, {right:true}, 1);
assert.deepEqual(s, finished, 'finished race is stable');
s = race.restartRace();
assert.deepEqual(s, race.createRace());
""")

    def test_drift_boost_and_shortcut_are_shared_rules(self):
        self.run_js("""
function at(progress, lane=0) {
  return {...race.startRace(race.createRace()), progress, lane};
}
// Drift turns more sharply than ordinary steering.
const normal = race.stepRace(at(.3), {right:true}, .2);
const drift = race.stepRace(at(.3), {right:true, drift:true}, .2);
assert.ok(drift.lane > normal.lane);
// Crossing a green arrow on its lane grants a timed boost.
let boosted = at(.179, -.4);
boosted = race.stepRace(boosted, {}, .1);
assert.ok(boosted.boostSeconds > 0);
assert.deepEqual(boosted.boostsHit, [0]);
// Being on the inside lane at the entrance takes the shortcut once.
let shortcut = race.stepRace(at(.549, .6), {}, .1);
assert.equal(shortcut.shortcutTaken, true);
assert.ok(shortcut.progress >= .63);
// Lane is clamped and bad timesteps cannot rewind a race.
let edge = race.stepRace(at(.2, .95), {right:true}, 2);
assert.equal(edge.lane, 1);
assert.equal(race.stepRace(at(.2), {}, -1).progress, .2);
""")


if __name__ == "__main__":
    unittest.main()
