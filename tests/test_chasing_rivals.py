import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "game" / "app.js").read_text(encoding="utf-8")


class ChasingRivalsPageTests(unittest.TestCase):
    def test_hud_shows_rank_change_and_nearest_gap(self):
        for text in ("rankNoticeSeconds", "rankDelta", "rivalGaps",
                     "超越", "被超过了", "紧追"):
            self.assertIn(text, APP)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class ChasingRivalsLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace(), phase:'running', ...patch}});
const drive = (s, seconds, input={{}}) => {{
  for (let i=0;i<seconds*120 && s.phase==='running';i++)
    s = race.stepRace(s, typeof input==='function' ? input(s, i/120) : input, 1/120);
  return s;
}};
// A plain good line: steer for the inside of the bend ahead, no drift,
// no shortcut.  This is the reference driver for the balance checks.
const plain = (st) => {{
  const a = race.segmentAt(st.position + 1400);
  const want = Math.sign(a.curve) * Math.min(.55, Math.abs(a.curve) * .12);
  const d = want - st.playerX;
  return {{left:d<-.06, right:d>.06}};
}};
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_rank_calculation_and_gap_readout(self):
        self.run_js("""
let s = running({position: 50000});
s.rivals = s.rivals.map((r, i) => ({...r,
  position: 50000 + [3000, -2000, 9000, -8000, 500][i]}));
assert.equal(race.racePosition(s), 4);
const gaps = race.rivalGaps(s);
assert.equal(gaps.ahead.name, '粉粉');
assert.equal(gaps.ahead.gap, 500);
assert.equal(gaps.behind.name, '阿紫');
assert.equal(gaps.behind.gap, 2000);
assert.equal(gaps.nearest.direction, 'ahead');
// Everyone behind: no ahead rival, nearest is the chaser.
s.rivals = s.rivals.map((r, i) => ({...r, position: 50000 - 1000 * (i + 1)}));
assert.equal(race.racePosition(s), 1);
assert.equal(race.rivalGaps(s).ahead, null);
assert.equal(race.rivalGaps(s).nearest.direction, 'behind');
""")

    def test_overtake_and_being_overtaken_raise_rank_notice(self):
        self.run_js("""
// Player on boost runs down the one rival ahead: place gained.
let s = running({position: 60000, speed: race.BOOST_SPEED, boostSeconds: 3, rank: 2});
s.rivals = s.rivals.map((r, i) => ({...r, speed: 6000, x: i % 2 ? .6 : -.6,
  position: 60000 + (i === 4 ? 2500 : -6000 - i * 2000)}));
s = drive(s, 2, plain);
assert.equal(race.racePosition(s), 1, 'boost really overtakes');
assert.equal(s.rank, 1);
assert.ok(s.rankDelta > 0, 'gained-place notice recorded');
// Braking in front of a chasing rival: place lost again.
let t = running({position: 60000, speed: 8000, rank: 1});
t.rivals = t.rivals.map((r, i) => ({...r, speed: 8200, x: i % 2 ? .6 : -.6,
  position: 60000 - 1500 - i * 2500}));
t = drive(t, 3, () => ({drift: true}));
assert.ok(race.racePosition(t) > 1, 'braking lets rivals through');
assert.ok(t.rankDelta < 0, 'lost-place notice recorded');
assert.ok(t.rankNoticeSeconds > 0, 'notice is up for the HUD');
// The notice expires instead of sticking.
t = drive(t, 3, plain);
assert.equal(t.rankNoticeSeconds, 0);
""")

    def test_rubber_band_is_bounded_smooth_and_one_sided(self):
        self.run_js("""
const T = race.RIVAL_TUNING;
assert.equal(race.rubberBandFactor(0), 1, 'no help in a close fight');
assert.equal(race.rubberBandFactor(-T.catchUpStart), 1);
assert.equal(race.rubberBandFactor(T.easeOffStart), 1);
// Hard caps however extreme the gap: no teleporting catch-up, and a
// leader never slows below its ease-off floor.
assert.equal(race.rubberBandFactor(-1000000), 1 + T.catchUpMax);
assert.equal(race.rubberBandFactor(1000000), 1 - T.easeOffMax);
// Monotonic and smooth: small gap changes move the factor a little.
let prev = null;
for (let gap = -40000; gap <= 40000; gap += 500) {
  const f = race.rubberBandFactor(gap);
  if (prev !== null) {
    assert.ok(f <= prev + 1e-9, 'factor falls as the rival gets ahead');
    assert.ok(prev - f < 0.02, 'no sudden speed jump at gap ' + gap);
  }
  prev = f;
}
""")

    def test_rival_speed_is_tunable_in_one_place(self):
        self.run_js("""
const rival = {...race.RIVAL_DEFS[4], position: 30000, x: 0, speed: 0};
// paceScale scales the target speed (same bend, same gap).
const slow = race.rivalTargetSpeed(rival, 30000, {paceScale: 0.8});
const fast = race.rivalTargetSpeed(rival, 30000, {paceScale: 1.2});
assert.ok(Math.abs(fast / slow - 1.5) < 0.02, 'paceScale is proportional');
// A bigger catch-up cap helps a far-behind rival more, and only it.
const behind = {...rival, position: 10000};
const mild = race.rivalTargetSpeed(behind, 60000, {catchUpMax: 0.05});
const strong = race.rivalTargetSpeed(behind, 60000, {catchUpMax: 0.3});
assert.ok(strong > mild * 1.15);
// createRace carries the tuning into the race; defaults are the
// exported RIVAL_TUNING, and absurd values are clamped.
assert.deepEqual(race.createRace().rivalTuning, race.RIVAL_TUNING);
assert.equal(race.createRace({rivalTuning: {paceScale: 99}}).rivalTuning.paceScale, 1.5);
// Slower tuning really makes a slower pack over a whole race.
const raceWith = (tuning) => drive(
  {...race.createRace({rivalTuning: tuning}), phase: 'running'}, 20, plain);
const packAt = (s) => Math.max(...s.rivals.map(r => r.position));
assert.ok(packAt(raceWith({paceScale: 0.85})) < packAt(raceWith({paceScale: 1.1})) - 8000);
""")

    def test_full_race_pack_stays_close_and_places_change(self):
        self.run_js("""
let s = running();
let changes = 0, last = race.racePosition(s);
const nearEvery3s = [];
let maxRivalStep = 0, prev = s.rivals.map(r => r.position);
let narrowMargin = 1, overlaps = 0;
for (let i = 0; i < 180 * 60 && s.phase === 'running'; i++) {
  s = race.stepRace(s, plain(s), 1 / 60);
  const rank = race.racePosition(s);
  if (rank !== last) { changes++; last = rank; }
  s.rivals.forEach((r, k) => {
    maxRivalStep = Math.max(maxRivalStep, r.position - prev[k]);
    prev[k] = r.position;
    const seg = race.segmentAt(r.position);
    if (seg.narrowAmount > 0.9)
      narrowMargin = Math.min(narrowMargin, seg.roadHalfWidth - Math.abs(r.x));
    assert.ok(Math.abs(r.x) <= 0.85, 'rival stays on the road');
  });
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++)
    if (Math.abs(s.rivals[a].position - s.rivals[b].position) < 400
        && Math.abs(s.rivals[a].x - s.rivals[b].x) < 0.25) overlaps++;
  if (i % 180 === 0)
    nearEvery3s.push(Math.min(...s.rivals.map(r => Math.abs(r.position - s.position))));
}
assert.equal(s.phase, 'finished');
assert.ok(changes >= 5, 'places really change hands: ' + changes);
assert.ok(s.finishPosition <= 2, 'a good plain line can win or nearly: ' + s.finishPosition);
// Pressure all the way: from 6s in, somebody is always within
// sight (nearest rival under 6000 units at every 3s sample), and
// the closest rival at the flag is still in touch.
assert.ok(nearEvery3s.slice(2).every(g => g < 6000),
  'pack stays close: ' + nearEvery3s.map(Math.round).join(','));
const closestAtFlag = Math.min(...s.rivals.map(r => Math.abs(r.position - s.position)));
assert.ok(closestAtFlag < 9000, 'not a walkover at the flag: ' + Math.round(closestAtFlag));
// No teleporting, no driving off the narrow cliff road, no two
// rivals occupying the same spot.
assert.ok(maxRivalStep < 260, 'continuous rival movement: ' + Math.round(maxRivalStep));
assert.ok(narrowMargin > 0, 'rivals stay on the narrow road, margin ' + narrowMargin.toFixed(2));
assert.equal(overlaps, 0, 'rivals never overlap each other');
""")

    def test_mistake_costs_places_and_recovery_wins_them_back(self):
        self.run_js("""
// Three seconds of braking at 10s: the pack goes past...
let s = running();
let rankBefore = null, worstAfter = 0;
for (let i = 0; i < 180 * 60 && s.phase === 'running'; i++) {
  const t = i / 60;
  if (Math.abs(t - 10) < 1 / 120) rankBefore = race.racePosition(s);
  s = race.stepRace(s, t >= 10 && t < 13 ? {drift: true} : plain(s), 1 / 60);
  if (t >= 13 && t < 20) worstAfter = Math.max(worstAfter, race.racePosition(s));
}
assert.equal(s.phase, 'finished');
assert.ok(worstAfter > rankBefore,
  `mistake costs places (${rankBefore} -> ${worstAfter})`);
// ...but a clean recovery drive wins most of them back instead of
// the race being over: the leaders ease off within their bound.
assert.ok(s.finishPosition <= 3, 'recovery is possible: ' + s.finishPosition);
assert.ok(s.finishPosition < worstAfter, 'places won back after the mistake');
""")

    def test_shortcut_and_boosts_overtake_the_pack(self):
        self.run_js("""
// The earned route -- boost lanes plus the plank bridge -- beats
// the whole pack, so overtaking is in the player's hands.
const smart = (st) => {
  const seg = race.segmentAt(st.position + 1600);
  let want = Math.sign(seg.curve) * Math.min(.55, Math.abs(seg.curve) * .13);
  race.TRACK.boostPads.forEach((pad, i) => {
    const z = pad.at * 200;
    if (z > st.position && z - st.position < 9000 && !st.boostsHit.includes(i))
      want = pad.lane;
  });
  const entry = race.TRACK.marks.shortcutEntry * 200;
  const exit = race.TRACK.marks.shortcutExit * 200;
  if (st.position > entry - 14000 && st.position < exit) {
    const a = race.segmentAt(st.position + 1800);
    want = a.shortcut ? a.shortcut.center : 0.62;
  }
  const d = want - st.playerX;
  return {left: d < -.04, right: d > .04,
    drift: Math.abs(seg.curve) > 3.4 && Math.abs(d) > .25 && st.surface !== 'shortcut'};
};
const s = drive(running(), 120, smart);
assert.equal(s.phase, 'finished');
assert.equal(s.shortcutUsed, true);
assert.equal(s.finishPosition, 1, 'bridge + boosts overtake everyone');
// Doing nothing still comes last: the ease-off never waits for you.
const idle = drive(running(), 180, () => ({}));
assert.equal(idle.finishPosition, 6);
assert.ok(idle.rivals.every(r => r.finishedMs !== null),
  'rivals finish their own race regardless');
""")

    def test_multiplayer_state_is_not_touched_by_local_ai(self):
        self.run_js("""
const s = race.createRace({multiplayer: true});
assert.equal(s.rank, null, 'server owns multiplayer rank');
assert.deepEqual(s.rivals, []);
const remote = [{name: '真人', position: 99999, x: 0, speed: 8000, color: '#fff'}];
const stepped = race.stepRace(
  {...s, phase: 'running', rivals: remote}, {}, 1 / 60);
assert.deepEqual(stepped.rivals, remote, 'remote snails are not simulated');
assert.equal(stepped.rank, null);
""")


if __name__ == "__main__":
    unittest.main()
