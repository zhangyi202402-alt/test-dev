import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class MultiplayerPageAndWorkerTests(unittest.TestCase):
    def test_room_interface_and_connection_prompts_exist(self):
        html = read("game", "index.html")
        client = read("game", "multiplayer.js")
        for text in (
            "单机正式赛道（完赛解锁第2关）", "创建房间", "加入房间", "输入 6 位房间码", "复制分享链接",
            'id="nickname"', 'id="player-list"', 'id="start-room"',
            'id="connection-banner"', 'src="multiplayer.js"',
        ):
            self.assertIn(text, html)
        for text in (
            "new WebSocket", "pagehide", "约 10 秒内可回到原局", "已重新连上",
            "中间进度不保留", "?room=", "targetPosition", "requestAnimationFrame",
        ):
            self.assertIn(text, client)
        # A refresh must not be able to recover a token or a mid-race place.
        self.assertNotIn("localStorage", client)
        self.assertNotIn("sessionStorage", client)

    def test_worker_uses_hibernating_durable_object_without_real_ids(self):
        worker = read("worker", "index.js")
        config = read("wrangler.jsonc")
        for text in (
            "ctx.acceptWebSocket", "webSocketMessage", "webSocketClose",
            "serializeAttachment", "ctx.getWebSockets", "getByName",
            "blockConcurrencyWhile", "ctx.storage.setAlarm", "async alarm",
        ):
            self.assertIn(text, worker)
        self.assertIn('"directory": "./game"', config)
        self.assertIn('"class_name": "RaceRoom"', config)
        self.assertIn('"type": "durable-object"', config)
        self.assertIn('"storage": "sqlite"', config)
        # Comments may name what is absent; real identifiers may not appear.
        # The #10 D1 binding carries only the all-zero placeholder id; the
        # real one is injected at deploy time (see test_leaderboard.py).
        for line in config.splitlines():
            if line.strip().startswith("//"):
                continue
            for out in ("account_id", "routes"):
                self.assertNotIn(out, line)
            if '"database_id"' in line:
                self.assertIn("00000000-0000-0000-0000-000000000000", line)


@unittest.skipUnless(shutil.which("node"), "node exercises the room rules")
class RoomLogicTests(unittest.TestCase):
    def run_js(self, body):
        room_uri = (ROOT / "worker" / "room.js").as_uri()
        race_path = json.dumps(str(ROOT / "game" / "race.js"))
        script = f"""
import assert from 'node:assert/strict';
import {{ createRequire }} from 'node:module';
import * as roomApi from {json.dumps(room_uri)};
const race = createRequire(import.meta.url)({race_path});
const {{
  COUNTDOWN_MS, RECONNECT_WINDOW_MS, createRoom, exitRoom, joinRoom,
  markDisconnected, normalizeRoomCode, recordProgress, resetToLobby,
  resumeRoom, roomCodeFromBytes, snapshot, startRace, tick,
}} = roomApi;
const T = 1_700_000_000_000;
function twoPlayers() {{
  const room = createRoom('ABC234', T);
  const host = joinRoom(room, {{nickname:'阿明', playerId:'host', resumeToken:'host-token'}}, T);
  const guest = joinRoom(room, {{nickname:'阿明', playerId:'guest', resumeToken:'guest-token'}}, T + 10);
  assert.equal(host.ok, true); assert.equal(guest.ok, true);
  return {{room, host:host.player, guest:guest.player}};
}}
function runningRoom() {{
  const made = twoPlayers();
  assert.equal(startRace(made.room, 'host', T + 100).ok, true);
  tick(made.room, T + 100 + COUNTDOWN_MS);
  return made;
}}
{body}
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True,
        )
        self.assertEqual(0, result.returncode, result.stderr)

    def test_create_join_duplicate_nickname_and_private_token(self):
        self.run_js("""
assert.equal(normalizeRoomCode(' abc-234 '), 'ABC234');
assert.equal(normalizeRoomCode('ABC10O'), null, 'ambiguous characters are not codes');
assert.match(roomCodeFromBytes([0,1,2,3,4,5]), /^[A-Z2-9]{6}$/);
const {room, host, guest} = twoPlayers();
assert.equal(room.hostId, 'host');
assert.equal(host.nickname, '阿明');
assert.equal(guest.nickname, '阿明-2', 'duplicate nicknames get a suffix');
assert.equal(host.position, guest.position, 'same starting line');
assert.notEqual(host.x, guest.x, 'different starting lanes');
assert.equal(joinRoom(room, {nickname:'  ', playerId:'x', resumeToken:'x'}, T).code, 'bad_nickname');
const view = snapshot(room, T + 20);
assert.equal(view.players.length, 2);
assert.ok(view.players.every(p => !('resumeToken' in p)), 'tokens never broadcast');
""")

    def test_only_host_starts_three_second_server_countdown(self):
        self.run_js("""
const {room} = twoPlayers();
assert.equal(startRace(room, 'guest', T + 100).code, 'not_host');
const started = startRace(room, 'host', T + 100);
assert.equal(started.ok, true);
assert.equal(started.startsAt, T + 100 + 3000);
assert.equal(room.phase, 'countdown');
assert.equal(joinRoom(room, {nickname:'迟到', playerId:'late', resumeToken:'late'}, T + 200).code,
  'race_in_progress');
assert.equal(recordProgress(room, 'host', {position:1700,x:0,speed:100}, T + 200).code, 'not_running');
tick(room, T + 3099); assert.equal(room.phase, 'countdown');
tick(room, T + 3100); assert.equal(room.phase, 'running');
assert.equal(joinRoom(room, {nickname:'迟到', playerId:'late', resumeToken:'late'}, T + 3200).code,
  'race_in_progress', 'no joining a race under way');
""")

    def test_progress_is_shared_but_physically_validated(self):
        self.run_js("""
const {room} = runningRoom();
const at = T + 4100;   // one second after the server start
assert.equal(recordProgress(room, 'host', {position:5000,x:-.2,speed:7000}, at).ok, true);
assert.equal(snapshot(room, at).players.find(p => p.id === 'host').position, 5000,
  'the other client sees accepted progress without refreshing');
assert.equal(recordProgress(room, 'host', {position:5100,x:0,speed:7000}, at + 10).code, 'rate_limited');
assert.equal(recordProgress(room, 'host', {position:4000,x:0,speed:7000}, at + 100).code, 'backwards');
assert.equal(recordProgress(room, 'host', {position:5200,x:99,speed:7000}, at + 100).code, 'out_of_range');
assert.equal(recordProgress(room, 'host', {position:5200,x:0,speed:99999}, at + 100).code, 'out_of_range');
assert.equal(recordProgress(room, 'host', {position:200000,x:0,speed:7000}, at + 100).code, 'too_fast',
  'a client cannot teleport to the finish');
assert.equal(recordProgress(room, 'someone-else', {position:5000,x:0,speed:1}, at + 100).code, 'not_in_race');
assert.equal(recordProgress(room, 'host', {position:NaN,x:0,speed:1}, at + 100).code, 'bad_progress');
assert.equal(room.players.find(p => p.id === 'host').position, 5000, 'refused updates change nothing');
""")

    def test_refresh_exits_and_next_race_starts_from_the_grid(self):
        self.run_js("""
const {room} = runningRoom();
recordProgress(room, 'guest', {position:5000,x:.2,speed:7000}, T + 4100);
exitRoom(room, 'guest', T + 4200);       // what pagehide sends on refresh
assert.equal(room.players.find(p => p.id === 'guest').status, 'left');
assert.equal(resumeRoom(room, {playerId:'guest', resumeToken:'guest-token'}, T + 4300).code,
  'already_left', 'no mid-race progress is restored');
assert.equal(joinRoom(room, {nickname:'阿明', playerId:'fresh', resumeToken:'fresh'}, T + 4300).code,
  'race_in_progress');
assert.equal(resetToLobby(room, 'guest', T + 4400).code, 'not_host');
assert.equal(resetToLobby(room, 'host', T + 4400).ok, true);
assert.equal(room.phase, 'lobby'); assert.equal(room.raceNumber, 2);
const rejoined = joinRoom(room, {nickname:'阿明', playerId:'fresh', resumeToken:'fresh'}, T + 4500);
assert.equal(rejoined.ok, true);
assert.equal(rejoined.player.position, roomApi.START_Z, 'next race, from the start');
""")

    def test_short_drop_resumes_long_drop_exits(self):
        self.run_js("""
let {room} = runningRoom();
recordProgress(room, 'guest', {position:5000,x:.2,speed:7000}, T + 4100);
markDisconnected(room, 'guest', T + 4200);
assert.equal(snapshot(room, T + 4300).players.find(p => p.id === 'guest').connected, false);
assert.equal(resumeRoom(room, {playerId:'guest', resumeToken:'wrong'}, T + 5000).code, 'bad_resume');
const back = resumeRoom(room, {playerId:'guest', resumeToken:'guest-token'}, T + 4200 + RECONNECT_WINDOW_MS);
assert.equal(back.ok, true, 'about ten seconds is still the same race');
assert.equal(back.player.position, 5000);

({room} = runningRoom());
markDisconnected(room, 'guest', T + 4200);
assert.equal(resumeRoom(room, {playerId:'guest', resumeToken:'guest-token'},
  T + 4201 + RECONNECT_WINDOW_MS).code, 'already_left');
assert.equal(room.players.find(p => p.id === 'guest').status, 'left');
""")

    def test_track_constants_and_local_multiplayer_physics_stay_in_step(self):
        self.run_js("""
assert.equal(roomApi.FINISH_Z, race.FINISH_Z);
assert.equal(roomApi.MAX_SPEED, race.BOOST_SPEED);
assert.equal(roomApi.START_Z, race.createRace().position);
let state = {...race.createRace({multiplayer:true}), phase:'running',
  rivals:[{id:'remote', name:'朋友', position:9000, x:.4, speed:7000, color:'#000', shell:'#111', grid:1}]};
const remote = state.rivals[0];
state = race.stepRace(state, {}, 1/60);
assert.equal(state.rivals[0], remote, 'local AI never moves a real person');
assert.equal(remote.position, 9000);
let finishing = {...race.createRace({multiplayer:true}), phase:'running',
  position:race.FINISH_Z - 10, speed:8000};
finishing = race.stepRace(finishing, {}, 1/60);
assert.equal(finishing.phase, 'finished');
assert.equal(finishing.finishPosition, null, 'formal placings are Issue #9');
assert.equal(race.createRace().rivals.length, 5, 'solo game is unchanged');
""")


if __name__ == "__main__":
    unittest.main()
