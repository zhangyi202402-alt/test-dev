import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class ResultsInterfaceTests(unittest.TestCase):
    def test_results_panel_and_waiting_notice_exist(self):
        html = read("game", "index.html")
        css = read("game", "styles.css")
        client = read("game", "multiplayer.js")
        for text in (
            'id="race-results"', 'id="results-list"', 'id="results-summary"',
            'id="results-status"', 'id="results-next"', 'id="results-leave"',
            'id="race-notice"', "本局名次", "回大厅开下一局",
        ):
            self.assertIn(text, html)
        for text in (
            "服务器结算", "正式名次以服务器结算为准", "等房主回大厅开下一局",
            "并列第", "未完赛", "已退出", "最多再等", 'padStart(3, "0")',
            "replaceChildren", "textContent", '"me"', "lastFinishSent",
        ):
            self.assertIn(text, client)
        # Nicknames are other people's text: results are built as DOM nodes
        # with textContent, never by interpolating them into markup.
        self.assertNotIn("innerHTML", client)
        for text in ("#race-results", "#results-list .me", "#race-notice",
                     "max-height", "overflow: auto"):
            self.assertIn(text, css)

    def test_multiplayer_finish_never_shows_the_solo_overlay(self):
        app = read("game", "app.js")
        # A same-race snail that is locally finished -- including a DNF the
        # server stopped at the deadline -- is owned by the server results
        # UI, not by the solo "you reached the finish" card.
        self.assertIn('state.phase === "finished" && state.multiplayer', app)
        self.assertIn("到达终点", app, "the solo finish card itself stays")

    def test_worker_broadcasts_full_snapshot_on_finish_and_alarm(self):
        worker = read("worker", "index.js")
        self.assertIn("finishedNow", worker)
        self.assertIn("settled", worker)
        self.assertIn("broadcastSnapshot", worker)
        self.assertIn("async alarm", worker)
        self.assertIn("tick(this.room", worker)

    def test_results_stay_server_frozen_and_out_of_browser_storage(self):
        code = "\n".join((
            read("game", "index.html"), read("game", "multiplayer.js"),
            read("worker", "room.js"), read("worker", "index.js"),
            read("wrangler.jsonc"),
        )).lower()
        # #10 saves the frozen results server-side (worker/leaderboard.js,
        # tested in test_leaderboard.py); the page, room rules and config
        # here still hold no browser storage and no SQL of their own.
        for out in ("localstorage", "sessionstorage",
                    "create table", "insert into"):
            self.assertNotIn(out, code)


@unittest.skipUnless(shutil.which("node"), "node exercises the room rules")
class RaceResultsLogicTests(unittest.TestCase):
    def run_js(self, body):
        room_uri = (ROOT / "worker" / "room.js").as_uri()
        script = f"""
import assert from 'node:assert/strict';
import * as roomApi from {json.dumps(room_uri)};
const {{
  COUNTDOWN_MS, FINISH_WAIT_MS, FINISH_Z, RECONNECT_WINDOW_MS, createRoom,
  exitRoom, joinRoom, markDisconnected, nextDeadline, recordProgress,
  resetToLobby, resumeRoom, snapshot, startRace, tick,
}} = roomApi;
const T = 1_700_000_000_000;
const S = T + 100 + COUNTDOWN_MS;   // server start instant in these tests
function runningRoom(ids = ['p1', 'p2', 'p3']) {{
  const room = createRoom('ABC234', T);
  ids.forEach((id, i) => assert.equal(joinRoom(room,
    {{nickname: '蜗牛' + id, playerId: id, resumeToken: id + '-token'}},
    T + i * 10).ok, true));
  assert.equal(startRace(room, ids[0], T + 100).ok, true);
  tick(room, S);
  assert.equal(room.phase, 'running');
  return room;
}}
function go(room, id, position, at) {{
  const result = recordProgress(room, id, {{position, x: 0, speed: 7000}}, at);
  assert.equal(result.ok, true, id + ' progress at ' + at + ': ' + JSON.stringify(result));
  return result;
}}
const finish = (room, id, at) => go(room, id, FINISH_Z + 500, at);
const byId = (room, id) => room.results.find(r => r.playerId === id);
const order = (room) => room.results.map(r => r.playerId);
{body}
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True,
        )
        self.assertEqual(0, result.returncode, result.stderr)

    def test_arrival_order_millisecond_times_and_early_end(self):
        self.run_js("""
const room = runningRoom();
assert.equal(FINISH_WAIT_MS, 60000);
const first = finish(room, 'p2', S + 20123);
assert.equal(first.finishedNow, true);
assert.equal(first.settled, false, 'others are still racing');
assert.equal(room.finishDeadlineAt, S + 20123 + 60000);
assert.equal(room.results, null, 'no formal placings before settlement');
assert.equal(nextDeadline(room), S + 20123 + 60001,
  'the alarm is armed just after the inclusive deadline');
finish(room, 'p1', S + 21456);
const last = finish(room, 'p3', S + 22000);
assert.equal(last.settled, true, 'everyone home ends the race at once');
assert.equal(room.phase, 'finished');
assert.equal(room.endedAt, S + 22000, 'not the 60 second deadline');
assert.deepEqual(order(room), ['p2', 'p1', 'p3']);
assert.deepEqual(room.results.map(r => r.rank), [1, 2, 3]);
assert.deepEqual(room.results.map(r => r.elapsedMs), [20123, 21456, 22000],
  'server receipt minus server start, to the millisecond');
assert.ok(room.results.every(r => r.outcome === 'finished' && r.progress === 1));
// Every device reads the same frozen snapshot, with no resume tokens.
const a = snapshot(room, S + 23000), b = snapshot(room, S + 24000);
assert.deepEqual(a.results, b.results);
assert.equal(a.phase, 'finished'); assert.equal(a.endedAt, S + 22000);
assert.ok(a.players.every(p => !('resumeToken' in p)));
assert.equal(nextDeadline(room), null, 'connected and settled: no alarm');
""")

    def test_same_millisecond_ties_use_competition_ranks(self):
        self.run_js("""
const room = runningRoom(['p1', 'p2', 'p3', 'p4', 'p5']);
go(room, 'p4', 100000, S + 10000);
go(room, 'p5', 100000, S + 10000);
finish(room, 'p1', S + 20000);
finish(room, 'p2', S + 20000);          // same server millisecond
finish(room, 'p3', S + 20001);          // one millisecond later
exitRoom(room, 'p4', S + 21000);
assert.equal(room.phase, 'running');
exitRoom(room, 'p5', S + 21500);        // last one out settles it
assert.equal(room.phase, 'finished');
assert.equal(room.endedAt, S + 21500);
assert.deepEqual(order(room), ['p1', 'p2', 'p3', 'p4', 'p5']);
assert.deepEqual(room.results.map(r => r.rank), [1, 1, 3, 4, 4],
  'competition ranks, and equal unfinished progress also ties');
assert.deepEqual(room.results.map(r => r.outcome),
  ['finished', 'finished', 'finished', 'left', 'left']);
assert.equal(byId(room, 'p4').elapsedMs, null);
assert.ok(byId(room, 'p4').progress > 0.4 && byId(room, 'p4').progress < 0.5);
""")

    def test_sixty_second_boundary_dnf_and_left_by_progress(self):
        self.run_js("""
// The deadline instant itself still counts; one millisecond later the
// race is settled as of the deadline.
let room = runningRoom(['p1', 'p2', 'p3', 'p4']);
go(room, 'p4', 180000, S + 15000);
exitRoom(room, 'p4', S + 15100);        // left, but further than p3 gets
go(room, 'p3', 150000, S + 15000);
finish(room, 'p1', S + 20000);
const deadline = S + 80000;
assert.equal(room.finishDeadlineAt, deadline);
finish(room, 'p2', deadline);           // exactly 60.000 s after p1
assert.equal(room.phase, 'running', 'p3 could still arrive this instant');
assert.equal(tick(room, deadline), false);
assert.equal(tick(room, deadline + 1), true, 'the alarm settles it');
assert.equal(room.phase, 'finished');
assert.equal(room.endedAt, deadline);
assert.deepEqual(order(room), ['p1', 'p2', 'p4', 'p3'],
  'unfinished snails sit behind finishers, furthest first');
assert.equal(byId(room, 'p2').outcome, 'finished');
assert.equal(byId(room, 'p2').elapsedMs, 80000);
assert.equal(byId(room, 'p4').outcome, 'left');
assert.equal(byId(room, 'p3').outcome, 'dnf');
assert.equal(byId(room, 'p3').position, 150000);

room = runningRoom(['p1', 'p2']);
go(room, 'p2', 200000, S + 15000);
finish(room, 'p1', S + 20000);
const late = recordProgress(room, 'p2',
  {position: FINISH_Z + 500, x: 0, speed: 7000}, S + 80001);
assert.equal(late.code, 'not_running', 'a millisecond too late is a DNF');
assert.equal(room.phase, 'finished');
assert.equal(byId(room, 'p2').outcome, 'dnf');
assert.equal(byId(room, 'p2').position, 200000, 'late progress is not kept');
""")

    def test_all_left_and_finished_then_left_keep_their_result(self):
        self.run_js("""
let room = runningRoom(['p1', 'p2']);
go(room, 'p1', 50000, S + 8000);
go(room, 'p2', 90000, S + 8000);
exitRoom(room, 'p1', S + 8100);
assert.equal(room.phase, 'running', 'p2 might still finish alone');
exitRoom(room, 'p2', S + 8200);
assert.equal(room.phase, 'finished', 'nobody finished, everybody left');
assert.equal(room.finishDeadlineAt, null);
assert.equal(room.endedAt, S + 8200);
assert.deepEqual(order(room), ['p2', 'p1']);
assert.ok(room.results.every(r => r.outcome === 'left'));

room = runningRoom(['p1', 'p2']);
finish(room, 'p1', S + 20000);
exitRoom(room, 'p1', S + 20500);        // refresh after crossing
assert.equal(room.players[0].status, 'left');
finish(room, 'p2', S + 23000);
assert.equal(room.phase, 'finished');
assert.deepEqual(order(room), ['p1', 'p2']);
assert.equal(byId(room, 'p1').outcome, 'finished',
  'leaving after the line never takes the result away');
assert.equal(byId(room, 'p1').elapsedMs, 20000);
const frozen = JSON.stringify(room.results);
exitRoom(room, 'p2', S + 24000);        // and leaving after settlement
assert.equal(JSON.stringify(room.results), frozen);
""")

    def test_disconnects_long_ends_it_short_resumes_to_results(self):
        self.run_js("""
let room = runningRoom(['p1', 'p2']);
go(room, 'p2', 120000, S + 10000);
finish(room, 'p1', S + 20000);
markDisconnected(room, 'p2', S + 21000);
tick(room, S + 21000 + RECONNECT_WINDOW_MS);
assert.equal(room.phase, 'running', 'the whole window is still theirs');
assert.equal(tick(room, S + 21001 + RECONNECT_WINDOW_MS), true);
assert.equal(room.phase, 'finished', 'a long drop is an exit and can end it');
assert.equal(room.endedAt, S + 21000 + RECONNECT_WINDOW_MS);
assert.equal(byId(room, 'p2').outcome, 'left');

// Settled at the deadline while briefly away: back inside the window,
// the same frozen results are waiting.
room = runningRoom(['p1', 'p2']);
go(room, 'p2', 120000, S + 10000);
finish(room, 'p1', S + 20000);
markDisconnected(room, 'p2', S + 79000);
tick(room, S + 80001);
assert.equal(room.phase, 'finished');
assert.equal(byId(room, 'p2').outcome, 'dnf');
const back = resumeRoom(room, {playerId: 'p2', resumeToken: 'p2-token'}, S + 85000);
assert.equal(back.ok, true, 'a short drop can return to see the results');
assert.deepEqual(snapshot(room, S + 85000).results.map(r => r.playerId), ['p1', 'p2']);

// A late alarm must not rewrite history: at the deadline this snail was
// still inside its reconnect window, so it is a DNF, not an exit.
room = runningRoom(['p1', 'p2']);
go(room, 'p2', 120000, S + 10000);
finish(room, 'p1', S + 20000);
markDisconnected(room, 'p2', S + 75000);
tick(room, S + 95000);                  // alarm delivered 15 s late
assert.equal(room.endedAt, S + 80000);
assert.equal(byId(room, 'p2').outcome, 'dnf');
""")

    def test_frozen_results_no_late_join_and_clean_next_race(self):
        self.run_js("""
const room = runningRoom(['p1', 'p2', 'p3']);
go(room, 'p3', 80000, S + 9000);
finish(room, 'p1', S + 20000);
const again = recordProgress(room, 'p1',
  {position: FINISH_Z + 9000, x: 0, speed: 7000}, S + 21000);
assert.equal(again.unchanged, true, 'a crossed snail cannot move its time');
assert.equal(room.players[0].finishedAt, S + 20000);
finish(room, 'p2', S + 22000);
exitRoom(room, 'p3', S + 22500);
assert.equal(room.phase, 'finished');
const frozen = JSON.stringify(room.results);
assert.equal(recordProgress(room, 'p2',
  {position: FINISH_Z + 9000, x: 0, speed: 1}, S + 30000).code, 'not_running');
assert.equal(joinRoom(room, {nickname: '迟到', playerId: 'late', resumeToken: 'x'},
  S + 30000).code, 'race_in_progress', 'nobody joins a settled race');
tick(room, S + 200000);
assert.equal(JSON.stringify(room.results), frozen, 'settlement is frozen');

assert.equal(resetToLobby(room, 'p2', S + 201000).code, 'not_host');
assert.equal(resetToLobby(room, 'p1', S + 201000).ok, true);
assert.equal(room.phase, 'lobby'); assert.equal(room.raceNumber, 2);
assert.equal(room.results, null); assert.equal(room.endedAt, null);
assert.equal(room.finishDeadlineAt, null); assert.equal(room.startsAt, null);
assert.deepEqual(room.players.map(p => p.id), ['p1', 'p2'],
  'the snail that left can join the next race afresh');
assert.ok(room.players.every(p => p.finishedAt === null && p.position === roomApi.START_Z));
assert.equal(joinRoom(room, {nickname: '迟到', playerId: 'late', resumeToken: 'x'},
  S + 202000).ok, true);
assert.equal(startRace(room, 'p1', S + 203000).ok, true);
tick(room, S + 203000 + COUNTDOWN_MS);
finish(room, 'late', S + 230000);
exitRoom(room, 'p1', S + 230100);
exitRoom(room, 'p2', S + 230200);
assert.deepEqual(order(room), ['late', 'p1', 'p2'], 'only the new race counts');
assert.equal(byId(room, 'late').elapsedMs, S + 230000 - (S + 203000 + COUNTDOWN_MS));
""")

    def test_rooms_stored_before_results_existed_still_work(self):
        self.run_js("""
let room = runningRoom(['p1', 'p2']);
finish(room, 'p1', S + 20000);
delete room.results; delete room.endedAt; delete room.finishDeadlineAt;
const view = snapshot(room, S + 21000);
assert.equal(view.finishDeadlineAt, S + 80000,
  'the deadline is rebuilt from the recorded first crossing');
assert.equal(view.results, null); assert.equal(view.endedAt, null);
tick(room, S + 80001);
assert.equal(room.phase, 'finished');
assert.equal(byId(room, 'p2').outcome, 'dnf');

room = runningRoom(['p1', 'p2']);
finish(room, 'p1', S + 20000);
room.players[1].status = 'left'; room.players[1].leftAt = S + 21000;
delete room.results; delete room.endedAt; delete room.finishDeadlineAt;
tick(room, S + 50000);
assert.equal(room.phase, 'finished', 'an old all-done race settles on sight');
assert.equal(room.endedAt, S + 21000);

room = createRoom('ABC234', T);
delete room.results; delete room.endedAt; delete room.finishDeadlineAt;
assert.deepEqual(
  (({results, endedAt, finishDeadlineAt}) => ({results, endedAt, finishDeadlineAt}))(
    snapshot(room, T)),
  {results: null, endedAt: null, finishDeadlineAt: null});
""")

    def test_solo_and_same_race_entry_rules_are_untouched(self):
        self.run_js("""
const room = runningRoom(['p1', 'p2']);
assert.equal(joinRoom(room, {nickname: '中途', playerId: 'mid', resumeToken: 'x'},
  S + 1000).code, 'race_in_progress');
assert.equal(recordProgress(room, 'p1',
  {position: FINISH_Z, x: 0, speed: 7000}, S + 1000).code, 'too_fast',
  'settlement does not weaken the progress checks');
assert.equal(room.results, null);
assert.equal(room.finishDeadlineAt, null);
""")


if __name__ == "__main__":
    unittest.main()
