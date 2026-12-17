import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "game" / "index.html").read_text(encoding="utf-8")
APP = (ROOT / "game" / "app.js").read_text(encoding="utf-8")


class RacePageTests(unittest.TestCase):
    def test_page_is_a_fullscreen_canvas_game(self):
        for text in (
            'src="race.js"', 'src="app.js"', 'id="game"', "<canvas",
            'id="start-button"', 'id="restart-button"',
            'data-control="left"', 'data-control="drift"', 'data-control="right"',
            "重新开始",
        ):
            self.assertIn(text, HTML)
        # The rejected top-down SVG track must not come back.
        self.assertNotIn("<svg", HTML)
        self.assertNotIn("race-path", HTML + APP)

    def test_renderer_is_a_follow_camera(self):
        renderer = (ROOT / "game" / "renderer3d.js").read_text(encoding="utf-8")
        for text in ("PerspectiveCamera", "updateCamera", "createSnailModel",
                     "syncSnails"):
            self.assertIn(text, renderer)
        for text in ("countdown", "requestAnimationFrame", 'import("./renderer3d.js")'):
            self.assertIn(text, APP)

    def test_scope_excludes_later_issues(self):
        # Transport lives in multiplayer.js and worker/ (Issue #8); the
        # shared physics itself stays free of network, storage and #10.
        physics = (ROOT / "game" / "race.js").read_text(encoding="utf-8").lower()
        for text in ("websocket", "localstorage", "sessionstorage", "cloudflare",
                     "排行榜", "fetch("):
            self.assertNotIn(text, physics)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class RaceLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace(), phase:'running', ...patch}});
const drive = (s, seconds, input={{}}) => {{
  for (let i=0;i<seconds*120 && s.phase==='running';i++)
    s = race.stepRace(s, typeof input==='function' ? input(s) : input, 1/120);
  return s;
}};
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_track_has_bends_hills_pads_and_a_bridge(self):
        self.run_js("""
assert.ok(race.SEGMENTS.length > 900);
assert.ok(race.SEGMENTS.some(s => s.curve > 4), 'hard right bend');
assert.ok(race.SEGMENTS.some(s => s.curve < -4), 'hard left bend');
const ys = race.SEGMENTS.map(s => s.y1);
assert.ok(Math.max(...ys) - Math.min(...ys) > 3000, 'real elevation change');
assert.equal(race.TRACK.boostPads.length, 4);
assert.ok(race.SEGMENTS.filter(s => s.shortcut && s.shortcut.core).length > 60);
assert.ok(race.SEGMENTS.some(s => s.finish));
assert.ok(race.SEGMENTS.some(s => s.sprites.length), 'scenery');
""")

    def test_countdown_auto_forward_finish_and_restart(self):
        self.run_js("""
let s = race.createRace();
assert.equal(race.stepRace(s, {}, .1).position, s.position, 'ready does not move');
s = race.startRace(s);
assert.equal(s.phase, 'countdown');
for (let i=0;i<600 && s.phase==='countdown';i++) s = race.stepRace(s, {}, 1/120);
assert.equal(s.phase, 'running');
const start = s.position;
s = drive(s, 2);
assert.ok(s.position > start && s.speed > 3000, 'automatic throttle with an acceleration curve');
assert.ok(s.speed < race.MAX_SPEED, 'not instant top speed');
// A competent line finishes the race.
const line = (st) => {
  const a = race.segmentAt(st.position + 1800);
  const want = Math.sign(a.curve) * Math.min(.6, Math.abs(a.curve) * .14);
  const d = want - st.playerX;
  return {left:d<-.05, right:d>.05, drift:Math.abs(a.curve)>3.2 && Math.abs(d)>.05};
};
s = drive(s, 120, line);
assert.equal(s.phase, 'finished');
assert.ok(s.elapsedMs > 15000 && s.elapsedMs < 70000, 'a real race length: ' + s.elapsedMs);
assert.ok(s.finishPosition >= 1 && s.finishPosition <= 6);
assert.deepEqual(race.stepRace(s, {right:true}, .1), s, 'finished is stable');
assert.deepEqual(race.restartRace(), race.createRace());
""")

    def test_no_input_runs_off_the_road_and_loses(self):
        self.run_js("""
let s = running(); let grass = 0;
for (let i=0;i<120*180 && s.phase==='running';i++) {
  s = race.stepRace(s, {}, 1/120); if (s.surface === 'grass') grass++;
}
// Since #27 the front rollercoaster also drops an unattended snail
// off its narrow cliff stretches, so grass time is shorter but the
// falls cost more; either way doing nothing is punished.
assert.ok(grass/120 > 5, 'bends throw an unattended snail into the grass');
assert.ok(s.falls >= 1, 'and the narrow cliff stretches drop it');
assert.equal(s.finishPosition, 6, 'doing nothing comes last');
""")

    def test_grass_drift_brake_and_boost_pads(self):
        self.run_js("""
// Grass caps speed far below the road.
let off = drive(running({position:20000, playerX:2.2, speed:race.MAX_SPEED}), 2);
assert.ok(off.speed <= race.OFFROAD_SPEED + 1);
// Drifting turns harder than steering, and releasing a charged drift boosts.
const bend = race.TRACK.marks.shortcutEntry * 200 + 6000;
const plain = drive(running({position:bend, speed:8000}), .5, {right:true});
const drifted = drive(running({position:bend, speed:8000}), .5, {right:true, drift:true});
assert.ok(drifted.playerX > plain.playerX + .2, 'drift rotates the snail further');
// Charge the drift while steering back towards the planks, so the
// snail stays on them (holding right now falls off the bridge, #26).
let charged = drive(running({position:bend, playerX:1.82, speed:8000}), 1.0,
  (st) => ({drift:true, left:st.playerX > 1.82, right:st.playerX <= 1.82}));
charged = race.stepRace(charged, {}, 1/120);
assert.ok(charged.boostSeconds > 0, 'drift release gives a burst');
// Space with no steering is a brake.
assert.ok(drive(running({position:20000, speed:8000}), .6, {drift:true}).speed < 4000);
// A boost pad only counts if you actually drive over its lane.
const pad = race.TRACK.boostPads[0];
const hit = drive(running({position:pad.at*200 - 3000, playerX:pad.lane, speed:8000}), 1.2);
assert.ok(hit.boostsHit.includes(0));
const missed = drive(running({position:pad.at*200 - 3000, playerX:pad.lane + 1.1, speed:8000}), 1.2);
assert.ok(!missed.boostsHit.includes(0));
""")

    def test_shortcut_is_driven_not_teleported(self):
        self.run_js("""
const entry = race.TRACK.marks.shortcutEntry * 200;
// Steer onto the planks and follow them.
const onBridge = drive(running({position:entry - 6000, speed:8000}), 5, (st) => {
  const seg = race.segmentAt(st.position + 2000);
  const want = seg.shortcut ? seg.shortcut.center : 0.5;
  const d = want - st.playerX;
  return {left:d<-.04, right:d>.04};
});
assert.equal(onBridge.shortcutUsed, true);
const onRoad = drive(running({position:entry - 6000, speed:8000}), 5, (st) => {
  const d = 0.2 - st.playerX; return {left:d<-.04, right:d>.04};
});
assert.ok(onBridge.position > onRoad.position + 4000, 'the bridge really is shorter');
// One step can never jump a section of track.
const before = running({position:entry + 8000, playerX:1.82, speed:race.BOOST_SPEED});
const after = race.stepRace(before, {}, 1/60);
assert.ok(after.position - before.position < 400, 'continuous movement only');
// Off the planks is grass surface; falling off the outer edge and
// respawning at a safe point is Issue #26 (test_fall_respawn.py).
assert.equal(race.surfaceAt(entry + 10000, 2.7), 'grass');
assert.equal(race.surfaceAt(entry + 10000, 1.82), 'shortcut');
""")

    def test_rivals_race_and_cannot_be_driven_through(self):
        self.run_js("""
let s = drive(running(), 6);
assert.equal(s.rivals.length, 5);
assert.ok(s.rivals.every(r => r.position > r.grid && r.speed > 3000));
assert.ok(race.racePosition(s) >= 1 && race.racePosition(s) <= 6);
assert.equal(race.stepRace(running({position:20000}), {}, -1).position, 20000);
""")


if __name__ == "__main__":
    unittest.main()
