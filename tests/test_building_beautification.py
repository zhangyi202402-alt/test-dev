"""Issue #44: every building/scenery item (inventory B01-B49) is beautified.

Candy rounded architecture with PBR materials, clearcoat only on the
coast water, toon shading only on flat sign/banner boards, warm sun
with cool fill.  Characters (#43) and menus/buttons (#45) are out of
scope; gameplay, physics and track geometry are untouched.
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class BuildingBeautificationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.renderer = read("game", "renderer3d.js")
        cls.effects = read("game", "effects3d.js")
        cls.track3d = read("game", "track3d.js")
        cls.doc = read("docs", "turbo-beautification-inventory.md")

    def test_inventory_building_rows_checked(self):
        rows = re.findall(r"^\| (B\d\d) \|.*\| - \[(.)\] \|$",
                          self.doc, re.MULTILINE)
        self.assertEqual(51, len(rows))  # +B50/B51 five-levels (#58)
        self.assertTrue(all(mark == "x" for _, mark in rows), rows)
        # #45 later ticked menus/buttons too (#58: 130/130).
        others = re.findall(r"^\| ([MU]\d\d) \|.*\| - \[(.)\] \|$",
                            self.doc, re.MULTILINE)
        self.assertEqual(60, len(others))  # +U32-U37 five-levels (#58)
        self.assertTrue(all(mark == "x" for _, mark in others))

    def test_material_rules_from_issue41(self):
        # Toon 4-step only for flat boards; clearcoat physical only
        # for hero glossy scenery (water) besides #43 characters.
        self.assertIn("MeshToonMaterial", self.renderer)
        self.assertIn("toonMaterial", self.renderer)
        self.assertIn("NearestFilter", self.renderer)
        self.assertIn("waterMaterial = new THREE.MeshPhysicalMaterial",
                      self.renderer)
        self.assertIn("clearcoat: 0.75", self.renderer)
        # Signs/banners are the toon users.
        for text in ('toonMaterial({ map: textTexture(label',
                     'toonMaterial({ map: texture })',
                     'toonMaterial({ map: textTexture(sprite.text',
                     'toonMaterial({ map: textTexture("蜗牛赛道'):
            self.assertIn(text, self.renderer, text)

    def test_five_zone_grounds_and_road(self):
        for zone in ("mountain", "city", "coast", "desert",
                     "tunnel-festival"):
            self.assertIn(f'terrain-', self.renderer)
            self.assertIn(f"`{zone}`", self.doc)
        for text in ("groundTexture", "roadTexture", "checkerTexture",
                     "boostTexture", "plankTexture", "stoneTexture",
                     "start-line", "finish-line", "boost-pad",
                     "coast-water", "bridge-pier", "bridge-pier-band",
                     "bridge-post-cap", "bridge-rope",
                     "narrow-cliff-face"):
            self.assertIn(text, self.renderer, text)
            self.assertIn(text, self.doc, text)
        # Warm candy shoulders in the zone table.
        for color in ("#d9b77c", "#e8dcc8", "#c98d4b"):
            self.assertIn(color, self.track3d)

    def test_architecture_parts(self):
        for part in ("gantry-post", "gantry-finial", "gantry-banner",
                     "gantry-bunting", "guardrail-post", "guardrail-cap",
                     "guardrail-rail", "danger-sign", "narrow-sign",
                     "sign-board", "signpost-pole", "signpost-finial",
                     "signpost-board", "building", "building-roof",
                     "roof-finial", "building-chimney",
                     "spectator-stand", "spectator-roof", "stand-pole",
                     "stand-bunting", "tunnel-arch", "tunnel-trim",
                     "tunnel-keystone", "tunnel-wall", "lamp-pole",
                     "lamp-head", "lamp-cap"):
            self.assertIn(part, self.renderer, part)
            self.assertIn(part, self.doc, part)
        # Dome roofs, not the old pyramid cones.
        self.assertIn("domeGeometry", self.renderer)
        self.assertIn("buildingTexture", self.renderer)

    def test_vegetation_and_props(self):
        for part in ("pine-trunk", "pine-canopy", "pine-top",
                     "tree-trunk", "tree-canopy", "palm-trunk",
                     "palm-frond", "palm-coconut", "cactus",
                     "cactus-arm", "cactus-flower", "bush",
                     "bush-flower", "mushroom-stem", "mushroom-cap",
                     "flower-stem", "flower-petals", "flower-center",
                     "pot", "pot-plant", "post", "post-cap", "rock",
                     "mountain", "mountain-snow", "dune", "buoy",
                     "buoy-top"):
            self.assertIn(part, self.renderer, part)
            self.assertIn(part, self.doc, part)

    def test_backdrop_sky_lighting_effects(self):
        for part in ("backdrop-hills", "cloud-puffs", "backdrop-balloon"):
            self.assertIn(part, self.renderer, part)
            self.assertIn(part, self.doc, part)
        # Warm sun / cool fill / warm ground bounce (#41).
        self.assertIn("HemisphereLight(0xcfeaff, 0x9a7a52", self.renderer)
        self.assertIn("DirectionalLight(0xffe3b3", self.renderer)
        self.assertIn("shadow.normalBias", self.renderer)
        # Sky gradient with mid tone and sun disc; star sparks;
        # multi-lobe smoke; additive fading speed lines.
        for text in ("midColor", "sparkTexture", "softDotTexture",
                     "vertexColors: true", "AdditiveBlending"):
            self.assertIn(text, self.effects, text)

    def test_everything_stays_instanced(self):
        # New detail is instanced layers, not per-item meshes: the
        # chunked helper is used for every scenery family.
        self.assertGreaterEqual(self.renderer.count("chunkedInstanced("), 40)
        self.assertIn("addInstanced(", self.renderer)


if __name__ == "__main__":
    unittest.main()
