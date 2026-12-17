import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "game" / "app.js").read_text(encoding="utf-8")
INDEX = (ROOT / "game" / "index.html").read_text(encoding="utf-8")


class DangerAudioPageTests(unittest.TestCase):
    def test_page_loads_audio_module_and_wires_gesture_unlock(self):
        self.assertIn("danger-audio.js", INDEX)
        self.assertLess(INDEX.index("danger-audio.js"), INDEX.index("app.js"))
        for text in ("TurboDangerAudio", "dangerAudio.unlock",
                     "visibilitychange", "setPaused", "dangerAudio.stop",
                     "紧张音效", "dangerAudio:", "setDangerAudioSettings"):
            self.assertIn(text, APP)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class DangerAudioLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const da = require({json.dumps(str(ROOT / 'game' / 'danger-audio.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace(), phase:'running',
  position:30000, playerX:0, speed:8000, rivals:[], ...patch}});
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_edge_danger_rises_before_the_fall_threshold(self):
        self.run_js("""
        // Narrow cliff road (seg 220): centre is calm, the shoulder
        // warns before the drop at |x| = 0.80, both sides alike.
        assert.equal(da.dangerLevel(running({position:44000}), race).level, 0);
        const near = da.dangerLevel(running({position:44000, playerX:0.62}), race);
        assert.equal(near.source, 'edge');
        assert.equal(near.zoneId, 'narrow-1');
        assert.ok(near.level > 0.5 && near.level < 0.8, 'warns, not maxed: ' + near.level);
        const closer = da.dangerLevel(running({position:44000, playerX:-0.75}), race);
        assert.ok(closer.level > near.level, 'closer to the edge is tenser');
        // Plank bridge outer edge and cliff-bend outside also warn;
        // the safe inner side of the bridge does not.
        const bridge = da.dangerLevel(running({position:91200, playerX:2.15}), race);
        assert.equal(bridge.zoneId, 'bridge');
        assert.ok(bridge.level > 0.5);
        assert.equal(da.dangerLevel(running({position:91200, playerX:1.2}), race).level, 0);
        // Guardrail protection after a respawn counts as safe, and
        // non-running phases never raise tension.
        assert.equal(da.dangerLevel(running({position:44000, playerX:0.75,
          guardZoneId:'narrow-1'}), race).level, 0);
        assert.equal(da.dangerLevel({...running({position:44000, playerX:0.75}),
          phase:'finished'}, race).level, 0);
        assert.equal(da.dangerLevel(null, race).level, 0);
        """)

    def test_rival_closing_in_raises_tension_but_stays_capped(self):
        self.run_js("""
        const far = da.dangerLevel(running({rivals:[{position:20000}]}), race);
        assert.equal(far.level, 0, 'far rival is quiet');
        const closing = da.dangerLevel(running({rivals:[{position:28900}]}), race);
        assert.equal(closing.source, 'rival');
        assert.equal(closing.direction, 'behind');
        assert.ok(closing.level > 0.35 && closing.level <= da.TUNING.rivalLevelCap);
        const onTop = da.dangerLevel(running({rivals:[{position:29500}]}), race);
        assert.ok(onTop.level > closing.level);
        assert.ok(onTop.level <= da.TUNING.rivalCloseLevelCap,
          'rival alone never maxes the tension');
        // A rival just ahead counts too; edge + rival combine.
        const ahead = da.dangerLevel(running({rivals:[{position:30800}]}), race);
        assert.equal(ahead.direction, 'ahead');
        assert.ok(ahead.level > 0.4);
        const both = da.dangerLevel(running({position:44000, playerX:0.62,
          rivals:[{position:43400}]}), race);
        assert.equal(both.source, 'both');
        assert.ok(both.level > both.edge && both.level <= 1);
        """)

    def test_level_to_audio_params_mapping_and_volume_cap(self):
        self.run_js("""
        const quiet = da.audioParamsForLevel(0);
        assert.equal(quiet.masterGain, 0, 'normal racing is silent');
        assert.equal(quiet.heartbeatGain, 0);
        assert.equal(quiet.windGain, 0);
        let prev = null;
        for (let level = 0; level <= 1.001; level += 0.1) {
          const p = da.audioParamsForLevel(level);
          assert.ok(p.masterGain <= da.TUNING.maxMasterGain, 'master cap');
          assert.ok(p.heartbeatBpm >= da.TUNING.heartbeatMinBpm);
          assert.ok(p.heartbeatBpm <= da.TUNING.heartbeatMaxBpm);
          if (prev) {
            assert.ok(p.heartbeatBpm >= prev.heartbeatBpm, 'bpm rises');
            assert.ok(p.windGain >= prev.windGain, 'wind rises');
            assert.ok(p.pulseHz >= prev.pulseHz, 'pulse rises');
          }
          prev = p;
        }
        const maxed = da.audioParamsForLevel(1, {volume:99, intensity:99});
        assert.equal(maxed.masterGain, da.TUNING.maxMasterGain,
          'absurd settings still respect the cap');
        assert.equal(da.audioParamsForLevel(1, {enabled:false}).masterGain, 0);
        assert.equal(da.audioParamsForLevel(1, {volume:0}).masterGain, 0);
        assert.ok(da.audioParamsForLevel(1, {intensity:0.3}).heartbeatBpm
          < da.audioParamsForLevel(1, {intensity:1}).heartbeatBpm,
          'intensity is adjustable for #31');
        assert.deepEqual(da.resolveSettings({intensity:-5, volume:'x'}),
          {enabled:true, intensity:0, volume:da.DEFAULT_SETTINGS.volume});
        """)

    def test_smoothing_trigger_release_and_throttle(self):
        self.run_js("""
        // Rises quickly towards danger, then releases to exact silence.
        let level = 0;
        for (let i = 0; i < 10; i++) level = da.smoothLevel(level, 0.9, 0.09);
        assert.ok(level > 0.85, 'warns within a second: ' + level);
        for (let i = 0; i < 40; i++) level = da.smoothLevel(level, 0, 0.09);
        assert.equal(level, 0, 'danger over means silence, not lingering noise');
        assert.equal(da.smoothLevel(0.5, 0.9, 0), 0.5, 'no dt, no jump');
        assert.equal(da.shouldUpdate(null, 1000), true);
        assert.equal(da.shouldUpdate(1000, 1050), false, 'throttled');
        assert.equal(da.shouldUpdate(1000, 1000 + da.TUNING.updateIntervalMs), true);
        """)

    def test_controller_with_fake_audio_context(self):
        self.run_js("""
        class FakeParam {
          constructor(v=0) { this.value = v; }
          setValueAtTime(v) { this.value = v; }
          setTargetAtTime(v) { this.value = v; }
          exponentialRampToValueAtTime(v) { this.value = v; }
        }
        class FakeNode {
          constructor() { this.gain = new FakeParam(); this.frequency = new FakeParam();
            this.Q = new FakeParam(); }
          connect() {} start() {} stop() {}
        }
        class FakeCtx {
          constructor() { this.state = 'suspended'; this.currentTime = 0;
            this.sampleRate = 8000; this.destination = {}; this.oscillators = 0; }
          createGain() { return new FakeNode(); }
          createOscillator() { this.oscillators++; return new FakeNode(); }
          createBiquadFilter() { return new FakeNode(); }
          createBuffer(ch, len) { return {getChannelData: () => new Float32Array(len)}; }
          createBufferSource() { return new FakeNode(); }
          resume() { this.state = 'running'; return Promise.resolve(); }
          suspend() { this.state = 'suspended'; return Promise.resolve(); }
        }
        let clock = 100000;
        const audio = da.createDangerAudio({race, AudioContextCtor: FakeCtx,
          now: () => clock});
        const danger = running({position:44000, playerX:0.75});
        // Before the gesture unlock nothing sounds and no context exists.
        let d = audio.update(danger, 0.1, clock, {force:true});
        assert.equal(d.unlocked, false);
        assert.equal(d.contextState, null);
        assert.equal(audio.unlock(), true);
        // Danger: level, bpm and gains rise; heartbeats are scheduled
        // but throttled by the bpm interval, not every update.
        for (let i = 0; i < 12; i++) { clock += 100; d = audio.update(danger, 0.1, clock); }
        assert.ok(d.level > 0.8, 'danger level up: ' + d.level);
        assert.ok(d.params.heartbeatBpm > 105, 'heartbeat fast: ' + d.params.heartbeatBpm);
        assert.ok(d.params.masterGain > 0
          && d.params.masterGain <= da.TUNING.maxMasterGain);
        assert.ok(d.heartbeatCount >= 1 && d.heartbeatCount <= 4,
          'beats throttled: ' + d.heartbeatCount);
        const updates = d.updateCount;
        audio.update(danger, 0.1, clock + 10);
        assert.equal(audio.getDebugState().updateCount, updates, 'update throttled');
        // Danger over: back to silence.
        const safe = running({position:44000, playerX:0});
        for (let i = 0; i < 40; i++) { clock += 100; d = audio.update(safe, 0.1, clock); }
        assert.equal(d.level, 0);
        assert.equal(d.params.masterGain, 0);
        // Background pause silences and suspends; resume restores.
        for (let i = 0; i < 12; i++) { clock += 100; d = audio.update(danger, 0.1, clock); }
        assert.ok(d.level > 0.8);
        d = audio.setPaused(true);
        assert.equal(d.level, 0);
        assert.equal(d.contextState, 'suspended');
        audio.setPaused(false);
        assert.equal(audio.getDebugState().contextState, 'running');
        // Finish/lobby stop and disabling both silence immediately.
        for (let i = 0; i < 12; i++) { clock += 100; d = audio.update(danger, 0.1, clock); }
        assert.equal(audio.stop().level, 0);
        for (let i = 0; i < 12; i++) { clock += 100; d = audio.update(danger, 0.1, clock); }
        audio.setSettings({enabled:false});
        assert.equal(audio.getDebugState().level, 0);
        clock += 100;
        assert.equal(audio.update(danger, 0.1, clock).params.masterGain, 0);
        """)

    def test_unsupported_or_broken_audio_degrades_silently(self):
        self.run_js("""
        const danger = running({position:44000, playerX:0.75});
        for (const ctor of [null, undefined, class { constructor() { throw new Error('no'); } }]) {
          const audio = da.createDangerAudio({race, AudioContextCtor: ctor});
          assert.equal(audio.unlock(), false, 'no throw, stays locked');
          const d = audio.update(danger, 0.1, 5000, {force:true});
          assert.equal(d.supported, false);
          audio.setPaused(true); audio.setPaused(false); audio.stop();
          audio.setSettings({volume:0.2});
        }
        """)

    def test_audio_never_mutates_race_state(self):
        self.run_js("""
        const state = running({position:44000, playerX:0.75,
          rivals:[{position:43400, x:0.2, speed:7000}]});
        const snapshot = JSON.stringify(state);
        da.dangerLevel(state, race);
        const audio = da.createDangerAudio({race, AudioContextCtor:null});
        audio.update(state, 0.1, 1000, {force:true});
        assert.equal(JSON.stringify(state), snapshot, 'sound only, rules untouched');
        """)


if __name__ == "__main__":
    unittest.main()
