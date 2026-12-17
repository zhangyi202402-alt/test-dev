"""Issue #27: rollercoaster front of the track, unchanged back.

The game has one true-3D track in five zones, not separate levels, so
"the first levels" are the mountain/city/coast zones (segments
0-683).  Those get repeated steep climbs/dives and narrow cliff
stretches; the desert and tunnel/finish zones (684+) must keep their
exact curve/height profile, and the total length, finish and
boost/shortcut positions must not move, so the room server's
progress validation and the leaderboard keep working untouched.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class RollercoasterPageTests(unittest.TestCase):
    def test_renderer_draws_narrow_cliff_and_grade_pitch(self):
        renderer = read("game", "renderer3d.js")
        for text in (
            "roadTransform",        # road ribbon shrinks to physics width
            "terrainTransform",     # terrain drops into a cliff face
            "narrow-sign",          # warning boards before the taper
            "gradePitch",           # snail pitches with the grade
            "seg.roadHalfWidth + 0.14",  # edge posts, no guardrail bar
        ):
            self.assertIn(text, renderer)
        # Near-edge warning now comes from the shared danger signal
        # (#29), whose narrow-zone threshold lives in danger.js.
        app = read("game", "app.js")
        self.assertIn("dangerVisual.fall >= 0.15", app)
        danger = read("game", "danger.js")
        self.assertIn('zone.kind === "narrow"', danger)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class RollercoasterLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const track3d = require({json.dumps(str(ROOT / 'game' / 'track3d.js'))});
const assert = require('node:assert/strict');
const running = (patch={{}}) => ({{...race.createRace(), phase:'running', ...patch}});
const drive = (s, seconds, input={{}}) => {{
  for (let i=0;i<seconds*120 && s.phase==='running';i++)
    s = race.stepRace(s, typeof input==='function' ? input(s) : input, 1/120);
  return s;
}};
const line = (st) => {{
  const a = race.segmentAt(st.position + 1800);
  const want = Math.sign(a.curve) * Math.min(.45, Math.abs(a.curve) * .12);
  const d = want - st.playerX;
  return {{left:d<-.04, right:d>.04,
    drift:Math.abs(a.curve)>3.4 && Math.abs(d)>.1}};
}};
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_back_of_track_and_key_positions_unchanged(self):
        self.run_js("""
assert.equal(race.FRONT_END_SEGMENT, 684);
assert.equal(race.SEGMENTS.length, 1155);
assert.equal(race.TRACK_LENGTH, 231000);
assert.equal(race.FINISH_Z, 215400);
assert.equal(race.TRACK.finishIndex, 1077);
assert.deepEqual(race.TRACK.boostPads.map(p => p.at), [70, 340, 688, 973]);
assert.equal(race.TRACK.marks.shortcutEntry, 444);
assert.equal(race.TRACK.marks.shortcutExit, 566);
// Hash of every back segment's curve/y1/y2 as built before #27:
// desert + tunnel/finish geometry is byte-for-byte the old profile.
let h = 0;
const back = race.SEGMENTS.slice(684)
  .map(x => [x.curve.toFixed(6), x.y1.toFixed(4), x.y2.toFixed(4)].join(','))
  .join(';');
for (let i = 0; i < back.length; i++) h = (h * 31 + back.charCodeAt(i)) >>> 0;
assert.equal(h, 2894182770, 'back geometry unchanged');
// No narrow road and no grade effect back there either.
assert.ok(race.SEGMENTS.slice(684).every(s => s.roadHalfWidth === 1
  && s.narrowAmount === 0 && race.gradeTopDelta(s) === 0));
""")

    def test_front_is_a_rollercoaster(self):
        self.run_js("""
const front = race.SEGMENTS.slice(0, 684);
const ys = front.map(s => s.y1);
assert.ok(Math.max(...ys) - Math.min(...ys) > 4200, 'big elevation swings');
// Four peaks with valleys between them (segment: height).
const at = (i) => race.SEGMENTS[i].y1;
for (const [peak, valley] of [[144, 174], [264, 334], [408, 444], [566, 596]])
  assert.ok(at(peak) - at(valley) > 1800,
    `dive after segment ${peak}: ${Math.round(at(peak) - at(valley))}`);
const steepDives = front.filter(s => s.y2 - s.y1 < -75).length;
const steepClimbs = front.filter(s => s.y2 - s.y1 > 75).length;
assert.ok(steepDives >= 60, 'long steep dives: ' + steepDives);
assert.ok(steepClimbs >= 30, 'steep climbs: ' + steepClimbs);
assert.ok(Math.min(...front.map(s => s.y2 - s.y1)) < -115, 'a real plunge');
// The grade is physics, not background: a dive shoves the snail
// past top speed, a steep climb drags it below.
const peakSpeed = (seg, seconds) => {
  let s = running({position: seg * 200, speed: race.MAX_SPEED});
  let peak = 0, trough = Infinity;
  for (let i = 0; i < seconds * 120; i++) {
    s = race.stepRace(s, line(s), 1/120);
    peak = Math.max(peak, s.speed); trough = Math.min(trough, s.speed);
  }
  return {peak, trough};
};
assert.ok(peakSpeed(150, 0.8).peak > race.MAX_SPEED + 500, 'dive accelerates');
assert.ok(peakSpeed(92, 0.8).trough < race.MAX_SPEED - 200, 'climb drags');
""")

    def test_narrow_cliff_stretches(self):
        self.run_js("""
assert.deepEqual(race.NARROW_ZONES.map(z => [z.id, z.startSeg, z.fallEndSeg]),
  [['narrow-1', 205, 238], ['narrow-2', 285, 320], ['narrow-3', 630, 660]]);
for (const zone of race.NARROW_ZONES) {
  assert.ok(zone.fallEndSeg < 684, 'narrow stretches are front-only');
  const core = race.SEGMENTS[Math.floor((zone.startSeg + zone.fallEndSeg) / 2)];
  assert.equal(core.roadHalfWidth, 0.6);
  assert.equal(core.narrowAmount, 1);
  // Tapered approach and exit, full width well before the zone.
  assert.equal(race.SEGMENTS[zone.startSeg - 12].roadHalfWidth, 1);
  const taper = race.SEGMENTS[zone.startSeg - 5].roadHalfWidth;
  assert.ok(taper > 0.6 && taper < 1, 'road visibly narrows: ' + taper);
  // Surface and danger agree with the drawn edge, on both sides.
  const z = core.index * 200;
  assert.equal(race.surfaceAt(z, 0.55), 'road');
  assert.equal(race.surfaceAt(z, 0.75), 'grass', 'the lip is slow');
  assert.equal(race.dangerZoneAt(z, 0.75), null, 'lip is not yet a drop');
  assert.equal(race.dangerZoneAt(z, 0.85).id, zone.id, 'past the lip drops');
  assert.equal(race.dangerZoneAt(z, -0.85).id, zone.id, 'both edges drop');
  // A safe point sits before each stretch (narrow-3 reuses cliff-1's).
  assert.ok(race.SAFE_POINTS.some(s => s.segment < zone.startSeg
    && zone.startSeg - s.segment <= 20), zone.id + ' safe point before it');
}
// Signs warn before each taper; scenery keeps off the cliff face.
const signs = race.SEGMENTS.flatMap(s => s.sprites.map(sp => sp.text || ''));
assert.ok(signs.filter(t => t === '窄路悬崖').length >= 3);
assert.ok(signs.includes('陡坡俯冲') && signs.includes('过山车路段'));
const plan = track3d.createSceneryPlan(race);
assert.ok(plan.every(item => race.SEGMENTS[item.segment].narrowAmount <= 0.5),
  'no scenery floating on the cliff');
const markers = track3d.createSceneryMarkers(race);
assert.equal(markers.narrowSigns.length, 3);
""")

    def test_narrow_fall_respawns_and_guard_prevents_chain(self):
        self.run_js("""
// Pass narrow-2's safe point, then steer off the narrow road:
// back to that safe point, clock running, guard clamps the line.
let s = running({position: 53000, speed: 8000, elapsedMs: 15000});
s = drive(s, 0.8, line);
assert.equal(s.safePointId, 'narrow-2-entry');
for (let i = 0; i < 360 && !s.falls; i++)
  s = race.stepRace(s, {right: true}, 1/120);
assert.equal(s.falls, 1);
assert.equal(s.position, race.safePointById('narrow-2-entry').position);
assert.equal(s.playerX, 0);
assert.ok(s.elapsedMs > 15000, 'clock never rewinds');
assert.equal(s.guardZoneId, 'narrow-2');
assert.ok(s.guardMaxX <= 0.48 && s.guardMinX >= -0.48, 'guard fits the narrow road');
// Holding the steering out cannot chain-fall inside the zone.
s = drive(s, 6, {right: true});
assert.equal(s.falls, 1, 'no chain fall');
assert.ok(s.position > 320 * 200, 'and it gets through the stretch');
""")

    def test_normal_line_passes_and_no_input_is_punished(self):
        self.run_js("""
// A normal steered line clears every narrow stretch and finishes
// with no falls; boost pads and the shortcut positions are intact.
for (const zone of race.NARROW_ZONES) {
  const t = drive(running({position: (zone.startSeg - 30) * 200, speed: 8000}),
    10, line);
  assert.equal(t.falls, 0, zone.id + ' passable on a normal line');
  assert.ok(t.position > zone.fallEndSeg * 200, zone.id + ' cleared');
}
const done = drive(running(), 180, line);
assert.equal(done.phase, 'finished');
assert.equal(done.falls, 0);
assert.ok(done.elapsedMs > 15000 && done.elapsedMs < 60000);
// Doing nothing falls off the narrow cliff stretches and comes last.
const idle = drive(running(), 240, {});
assert.equal(idle.phase, 'finished');
assert.ok(idle.falls >= 1, 'unattended snail drops: ' + idle.falls);
assert.equal(idle.finishPosition, 6, 'doing nothing comes last');
""")


@unittest.skipUnless(shutil.which("node"), "node exercises the room rules")
class RollercoasterServerTests(unittest.TestCase):
    def test_server_accepts_narrow_respawn(self):
        room_uri = (ROOT / "worker" / "room.js").as_uri()
        race_path = json.dumps(str(ROOT / "game" / "race.js"))
        script = f"""
import assert from 'node:assert/strict';
import {{ createRequire }} from 'node:module';
import * as roomApi from {json.dumps(room_uri)};
const race = createRequire(import.meta.url)({race_path});
const {{ createRoom, joinRoom, recordProgress, startRace }} = roomApi;
const T = 1_700_000_000_000;
const room = createRoom('ABC234', T);
const host = joinRoom(room, {{nickname:'阿明', playerId:'host', resumeToken:'t'}}, T);
startRace(room, 'host', T);
const S = T + 3000;
// Server mirror includes the two new narrow safe points, in order.
assert.deepEqual(
  roomApi.RESPAWN_POINTS.map(p => [p.position, Math.round(p.x * 100)]),
  race.SAFE_POINTS.map(p => [p.position, Math.round(p.x * 100)]));
assert.equal(roomApi.FINISH_Z, race.FINISH_Z);
// Drive into narrow-2, fall back to its safe point, keep going:
// the one legitimate backwards move, no frozen progress.
assert.equal(recordProgress(room, 'host',
  {{position:59000, x:0.4, speed:8000}}, S + 9000).ok, true);
const back = recordProgress(room, 'host',
  {{position:55250, x:0, speed:2000, respawn:true, falls:1}}, S + 9100);
assert.equal(back.ok, true);
assert.equal(back.respawned, true);
assert.equal(recordProgress(room, 'host',
  {{position:58000, x:0.2, speed:6000}}, S + 9500).ok, true);
assert.equal(host.player.position, 58000);
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)


if __name__ == "__main__":
    unittest.main()
