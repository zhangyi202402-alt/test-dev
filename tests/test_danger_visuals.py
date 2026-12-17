import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class DangerVisualsPageTests(unittest.TestCase):
    def test_page_wires_danger_module_vignette_and_camera(self):
        index = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        self.assertIn('<script src="danger.js"></script>', index)
        self.assertLess(index.index("danger.js"), index.index("app.js"))
        for text in ("TurboDanger", "createDangerTracker", "drawDanger",
                     "prefers-reduced-motion", "dangerVisual.fall",
                     "setDangerTuning"):
            self.assertIn(text, app)
        # Camera feedback is capped in the renderer as a second guard.
        self.assertIn("Math.min(0.38, danger.shake", renderer)
        self.assertIn("Math.min(2.6, danger.fov", renderer)


@unittest.skipUnless(shutil.which("node"), "node exercises the danger rules")
class DangerLevelTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const danger = require({json.dumps(str(ROOT / 'game' / 'danger.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace(), phase:'running',
  speed:8000, rivals:[], ...patch}});
const level = (s, tuning) => danger.dangerLevel(s, race, tuning);
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_fall_danger_rises_towards_each_drop_and_clears(self):
        self.run_js("""
        // Narrow cliff (segment 220): centre is calm, edge is tense,
        // and steering back to the middle clears it completely.
        assert.equal(level(running({position:44000, playerX:0})).level, 0);
        const mid = level(running({position:44000, playerX:0.48}));
        const edge = level(running({position:44000, playerX:0.7}));
        assert.ok(mid.level > 0.1 && edge.level > mid.level && edge.level > 0.75);
        assert.equal(edge.reason, 'fall');
        assert.equal(edge.direction, 1);
        assert.equal(edge.zoneId, 'narrow-1');
        assert.equal(level(running({position:44000, playerX:-0.7})).direction, -1);
        // Plank bridge (segment 500, centre x=1.82): only the outer
        // edge warns; the road below and the plank centre are calm.
        assert.equal(level(running({position:100000, playerX:0})).level, 0);
        assert.equal(level(running({position:100000, playerX:1.82})).level, 0);
        const bridge = level(running({position:100000, playerX:2.25}));
        assert.ok(bridge.level > 0.6 && bridge.zoneId === 'bridge' && bridge.direction === 1);
        // Cliff bend (segment 920 curves right, drop on the left):
        // the inside of the bend never warns.
        assert.equal(level(running({position:184000, playerX:1.45})).level, 0);
        const cliff = level(running({position:184000, playerX:-1.45}));
        assert.ok(cliff.level > 0.75 && cliff.direction === -1);
        // Guardrail protection after a respawn clears fall feedback.
        assert.equal(level(running({position:44000, playerX:0.7,
          guardZoneId:'narrow-1'})).level, 0);
        // Not running = no feedback.
        assert.equal(level({...running({position:44000, playerX:0.7}),
          phase:'countdown'}).level, 0);
        """)

    def test_rival_closing_from_behind_warns_and_clears(self):
        self.run_js("""
        const withRival = (gap, patch={}) => {
          const s = running({position:60000, playerX:0});
          s.rivals = [{name:'粉粉', position:60000-gap, x:0.1, speed:9600, ...patch}];
          return level(s);
        };
        assert.equal(withRival(4500).level, 0);
        const near = withRival(1500);
        const closer = withRival(700);
        assert.ok(near.level > 0.35 && closer.level > near.level);
        assert.equal(near.reason, 'rival');
        assert.equal(near.rivalName, '粉粉');
        assert.equal(near.gap, 1500);
        // A faster chaser counts sooner than one merely following:
        // the pack races nose-to-tail at matched speed, so closeness
        // alone is only faint and must not shake the screen all race.
        assert.ok(withRival(1500, {speed:10500}).level > withRival(1500, {speed:8300}).level);
        assert.ok(withRival(800, {speed:8000}).level < 0.25);
        assert.ok(withRival(300, {speed:8000}).level < 0.4);
        // A rival clear ahead, or a disconnected remote, is no threat.
        assert.equal(withRival(-2500).level, 0);
        assert.equal(withRival(700, {connected:false}).level, 0);
        // Side the chaser is on is reported for the direction marker.
        assert.equal(withRival(900, {x:0.8}).direction, 1);
        assert.equal(withRival(900, {x:-0.8}).direction, -1);
        // Both threats at once: worse than either alone, still capped.
        const both = running({position:44000, playerX:0.7});
        both.rivals = [{name:'粉粉', position:44000-700, x:0.6, speed:9600}];
        const bothLevel = level(both);
        assert.equal(bothLevel.reason, 'both');
        assert.ok(bothLevel.level > level(running({position:44000, playerX:0.7})).level);
        assert.ok(bothLevel.level <= 1);
        """)

    def test_intensity_is_centralised_and_levels_are_capped(self):
        self.run_js("""
        const edge = running({position:44000, playerX:0.79});
        assert.equal(level(edge, {intensity:0}).level, 0);
        assert.ok(level(edge, {intensity:0.4}).level < level(edge).level);
        assert.ok(level(edge, {intensity:99}).level <= 1);
        // Tuning is clamped to sane ranges for the future settings UI.
        const t = danger.resolveDangerTuning(
          {intensity:99, maxVignette:99, maxShake:99, maxFov:99, pulseHz:99});
        assert.ok(t.intensity <= 1.5 && t.maxVignette <= 0.85);
        assert.ok(t.maxShake <= 1 && t.maxFov <= 8 && t.pulseHz <= 6);
        assert.equal(danger.DANGER_TUNING.intensity, 1);
        """)

    def test_tracker_smooths_caps_decays_and_respects_motion_prefs(self):
        self.run_js("""
        const tracker = danger.createDangerTracker();
        const edge = running({position:44000, playerX:0.75});
        const calm = running({position:44000, playerX:0});
        // Rises quickly but smoothly, never past the caps.
        let v = tracker.update(edge, race, 1/60, {});
        assert.ok(v.level > 0 && v.level < v.target);
        for (let i=0;i<120;i++) v = tracker.update(edge, race, 1/60, {});
        assert.ok(Math.abs(v.level - v.target) < 0.02);
        assert.ok(v.vignette <= danger.DANGER_TUNING.maxVignette);
        assert.ok(v.shake <= danger.DANGER_TUNING.maxShake);
        assert.ok(v.fov <= danger.DANGER_TUNING.maxFov);
        assert.ok(v.pulseHz > 0);
        // Danger cleared: decays steadily to exactly zero, no
        // lingering shake or vignette.
        let previous = v.level;
        for (let i=0;i<240;i++) {
          v = tracker.update(calm, race, 1/60, {});
          assert.ok(v.level <= previous);
          previous = v.level;
        }
        assert.equal(v.level, 0);
        assert.equal(v.vignette, 0);
        assert.equal(v.shake, 0);
        assert.equal(v.fov, 0);
        // Reduced motion: faint static vignette only.
        const reduced = danger.createDangerTracker().update(
          edge, race, 0, {reducedMotion:true});
        const full = danger.createDangerTracker().update(edge, race, 0, {});
        assert.equal(reduced.shake, 0);
        assert.equal(reduced.fov, 0);
        assert.equal(reduced.pulseHz, 0);
        assert.ok(reduced.vignette > 0 && reduced.vignette < full.vignette * 0.4);
        // Low quality keeps the cheap vignette, halves camera motion.
        const low = danger.createDangerTracker().update(
          edge, race, 0, {qualityTier:'low'});
        assert.equal(low.vignette, full.vignette);
        assert.ok(low.shake <= full.shake * 0.5 + 1e-9);
        assert.ok(low.fov < full.fov);
        // Still frames (dt=0) show the true level at once.
        assert.equal(full.level, full.target);
        """)

    def test_normal_race_is_not_pinned_at_high_danger(self):
        # A plain good line for a whole race: the pack is close the
        # whole way (#28), yet feedback must stay a faint background
        # most of the time and clear completely once clear of rivals.
        self.run_js("""
        let s = {...race.createRace(), phase:'running'};
        const plain = (st) => {
          const a = race.segmentAt(st.position + 1500);
          const limit = Math.max(0.25, a.roadHalfWidth - 0.3);
          let want = Math.sign(a.curve) * Math.min(0.55, Math.abs(a.curve) * 0.12);
          want = Math.max(-limit, Math.min(limit, want));
          const d = want - st.playerX;
          return {left:d < -0.07, right:d > 0.07};
        };
        const levels = [];
        for (let i=0;i<120*60 && s.phase==='running';i++) {
          s = race.stepRace(s, plain(s), 1/120);
          if (i % 30 === 0) levels.push(level(s).level);
        }
        assert.equal(s.phase, 'finished');
        const frac = (pred) => levels.filter(pred).length / levels.length;
        assert.ok(frac((x) => x > 0.6) < 0.1, 'not pinned high');
        assert.ok(levels.reduce((a,b)=>a+b,0)/levels.length < 0.3, 'faint on average');
        assert.ok(levels.some((x) => x === 0), 'clears completely');
        """)

    def test_danger_sensing_never_changes_race_state(self):
        self.run_js("""
        const s = running({position:44000, playerX:0.7, speed:8000});
        s.rivals = [{name:'粉粉', position:43300, x:0.6, speed:8200}];
        const before = JSON.stringify(s);
        danger.dangerLevel(s, race);
        danger.createDangerTracker().update(s, race, 1/60, {});
        assert.equal(JSON.stringify(s), before);
        """)


if __name__ == "__main__":
    unittest.main()
