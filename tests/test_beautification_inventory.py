"""Issue #42: the beautification inventory must cover everything visible.

The inventory is the checklist later beautification issues tick off, so
this test extracts the visible identifiers straight from the source --
button ids/attributes, menu/panel ids, scenery kinds, mesh names,
rival names and the main modelling functions -- and asserts each one
is named in docs/turbo-beautification-inventory.md.  Adding a visible
element without adding it to the inventory fails here.
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class BeautificationInventoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = read("docs", "turbo-beautification-inventory.md")
        cls.html = read("game", "index.html")
        cls.renderer = read("game", "renderer3d.js")
        cls.effects = read("game", "effects3d.js")
        cls.track3d = read("game", "track3d.js")
        cls.race = read("game", "race.js")
        cls.app = read("game", "app.js")
        cls.multiplayer = read("game", "multiplayer.js")
        # Inventory rows: | P01 | name | category | ... | - [ ] |
        cls.rows = re.findall(
            r"^\| ([PBMU])(\d+) \| [^|]+ \| (人物|建筑|菜单|按钮) \|",
            cls.doc, re.MULTILINE)

    def test_rows_are_numbered_contiguously_per_category(self):
        expected = {"P": ("人物", 19), "B": ("建筑", 51),
                    "M": ("菜单", 23), "U": ("按钮", 37)}
        for prefix, (category, count) in expected.items():
            rows = [(int(n), c) for p, n, c in self.rows if p == prefix]
            self.assertEqual(list(range(1, count + 1)),
                             [n for n, _ in rows], prefix)
            self.assertTrue(all(c == category for _, c in rows), prefix)
        self.assertEqual(130, len(self.rows))
        self.assertIn("合计 130 项", self.doc)

    def test_every_row_has_a_checkbox(self):
        # #43/#44/#45 together ticked every row; #46 integration
        # check requires the full 130/130 (incl. #58 five-levels rows).
        self.assertEqual(130, self.doc.count("| - [ ] |")
                         + self.doc.count("| - [x] |"))
        self.assertEqual(130, self.doc.count("| - [x] |"))
        self.assertEqual(0, self.doc.count("| - [ ] |"))

    def test_old_look_need_not_be_kept(self):
        self.assertIn("旧样子不用保留", self.doc)
        self.assertIn("可以全换", self.doc)

    def test_every_button_is_inventoried(self):
        buttons = re.findall(r"<button[^>]*>", self.html)
        self.assertEqual(37, len(buttons))
        for tag in buttons:
            ident = (re.search(r'id="([^"]+)"', tag)
                     or re.search(r'data-control="([^"]+)"', tag)
                     or re.search(r'data-thrill-(?:visual|audio)="([^"]+)"', tag)
                     or re.search(r'data-quality-choice="([^"]+)"', tag))
            self.assertIsNotNone(ident, tag)
            attr = re.search(r'(data-[\w-]+)="([^"]+)"', tag)
            token = (f'{attr.group(1)}="{attr.group(2)}"' if attr
                     and "data-control" not in tag
                     and "data-thrill" not in tag and "data-quality" not in tag
                     else ident.group(1))
            if "data-thrill" in tag or "data-control" in tag or "data-quality" in tag:
                token = f'{attr.group(1)}="{attr.group(2)}"'
            self.assertIn(token, self.doc, tag)

    def test_every_page_id_is_inventoried(self):
        # Menus, panels, inputs, HUD canvases, status lines: every id
        # in the page must be named somewhere in the inventory.
        for element_id in re.findall(r'id="([^"]+)"', self.html):
            self.assertIn(element_id, self.doc, element_id)

    def test_every_scenery_kind_is_inventoried(self):
        kinds = set(re.findall(r'add\("([^"]+)"', self.track3d))
        self.assertGreaterEqual(len(kinds), 13)
        for kind in kinds:
            self.assertIn(f"`{kind}`", self.doc, kind)
        # Legacy garden sprites from race.js decorate().
        legacy = set(re.findall(r'"(tree|flower|mushroom|bush|rock|pot)"',
                                self.race))
        legacy |= {"post", "sign", "gantry"}
        for kind in legacy:
            self.assertIn(f"`{kind}`", self.doc, kind)

    def test_every_named_mesh_is_inventoried(self):
        names = set(re.findall(r'name:\s*"([^"]+)"', self.renderer))
        names |= set(re.findall(r'\.name\s*=\s*"([^"]+)"', self.renderer))
        names |= set(re.findall(r'\.name\s*=\s*"([^"]+)"', self.effects))
        self.assertGreaterEqual(len(names), 30)
        for name in names:
            self.assertIn(name, self.doc, name)

    def test_characters_and_zones_are_inventoried(self):
        for name in re.findall(r'\{ name: "([^"]+)", color:', self.race):
            self.assertIn(name, self.doc, name)
        for zone in re.findall(r'\{ id: "([^"]+)", label:', self.track3d):
            self.assertIn(f"`{zone}`", self.doc, zone)
        self.assertIn("favicon.svg", self.doc)

    def test_modelling_and_menu_functions_are_inventoried(self):
        for func in ("createSnailModel", "snailDescriptors", "syncSnails",
                     "buildGantry", "buildEnvironmentZones",
                     "buildGuardrails", "buildDangerSigns", "buildScenery",
                     "buildBackdrop", "buildTrackMeshes",
                     "createSceneryPlan", "createSceneryMarkers",
                     "buildSky", "createEffects", "drawHud", "drawDanger",
                     "syncOverlay", "renderRoom", "renderResults",
                     "openLeaderboard"):
            self.assertIn(func, self.doc, func)


if __name__ == "__main__":
    unittest.main()
