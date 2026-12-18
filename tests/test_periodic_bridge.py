"""Issue #53: periodic-change rule as the periodic lifting bridge.

The five-level design table (#51) fixed the form: a bridge deck on a
fixed time cycle -- high 4s (flush, fast line) -> warning 1s (yellow
flashing signal, deck trembles, still passable) -> low 2s (deck
dropped, slow sand strip underneath or brake-and-wait at the head)
-> rising 1s -> high again.  A snail on the deck rides it up and
down; falling / restarting resets the cycle to high.  This covers
the pure rule (game/periodic-bridge.js), its integration into race
physics (validation scene only -- the formal track and multiplayer
are untouched) and the page wiring (HUD signal pill, ?bridge entry,
renderer deck/sand/signal, warning beep respecting #31 settings).
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class PeriodicBridgePageTests(unittest.TestCase):
    def test_page_wiring_and_feedback_exist(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        renderer = read("game", "renderer3d.js")
        # Rule module loads before the race model that consumes it.
        self.assertLess(html.index("periodic-bridge.js"), html.index("race.js"))
        for text in ("bridgeEnabled", "升降桥预警：即将降下",
                     "桥下慢速带：慢速通过，或桥头刹车等桥升起",
                     "bridgeStateLabel", "periodicBridges: bridgeEnabled",
                     # Warning beep respects the #31 audio setting:
                     # off is exact silence, volume scales the tone.
                     "Thrill.audioParamsFor(thrill)", "audio.enabled",
                     "audio.volume"):
            self.assertIn(text, app)
        for text in ("buildPeriodicBridges", "periodic-bridge-deck",
                     "periodic-bridge-sand", "periodic-bridge-signal",
                     "periodic-bridge-lamp-", "periodic-bridge-sign",
                     "升降桥", "bridgeLiftAt"):
            self.assertIn(text, renderer)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class PeriodicBridgeLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const PB = require({json.dumps(str(ROOT / 'game' / 'periodic-bridge.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace({{periodicBridges:true}}),
  phase:'running', speed:6000, ...patch}});
const drive = (s, seconds, input={{}}) => {{
  for (let i=0;i<seconds*120 && s.phase==='running';i++)
    s = race.stepRace(s, typeof input==='function' ? input(s) : input, 1/120);
  return s;
}};
const advance = (s, seconds, pos) => {{
  for (let i=0;i<Math.round(seconds*120);i++)
    s = PB.stepPeriodicBridges(s, 1/120, pos).state;
  return s;
}};
const first = (s) => s.bridges[0];
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_fixed_cycle_with_warning_before_low(self):
        # Acceptance 1: fixed-period cycle through at least two
        # states, with a perceptible warning/transition before the
        # change.  Default 8s: high 4 -> warning 1 -> low 2 ->
        # rising 1, observed continuously over multiple cycles.
        self.run_js("""
let s = PB.createPeriodicBridges();
assert.equal(first(s).phase, 'high', 'starts high/passable');
assert.equal(PB.cycleSeconds(first(s)), 8, 'default cycle is 8s');
assert.deepEqual(first(s).durations,
  {high:4, warning:1, low:2, rising:1});
const seen = [];
let prev = first(s).phase;
for (let i = 0; i < 120 * 25; i++) {
  s = PB.stepPeriodicBridges(s, 1/120, 30 * 200).state;
  if (first(s).phase !== prev) { seen.push(first(s).phase); prev = first(s).phase; }
}
assert.deepEqual(seen.slice(0, 8),
  ['warning','low','rising','high','warning','low','rising','high'],
  'phase order repeats every cycle: ' + JSON.stringify(seen));
assert.equal(first(s).cycles, 3, 'three full cycles in 25s');
// Warning is a real advance notice: still flush/passable, yellow
// signal, HUD notice raised before the deck drops.
let w = advance(PB.createPeriodicBridges(), 4.5, 30 * 200);
assert.equal(first(w).phase, 'warning');
assert.equal(first(w).height01, 1, 'deck still flush during warning');
assert.equal(PB.PHASE_SIGNALS.warning, 'yellow');
assert.equal(w.notice, '升降桥预警：即将降下');
assert.ok(w.noticeSeconds > 0);
// Signals match phases throughout.
assert.equal(PB.PHASE_SIGNALS.high, 'green');
assert.equal(PB.PHASE_SIGNALS.low, 'red');
// Height eases, never teleports: mid-low is dropped, mid-rising
// is part-way, and the drop passes through intermediate heights.
let low = advance(PB.createPeriodicBridges(), 6, 30 * 200);
assert.equal(first(low).phase, 'low');
assert.equal(first(low).height01, 0, 'fully dropped in low');
let rising = advance(PB.createPeriodicBridges(), 7.5, 30 * 200);
assert.equal(first(rising).phase, 'rising');
assert.ok(first(rising).height01 > 0.2 && first(rising).height01 < 0.8,
  'rising is a transition, got ' + first(rising).height01);
let dropping = advance(PB.createPeriodicBridges(), 5.2, 30 * 200);
assert.ok(first(dropping).height01 > 0 && first(dropping).height01 < 1,
  'drop eases through intermediate heights');
""")

    def test_state_changes_passable_route_and_action(self):
        # Acceptance 2: the state really changes the passable route /
        # action condition -- flush deck is fast road, dropped deck
        # is the slow sand strip (or brake-and-wait), rising is a
        # partial slope.  Try to pass in every state.
        self.run_js("""
// Pure effect per phase at the bridge zone (segment 34..47).
const at = (sec) => {
  const s = advance(PB.createPeriodicBridges(), sec);
  return PB.bridgeEffectAt(s, 40 * 200, 0);
};
assert.equal(at(1).slow, false, 'high: fast line, no slow');
assert.equal(at(4.5).slow, false, 'warning: still passable fast');
const lowFx = at(6);
assert.equal(lowFx.slow, true, 'low: slow sand strip');
assert.equal(lowFx.speedCapFactor, 0, 'low caps at grass pace');
const risingFx = at(7.5);
assert.ok(risingFx.speedCapFactor > 0 && risingFx.speedCapFactor < 1,
  'rising: partial slope cap');
assert.equal(PB.bridgeEffectAt(PB.createPeriodicBridges(), 20 * 200, 0),
  null, 'outside the zone there is no effect');
// Driving the zone high vs low: same entry speed, low takes
// clearly longer and the surface reads as the sand strip.
const crossing = (bridgeSec) => {
  let s = running({position: 33 * 200, speed: 8600});
  s.periodicBridges = advance(s.periodicBridges, bridgeSec);
  let t = 0, sawSurface = null, minSpeed = Infinity;
  while (Math.floor(s.position / 200) < 48 && t < 10) {
    s = race.stepRace(s, {}, 1/120); t += 1/120;
    if (s.surface.startsWith('bridge-')) {
      sawSurface = s.surface; minSpeed = Math.min(minSpeed, s.speed);
    }
  }
  return {t, sawSurface, minSpeed, falls: s.falls};
};
const high = crossing(0);
const low = crossing(6);
assert.equal(high.sawSurface, 'bridge-high');
assert.equal(low.sawSurface, 'bridge-low');
assert.ok(low.t > high.t * 1.4,
  `low crossing slower: high ${high.t}s low ${low.t}s`);
assert.ok(low.minSpeed <= race.OFFROAD_SPEED + 400,
  'sand strip drags speed to grass pace, got ' + low.minSpeed);
assert.equal(low.falls, 0, 'slow strip never drops the snail');
// Brake-and-wait is the alternative action: hold the brake at the
// bridge head through low, then cross when high returns.
let s = running({position: 32 * 200, speed: 3000});
s.periodicBridges = advance(s.periodicBridges, 6); // low
s = drive(s, 2.5, {drift: true}); // brake, no steering
assert.ok(Math.floor(s.position / 200) < 34,
  'braking holds at the bridge head, seg ' + Math.floor(s.position/200));
assert.equal(first(s.periodicBridges).phase, 'high',
  'cycle came back to high while waiting');
s = drive(s, 2);
assert.ok(Math.floor(s.position / 200) >= 40, 'then crosses the fast line');
assert.equal(s.falls, 0);
""")

    def test_snail_rides_deck_and_never_falls(self):
        # Design table: a snail already on the deck rides it down
        # and back up; exit slope only slows, never drops.
        self.run_js("""
let s = running({position: 40 * 200, speed: 0});
s.periodicBridges = advance(s.periodicBridges, 4.5); // warning, on deck
const lifts = [];
for (let i = 0; i < 120 * 4; i++) {
  // Hold position on the deck with the brake to ride a full
  // warning -> low -> rising -> high swing.
  s = race.stepRace({...s, position: 40 * 200, speed: 0}, {drift: true}, 1/120);
  lifts.push(PB.bridgeLiftAt(s.periodicBridges, s.position, s.playerX));
}
assert.equal(Math.max(...lifts), PB.DECK_TOP_LIFT, 'rides flush deck top');
assert.equal(Math.min(...lifts), 0, 'rests on sand strip when dropped');
assert.ok(lifts.some(v => v > 0 && v < PB.DECK_TOP_LIFT),
  'lift passes through intermediate heights (rides, not teleports)');
assert.equal(s.falls, 0, 'bridge never drops the snail');
assert.equal(first(s.periodicBridges).phase, 'high');
""")

    def test_fall_and_restart_reset_cycle_to_high(self):
        # Acceptance 3: failing (fall to safe point) or restarting
        # the section restores cycle + scene to the initial state.
        self.run_js("""
// Drive into the low phase, then fall on the plank bridge.
let s = running();
s = drive(s, 6.5, {drift: true}); // brake-hold near start into low
assert.equal(first(s.periodicBridges).phase, 'low');
s = {...s, position: 96000, playerX: 1.82, speed: 8000,
     safePointId: 'bridge-470'};
for (let i = 0; i < 240 && !s.falls; i++)
  s = race.stepRace(s, {right: true}, 1/120);
assert.equal(s.falls, 1);
assert.equal(first(s.periodicBridges).phase, 'high',
  'fall resets cycle to high/passable');
assert.equal(first(s.periodicBridges).phaseElapsed, 0);
assert.equal(first(s.periodicBridges).height01, 1);
assert.equal(first(s.periodicBridges).cycles, 0);
assert.equal(s.periodicBridges.notice, '');
// Restarting the section (R key path) also resets.
let r = drive(running(), 6.5, {drift: true});
assert.equal(first(r.periodicBridges).phase, 'low');
r = race.restartRace({periodicBridges: true});
assert.equal(first(r.periodicBridges).phase, 'high');
assert.equal(first(r.periodicBridges).height01, 1);
// Section reset only touches its own section.
let t = PB.createPeriodicBridges([
  {id:'a', bridgeSegment:10, section:'s1'},
  {id:'b', bridgeSegment:50, section:'s2'},
]);
t = advance(t, 6);
t = PB.resetPeriodicBridges(t, 's1');
assert.equal(t.bridges[0].phase, 'high');
assert.equal(t.bridges[1].phase, 'low', 'other section keeps cycling');
""")

    def test_cycle_and_range_are_configurable(self):
        # Acceptance 4: period, phase split, zone length and drop
        # are configuration; later levels reuse the one state
        # machine.  The two validation bridges already differ, and a
        # third ad-hoc config works without new logic.
        self.run_js("""
const [a, b] = PB.VALIDATION_BRIDGES;
assert.notDeepEqual(a.durations, b.durations);
assert.notEqual(a.zoneSegments, b.zoneSegments);
assert.notEqual(a.drop, b.drop);
assert.equal(PB.cycleSeconds(PB.createPeriodicBridges().bridges[1]), 10,
  'second validation bridge runs a 10s cycle');
let s = PB.createPeriodicBridges([{
  id:'custom', label:'自定义桥', bridgeSegment: 100, zoneSegments: 30,
  durations: {high:2, warning:0.5, low:3, rising:0.5}, drop: 6,
  section:'level-x',
}]);
assert.equal(PB.cycleSeconds(first(s)), 6);
s = advance(s, 2.25);
assert.equal(first(s).phase, 'warning');
s = advance(s, 0.75);
assert.equal(first(s).phase, 'low');
assert.ok(PB.bridgeEffectAt(s, 129 * 200, 0), 'custom zone reaches seg 129');
assert.equal(PB.bridgeEffectAt(s, 130 * 200, 0), null,
  'and ends where configured');
s = advance(s, 3);
assert.equal(first(s).phase, 'high');
assert.equal(first(s).cycles, 1);
// Bad durations fall back to the design defaults, never zero-cycle.
const bad = PB.createPeriodicBridges([{durations:{high:0, low:-1}}]);
assert.equal(first(bad).durations.high, 4);
assert.equal(first(bad).durations.low, 2);
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        # Bridges exist only in the validation scene: default and
        # multiplayer races carry none, and multiplayer forces them
        # off even when explicitly requested, so server validation,
        # results and the leaderboard are untouched.
        self.run_js("""
assert.equal(race.createRace().periodicBridges, null);
assert.equal(race.createRace({multiplayer: true,
  periodicBridges: true}).periodicBridges, null,
  'multiplayer never enables bridges');
assert.equal(race.createRace({multiplayer: true,
  periodicBridges: PB.VALIDATION_BRIDGES}).periodicBridges, null);
let s = {...race.createRace(), phase: 'running', speed: 6000};
s = drive(s, 3);
assert.equal(s.periodicBridges, null);
assert.ok(s.position > 34 * 200, 'formal track drives through freely');
assert.equal(s.surface, 'road');
""")


if __name__ == "__main__":
    unittest.main()
