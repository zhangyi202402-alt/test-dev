import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class EffectsSourceTests(unittest.TestCase):
    def test_renderer_wires_effects_quality_and_context_recovery(self):
        renderer = read("game", "renderer3d.js")
        app = read("game", "app.js")
        for text in (
            'from "./effects3d.js"',
            "createEffects",
            "createQualityController",
            "webglcontextrestored",
            "visibilitychange",
            "setQualityMode",
            "qualityTier",
        ):
            self.assertIn(text, renderer)
        self.assertIn('params.get("quality")', app)
        self.assertIn("setQuality", app)
        self.assertNotRegex(renderer, r"https?://")


@unittest.skipUnless(shutil.which("node"), "node exercises effects logic")
class EffectsLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
import assert from 'node:assert/strict';
const fx = await import({json.dumps(str(ROOT / 'game' / 'effects3d.js'))});
{body}
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True,
        )
        self.assertEqual(0, result.returncode, result.stderr)

    def test_quality_tiers_cap_cost_monotonically(self):
        self.run_js("""
const tiers = ['high', 'medium', 'low'].map((name) => fx.QUALITY_TIERS[name]);
for (const key of ['pixelRatioCap', 'shadowMapSize', 'shadowExtent',
                   'particleBudget', 'fogFar', 'cameraFar']) {
  assert.ok(tiers[0][key] > tiers[1][key], key + ' high > medium');
  assert.ok(tiers[1][key] > tiers[2][key], key + ' medium > low');
}
assert.equal(fx.QUALITY_TIERS.low.shadows, false);
assert.equal(fx.QUALITY_TIERS.high.shadows, true);
assert.ok(fx.QUALITY_TIERS.low.particleBudget <= 160);
assert.ok(fx.QUALITY_TIERS.high.pixelRatioCap <= 1.75);
""")

    def test_initial_tier_is_finest_for_every_device(self):
        # #46 scheme 1: no device is pre-downgraded.
        self.run_js("""
assert.equal(fx.initialTier({ width: 1280, hardwareConcurrency: 8 }), 'high');
assert.equal(fx.initialTier({ width: 390, hardwareConcurrency: 8 }), 'high');
assert.equal(fx.initialTier({ width: 390, hardwareConcurrency: 2 }), 'high');
assert.equal(fx.initialTier({ width: 1280, saveData: true }), 'high');
assert.equal(fx.normalizeQualityMode('LOW'), 'low');
assert.equal(fx.normalizeQualityMode('bogus'), 'auto');
""")

    def test_finest_locked_slow_frames_only_prompt_never_downgrade(self):
        self.run_js("""
const c = fx.createQualityController({ mode: 'auto' });
assert.equal(c.tier, 'high');
// Sustained slow frames: prompt pending, tier untouched.
for (let i = 0; i < 60; i++) c.sample(50);
assert.equal(c.tier, 'high');
assert.equal(c.promptPending, true);
// Keep finest: dismissed for the session, still high, no re-prompt.
c.dismissPrompt();
assert.equal(c.promptPending, false);
for (let i = 0; i < 60; i++) c.sample(80);
assert.equal(c.tier, 'high');
assert.equal(c.promptPending, false);
// Switching back via setMode('auto') re-arms the prompt.
c.setMode('auto');
for (let i = 0; i < 60; i++) c.sample(50);
assert.equal(c.promptPending, true);
// Only the player's smooth choice lowers the tier.
assert.equal(c.chooseSmooth(), 'medium');
assert.equal(c.tier, 'medium');
assert.equal(c.promptPending, false);
// Manual modes pin the tier and never prompt (?quality= compat).
c.setMode('high');
for (let i = 0; i < 60; i++) c.sample(80);
assert.equal(c.tier, 'high');
assert.equal(c.promptPending, false);
c.setMode('low');
assert.equal(c.tier, 'low');
// resetTiming (background/resize/context) clears slow evidence.
c.setMode('auto');
for (let i = 0; i < 10; i++) c.sample(50);
c.resetTiming();
for (let i = 0; i < 10; i++) c.sample(50);
assert.equal(c.promptPending, false);
assert.equal(c.tier, 'high');
""")

    def test_effect_state_matches_gameplay_without_mutation(self):
        self.run_js("""
const base = { phase: 'running', speed: 8000, maxSpeed: 8600,
  drifting: false, driftCharge: 0, boostSeconds: 0, surface: 'road' };
assert.equal(fx.effectState(base).smoke, 0);
assert.equal(fx.effectState(base).sparks, 0);
assert.ok(fx.effectState(base).speedLines > 0, 'fast straight shows speed lines');
const drift = fx.effectState({ ...base, drifting: true, driftCharge: 1 });
assert.ok(drift.smoke > 0.5);
assert.ok(drift.shake > 0);
const boost = fx.effectState({ ...base, boostSeconds: 1.5, speed: 11000 });
assert.ok(boost.sparks > 0.5);
assert.ok(boost.fovBoost > 0);
const grass = fx.effectState({ ...base, surface: 'grass', speed: 3000 });
assert.ok(grass.dust > 0);
assert.equal(fx.effectState({ ...base, phase: 'ready' }).smoke, 0);
const frozen = Object.freeze({ ...base, drifting: true });
fx.effectState(frozen); // must not mutate / throw
""")

    def test_particle_pool_respects_budget(self):
        self.run_js("""
const pool = fx.createParticlePool(10);
for (let i = 0; i < 25; i++) pool.spawn({ x: i, y: 0, z: 0, vx: 0, vy: 1, vz: 0, life: 1 });
assert.ok(pool.alive <= 10);
pool.setBudget(4);
assert.ok(pool.alive <= 4);
pool.update(2);
assert.equal(pool.alive, 0);
""")


if __name__ == "__main__":
    unittest.main()
