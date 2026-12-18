"""Issue #41: the beautification skill decision must stay complete.

This step only confirms the method, it does not change the game.  The
test pins the decision record in docs/turbo-beautification-skill.md:
the candidates considered (including the rejected ones), the chosen
combination, the rules for shape/material/light/colour/UI/performance,
the mapping to #43/#44/#45 and the acceptance method.  It also checks
the record still matches the codebase it claims to fit -- procedural
Three.js geometry with MeshStandardMaterial/InstancedMesh, the three
quality tiers, and DOM/CSS menus -- so the decision cannot silently
drift away from reality.
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class BeautificationSkillTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = read("docs", "turbo-beautification-skill.md")
        cls.renderer = read("game", "renderer3d.js")
        cls.effects = read("game", "effects3d.js")

    def test_candidates_and_rejections_are_recorded(self):
        for token in ("image_search", "smb_product_shots", "form_design",
                      "threejs-materials", "game-graphics", "pixel-look",
                      "MeshToonMaterial", "gradientMap", "WCAG"):
            self.assertIn(token, self.doc, token)
        # Rejected candidates must say so, not silently disappear.
        self.assertIn("不选", self.doc)
        self.assertIn("没有单个现成 skill", self.doc)
        self.assertIn("不改游戏画面", self.doc)

    def test_sources_are_linked(self):
        for url in (
            "https://skilly.sh/skills/cloudai-x--threejs-skills--skills--threejs-materials",
            "https://sbcode.net/threejs/meshtoonmaterial/",
            "https://skills.cat/skills/ascoding11/ascoding11-github-io/game-graphics",
            "https://paintridge.pages.dev/blog/art-direction-small-game-palette-shape-light/",
            "https://reader.techforeveryone.app/high-school/game-development-expanded/chapter-3/",
        ):
            self.assertIn(url, self.doc, url)

    def test_chosen_rules_cover_every_dimension(self):
        for token in ("圆润夸张", "清晰剪影", "MeshStandardMaterial",
                      "MeshPhysicalMaterial", "clearcoat", "roughness",
                      "metalness", "暖光冷影", "有限色板", "60%",
                      "语义色", "不能只靠颜色", "44×44", "4.5:1",
                      "InstancedMesh", "最细腻", "分档只降精度不改设计"):
            self.assertIn(token, self.doc, token)

    def test_mapping_to_followup_issues(self):
        for issue in ("#43", "#44", "#45"):
            self.assertIn(issue, self.doc, issue)
        self.assertIn("PR #48", self.doc)
        self.assertIn("均可独立合并", self.doc)

    def test_acceptance_method_is_recorded(self):
        for token in ("1280×800", "390×844", "剪影", "灰度",
                      "逐项勾选", "draw call", "未验证"):
            self.assertIn(token, self.doc, token)

    def test_decision_matches_the_codebase(self):
        # The doc claims the method fits the existing stack; keep that
        # claim honest against the actual source.
        self.assertIn("MeshStandardMaterial", self.renderer)
        self.assertIn("InstancedMesh", self.renderer)
        self.assertIn("ACESFilmicToneMapping", self.renderer)
        for tier in ("high", "medium", "low"):
            self.assertIn(tier, self.effects)
        self.assertIn("QUALITY_TIERS", self.doc)
        self.assertIn("8621496", self.doc)

    def test_baseline_screenshots_are_named(self):
        for name in ("issue41-home-desktop.jpg", "issue41-home-mobile.jpg",
                     "issue41-race-desktop.jpg", "issue41-race-mobile.jpg"):
            self.assertIn(name, self.doc, name)
            # Screenshot binaries live on feat/41-beautification-skill;
            # this integration branch cannot carry binaries via the
            # current push channel, so only the naming is checked here.


if __name__ == "__main__":
    unittest.main()
