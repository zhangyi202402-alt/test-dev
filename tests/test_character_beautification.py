"""Issue #43: every character (inventory P01-P19) is beautified.

Cute rounded snails with candy-clearcoat shells, per-racer pattern
and accessory, big glossy eyes, blush and smile; spectators with
bodies/heads/hair/arms; a redrawn favicon.  Buildings, menus and
buttons are explicitly out of scope here.
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class CharacterBeautificationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.renderer = read("game", "renderer3d.js")
        cls.doc = read("docs", "turbo-beautification-inventory.md")
        cls.favicon = read("game", "favicon.svg")

    def test_pbr_character_materials(self):
        for text in ("MeshPhysicalMaterial", "clearcoat", "sheen",
                     "characterMaterial", "characterEnvTexture",
                     "PMREMGenerator", "rimLight"):
            self.assertIn(text, self.renderer)
        # Environment reflections are character-only: the shared
        # scenery material helper must not gain an envMap.
        self.assertNotIn("scene.environment", self.renderer)

    def test_each_racer_has_distinct_look(self):
        for name in ("player", "小蓝", "阿紫", "橙子", "青青", "粉粉", "remote"):
            self.assertIn(name, self.renderer)
        for pattern in ("stars", "waves", "moons", "dots", "clover", "hearts"):
            self.assertIn(f'pattern: "{pattern}"', self.renderer)
        for accessory in ("scarf", "droplet", "bow", "sprout", "leaf",
                          "heart-bow", "party-cap"):
            self.assertIn(f'accessory: "{accessory}"', self.renderer)

    def test_snail_face_and_body_parts(self):
        for part in ("snail-foot", "snail-toe", "snail-torso", "snail-belly",
                     "snail-shell", "shell-rim", "shell-spiral", "shell-gem",
                     "shell-pattern", "number-badge", "snail-neck",
                     "snail-head", "snail-muzzle", "snail-smile",
                     "snail-blush", "eye-stalk", "iris", "pupil",
                     "eye-highlight", "eyelid", "goggle-frame",
                     "goggle-lens", "goggle-strap", "strap-stripe",
                     "head-accessory", "scarf-wrap", "scarf-knot",
                     "scarf-stripe", "snail-shadow", "name-label"):
            self.assertIn(part, self.renderer, part)
            self.assertIn(part, self.doc, part)

    def test_spectators_are_people(self):
        for part in ("spectator-crowd", "spectator-head",
                     "spectator-hair", "spectator-arm"):
            self.assertIn(part, self.renderer, part)
            self.assertIn(part, self.doc, part)
        self.assertIn("CapsuleGeometry(0.46", self.renderer)

    def test_animation_squash_blink_bounce(self):
        for text in ("squash", "blinkCycle", "lidScale", "blinkPhase"):
            self.assertIn(text, self.renderer)

    def test_favicon_redrawn_cute(self):
        self.assertIn("radialGradient", self.favicon)
        self.assertIn("#ff9eb0", self.favicon)  # blush
        self.assertGreaterEqual(self.favicon.count("<circle"), 6)

    def test_inventory_people_rows_checked(self):
        rows = re.findall(r"^\| (P\d\d) \|.*\| - \[(.)\] \|$",
                          self.doc, re.MULTILINE)
        self.assertEqual(19, len(rows))
        self.assertTrue(all(mark == "x" for _, mark in rows), rows)
        # #44 later ticked the building rows; menus/buttons (49 rows)
        # stay unchecked until #45.
        others = re.findall(r"^\| ([MU]\d\d) \|.*\| - \[(.)\] \|$",
                            self.doc, re.MULTILINE)
        self.assertEqual(49, len(others))
        self.assertTrue(all(mark == " " for _, mark in others))


if __name__ == "__main__":
    unittest.main()
