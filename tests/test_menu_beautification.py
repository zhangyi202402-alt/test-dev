"""Menu & button beautification (#45): M01-M22 / U01-U27.

Asserts the candy panel/button system exists, every button carries
icon + word, states (hover/active/focus/disabled/selected/pressed
pad) are styled without relying on colour alone, touch targets are
>= 44px, and the text/background colour pairs used on panels and
buttons meet WCAG 2.2 contrast >= 4.5:1 (computed, not eyeballed).
"""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
CSS = (ROOT / "game" / "styles.css").read_text(encoding="utf-8")
HTML = (ROOT / "game" / "index.html").read_text(encoding="utf-8")
APP = (ROOT / "game" / "app.js").read_text(encoding="utf-8")
INVENTORY = (ROOT / "docs" / "turbo-beautification-inventory.md").read_text(
    encoding="utf-8")


def luminance(hex_color):
    h = hex_color.lstrip("#")
    channels = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
              for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast(a, b):
    la, lb = luminance(a), luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


class MenuBeautificationTest(unittest.TestCase):
    def test_panels_share_cream_candy_card(self):
        for selector in ("#overlay-card", "#multiplayer-panel",
                         "#race-results", "#leaderboard-panel",
                         "#thrill-panel", "#webgl-fallback"):
            self.assertIn(selector, CSS)
        # One shared rule: cream gradient, cocoa border, big radius,
        # candy stripe, layered shadow.
        self.assertIn("--cream: #fff6df", CSS)
        self.assertIn("border: 3px solid var(--cocoa)", CSS)
        self.assertIn("border-radius: 28px", CSS)
        self.assertIn("repeating-linear-gradient(45deg, #ff8a7a", CSS)
        self.assertIn("--panel-shadow:", CSS)

    def test_buttons_are_raised_and_distinct_from_panels(self):
        # Saturated raised pill with a real bottom edge + highlight.
        self.assertIn("linear-gradient(180deg, var(--leaf-light), var(--leaf))", CSS)
        self.assertIn("box-shadow: 0 5px 0 var(--leaf-dark)", CSS)
        self.assertIn("inset 0 2px 0 rgba(255, 255, 255, .75)", CSS)
        self.assertIn("border-radius: 999px", CSS)
        # Secondary / leave / leaderboard flavours stay raised paper.
        self.assertIn("button.quiet", CSS)
        self.assertIn("#leave-room, #results-leave, #leave-race", CSS)
        self.assertIn("#open-leaderboard", CSS)

    def test_button_states_not_colour_alone(self):
        self.assertIn(":hover", CSS)
        self.assertIn("transform: translateY(-2px)", CSS)   # hover lift
        self.assertIn(":active", CSS)
        self.assertIn("transform: translateY(3px)", CSS)    # press sink
        self.assertIn("button:focus-visible", CSS)
        self.assertIn("outline: 4px solid var(--sky)", CSS)
        # Disabled: flat + hatched + dashed, not just paler.
        self.assertIn("button:disabled", CSS)
        self.assertIn("border: 2.5px dashed #6b7280", CSS)
        self.assertIn("cursor: not-allowed", CSS)
        # Selected thrill choice: fill + tick + thicker edge.
        self.assertIn('.thrill-choices button[aria-pressed="true"]::before', CSS)
        self.assertIn('content: "✓ "', CSS)
        # Pressed touch pad sinks and shrinks.
        self.assertIn(".pad.down", CSS)
        self.assertIn("scale(.94)", CSS)
        self.assertIn("prefers-reduced-motion", CSS)

    def test_touch_targets_at_least_44px(self):
        self.assertIn("min-height: 48px; min-width: 44px", CSS)
        self.assertIn("#room-bar button { min-height: 44px", CSS)
        self.assertIn(".thrill-choices button", CSS)
        self.assertIn("min-height: 52px", CSS)              # thrill + inputs
        self.assertIn("width: 88px; height: 88px", CSS)    # steer pads
        self.assertIn("width: 80px; height: 80px", CSS)    # drift pad

    def test_every_button_has_icon_and_word(self):
        for label in ("▶ 单机开始", "↻ 重新开始", "＋ 创建房间",
                      "➜ 加入房间", "★ 共同排行榜", "⧉ 复制分享链接",
                      "▶ 房主开始", "← 离开", "↻ 回大厅开下一局",
                      "← 退出本局", "↻ 重试保存", "★ 共同排行榜",
                      "▶ 回大厅开下一局", "← 离开房间", "↻ 重新读取",
                      "✓ 关闭", "⚙ 刺激设置", "✓ 完成",
                      'class="pad-label">左转', 'class="pad-label">右转',
                      'class="pad-label">漂移'):
            self.assertIn(label, HTML)

    def test_contrast_pairs_meet_wcag_aa(self):
        pairs = [
            ("#21351c", "#fff6df"),   # ink on cream panel
            ("#51603c", "#fff6df"),   # muted on cream
            ("#0d2f16", "#2fbf63"),   # primary button, darkest gradient end
            ("#0d2f16", "#8ff0ae"),   # primary button, lightest end
            ("#21351c", "#fffdf4"),   # secondary button / list rows
            ("#4a2c04", "#ffd166"),   # sunny button / rank chip / lobby code
            ("#21351c", "#ffe3ec"),   # leave button
            ("#8a4b00", "#fff6df"),   # status / warning text on cream
            ("#14632f", "#fff6df"),   # success text on cream
            ("#a62b12", "#fff6df"),   # failure text on cream
            ("#5f3d00", "#fff0bd"),   # connection banner
            ("#ffffff", "#0e3524"),   # HUD white on deep green
            ("#fff6df", "#0e3524"),   # HUD cream labels
            ("#ffcf4d", "#0e3524"),   # HUD sunny accents
            ("#4b5563", "#e8e8e2"),   # disabled button text
        ]
        for fg, bg in pairs:
            self.assertGreaterEqual(
                contrast(fg, bg), 4.5, f"{fg} on {bg} = {contrast(fg, bg):.2f}")

    def test_hud_panels_and_pills(self):
        self.assertIn("function hudPanel(", APP)       # M10-M13, M15, M16
        self.assertIn("function pillText(", APP)       # M14 note, rank notice
        self.assertIn("hudPanel(railX - 14", APP)      # M10 progress housing
        self.assertIn('"终点"', APP)                    # chequered goal label
        self.assertIn("漂移蓄力", APP)                   # M15 labelled bar
        self.assertIn("hudPanel(W / 2 - 96", APP)      # M17 countdown housing
        self.assertIn("drawDanger", APP)               # M18 stays shape+mark

    def test_inventory_menus_and_buttons_checked(self):
        for prefix, count in (("M", 22), ("U", 27)):
            for i in range(1, count + 1):
                row = re.search(rf"\| {prefix}{i:02d} \|.*\| - \[x\] \|",
                                INVENTORY)
                self.assertIsNotNone(row, f"{prefix}{i:02d} not checked")


if __name__ == "__main__":
    unittest.main()
