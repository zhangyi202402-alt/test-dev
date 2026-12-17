"""Issue #26: falling returns the snail to the last safe point.

Covers the shared physics (game/race.js), the room server's one
legitimate backwards move (worker/room.js) and the client reporting
that connects them, so a respawn neither clears progress nor freezes
server-side progress until the snail catches up with itself.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class FallRespawnPageTests(unittest.TestCase):
    def test_feedback_and_reporting_exist(self):
        app = read("game", "app.js")
        client = read("game", "multiplayer.js")
        for text in ("掉下去了！已回到安全点", "危险边缘", "respawnNoticeSeconds"):
            self.assertIn(text, app)
        for text in ("respawn: true", "falls: state.falls", "SAFE_POINTS"):
            self.assertIn(text, client)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class FallRespawnLogicTests(unittest.TestCase):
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

    def test_safe_points_before_danger_and_signed(self):
        self.run_js("""
assert.deepEqual(race.DANGER_ZONES.map(z => z.id),
  ['narrow-1', 'narrow-2', 'bridge', 'cliff-1', 'narrow-3', 'cliff-2']);
for (const zone of race.DANGER_ZONES) {
  // narrow-3 (#27) reuses the cliff-1 entry safe point just before it.
  const before = race.SAFE_POINTS.filter(s => s.segment < zone.startSeg
    && (s.zoneId === zone.id || zone.startSeg - s.segment <= 20));
  assert.ok(before.length, zone.id + ' has a safe point before it');
}
// Plank safe points keep a bridge fall to a short rewind.
const plank = race.SAFE_POINTS.filter(s => s.x > 1.2);
assert.ok(plank.length >= 3);
const signs = race.SEGMENTS.flatMap(s => s.sprites.map(sp => sp.text || ''));
assert.ok(signs.includes('安全点') && signs.includes('悬崖弯道')
  && signs.includes('桥边会掉落') && signs.includes('窄路悬崖'),
  'safe points and drops are signed');
""")

    def test_bridge_fall_returns_to_last_safe_point_clock_running(self):
        self.run_js("""
// Drive the planks, pass a plank safe point, then steer off the
// outer edge: back to that safe point, clock and rivals untouched.
let s = running({position:96000, playerX:1.82, speed:8000,
  elapsedMs:20000, safePointId:'bridge-470', boostsHit:[0, 1]});
const rivalsBefore = s.rivals.map(r => r.position);
for (let i=0;i<240 && !s.falls;i++) s = race.stepRace(s, {right:true}, 1/120);
assert.equal(s.falls, 1);
assert.equal(s.position, race.safePointById('bridge-495').position);
assert.ok(Math.abs(s.playerX - 1.82) < 0.01);
assert.equal(s.speed, race.RESPAWN_SPEED);
assert.ok(s.elapsedMs > 20000, 'the clock never rewinds');
assert.deepEqual(s.boostsHit, [0, 1], 'earned boosts are kept');
assert.ok(s.respawnNoticeSeconds > 0, 'the fall is announced');
assert.equal(s.guardZoneId, 'bridge');
s.rivals.forEach((r, i) => assert.ok(r.position >= rivalsBefore[i],
  'AI rivals are never respawned by the local fall'));
""")

    def test_no_safe_point_returns_to_start_and_never_sticks(self):
        self.run_js("""
// Dropped on a cliff bend before any safe point was passed (fresh
// state teleported there): back to this track's start, still running.
let s = race.stepRace(running({position:130000, playerX:2.2, speed:8000,
  elapsedMs:30000}), {}, 1/120);
assert.equal(s.falls, 1);
assert.equal(s.position, race.START_Z);
assert.equal(s.playerX, 0);
assert.ok(s.elapsedMs > 30000);
assert.equal(s.phase, 'running');
// And from there the race can still be finished.
s = drive({...s, guardZoneId:null}, 180,
  (st) => { const a = race.segmentAt(st.position + 1800);
    const want = Math.sign(a.curve) * Math.min(.6, Math.abs(a.curve) * .14);
    const d = want - st.playerX;
    return {left:d<-.05, right:d>.05}; });
assert.equal(s.phase, 'finished');
""")

    def test_guardrail_prevents_chain_falls_and_caps_speed(self):
        self.run_js("""
// After a bridge respawn, holding the steering into the drop cannot
// fall again inside the zone, and protection does not make it fast.
let s = running({position:100000, playerX:1.82, speed:8000,
  safePointId:'bridge-495'});
for (let i=0;i<240 && !s.falls;i++) s = race.stepRace(s, {right:true}, 1/120);
assert.equal(s.falls, 1);
let maxSpeed = 0;
for (let i=0;i<120*4;i++) {
  s = race.stepRace(s, {right:true}, 1/120);
  if (s.guardZoneId) maxSpeed = Math.max(maxSpeed, s.speed);
}
assert.equal(s.falls, 1, 'no chain fall in the same zone');
assert.ok(maxSpeed <= race.GUARD_SPEED + 1, 'guardrail caps speed');
assert.ok(s.position > 104000, 'and the snail keeps making progress');
""")

    def test_grass_and_inner_edges_are_not_falls(self):
        self.run_js("""
// Ordinary grass, the inside of a cliff bend and the inner edge of
// the bridge are slow, not drops.
assert.equal(drive(running({position:20000, playerX:2.2, speed:8000}), 1).falls, 0);
// cliff-2 (unchanged back): inside is grass, outside is a drop.
// (130000 is narrow-3 since #27, where both edges drop -- see
// test_rollercoaster_track.py.)
assert.equal(race.dangerZoneAt(184000, 2.2), null, 'cliff inside is grass');
assert.ok(race.dangerZoneAt(184000, -2.2), 'cliff outside is a drop');
assert.equal(race.dangerZoneAt(100000, 1.1), null, 'bridge inner edge is the road');
assert.ok(race.dangerZoneAt(100000, 2.6), 'bridge outer edge is a drop');
// A road driver never earns a plank safe point.
let road = drive(running({position:86000, playerX:0.2, speed:8000}), 3,
  (st) => ({left:st.playerX > 0.2, right:st.playerX < 0.2}));
assert.ok(race.safePointById(road.safePointId).x <= 1.2);
""")

    def test_multiplayer_local_fall_leaves_remotes_alone(self):
        self.run_js("""
const remote = {id:'friend', name:'朋友', position:101000, x:1.82, speed:8000};
let s = {...race.createRace({multiplayer:true}), phase:'running',
  position:100000, playerX:1.82, speed:8000, safePointId:'bridge-495',
  rivals:[remote]};
for (let i=0;i<240 && !s.falls;i++) s = race.stepRace(s, {right:true}, 1/120);
assert.equal(s.falls, 1);
assert.deepEqual(s.rivals, [remote], 'remote snails are not moved locally');
""")


@unittest.skipUnless(shutil.which("node"), "node exercises the room rules")
class RespawnServerTests(unittest.TestCase):
    def run_js(self, body):
        room_uri = (ROOT / "worker" / "room.js").as_uri()
        race_path = json.dumps(str(ROOT / "game" / "race.js"))
        script = f"""
import assert from 'node:assert/strict';
import {{ createRequire }} from 'node:module';
import * as roomApi from {json.dumps(room_uri)};
const race = createRequire(import.meta.url)({race_path});
const {{ createRoom, joinRoom, recordProgress, snapshot, startRace }} = roomApi;
const T = 1_700_000_000_000;
function racing() {{
  const room = createRoom('ABC234', T);
  const host = joinRoom(room, {{nickname:'阿明', playerId:'host', resumeToken:'t'}}, T);
  startRace(room, 'host', T);
  return {{room, host:host.player, S:T + 3000}};
}}
{body}
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_server_mirrors_safe_points(self):
        self.run_js("""
assert.deepEqual(
  roomApi.RESPAWN_POINTS.map(p => [p.position, Math.round(p.x * 100)]),
  race.SAFE_POINTS.map(p => [p.position, Math.round(p.x * 100)]));
""")

    def test_respawn_accepted_then_progress_continues(self):
        self.run_js("""
const {room, host, S} = racing();
// Drive onto the bridge, fall, report the respawn, keep driving:
// server progress follows the snail back and forwards again, with
// no frozen stretch and no exit.
assert.equal(recordProgress(room, 'host',
  {position:100000, x:1.82, speed:8000}, S + 12000).ok, true);
const back = recordProgress(room, 'host',
  {position:99250, x:1.82, speed:2700, respawn:true, falls:1}, S + 12100);
assert.equal(back.ok, true);
assert.equal(back.respawned, true);
assert.equal(host.position, 99250);
assert.equal(host.falls, 1);
assert.equal(host.status, 'active');
assert.equal(recordProgress(room, 'host',
  {position:101000, x:1.82, speed:6000}, S + 12500).ok, true);
assert.equal(host.position, 101000);
assert.equal(snapshot(room, S + 12600).players[0].falls, 1);
""")

    def test_unmarked_or_forged_backwards_still_refused(self):
        self.run_js("""
const {room, host, S} = racing();
assert.equal(recordProgress(room, 'host',
  {position:100000, x:1.82, speed:8000}, S + 12000).ok, true);
// Plain backwards, wrong fall count, not on a safe point, and
// respawn speed too high are all refused; position never moves.
for (const [at, update] of [
  [12100, {position:99000, x:1.82, speed:2700}],
  [12200, {position:99000, x:1.82, speed:2700, respawn:true, falls:2}],
  [12300, {position:90000, x:0, speed:2700, respawn:true, falls:1}],
  [12400, {position:99000, x:1.82, speed:8000, respawn:true, falls:1}],
]) {
  const result = recordProgress(room, 'host', update, S + at);
  assert.equal(result.ok, false, JSON.stringify(update));
  assert.equal(result.code, 'backwards');
  assert.equal(host.position, 100000);
  assert.equal(host.falls, 0);
}
""")


if __name__ == "__main__":
    unittest.main()
