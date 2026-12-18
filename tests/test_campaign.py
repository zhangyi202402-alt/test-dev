"""Issue #58: five-level campaign serialisation and tuning.

Levels 1-5 (built by #54-#57) are serialised into one order
1->2->3->4->5: finishing a level unlocks exactly the next one,
finishing level 5 leads back to the menu summary, and a finish
reached through the independent ?level=N entry does not unlock
past the gap (no skipping).  The simulated-playtest tuning
(approach hints, gate tolerance, level-2 plate positions) is
locked here so it cannot silently regress; the playtest record
itself lives in docs/turbo-five-levels-playtest.md and is
explicitly simulated, not human.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class CampaignPageTests(unittest.TestCase):
    def test_menu_buttons_and_wiring(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        for level_id in range(1, 6):
            self.assertIn(f"level{level_id}-button", html)
        self.assertIn("next-level-button", html)
        self.assertIn("回五关菜单", read("game", "campaign.js"))
        # Campaign module loads after the level modules, before app.
        self.assertLess(html.index("level5.js"), html.index("campaign.js"))
        self.assertLess(html.index("campaign.js"), html.index("app.js"))
        for text in ("TurboCampaign", "currentLevelNumber",
                     "createLevelState", "recordLevelFinish",
                     "先通关第"):
            self.assertIn(text, app)

    def test_menu_explains_unlocking_on_all_screens(self):
        # Players mistook the formal track for level 1 and could not
        # tell how level 2 unlocks, so the menu must say it plainly
        # and the note must not hide on phones.
        html = read("game", "index.html")
        app = read("game", "app.js")
        css = read("game", "styles.css")
        self.assertIn("单机正式赛道（完赛解锁第2关）", html)
        self.assertIn("单机正式赛道（完赛解锁第2关）", app)
        guide = "五关挑战：第1关直接可玩，通关解锁下一关（正式赛道/联机完赛也解锁第2关，进度存本机）"
        self.assertIn(guide, html)
        self.assertLess(html.index("level-guide"), html.index("level-actions"))
        self.assertIn(".level-guide", css)
        self.assertNotIn(".level-guide { display: none", css)
        # Short phones scroll the menu instead of the room panel
        # covering the level buttons.
        self.assertIn("overflow-y: auto", css)

    def test_finish_screens_do_not_mix_formal_and_levels(self):
        # A formal-track finish showed locked level buttons, so the
        # player expected level 2 to unlock.  Level entry is menu
        # only; level finishes lead on via the next-level button.
        app = read("game", "app.js")
        self.assertIn('const showLevelEntry = state.phase === "ready"', app)
        self.assertIn('".level-actions, .level-guide"', app)
        self.assertIn("正式赛道完赛，第2关已解锁", app)
        self.assertIn("下一关已解锁，点下方按钮进入", app)
        self.assertIn("if (state.level) recordLevelFinish(state.level.id)", app)

    def test_formal_and_multiplayer_finish_unlock_level2(self):
        # 2026-12-18 user report: finished (single and multiplayer)
        # but level 2 stayed locked.  Formal-track finishes must
        # record level 1 complete and offer the next-level button;
        # a renderer error must not freeze the frame loop either.
        app = read("game", "app.js")
        self.assertIn("function recordFormalFinish()", app)
        self.assertIn("else recordFormalFinish();", app)
        self.assertIn("if (!id) startLevel(2);", app)
        self.assertIn("Turbo render failed", app)
        renderer = read("game", "renderer3d.js")
        self.assertIn("hasTunnelZone", renderer)

    def test_approach_hints_exist(self):
        app = read("game", "app.js")
        for text in ("联动门：压触发板翻转一开一关，看绿箭头走开着的门",
                     "前方升降桥红灯低位：桥头刹车等升起，或慢速带通过",
                     "前方升降桥黄灯预警：即将降下，抢行或桥头刹车等"):
            self.assertIn(text, app)

    def test_level_redesign_research_and_length_gradient(self):
        # 2026-12-18 rewrite: research doc with sources exists,
        # and levels 2-5 are full courses growing in length
        # (finish segments), not formal-track slices.
        doc = read("docs", "turbo-level-redesign-research.md")
        for text in ("Mario Kart", "Trials", "Hill Climb",
                     "Asphalt", "https://"):
            self.assertIn(text, doc)
        finishes = []
        for name in ("levels.js", "level3.js", "level4.js", "level5.js"):
            src = read("game", name)
            self.assertNotIn("绕开一块", src)
        for marker in ("finish segment 1870",):
            self.assertIn(marker, read("game", "levels.js"))
        for name, finish in (("level3.js", 2216), ("level4.js", 2452),
                             ("level5.js", 2686)):
            self.assertIn(f"FINISH_SEGMENT = {finish}",
                          read("game", name))
            finishes.append(finish)
        self.assertEqual(finishes, sorted(finishes))

    def test_playtest_record_is_labelled_simulated(self):
        doc = read("docs", "turbo-five-levels-playtest.md")
        self.assertIn("模拟试玩者，不是真人试玩", doc)
        self.assertIn("scripts/simulated_playtest.mjs", doc)
        for level in ("第1关", "第2关", "第3关", "第4关", "第5关"):
            self.assertIn(level, doc)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class CampaignLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const Campaign = require({json.dumps(str(ROOT / 'game' / 'campaign.js'))});
const assert = require('node:assert/strict');
{body}
"""
        result = subprocess.run(
            ["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_order_unlock_and_no_skipping(self):
        self.run_js("""
assert.deepEqual(Campaign.ORDER, [1, 2, 3, 4, 5]);
let progress = Campaign.resolveProgress(null);
assert.deepEqual(progress, {completed: [], unlocked: 1});
assert.equal(Campaign.isUnlocked(progress, 1), true);
assert.equal(Campaign.isUnlocked(progress, 2), false);
// Finishing in order unlocks exactly the next level.
for (const id of [1, 2, 3, 4]) {
  progress = Campaign.completeLevel(progress, id);
  assert.equal(progress.unlocked, id + 1);
  assert.equal(Campaign.isUnlocked(progress, id + 1), true);
  if (id + 2 <= 5) assert.equal(Campaign.isUnlocked(progress, id + 2), false);
}
progress = Campaign.completeLevel(progress, 5);
assert.equal(Campaign.isCampaignComplete(progress), true);
assert.equal(progress.unlocked, 6);
// A direct-entry finish ahead of the gap does not skip the order.
const jumped = Campaign.completeLevel(null, 5);
assert.deepEqual(jumped.completed, [5]);
assert.equal(jumped.unlocked, 1);
assert.equal(Campaign.isUnlocked(jumped, 2), false);
const jumped2 = Campaign.completeLevel(
  Campaign.completeLevel(null, 1), 4);
assert.equal(jumped2.unlocked, 2);
""")

    def test_finish_always_has_a_destination(self):
        self.run_js("""
for (const id of [1, 2, 3, 4]) {
  const next = Campaign.nextAfter(id);
  assert.equal(next.kind, 'level');
  assert.equal(next.id, id + 1);
}
const afterFinale = Campaign.nextAfter(5);
assert.equal(afterFinale.kind, 'menu');
assert.match(afterFinale.label, /回五关菜单/);
assert.equal(Campaign.nextAfter(99), null);
""")

    def test_progress_persistence_and_legacy_merge(self):
        self.run_js("""
const store = {
  data: {},
  getItem(key) { return this.data[key] ?? null; },
  setItem(key, value) { this.data[key] = value; },
};
// Pre-#58 levels 1-2 record merges in: level 2 stays unlocked.
let progress = Campaign.loadProgress(
  {completed: [1], unlocked: 2}, store);
assert.deepEqual(progress, {completed: [1], unlocked: 2});
progress = Campaign.saveProgress(
  Campaign.completeLevel(progress, 2), store);
assert.deepEqual(Campaign.loadProgress(null, store),
  {completed: [1, 2], unlocked: 3});
// Corrupt storage falls back fresh, never throws.
store.data[Campaign.STORAGE_KEY] = '{broken';
assert.deepEqual(Campaign.loadProgress(null, store),
  {completed: [], unlocked: 1});
""")

    def test_gate_tolerance_tuning(self):
        # #58 tolerance: faster guide out of the closed half and a
        # centre-line tolerance, locked against silent regression.
        script = f"""
const Linked = require({json.dumps(str(ROOT / 'game' / 'linked-switch.js'))});
const assert = require('node:assert/strict');
assert.equal(Linked.GUIDE_RATE, 2.4);
assert.equal(Linked.LANE_HALF_WIDTH, 0.42);
const state = Linked.createLinkedSwitches([{{id: 'g', label: '门',
  plateSegments: [10], gateSegment: 20, zoneSegments: 8,
  initialOpen: 'left'}}]);
// Riding the centre line is not a closed-gate hit any more.
assert.equal(Linked.gateEffectAt(state, 21 * 200, 0, 1 / 120), null);
// Clearly inside the closed (right) half still slows and guides.
const effect = Linked.gateEffectAt(state, 21 * 200, 0.5, 1 / 120);
assert.ok(effect && effect.slow && effect.guideDx < 0);
"""
        result = subprocess.run(
            ["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_level2_plates_leave_reaction_distance(self):
        script = f"""
const Levels = require({json.dumps(str(ROOT / 'game' / 'levels.js'))});
const assert = require('node:assert/strict');
const level2 = Levels.levelById(2);
for (const gate of level2.gates) {{
  const lastPlate = Math.max(...gate.plateSegments);
  assert.ok(gate.gateSegment - lastPlate >= 16,
    `${{gate.label}} plate too close to gate`);
}}
"""
        result = subprocess.run(
            ["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)


if __name__ == "__main__":
    unittest.main()
