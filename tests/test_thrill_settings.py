import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class ThrillSettingsPageTests(unittest.TestCase):
    def test_page_has_findable_separate_visual_and_audio_choices(self):
        index = read("game", "index.html")
        app = read("game", "app.js")
        css = read("game", "styles.css")
        self.assertIn('<script src="thrill-settings.js"></script>', index)
        self.assertLess(index.index("thrill-settings.js"), index.index("app.js"))
        for text in ('id="thrill-button"', "刺激设置", 'id="thrill-panel"',
                     "画面刺激", "声音刺激",
                     'data-thrill-visual="strong"', 'data-thrill-visual="weak"',
                     'data-thrill-visual="off"', 'data-thrill-audio="strong"',
                     'data-thrill-audio="weak"', 'data-thrill-audio="off"',
                     "不改变赛道、对手和掉落规则"):
            self.assertIn(text, index)
        for text in ("TurboThrillSettings", "loadSettings", "saveSettings",
                     "applyThrill", "thrillSettings", "setThrillSettings",
                     "danger: Danger"):
            self.assertIn(text, app)
        # Touch-sized choices on phones.
        self.assertIn("min-height: 50px", css)
        self.assertIn("#thrill-button", css)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class ThrillSettingsLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const danger = require({json.dumps(str(ROOT / 'game' / 'danger.js'))});
const da = require({json.dumps(str(ROOT / 'game' / 'danger-audio.js'))});
const thrill = require({json.dumps(str(ROOT / 'game' / 'thrill-settings.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace(), phase:'running',
  position:44000, playerX:0.7, speed:8000, rivals:[], ...patch}});
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True,
                                capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_defaults_reduced_motion_and_invalid_values(self):
        self.run_js("""
        assert.deepEqual(thrill.resolveThrillSettings(),
          {visual:'strong', audio:'strong'});
        // First visit under prefers-reduced-motion: weak visuals,
        // audio unchanged; an explicit choice always wins.
        assert.deepEqual(
          thrill.resolveThrillSettings(null, {reducedMotion:true}),
          {visual:'weak', audio:'strong'});
        assert.deepEqual(
          thrill.resolveThrillSettings({visual:'strong'},
            {reducedMotion:true}),
          {visual:'strong', audio:'strong'});
        assert.deepEqual(
          thrill.resolveThrillSettings({visual:'loud', audio:3}),
          {visual:'strong', audio:'strong'});
        """)

    def test_level_mapping_weak_is_weaker_off_is_strict_zero(self):
        self.run_js("""
        const s = running();
        const visualAt = (level) => {
          const tracker = danger.createDangerTracker(
            {intensity: thrill.visualParamsFor({visual:level}).intensity});
          return tracker.update(s, race, 0,
            {reducedMotion: thrill.visualParamsFor({visual:level})
              .reducedMotion});
        };
        const strong = visualAt('strong');
        const weak = visualAt('weak');
        const off = visualAt('off');
        assert.ok(strong.level > 0.7 && strong.vignette > 0.3);
        assert.ok(strong.shake > 0 && strong.fov > 0 && strong.pulseHz > 0);
        // Weak: clearly fainter, no camera motion or pulse at all.
        assert.ok(weak.level < strong.level);
        assert.ok(weak.vignette > 0 && weak.vignette < strong.vignette / 3,
          'weak vignette ' + weak.vignette + ' vs ' + strong.vignette);
        assert.equal(weak.shake, 0);
        assert.equal(weak.fov, 0);
        assert.equal(weak.pulseHz, 0);
        // Off: every visual output strictly zero at the same danger.
        for (const key of ['level','vignette','shake','fov','pulseHz'])
          assert.equal(off[key], 0, key);
        assert.equal(off.reason, null);

        const audioAt = (level) => da.audioParamsForLevel(0.9,
          thrill.audioParamsFor({audio:level}));
        const aStrong = audioAt('strong');
        const aWeak = audioAt('weak');
        const aOff = audioAt('off');
        assert.ok(aStrong.masterGain > 0 && aStrong.heartbeatGain > 0);
        assert.ok(aWeak.masterGain > 0
          && aWeak.masterGain < aStrong.masterGain / 2);
        assert.ok(aWeak.heartbeatBpm < aStrong.heartbeatBpm);
        assert.ok(aWeak.windGain < aStrong.windGain);
        assert.ok(aWeak.pulseGain < aStrong.pulseGain);
        for (const key of ['effectiveLevel','masterGain','heartbeatGain',
                           'pulseGain','windGain'])
          assert.equal(aOff[key], 0, key);
        assert.equal(aOff.enabled, false);
        """)

    def test_persistence_round_trip_and_broken_storage(self):
        self.run_js("""
        const store = {data:{},
          getItem(k){ return this.data[k] ?? null; },
          setItem(k,v){ this.data[k] = v; }};
        assert.deepEqual(thrill.loadSettings(store),
          {visual:'strong', audio:'strong'});
        thrill.saveSettings({visual:'off', audio:'weak'}, store);
        assert.deepEqual(thrill.loadSettings(store),
          {visual:'off', audio:'weak'}, 'refresh keeps the choice');
        // Stored choice beats the reduced-motion default.
        assert.deepEqual(thrill.loadSettings(store, {reducedMotion:true}),
          {visual:'off', audio:'weak'});
        // Corrupt JSON and throwing storage degrade to defaults.
        store.data[thrill.STORAGE_KEY] = '{broken';
        assert.deepEqual(thrill.loadSettings(store),
          {visual:'strong', audio:'strong'});
        const hostile = {getItem(){ throw new Error('no'); },
                         setItem(){ throw new Error('no'); }};
        assert.deepEqual(thrill.loadSettings(hostile),
          {visual:'strong', audio:'strong'});
        assert.deepEqual(
          thrill.saveSettings({visual:'weak', audio:'off'}, hostile),
          {visual:'weak', audio:'off'});
        assert.deepEqual(thrill.loadSettings(null, {reducedMotion:true}),
          {visual:'weak', audio:'strong'});
        """)

    def test_shared_danger_judgement_drives_visual_and_audio(self):
        self.run_js("""
        // One judgement: audio fed the shared module reports the
        // exact same target level as the visual danger signal,
        // for edge danger, a closing rival and calm alike.
        const audio = da.createDangerAudio({race, danger,
          settings: thrill.audioParamsFor({audio:'strong'})});
        const cases = [
          running(),
          running({playerX:0}),
          running({position:60000, playerX:0, speed:6000,
            rivals:[{name:'粉粉', position:58700, x:0.1, speed:9600}]}),
          running({guardZoneId:'narrow-1'}),
        ];
        let now = 100000;
        for (const state of cases) {
          const visual = danger.dangerLevel(state, race, {intensity:1});
          const debug = audio.update(state, 0.25, now += 1000,
            {force:true});
          assert.equal(debug.targetLevel, visual.level);
          assert.equal(debug.edge, visual.fall);
          assert.equal(debug.rival, visual.rival);
        }
        // Audio off through the settings mapping: level and every
        // gain go to strict zero even while danger continues, and
        // turning it back on restores tension from the live state.
        audio.setSettings(thrill.audioParamsFor({audio:'off'}));
        let debug = audio.update(running(), 0.25, now += 1000,
          {force:true});
        assert.equal(debug.level, 0);
        assert.equal(debug.params.masterGain, 0);
        assert.equal(debug.params.heartbeatGain, 0);
        assert.equal(debug.enabled, false);
        audio.setSettings(thrill.audioParamsFor({audio:'strong'}));
        for (let i = 0; i < 6; i++)
          debug = audio.update(running(), 0.25, now += 1000, {force:true});
        assert.ok(debug.level > 0.5 && debug.params.masterGain > 0,
          'restored: ' + debug.level);
        """)

    def test_settings_do_not_change_race_outcome(self):
        self.run_js("""
        // Same inputs, same race: feedback settings are read-only
        // on state, so off/weak/strong finish identically.
        const play = (settings) => {
          let state = race.startRace(race.createRace());
          const tracker = danger.createDangerTracker(
            {intensity: thrill.visualParamsFor(settings).intensity});
          const audio = da.createDangerAudio({race, danger,
            settings: thrill.audioParamsFor(settings)});
          let now = 0;
          for (let i = 0; i < 120 * 90 && state.phase !== 'finished'; i++) {
            const input = {left: state.playerX > 0.25,
                           right: state.playerX < -0.25, drift:false};
            state = race.stepRace(state, input, 1 / 120);
            if (i % 12 === 0) {
              tracker.update(state, race, 0.1, {});
              audio.update(state, 0.1, now += 100, {force:true});
            }
          }
          return state;
        };
        const strong = play({visual:'strong', audio:'strong'});
        const off = play({visual:'off', audio:'off'});
        assert.equal(off.phase, 'finished', 'off still finishes');
        assert.equal(off.elapsedMs, strong.elapsedMs);
        assert.equal(off.finishPosition, strong.finishPosition);
        assert.equal(off.falls, strong.falls);
        """)


if __name__ == "__main__":
    unittest.main()
