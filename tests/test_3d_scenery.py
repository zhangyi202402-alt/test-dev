import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class SceneryRendererTests(unittest.TestCase):
    def test_renderer_builds_layered_original_scenery_with_culling(self):
        renderer = read("game", "renderer3d.js")
        for text in (
            "buildEnvironmentZones",
            "buildGuardrails",
            "buildDangerSigns",
            "InstancedMesh",
            "sceneryPlan",
            "zoneAt",
            "water",
            "tunnel",
            "building",
            "spectator",
        ):
            self.assertIn(text, renderer)
        self.assertNotRegex(renderer, r"https?://")
        # Issue #22 owns new lighting/effects and quality tiers; after the
        # #21/#22 integration the renderer exposes the tier as qualityTier.
        self.assertIn("qualityTier", renderer)


@unittest.skipUnless(shutil.which("node"), "node exercises the scenery plan")
class SceneryPlanTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const track3d = require({json.dumps(str(ROOT / 'game' / 'track3d.js'))});
const assert = require('node:assert/strict');
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_track_has_five_contiguous_distinct_environments(self):
        self.run_js("""
const zones = track3d.SCENERY_ZONES;
assert.deepEqual(zones.map(z => z.id), ['mountain', 'city', 'coast', 'desert', 'tunnel-festival']);
assert.equal(zones[0].start, 0);
assert.equal(zones[zones.length - 1].end, race.SEGMENTS.length);
for (let i = 1; i < zones.length; i++) assert.equal(zones[i].start, zones[i - 1].end);
for (const zone of zones) {
  assert.ok(zone.end - zone.start >= 160, zone.id + ' is long enough to read at speed');
  assert.equal(track3d.zoneAt(zone.start).id, zone.id);
  assert.equal(track3d.zoneAt(zone.end - 1).id, zone.id);
}
assert.equal(new Set(zones.map(z => z.ground)).size, zones.length);
""")

    def test_scenery_plan_is_deterministic_layered_and_bounded(self):
        self.run_js("""
const a = track3d.createSceneryPlan(race);
const b = track3d.createSceneryPlan(race);
assert.deepEqual(a, b);
assert.ok(a.length >= 650 && a.length <= 1500, 'rich but bounded: ' + a.length);
for (const zone of track3d.SCENERY_ZONES) {
  const items = a.filter(item => item.zone === zone.id);
  assert.ok(items.length >= 80, zone.id + ' has enough scenery');
  assert.ok(items.some(item => Math.abs(item.offset) >= 3.4), zone.id + ' has a far layer');
  assert.ok(items.some(item => Math.abs(item.offset) < 2.2), zone.id + ' has a near layer');
}
for (const kind of ['pine', 'building', 'lamp', 'palm', 'cactus', 'dune', 'mountain', 'tunnel-arch', 'spectator-stand']) {
  assert.ok(a.some(item => item.kind === kind), 'missing ' + kind);
}
""")

    def test_scenery_never_blocks_road_boosts_shortcut_or_finish(self):
        self.run_js("""
const plan = track3d.createSceneryPlan(race);
for (const item of plan) {
  if (item.kind === 'tunnel-arch') assert.equal(item.offset, 0);
  else assert.ok(Math.abs(item.offset) >= 1.32, 'off-road placement ' + JSON.stringify(item));
  for (const pad of race.TRACK.boostPads) {
    if (item.kind !== 'tunnel-arch' && Math.abs(item.segment - pad.at) < 12) {
      assert.ok(Math.abs(item.offset) >= 2.25, 'boost approach stays clear');
    }
  }
  const seg = race.SEGMENTS[item.segment];
  if (seg.shortcut && item.offset > 0) {
    assert.ok(item.offset >= 3.0, 'shortcut bridge stays clear');
  }
  if (Math.abs(item.segment - race.TRACK.finishIndex) < 8) {
    assert.ok(Math.abs(item.offset) >= 2.4, 'finish line stays clear');
  }
}
""")

    def test_danger_bends_and_key_anchors_are_marked(self):
        self.run_js("""
const markers = track3d.createSceneryMarkers(race);
assert.ok(markers.dangerSigns.length >= 8);
assert.ok(markers.dangerSigns.every(sign => Math.abs(race.SEGMENTS[sign.segment].curve) >= 3.2));
assert.ok(markers.dangerSigns.every(sign => Math.abs(sign.offset) >= 1.38));
assert.deepEqual(markers.boostPads, race.TRACK.boostPads.map(p => p.at));
assert.equal(markers.shortcutEntry, race.TRACK.marks.shortcutEntry);
assert.equal(markers.finish, race.TRACK.finishIndex);
""")


if __name__ == "__main__":
    unittest.main()
