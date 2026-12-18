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

    def test_scheme1_confirmed_and_implemented(self):
        doc = (ROOT / "docs/turbo-finest-visual-check.md").read_text(encoding="utf-8")
        self.assertIn("方案 1", doc)
        self.assertIn("不做低细腻", doc)
        self.assertIn("继续最细腻", doc)
        self.assertIn("切流畅", doc)
        self.assertNotIn("请用户选一种", doc)
        app = (ROOT / "game/app.js").read_text(encoding="utf-8")
        self.assertIn("turbo-quality-choice", app)
        self.assertIn("data-quality-choice", (ROOT / "game/index.html").read_text(encoding="utf-8"))
        self.assertIn("quality-prompt", (ROOT / "game/index.html").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
