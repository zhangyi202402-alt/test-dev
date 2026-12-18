import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags, self.text = [], []

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def handle_data(self, data):
        if data.strip():
            self.text.append(data.strip())


class GamePageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "game" / "index.html").read_text(encoding="utf-8")
        cls.css = (ROOT / "game" / "styles.css").read_text(encoding="utf-8")
        cls.app = (ROOT / "game" / "app.js").read_text(encoding="utf-8")
        cls.parser = PageParser()
        cls.parser.feed(cls.html)
        cls.visible = " ".join(cls.parser.text)

    def tags(self, name):
        return [attrs for tag, attrs in self.parser.tags if tag == name]

    def test_fullscreen_game_entry(self):
        self.assertTrue(self.html.lstrip().lower().startswith("<!doctype html>"))
        self.assertTrue(any(m.get("name") == "viewport" and "width=device-width" in m.get("content", "")
                            for m in self.tags("meta")))
        self.assertEqual(2, len(self.tags("canvas")))
        self.assertIn("overflow: hidden", self.css)
        self.assertIn("position: fixed", self.css)
        self.assertIn("touch-action: none", self.css)

    def test_touch_pads_sit_in_the_corners(self):
        self.assertIn("@media (pointer: coarse)", self.css)
        self.assertIn(".pad-left { left:", self.css)
        self.assertIn(".pad-right { right:", self.css)
        self.assertIn(".pad-drift", self.css)
        controls = [b.get("data-control") for b in self.tags("button") if b.get("data-control")]
        self.assertEqual(["left", "right", "drift"], controls)

    def test_only_confirmed_gameplay_is_described(self):
        text = self.visible + " " + self.app
        for phrase in ("← / → 或 A / D 转向", "空格漂移/刹车", "按屏幕左/右转向",
                       "单独的漂移按钮", "自动前进", "先到终点者赢",
                       "走线、漂移、绿色加速箭头和", "近道"):
            self.assertIn(phrase, text)
        for unconfirmed in ("虚拟摇杆", "倾斜转向", "攻击道具", "氮气"):
            self.assertNotIn(unconfirmed, text)

    def test_scope_and_original_art(self):
        # #29/#30/#31 add danger, danger-audio and thrill-settings;
        # #52 adds linked-switch, #53 periodic-bridge, #54 levels
        # (all loaded before race.js); #55-#57 add the level 3-5
        # modules after it, #58 the campaign module.
        self.assertEqual(["linked-switch.js", "periodic-bridge.js",
                          "levels.js", "race.js",
                          "level3.js", "level4.js", "level5.js", "campaign.js",
                          "danger.js", "danger-audio.js",
                          "thrill-settings.js", "track3d.js", "app.js",
                          "multiplayer.js"],
                         [x.get("src") for x in self.tags("script")])
        self.assertEqual([], self.tags("img"))
        self.assertNotRegex(self.html + self.css, r"https?://|url\s*\(")
        self.assertIn("代码生成的原创 3D 赛道", self.visible)
        # Issue #8 adds the room code and socket and #10 the shared
        # leaderboard panel; the renderer knows nothing about the
        # board.  Browser storage is only the #31 thrill choice
        # (thrill-settings.js) and the #46 quality choice key.
        lowered = (self.html + self.app).lower()
        self.assertNotIn("排行榜", self.app)
        self.assertIn("turbo-quality-choice", self.app)
        self.assertEqual(2, lowered.count("localstorage"))
        self.assertNotIn("sessionstorage", lowered)


if __name__ == "__main__":
    unittest.main()
