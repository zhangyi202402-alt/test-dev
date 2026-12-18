import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs" / "turbo-five-levels-design.md"

# Issue #51: the old-element inventory and the five-level reuse table are
# the contract #52-#58 build on.  These tests lock the invariants the
# issue asks for (first-appearance levels, pressure sequence, no
# placeholder wording) and cross-check the inventory against the real
# game source, so the table cannot drift away from the shipped track.


def table_rows(text, first_cell_prefix):
    rows = []
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if cells and re.fullmatch(first_cell_prefix, cells[0]):
            rows.append(cells)
    return rows


class FiveLevelsDesignTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = DOC.read_text(encoding="utf-8")
        cls.elements = table_rows(cls.doc, r"E\d{2}")
        cls.levels = table_rows(cls.doc, r"第[1-5]关")

    def test_inventory_is_complete_and_located(self):
        self.assertGreaterEqual(len(self.elements), 20)
        ids = [row[0] for row in self.elements]
        self.assertEqual(len(ids), len(set(ids)), "element ids must be unique")
        for row in self.elements:
            # 编号 | 旧元素 | 类别 | 首次出现位置 | 已学会什么 | 五关复用 | 代码依据
            self.assertEqual(len(row), 7, row)
            for cell in row:
                self.assertTrue(cell, f"empty cell in {row[0]}")
            for path in re.findall(r"`(game/[^`]+)`", row[6]):
                self.assertTrue((ROOT / path).exists(), f"{row[0]} cites missing {path}")

    def test_core_old_elements_exist_in_source(self):
        source = {
            name: (ROOT / "game" / name).read_text(encoding="utf-8")
            for name in ("race.js", "track3d.js", "app.js", "index.html",
                         "danger.js", "danger-audio.js", "thrill-settings.js",
                         "multiplayer.js")
        }
        checks = [
            ("race.js", "driftCharge"),          # E03 漂移蓄力
            ("race.js", "braking"),              # E04 刹车
            ("race.js", "COUNTDOWN_SECONDS"),    # E06 倒计时
            ("race.js", "boostPads"),            # E07 加速带
            ("race.js", "shortcut"),             # E08 木板桥近道
            ("race.js", "OFFROAD_SPEED"),        # E09 草地减速
            ("race.js", "gradeTopDelta"),        # E11 过山车坡道
            ("race.js", "NARROW_ZONES"),         # E12 窄路悬崖
            ("race.js", "DANGER_ZONES"),         # E13 悬崖弯道
            ("race.js", "SAFE_POINTS"),          # E14 安全点
            ("race.js", "RIVAL_DEFS"),           # E15 紧追对手
            ("app.js", "racePosition"),          # E05 名次
            ("app.js", "rivalGaps"),             # E05 最近对手差距
            ("index.html", "刺激设置"),           # E19 刺激设置
            ("index.html", "共同排行榜"),         # E22 排行榜
            ("track3d.js", "SCENERY_ZONES"),     # 五段场景
        ]
        for filename, needle in checks:
            self.assertIn(needle, source[filename], f"{needle} missing from {filename}")

    def test_track_facts_match_inventory(self):
        if not shutil.which("node"):
            self.skipTest("node not available")
        script = """
const race = require(%r);
const track = require(%r);
console.log(JSON.stringify({
  segments: race.SEGMENTS.length,
  finish: race.TRACK.finishIndex,
  boosts: race.TRACK.boostPads.map((p) => p.at),
  zones: track.SCENERY_ZONES.map((z) => [z.label, z.start, z.end]),
  narrow: race.NARROW_ZONES.map((z) => z.startSeg),
  rivals: race.RIVAL_DEFS.length,
}));
""" % (str(ROOT / "game" / "race.js"), str(ROOT / "game" / "track3d.js"))
        out = subprocess.run(["node", "-e", script], capture_output=True,
                             text=True, timeout=30, check=True)
        import json
        facts = json.loads(out.stdout)
        self.assertEqual(facts["segments"], 1155)
        self.assertEqual(facts["finish"], 1077)
        self.assertEqual(facts["boosts"], [70, 340, 688, 973])
        self.assertEqual([z[0] for z in facts["zones"]],
                         ["山地弯道", "城市街道", "海岸桥梁", "沙漠坡地", "隧道与终点看台"])
        self.assertEqual(facts["narrow"], [205, 285, 630])
        self.assertEqual(facts["rivals"], 5)
        for label, start, end in facts["zones"]:
            self.assertIn(label, self.doc)
            self.assertIn(f"{start}–{end - 1}", self.doc)

    def test_five_level_table_shape(self):
        self.assertEqual([row[0] for row in self.levels],
                         ["第1关", "第2关", "第3关", "第4关", "第5关"])
        known = {row[0] for row in self.elements}
        for row in self.levels:
            # 关卡 | 场景 | 复用旧元素 | 新规则 | 首次新元素 | 目标压力值
            self.assertEqual(len(row), 6, row)
            for cell in row:
                self.assertTrue(cell, f"empty cell in {row[0]}")
            reused = re.findall(r"E\d{2}", row[2])
            self.assertGreaterEqual(len(reused), 5, row[0])
            for element_id in reused:
                self.assertIn(element_id, known, f"{row[0]} reuses unknown {element_id}")

    def test_new_rule_first_appearance(self):
        first_new = [row[4] for row in self.levels]
        self.assertEqual(first_new,
                         ["无", "联动分流门", "无", "周期升降桥", "无"])
        # Exactly two new rules are ever introduced; level 5 adds none.
        introduced = {name for name in first_new if name != "无"}
        self.assertEqual(introduced, {"联动分流门", "周期升降桥"})
        # First use in the 新规则 column matches the declared first level.
        for rule, level_index in (("联动分流门", 1), ("周期升降桥", 3)):
            used = [i for i, row in enumerate(self.levels) if rule in row[3]]
            self.assertTrue(used, rule)
            self.assertEqual(min(used), level_index, rule)
        # Level 1 is old elements only; level 5 combines both new rules.
        self.assertEqual(self.levels[0][3], "无")
        self.assertIn("联动分流门", self.levels[4][3])
        self.assertIn("周期升降桥", self.levels[4][3])

    def test_pressure_sequence(self):
        pressures = []
        for row in self.levels:
            match = re.fullmatch(r"([1-5])/5", row[5])
            self.assertIsNotNone(match, row)
            pressures.append(int(match.group(1)))
        self.assertEqual(pressures, [2, 2, 3, 4, 5])

    def test_equivalent_forms_are_fully_defined(self):
        for heading in ("联动开关 = 联动分流门", "周期变化 = 周期升降桥"):
            self.assertIn(heading, self.doc)
        sections = self.doc.split("### ")
        for name in ("联动开关", "周期变化"):
            section = next(s for s in sections if s.startswith(name))
            for required in ("**触发**", "**影响**", "**提示**", "**失败恢复**"):
                self.assertIn(required, section, f"{name} missing {required}")
        # No undecided wording may remain in the settled table.
        for banned in ("待定", "TBD", "占位", "暂定", "二选一", "待确认"):
            self.assertNotIn(banned, self.doc)

    def test_scenes_reuse_the_five_existing_zones(self):
        scenes = [row[1] for row in self.levels]
        for scene, zone in zip(scenes, ["山地弯道", "城市街道", "海岸桥梁",
                                        "沙漠坡地", "隧道与终点看台"]):
            self.assertIn(zone, scene)


if __name__ == "__main__":
    unittest.main()
