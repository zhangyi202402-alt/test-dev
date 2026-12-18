import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class RendererPageTests(unittest.TestCase):
    def test_page_loads_local_3d_renderer_and_fallback(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        self.assertIn('id="game"', html)
        self.assertIn('id="hud"', html)
        self.assertIn('id="webgl-fallback"', html)
        self.assertIn("真 3D 画面未能启动", html)
        self.assertLess(html.index('src="race.js"'), html.index('src="track3d.js"'))
        self.assertLess(html.index('src="track3d.js"'), html.index('src="app.js"'))
        self.assertIn('import("./renderer3d.js")', app)
        self.assertIn("showWebglFallback", app)
        self.assertNotRegex(html + app, r"https?://")

    def test_three_is_vendored_with_license(self):
        vendor = ROOT / "game" / "vendor" / "three.module.min.js"
        licence = read("game", "vendor", "THREE-LICENSE.txt")
        self.assertTrue(vendor.exists())
        self.assertGreater(vendor.stat().st_size, 500_000)
        self.assertIn("MIT License", licence)
        self.assertIn("three.js authors", licence)

    def test_renderer_builds_real_3d_world_from_state(self):
        renderer = read("game", "renderer3d.js")
        for text in (
            "WebGLRenderer", "PerspectiveCamera", "buildTrackMeshes",
            "createSnailModel", "syncSnails", "updateCamera",
            "boostPads", "shortcut", "start", "finish",
        ):
            self.assertIn(text, renderer)
        self.assertNotRegex(renderer, r"https?://")

    def test_bridge_rope_skips_tracks_without_shortcut(self):
        # Level 2 has no plank-bridge shortcut, so world.shortcut
        # is empty; building a CatmullRom tube from zero points
        # throws and froze the game on the level-1 finish card
        # when the player clicked into level 2.
        renderer = read("game", "renderer3d.js")
        self.assertIn("world.shortcut.length >= 2 ? [-1, 1] : []", renderer)


@unittest.skipUnless(shutil.which("node"), "node exercises the 3D mapping")
class TrackMappingTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const track3d = require({json.dumps(str(ROOT / 'game' / 'track3d.js'))});
const assert = require('node:assert/strict');
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_centerline_preserves_bends_hills_and_race_positions(self):
        self.run_js("""
const world = track3d.createWorld(race);
assert.equal(world.points.length, race.SEGMENTS.length + 1);
assert.ok(world.points.some(p => p.heading > 0.5), 'right bends turn the world');
assert.ok(world.points.some(p => p.heading < -0.1), 'left bends turn back');
const ys = world.points.map(p => p.y);
assert.ok(Math.max(...ys) - Math.min(...ys) > 25, 'hills have real height');
const centre = world.pointAt(30000, 0);
const right = world.pointAt(30000, 1);
const left = world.pointAt(30000, -1);
const dist = (a,b) => Math.hypot(a.x-b.x, a.z-b.z);
assert.ok(Math.abs(dist(centre,right) - track3d.ROAD_HALF_WIDTH) < 0.01);
assert.ok(Math.abs(dist(left,right) - track3d.ROAD_HALF_WIDTH * 2) < 0.01);
assert.ok(world.pointAt(race.FINISH_Z, 0).z !== world.pointAt(1600, 0).z);
""")

    def test_boost_shortcut_start_finish_anchors_match_physics(self):
        self.run_js("""
const world = track3d.createWorld(race);
assert.equal(world.boostPads.length, race.TRACK.boostPads.length);
world.boostPads.forEach((pad, i) => {
  const source = race.TRACK.boostPads[i];
  assert.equal(pad.segment, source.at);
  assert.equal(pad.lane, source.lane);
  assert.equal(pad.width, race.SEGMENTS[source.at].boost.width);
  const expected = world.pointAt(source.at * race.SEGMENT_LENGTH, source.lane);
  assert.ok(Math.hypot(pad.x-expected.x, pad.z-expected.z) < 0.01);
});
assert.ok(world.shortcut.length > 100);
assert.ok(world.shortcut.some(p => p.center > 1.7 && p.core));
assert.equal(world.start.segment, 8);
assert.equal(world.finish.segment, race.TRACK.finishIndex);
""")

    def test_level2_world_has_no_shortcut_points(self):
        # Locks the precondition of the level-2 entry crash: the
        # city track really carries no shortcut, unlike level 1.
        script = f"""
const Levels = require({json.dumps(str(ROOT / 'game' / 'levels.js'))});
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const track3d = require({json.dumps(str(ROOT / 'game' / 'track3d.js'))});
const assert = require('node:assert/strict');
const worldFor = (id) => {{
  const state = race.createRace({{ level: id }});
  return track3d.createWorld({{
    ...race, SEGMENTS: state.track.segments, TRACK: state.track,
  }});
}};
assert.equal(worldFor(2).shortcut.length, 0);
assert.ok(worldFor(1).shortcut.length > 100);
"""
        result = subprocess.run(["node", "-e", script], text=True,
                                capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_snail_descriptors_cover_player_ai_and_remote_without_mutation(self):
        self.run_js("""
const state = race.createRace();
state.rivals[0] = {...state.rivals[0], id:'remote-1', name:'阿明', connected:false};
const before = JSON.stringify(state);
const snails = track3d.snailDescriptors(state);
assert.equal(snails.length, 6);
assert.equal(snails[0].kind, 'player');
assert.equal(snails[0].position, state.position);
assert.equal(snails[0].x, state.playerX);
assert.equal(snails[1].key, 'remote-1');
assert.equal(snails[1].name, '阿明');
assert.equal(snails[1].connected, false);
assert.equal(JSON.stringify(state), before, 'render mapping never mutates race state');
""")


if __name__ == "__main__":
    unittest.main()
