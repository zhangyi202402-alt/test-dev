import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class EntryGuidanceTests(unittest.TestCase):
    def test_a_new_friend_can_see_what_happens_next(self):
        html = read("game", "index.html")
        client = read("game", "multiplayer.js")
        css = read("game", "styles.css")
        # Entry: share the link, the host starts, placings, then the next
        # race -- one short line, not an instruction page.
        for text in (
            "建房后复制分享链接发给朋友", "人到齐由房主开始",
            "有链接或房间码的直接加入", "跑完看本局名次",
            "再回大厅开下一局", 'class="room-guide"',
        ):
            self.assertIn(text, html)
        # The lobby keeps the controls the entry overlay no longer shows.
        lobby = html.split('id="room-lobby"', 1)[1]
        for text in ("蜗牛自动前进", "← / → 或 A / D 转向", "空格漂移/刹车",
                     "手机按屏幕左/右转向", "单独的漂移按钮"):
            self.assertIn(text, lobby)
        # Arriving by share link names the one button to press and quiets
        # creating a different room, without removing it.
        self.assertIn("朋友已经建好房间：填个昵称，点「加入房间」就行。", client)
        self.assertIn('panel.classList.add("invited")', client)
        self.assertIn("#multiplayer-panel.invited #create-room", css)
        self.assertIn('id="create-room"', html)

    def test_no_unconfirmed_gameplay_crept_into_the_guidance(self):
        text = read("game", "index.html") + read("game", "multiplayer.js")
        for unconfirmed in ("虚拟摇杆", "倾斜转向", "攻击道具", "氮气"):
            self.assertNotIn(unconfirmed, text)


class AcceptanceDocumentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = read("docs", "turbo-racing-league-release-acceptance.md")
        cls.script = read("scripts", "acceptance_check.mjs")

    def test_evidence_boundaries_and_unfilled_real_device_table(self):
        for text in (
            "自动化单元测试", "本地 Worker", "公网验收脚本", "真机手动验收",
            "模拟不是真机", "真机手动验收尚未做", "Issue #9",
            "仍 open", "未填写，待真机", "不用口头教学",
            "电脑 + 真手机", "完整一局", "共同排行榜", "重新开始",
            "中途刷新", "短断网", "长断线", "保存失败（只在本地）",
            "本地故障注入", "重试保存", "超出第一版的问题，另行记录",
            "--skip-leaderboard", "不是完整验收", "前 20",
        ):
            self.assertIn(text, self.doc)
        # Every manual row stays unfilled until a real phone fills it.
        rows = [line for line in self.doc.splitlines()
                if line.startswith("| ") and "待真机 |" in line]
        self.assertGreaterEqual(len(rows), 10)

    def test_no_real_url_identifier_or_credential(self):
        for name, text in (("doc", self.doc), ("script", self.script),
                           ("readme", read("README.md"))):
            self.assertNotIn("workers.dev", text, name)
            self.assertNotRegex(text, r"[\w.+-]+@[\w-]+\.[\w.]+", name)
            self.assertNotRegex(text, r"\b[0-9a-f]{32}\b", name)
            # The only address anywhere here is the local default.
            for url in re.findall(r"https?://[^\s`\"')]+", text):
                self.assertTrue(url.startswith("http://127.0.0.1:"),
                                f"{name}: {url}")
        self.assertIn("部署后的分享链接", self.doc)
        self.assertIn("docs/turbo-racing-league-release-acceptance.md",
                      read("README.md"))

    def test_script_has_no_back_door_and_never_prints_the_token(self):
        # Real physics in real time, reports slower than the server's rate
        # limit, and the resume token dropped on arrival.
        self.assertIn("../game/race.js", self.script)
        self.assertIn("race.stepRace", self.script)
        self.assertIn("REPORT_INTERVAL_MS = 200", self.script)
        self.assertIn("delete body.you.resumeToken", self.script)
        self.assertNotRegex(self.script, r"(log|console\.\w+)\([^)]*resumeToken")
        for stage in ("static", "create-room", "join", "race", "results",
                      "leaderboard", "restart"):
            self.assertIn(f'"{stage}"', self.script)
        self.assertIn("/api/leaderboard", self.script)
        self.assertIn("?room=", self.script)


@unittest.skipUnless(shutil.which("node"), "node exercises the script")
class AcceptanceScriptTests(unittest.TestCase):
    def run_js(self, body):
        uri = (ROOT / "scripts" / "acceptance_check.mjs").as_uri()
        script = f"""
import assert from 'node:assert/strict';
import {{ parseArgs, leaderboardEntries, missingScores, STAGES,
          DEFAULT_BASE_URL, AcceptanceError,
          assertStaticHeaders }} from {json.dumps(uri)};
{body}
"""
        result = subprocess.run(
            ["node", "--input-type=module", "-e", script],
            text=True, capture_output=True,
        )
        self.assertEqual(0, result.returncode, result.stderr)

    def test_arguments_default_local_full_and_explicit_skip(self):
        self.run_js("""
assert.deepEqual(STAGES, ['static','create-room','join','race','results',
                          'leaderboard','restart']);
const plain = parseArgs([], {});
assert.equal(plain.baseUrl, DEFAULT_BASE_URL);
assert.match(plain.baseUrl, /^http:\\/\\/127\\.0\\.0\\.1:/);
assert.equal(plain.skipLeaderboard, false, 'the full check is the default');
assert.equal(parseArgs(['--skip-leaderboard'], {}).skipLeaderboard, true);
assert.equal(parseArgs([], {TURBO_BASE_URL: 'http://127.0.0.1:9999/'})
               .baseUrl, 'http://127.0.0.1:9999', 'env address, no trailing slash');
assert.equal(parseArgs(['--base-url', 'http://127.0.0.1:1'],
                       {TURBO_BASE_URL: 'http://127.0.0.1:2'}).baseUrl,
             'http://127.0.0.1:1', 'the flag wins over the environment');
assert.equal(parseArgs(['--base-url=http://127.0.0.1:3'], {}).baseUrl,
             'http://127.0.0.1:3');
assert.equal(parseArgs(['--help'], {}).help, true);
for (const bad of [['--bogus'], ['--base-url'], ['--base-url', 'not a url'],
                   ['--base-url', 'ftp://127.0.0.1'],
                   ['--base-url', 'http://user:secret@127.0.0.1']]) {
  assert.throws(() => parseArgs(bad, {}),
                (e) => e instanceof AcceptanceError && e.stage === 'arguments',
                JSON.stringify(bad));
}
""")

    def test_leaderboard_contract_and_missing_scores(self):
        self.run_js("""
const entry = {nickname: '验收甲abc', finishMs: 25142, rank: 1,
               date: '2026-12-16', extra: 'ignored'};
for (const body of [[entry], {leaderboard: [entry]}, {entries: [entry]},
                    {scores: [entry]}]) {
  assert.deepEqual(leaderboardEntries(body),
    [{nickname: '验收甲abc', finishMs: 25142, rank: 1, date: '2026-12-16'}],
    'only the public fields, so two requests compare the board itself');
}
assert.equal(leaderboardEntries({nope: 1}), null);
assert.equal(leaderboardEntries(null), null);
const results = [
  {nickname: '验收甲abc', outcome: 'finished', elapsedMs: 25142, rank: 1},
  {nickname: '验收乙abc', outcome: 'finished', elapsedMs: 27551, rank: 2},
  {nickname: '没到', outcome: 'dnf', elapsedMs: null, rank: 3},
];
assert.deepEqual(missingScores(leaderboardEntries([entry]), results),
                 ['验收乙abc'], 'a DNF is never expected on the board');
const both = leaderboardEntries([entry,
  {nickname: '验收乙abc', finishMs: 27551, rank: 2, date: '2026-12-16'}]);
assert.deepEqual(missingScores(both, results), []);
// Same nickname with the wrong millisecond or rank is not this race.
assert.deepEqual(missingScores(
  leaderboardEntries([{...entry, finishMs: 1},
    {nickname: '验收乙abc', finishMs: 27551, rank: 2, date: '2026-12-16'}]),
  results), ['验收甲abc']);
assert.deepEqual(missingScores(
  leaderboardEntries([{...entry, date: ''}]), results),
  ['验收甲abc', '验收乙abc'], 'the date is part of the contract');
""")

    def test_static_content_type_and_attachment_guard(self):
        self.run_js("""
const headers = (type, disposition) => new Headers(
  disposition ? {'content-type': type,
                 'content-disposition': disposition}
              : {'content-type': type});
// Correct types pass, charset parameters included.
assertStaticHeaders('/', headers('text/html; charset=utf-8'));
assertStaticHeaders('/styles.css', headers('text/css'));
assertStaticHeaders('/app.js', headers('application/javascript'));
assertStaticHeaders('/app.js', headers('text/javascript; charset=utf-8'));
assertStaticHeaders('/favicon.svg', headers('image/svg+xml'));
// A download-triggering type fails the static stage and names the file.
for (const [path, type] of [['/', 'application/octet-stream'],
                            ['/styles.css', 'text/plain'],
                            ['/app.js', 'application/octet-stream'],
                            ['/favicon.svg', 'application/octet-stream']]) {
  assert.throws(() => assertStaticHeaders(path, headers(type)),
    (e) => e instanceof AcceptanceError && e.stage === 'static'
           && e.message.includes(path), path);
}
// Attachment disposition fails even with the right type.
assert.throws(
  () => assertStaticHeaders('/app.js',
    headers('text/javascript', 'attachment; filename="app.js"')),
  (e) => e.stage === 'static' && e.message.includes('/app.js'));
""")

    def test_cli_help_and_failure_exit_codes(self):
        script = str(ROOT / "scripts" / "acceptance_check.mjs")
        help_run = subprocess.run(["node", script, "--help"],
                                  text=True, capture_output=True)
        self.assertEqual(0, help_run.returncode, help_run.stderr)
        self.assertIn("--skip-leaderboard", help_run.stdout)
        self.assertIn("TURBO_BASE_URL", help_run.stdout)
        bad = subprocess.run(["node", script, "--bogus"],
                             text=True, capture_output=True)
        self.assertNotEqual(0, bad.returncode)
        self.assertIn("[arguments]", bad.stderr)


if __name__ == "__main__":
    unittest.main()
