"""Beautification playtest kit (#47): docs/turbo-beautification-playtest.md.

#47 acceptance needs real players of various ages, more than half
saying the new look is better than before, and players recognising
characters / buildings / buttons. That playtest has NOT happened:
the beautified screens are not merged/deployed yet. This test only
locks the organisation kit -- flow, blank record table, summary
formula and pass/fail rule -- and verifies the summary logic on
clearly-labelled example data. It must never assert a real result.
"""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
DOC = (ROOT / "docs" / "turbo-beautification-playtest.md").read_text(
    encoding="utf-8")


def verdict(total, said_better):
    """Summary rule from the doc: pass iff said_better > total / 2.

    Written as 2 * Y > N so exactly-half fails and no floats are
    involved. No players yet means no verdict, not a pass.
    """
    if total <= 0:
        return "待真实试玩"
    return "通过" if 2 * said_better > total else "未通过"


class PlaytestKitTest(unittest.TestCase):
    def test_states_not_playtested_and_not_passed(self):
        self.assertIn("尚未试玩，未通过", DOC)
        self.assertIn("没有任何真实玩家试玩过新画面", DOC)
        self.assertIn("待真实试玩", DOC)
        # Examples must be labelled as examples, not results.
        self.assertIn("示例，非真实数据", DOC)
        self.assertIn("不是试玩结果", DOC)

    def test_acceptance_criteria_present(self):
        for phrase in ("各种年龄", "超过半数", "比以前好看",
                       "认清人物、建筑、按钮"):
            self.assertIn(phrase, DOC)

    def test_flow_covers_old_vs_new_and_age_bands(self):
        # Old-vs-new comparison is mandatory, with both materials.
        self.assertIn("先看旧画面", DOC)
        self.assertIn("旧版截图", DOC)
        self.assertIn("旧版地址", DOC)
        # Age coverage suggestion: children through seniors.
        for band in ("6–12 岁", "13–17 岁", "18–35 岁",
                     "36–55 岁", "56 岁以上"):
            self.assertIn(band, DOC)
        self.assertIn("未覆盖", DOC)

    def test_record_table_fields_complete(self):
        for field in ("年龄段", "是否比以前好看", "能否认清人物",
                      "能否认清建筑", "能否认清按钮", "认不清处",
                      "原话", "设备（电脑/手机）"):
            self.assertIn(field, DOC)
        # Header metadata so a filled table is traceable to a build.
        for field in ("试玩日期", "试玩地址", "试玩版本",
                      "对比方式", "组织者"):
            self.assertIn(field, DOC)

    def test_record_table_is_blank_no_fake_data(self):
        # Every numbered record row must be empty apart from its
        # number: pre-filled rows would be fabricated playtest data.
        rows = re.findall(r"^\| (\d+) \|(.*)\|$", DOC, re.M)
        self.assertGreaterEqual(len(rows), 12)
        for number, rest in rows:
            cells = [c.strip() for c in rest.split("|")]
            self.assertTrue(
                all(c == "" for c in cells),
                f"record row {number} is pre-filled: {cells!r}")

    def test_summary_formula_and_verdict_rule(self):
        self.assertIn("Y > N / 2", DOC)
        self.assertIn("2 × Y > N", DOC)
        self.assertIn("刚好一半不算通过", DOC)
        self.assertIn("标记未通过", DOC)
        self.assertIn("请用户确认改哪里", DOC)
        for field in ("试玩总人数 N", "说好看人数 Y",
                      "说差不多人数", "说不如以前人数",
                      "认不清人物人数", "认不清建筑人数",
                      "认不清按钮人数"):
            self.assertIn(field, DOC)

    def test_verdict_logic_on_example_data(self):
        # Example data only (mirrors the doc's labelled examples);
        # these numbers are not, and must not become, real results.
        self.assertEqual(verdict(10, 6), "通过")    # 12 > 10
        self.assertEqual(verdict(10, 5), "未通过")  # exactly half
        self.assertEqual(verdict(10, 4), "未通过")
        self.assertEqual(verdict(9, 5), "通过")     # 10 > 9
        self.assertEqual(verdict(9, 4), "未通过")   # 8 <= 9
        self.assertEqual(verdict(1, 1), "通过")
        self.assertEqual(verdict(1, 0), "未通过")
        self.assertEqual(verdict(0, 0), "待真实试玩")

    def test_screenshots_embedded_and_present(self):
        # Screenshot binaries live on feat/47-playtest-kit (the push
        # channel cannot carry binaries); the doc embeds their raw
        # URLs, verified reachable when this PR was opened.
        for name in ("issue47-home-desktop.jpg",
                     "issue47-home-mobile.jpg"):
            self.assertIn(
                "raw.githubusercontent.com/zhangyi202402-alt/test-dev/"
                f"feat/47-playtest-kit/docs/screenshots/{name}", DOC)
        # What to look at during the playtest is spelled out.
        for phrase in ("试玩时看什么", "单机开始", "左转/右转/漂移"):
            self.assertIn(phrase, DOC)


if __name__ == "__main__":
    unittest.main()
