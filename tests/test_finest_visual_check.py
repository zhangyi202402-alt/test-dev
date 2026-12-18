import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class FinestVisualCheckTest(unittest.TestCase):
    def test_check_record_and_screenshots_exist(self):
        doc = (ROOT / "docs/turbo-finest-visual-check.md").read_text(encoding="utf-8")
        for name in (
            "issue46-home-desktop.jpg",
            "issue46-race-desktop.jpg",
            "issue46-home-mobile.jpg",
            "issue46-race-mobile.jpg",
        ):
            self.assertIn(name, doc)
            self.assertTrue((ROOT / "docs/screenshots" / name).is_file(), name)

    def test_auto_quality_conflict_recorded_not_silently_changed(self):
        doc = (ROOT / "docs/turbo-finest-visual-check.md").read_text(encoding="utf-8")
        self.assertIn("auto", doc)
        self.assertIn("不做低细腻", doc)
        self.assertIn("请用户选", doc)


if __name__ == "__main__":
    unittest.main()
