"""Issue #54: levels 1-2, the warm-up / teaching pair.

Both levels target pressure 2/5 and neither introduces the
periodic rule.  Level 1 (mountain, familiar scene, new layout)
practises only old elements and offers one optional route -- the
plank-bridge shortcut against the safe main road.  Level 2
(city, open and safe) introduces exactly one new element, the
linked split gate: a teaching gate in a safe straight first, so
the player presses the plate and sees one gate open and the
other close, then formal gates with a boost pad behind the open
side.  Finishing level 1 unlocks level 2; failing in either
level retries nearby from that level's last safe point, never
replaying the previous level.

The levels are configuration for the existing engine (levels.js
+ race.js track specs + linked-switch.js gates), not a second
engine, and they define no snail styling: character rendering
stays with the renderer's existing entry point.
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


class LevelPageTests(unittest.TestCase):
    def test_page_wiring_and_teaching_text_exist(self):
        html = read("game", "index.html")
        app = read("game", "app.js")
        levels = read("game", "levels.js")
        # Level config loads before the race model that consumes it.
        self.assertLess(html.index("levels.js"), html.index("race.js"))
        for text in ("level1-button", "level2-button", "next-level-button",
                     "第1关 · 山地热身", "第2关 · 城市联动门"):
            self.assertIn(text, html)
        for text in ("startLevel", "就近重试", "教学区：压过触发板，看清一开一关",
                     "先通关第", "进入", "重玩本关",
                     "completeLevel", "isUnlocked", "retryFromSafePoint"):
            self.assertIn(text, app)
        # Levels carry no snail styling of their own; rendering
        # stays with the existing renderer entry point.
        for styling in ("createSnailModel", "shell", "scarf", "stalks"):
            self.assertNotIn(styling, levels)


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class LevelLogicTests(unittest.TestCase):
    def run_js(self, body):
        script = f"""
const race = require({json.dumps(str(ROOT / 'game' / 'race.js'))});
const Levels = require({json.dumps(str(ROOT / 'game' / 'levels.js'))});
const assert = require('node:assert/strict');
/* Autopilot: steer towards a target lateral line, like a player
 * holding left/right.  No teleporting, no invented pace. */
const drive = (level, targetFn, maxSeconds = 90) => {{
  let s = race.startRace(race.createRace({{level}}));
  const gateEvents = [];
  let prev = s.linkedSwitches
    ? s.linkedSwitches.groups.map(g => g.openSide).join(',') : '';
  for (let i = 0; i < maxSeconds * 120 && s.phase !== 'finished'; i++) {{
    const seg = Math.floor(s.position / 200);
    const tx = targetFn(s, seg);
    s = race.stepRace(s,
      {{left: s.playerX > tx + 0.06, right: s.playerX < tx - 0.06}}, 1 / 120);
    if (s.linkedSwitches) {{
      const now = s.linkedSwitches.groups.map(g => g.openSide).join(',');
      if (now !== prev) {{
        gateEvents.push({{seg, sides: now,
          notice: s.linkedSwitches.notice}});
        prev = now;
      }}
    }}
  }}
  return {{s, gateEvents}};
}};
{body}
"""
        result = subprocess.run(["node", "-e", script], text=True,
                                capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_element_lists_match_design_table(self):
        # Acceptance 2 (lists): level 1 only old elements, level 2's
        # only first-time new element is the linked gate; pressure
        # 2/5 both; no periodic rule in either level.
        design = read("docs", "turbo-five-levels-design.md")
        self.assertIn("第1关（2/5）", design)
        self.assertIn("第2关（2/5）", design)
        self.run_js("""
const [l1, l2] = Levels.LEVELS;
assert.deepEqual([...l1.elements],
  ['E01','E02','E03','E04','E05','E07','E08','E09','E10','E11','E14','E15']);
assert.deepEqual([...l2.elements],
  ['E01','E02','E03','E04','E05','E07','E09','E10','E14','E15']);
assert.deepEqual([...l1.newRules], []);
assert.equal(l1.firstNewElement, null);
assert.deepEqual([...l2.newRules], ['联动分流门']);
assert.equal(l2.firstNewElement, '联动分流门');
assert.equal(l1.pressure, 2); assert.equal(l2.pressure, 2);
assert.equal(l1.scene, 'mountain'); assert.equal(l2.scene, 'city');
// Weak rivals, no speed/obstacle inflation for pressure.
assert.ok(l1.rivalTuning.paceScale < 1 && l2.rivalTuning.paceScale < 1);
// No periodic rule even when a caller asks for bridges.
for (const id of [1, 2]) {
  const s = race.createRace({level: id, periodicBridges: true});
  assert.equal(s.periodicBridges, null, 'level ' + id + ' has no bridges');
  assert.equal(s.level.pressure, 2);
}
assert.equal(race.createRace({level: 1}).linkedSwitches, null,
  'level 1 has no gates at all');
assert.ok(race.createRace({level: 2}).linkedSwitches.groups.length >= 2);
""")

    def test_level1_completable_both_routes(self):
        # Acceptance 1+2: level 1 finishes end to end on the safe
        # main road and on the optional plank route; the plank
        # route really is optional (not taken on the main line)
        # and faster, which is the point of the choice.
        self.run_js("""
const boostLine = (s, seg) =>
  seg > 55 && seg < 85 ? -0.45 : seg > 370 && seg < 400 ? 0.45 : 0;
const main = drive(1, boostLine).s;
assert.equal(main.phase, 'finished', 'main road completes level 1');
assert.equal(main.shortcutUsed, false);
assert.equal(main.falls, 0);
assert.deepEqual(main.boostsHit, [0, 1], 'both boost pads reachable');
const plank = drive(1, (s, seg) => {
  const t = s.track.segments[Math.min(seg, s.track.segments.length - 1)];
  if (seg > 215 && seg < 350 && t.shortcut) return t.shortcut.center;
  return boostLine(s, seg);
}).s;
assert.equal(plank.phase, 'finished', 'plank route completes level 1');
assert.equal(plank.shortcutUsed, true, 'optional route was driven');
assert.ok(plank.elapsedMs < main.elapsedMs,
  'shortcut pays: ' + plank.elapsedMs + ' < ' + main.elapsedMs);
// No narrow/cliff stretches sneak into the warm-up: the only
// danger zone is the plank bridge itself.
const track = race.levelTrack(1);
assert.deepEqual(track.dangerZones.map(z => z.id), ['bridge']);
assert.ok(track.segments.every(seg => seg.roadHalfWidth === 1));
assert.ok(track.segments.every(seg =>
  Math.abs(seg.curve) < 3.9 || (seg.index >= 240 && seg.index <= 346)),
  'only the hairpin is a hard bend');
""")

    def test_level2_teaching_then_formal_gates(self):
        # Rewritten 2026-12-18: a full ~45-second city course.
        # The teaching gate flips in the safe zone before the
        # formal section, with the one-open-one-closed notice;
        # four practice gates follow, each with a boost behind
        # the side its plate opens; the level completes, and
        # driving the closed side every time still cannot trap
        # or drop the snail (soft guardrail).
        self.run_js("""
const level = Levels.levelById(2);
const [teach, ...formal] = level.gates;
assert.equal(level.gates.length, 5, 'teach + four practice gates');
assert.ok(teach.gateSegment + teach.zoneSegments
    < level.formalStartSegment,
  'teaching gate zone ends before the formal section');
for (const gate of formal)
  assert.ok(gate.plateSegments[0] >= level.formalStartSegment,
    gate.id + ' is a formal-section gate');
// Gates are spaced for reaction time, plates leave lane-change
// distance, and the course is a full-length level.
for (let i = 1; i < level.gates.length; i++)
  assert.ok(level.gates[i].gateSegment
      - level.gates[i - 1].gateSegment >= 250,
    'gates are not stacked');
for (const gate of level.gates)
  assert.ok(gate.gateSegment - gate.plateSegments[0] >= 20,
    'plate leaves time to change lanes');
const track = race.levelTrack(2);
assert.ok(track.finishIndex >= 1800,
  'full-length course, finish segment ' + track.finishIndex);
assert.equal(track.dangerZones.length, 0, 'no fall zones in level 2');
assert.ok(track.segments.every(seg => !seg.shortcut
  && seg.roadHalfWidth === 1 && Math.abs(seg.curve) < 3.9),
  'open safe city layout: no shortcut, narrow or cliff bends');
// Boost pads sit behind the side each plate opens.
level.gates.forEach((gate, i) => {
  const pad = track.boostPads[i + 1];
  assert.ok(pad.at > gate.gateSegment, 'boost behind the gate');
  const openedSide = gate.initialOpen === 'left' ? 'right' : 'left';
  assert.equal(Math.sign(pad.lane), openedSide === 'left' ? -1 : 1,
    'boost lane is the side the plate opens');
});
const openLane = (state, seg) => {
  for (const group of state.linkedSwitches.groups) {
    if (seg > group.plateSegments[0]
        && seg < group.gateSegment + 40)
      return group.openSide === 'left' ? -0.45 : 0.45;
  }
  return seg > 90 && seg < 140 ? -0.45 : 0;
};
const {s, gateEvents} = drive(2, openLane, 120);
assert.equal(s.phase, 'finished', 'level 2 completes end to end');
assert.equal(s.falls, 0);
assert.ok(s.boostsHit.length >= 4,
  'gate boosts reachable: ' + s.boostsHit);
assert.equal(gateEvents.length, 5, 'teach + four practice flips');
assert.ok(gateEvents[0].seg < level.formalStartSegment,
  'first flip is the teaching press, in the safe zone');
assert.match(gateEvents[0].notice, /分流门切换：(左开右关|右开左关)/);
const wrong = drive(2, (state, seg) => -openLane(state, seg) || 0.5, 120).s;
assert.equal(wrong.phase, 'finished', 'wrong side still completes');
assert.equal(wrong.falls, 0);
""")

    def test_unlock_after_level1(self):
        # Acceptance 1 (unlock): level 2 is locked until level 1
        # is completed; the record persists and corrupt storage
        # falls back to a fresh record.
        self.run_js("""
let progress = Levels.resolveProgress(null);
assert.equal(Levels.isUnlocked(progress, 1), true);
assert.equal(Levels.isUnlocked(progress, 2), false,
  'level 2 locked before level 1 is finished');
progress = Levels.completeLevel(progress, 1);
assert.deepEqual(progress.completed, [1]);
assert.equal(Levels.isUnlocked(progress, 2), true,
  'finishing level 1 unlocks level 2');
progress = Levels.completeLevel(progress, 2);
assert.deepEqual(progress.completed, [1, 2]);
assert.equal(Levels.isUnlocked(progress, 3), false,
  'no level 3 exists yet to unlock');
const store = {data: {},
  getItem(k) { return this.data[k] ?? null; },
  setItem(k, v) { this.data[k] = v; }};
Levels.saveProgress(Levels.completeLevel(null, 1), store);
assert.equal(Levels.isUnlocked(Levels.loadProgress(store), 2), true,
  'unlock survives a reload');
store.data[Levels.STORAGE_KEY] = '{corrupt';
assert.deepEqual(Levels.loadProgress(store),
  {completed: [], unlocked: 1}, 'corrupt storage falls back fresh');
""")

    def test_failure_retries_nearby_in_same_level(self):
        # Acceptance 4: a fall in level 1 respawns at its own safe
        # point; the nearby retry in level 2 returns to the last
        # safe point passed in level 2 (gates restored), never
        # replaying level 1.
        self.run_js("""
// Level 1 fall: drive the planks, then steer off the outer edge.
let s = race.startRace(race.createRace({level: 1}));
for (let i = 0; i < 120 * 30 && !s.falls; i++) {
  const seg = Math.floor(s.position / 200);
  const t = s.track.segments[Math.min(seg, s.track.segments.length - 1)];
  const tx = seg > 215 && seg < 280 && t.shortcut
    ? t.shortcut.center : seg >= 280 ? 3 : 0;
  s = race.stepRace(s,
    {left: s.playerX > tx + 0.06, right: s.playerX < tx - 0.06}, 1 / 120);
}
assert.equal(s.falls, 1, 'fell off the planks');
assert.equal(s.level.id, 1);
assert.ok(s.position >= 230 * 200,
  'respawned at a level-1 safe point near the bridge, seg '
    + Math.floor(s.position / 200));
// Level 2 retry: pass the mid safe point, flip gates, then retry.
let t = race.startRace(race.createRace({level: 2}));
for (let i = 0; i < 120 * 30
     && Math.floor(t.position / 200) < 500; i++) {
  const seg = Math.floor(t.position / 200);
  const tx = 0;
  t = race.stepRace(t,
    {left: t.playerX > tx + 0.06, right: t.playerX < tx - 0.06}, 1 / 120);
}
assert.equal(t.safePointId, 'level2-a');
const elapsedBefore = t.elapsedMs;
t = race.retryFromSafePoint(t);
assert.equal(t.level.id, 2, 'retry stays in level 2');
assert.equal(t.position, 470 * 200, 'back at the nearby safe point');
assert.equal(t.retries, 1);
assert.ok(t.retryNoticeSeconds > 0);
assert.equal(t.elapsedMs, elapsedBefore, 'clock keeps running');
assert.deepEqual(t.linkedSwitches.groups.map(g => g.openSide),
  ['left', 'right', 'left', 'right', 'left'], 'gates restored to initial sides');
assert.deepEqual(t.linkedSwitches.groups.map(g => g.flips), [0, 0, 0, 0, 0]);
// The retried level still completes from there.
for (let i = 0; i < 120 * 120 && t.phase !== 'finished'; i++) {
  const seg = Math.floor(t.position / 200);
  const tx = 0;
  t = race.stepRace(t,
    {left: t.playerX > tx + 0.06, right: t.playerX < tx - 0.06}, 1 / 120);
}
assert.equal(t.phase, 'finished', 'level 2 completes after retry');
""")

    def test_formal_track_and_multiplayer_unchanged(self):
        # The formal track, its validation scenes and multiplayer
        # rooms are untouched by levels existing.
        self.run_js("""
const formal = race.createRace();
assert.equal(formal.level, null);
assert.equal(formal.track.finishIndex, 1077);
assert.equal(formal.track.segments.length, 1155);
assert.deepEqual(formal.track.boostPads.map(p => p.at),
  [70, 340, 688, 973]);
assert.equal(formal.linkedSwitches, null);
assert.equal(formal.periodicBridges, null);
assert.equal(race.createRace({linkedSwitches: true})
  .linkedSwitches.groups.length, 2, '?gates validation scene intact');
assert.ok(race.createRace({periodicBridges: true}).periodicBridges,
  '?bridge validation scene intact');
const room = race.createRace({multiplayer: true, level: 2});
assert.equal(room.level, null, 'rooms never race a level');
assert.equal(room.track.finishIndex, 1077);
assert.equal(room.linkedSwitches, null);
""")


if __name__ == "__main__":
    unittest.main()
