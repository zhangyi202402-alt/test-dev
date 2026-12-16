import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HTML_PATH = ROOT / "game" / "index.html"
CSS_PATH = ROOT / "game" / "styles.css"


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags = []
        self.text = []

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def handle_data(self, data):
        if data.strip():
            self.text.append(data.strip())


class GamePageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = HTML_PATH.read_text(encoding="utf-8")
        cls.css = CSS_PATH.read_text(encoding="utf-8")
        cls.parser = PageParser()
        cls.parser.feed(cls.html)
        cls.visible_text = " ".join(cls.parser.text)

    def tags(self, name):
        return [attrs for tag, attrs in self.parser.tags if tag == name]

    def test_page_is_a_responsive_web_entry(self):
        self.assertTrue(self.html.lstrip().lower().startswith("<!doctype html>"))
        metas = self.tags("meta")
        self.assertTrue(any(m.get("name") == "viewport" and "width=device-width" in m.get("content", "") for m in metas))
        self.assertTrue(any(link.get("href") == "styles.css" for link in self.tags("link")))
        self.assertIn("@media (max-width: 720px)", self.css)
        self.assertIn("box-sizing: border-box", self.css)
        self.assertIn("max-width: 100%", self.css)
        self.assertNotRegex(self.css, r"(?<!max-)width:\s*(?:[5-9]\d{2}|\d{4,})px")

    def test_track_controls_and_instructions_are_present(self):
        ids = {attrs.get("id") for _, attrs in self.parser.tags}
        self.assertTrue({"track", "controls", "how-to-play"}.issubset(ids))
        self.assertEqual(1, len(self.tags("svg")))
        for label in ("起点", "终点", "绿色加速箭头", "近道", "左转", "漂移", "右转"):
            self.assertIn(label, self.visible_text)

    def test_instructions_only_use_confirmed_gameplay(self):
        for text in (
            "← / → 或 A / D 转向",
            "空格漂移/刹车",
            "按屏幕左/右转向",
            "单独的漂移按钮",
            "蜗牛自动前进",
            "先到终点者赢",
            "靠走线、漂移、绿色加速箭头和近道取胜",
        ):
            self.assertIn(text, self.visible_text)
        for unconfirmed in ("虚拟摇杆", "倾斜转向", "攻击道具", "氮气"):
            self.assertNotIn(unconfirmed, self.visible_text)

    def test_scope_is_page_only(self):
        self.assertEqual([], self.tags("script"))
        buttons = self.tags("button")
        self.assertEqual(3, len(buttons))
        self.assertTrue(all("disabled" in button for button in buttons))
        lowered = self.html.lower()
        for out_of_scope in ("websocket", "localstorage", "排行榜", "房间码", "开始比赛"):
            self.assertNotIn(out_of_scope, lowered)

    def test_no_external_or_copyrighted_assets(self):
        self.assertEqual([], self.tags("img"))
        self.assertNotRegex(self.html + self.css, r"https?://|url\s*\(")
        self.assertIn("代码绘制的原创赛道", self.visible_text)


if __name__ == "__main__":
    unittest.main()
