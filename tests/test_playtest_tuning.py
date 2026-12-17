import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Simulated playtesters for Issue #32.  These are NOT human players:
# they are reproducible autopilot strategies with documented reaction
# delay, steering deadband, line quality and mistake rate, run over
# fixed seeds so the tuning floors below are deterministic.  The
# method, the baseline/tuned numbers and the still-pending human
# playtest are recorded in docs/turbo-playtest-tuning.md.
SIM_JS = """
const race = require(%(race)s);
const danger = require(%(danger)s);
const LEVELS = {
  novice:  {reaction:0.32, deadband:0.16, lookahead:900,  lineGain:0.07,
            noise:0.38, noiseEvery:0.8, mistake:0.06, boostAim:false,
            bridge:0,   drift:false, panicBrake:0.5},
  casual:  {reaction:0.18, deadband:0.09, lookahead:1400, lineGain:0.11,
            noise:0.20, noiseEvery:1.0, mistake:0.025, boostAim:true,
            bridge:0.5, drift:false, panicBrake:0.15},
  skilled: {reaction:0.07, deadband:0.04, lookahead:1800, lineGain:0.13,
            noise:0.07, noiseEvery:1.2, mistake:0.005, boostAim:true,
            bridge:1,   drift:true,  panicBrake:0},
};
function rng(seed){ let s=seed>>>0;
  return ()=>{ s=(s*1664525+1013904223)>>>0; return s/4294967296; }; }
function run(levelName, seed, dangerTuning){
  const L=LEVELS[levelName], rand=rng(seed*7919+levelName.length*104729);
  const takeBridge=rand()<L.bridge;
  let s={...race.createRace(), phase:'running'};
  let input={}, decideAt=0, noiseOff=0, noiseAt=0;
  let lastRank=race.racePosition(s), overtakenFront=0;
  let peakFront=0, dangerFrontSecs=0, frontDone=false, fallsFront=0, lastFalls=0;
  const dt=1/60;
  for(let i=0;i<240*60 && s.phase==='running';i++){
    const t=i*dt;
    if(t>=noiseAt){ noiseOff=(rand()*2-1)*L.noise;
      noiseAt=t+L.noiseEvery*(0.7+rand()*0.6); }
    if(t>=decideAt){
      decideAt=t+L.reaction;
      const seg=race.segmentAt(s.position+L.lookahead);
      let want=Math.sign(seg.curve)*Math.min(0.55,Math.abs(seg.curve)*L.lineGain)+noiseOff;
      const hw=Math.min(seg.roadHalfWidth, race.segmentAt(s.position+600).roadHalfWidth);
      if(hw<1) want=Math.max(-(hw-0.12),Math.min(hw-0.12,want));
      if(L.boostAim) race.TRACK.boostPads.forEach((pad,idx)=>{
        const z=pad.at*200;
        if(z>s.position && z-s.position<9000 && !s.boostsHit.includes(idx))
          want=pad.lane+noiseOff*0.4;
      });
      const entry=race.TRACK.marks.shortcutEntry*200;
      const exit=race.TRACK.marks.shortcutExit*200;
      let onBridge=false;
      if(takeBridge && s.position>entry-14000 && s.position<exit){
        const a=race.segmentAt(s.position+1800);
        want=(a.shortcut?a.shortcut.center:0.62)+noiseOff*0.5; onBridge=true;
      }
      const d=want-s.playerX;
      input={left:d<-L.deadband, right:d>L.deadband,
        drift:L.drift && !onBridge && Math.abs(seg.curve)>3.4
          && Math.abs(d)>0.22 && s.surface!=='shortcut'};
      if(rand()<L.mistake){ const tmp=input.left;
        input.left=input.right; input.right=tmp;
        if(!input.left&&!input.right) input[rand()<0.5?'left':'right']=true; }
      if(Math.abs(s.playerX)>0.78 && rand()<L.panicBrake) input={drift:true};
    }
    const front=s.position<race.FRONT_END_SEGMENT*200;
    s=race.stepRace(s,input,dt);
    if(s.falls>lastFalls){ if(front) fallsFront+=s.falls-lastFalls; lastFalls=s.falls; }
    const rank=race.racePosition(s);
    if(rank>lastRank && front) overtakenFront+=rank-lastRank;
    lastRank=rank;
    const dl=danger.dangerLevel(s,race,dangerTuning).level;
    if(front){ peakFront=Math.max(peakFront,dl);
      if(dl>0.35) dangerFrontSecs+=dt; }
    if(s.position>=race.FRONT_END_SEGMENT*200) frontDone=true;
  }
  return {finished:s.phase==='finished', frontDone, rank:s.finishPosition,
    fallsFront, overtakenFront, peakFront, dangerFrontSecs};
}
function batch(dangerTuning){
  const out={};
  for(const lv of Object.keys(LEVELS)){
    const rs=[]; for(let seed=1;seed<=20;seed++) rs.push(run(lv,seed,dangerTuning));
    const avg=(k)=>rs.reduce((a,r)=>a+r[k],0)/rs.length;
    out[lv]={finished:rs.filter(r=>r.finished).length,
      frontDone:rs.filter(r=>r.frontDone).length,
      fallOrOvertakenFront:rs.filter(r=>r.fallsFront>0||r.overtakenFront>0).length,
      avgRank:avg('rank'), avgFallsFront:avg('fallsFront'),
      avgOvertakenFront:avg('overtakenFront'), avgPeakFront:avg('peakFront'),
      avgDangerFrontSecs:avg('dangerFrontSecs')};
  }
  return out;
}
%(body)s
"""


@unittest.skipUnless(shutil.which("node"), "node exercises the shared JS rules")
class PlaytestTuningTests(unittest.TestCase):
    def run_js(self, body):
        script = SIM_JS % {
            "race": json.dumps(str(ROOT / "game" / "race.js")),
            "danger": json.dumps(str(ROOT / "game" / "danger.js")),
            "body": body,
        }
        result = subprocess.run(
            ["node", "-e", script], text=True, capture_output=True)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_front_pace_only_applies_to_the_front(self):
        self.run_js("""
        const assert = require('node:assert/strict');
        assert.equal(race.RIVAL_TUNING.frontPaceScale, 1.02);
        const rivalAt = (seg) => ({...race.RIVAL_DEFS[4],
          position: seg*200, x: 0, speed: 0});
        // On the front the pack runs 2% faster than the old tuning...
        const front = race.rivalTargetSpeed(rivalAt(300), 60000, {});
        const frontOld = race.rivalTargetSpeed(rivalAt(300), 60000,
          {frontPaceScale: 1});
        assert.ok(front > frontOld * 1.015, 'front rivals press harder');
        // ...and from segment 684 on the target speed is bit-for-bit
        // the pre-#32 one: the back of the track is not made harder.
        for (const seg of [684, 800, 1000]) {
          assert.equal(
            race.rivalTargetSpeed(rivalAt(seg), seg*200, {}),
            race.rivalTargetSpeed(rivalAt(seg), seg*200, {frontPaceScale: 1}),
            'back segment ' + seg + ' unchanged');
        }
        // Narrow cliff width is untouched by the tuning.
        assert.ok(race.NARROW_ZONES.every(z => z.halfWidth === 0.60));
        """)

    def test_simulated_playtesters_finish_and_meet_danger(self):
        self.run_js("""
        const assert = require('node:assert/strict');
        const b = batch(undefined);
        // Majority -- in fact every simulated level, every seed --
        // gets through the front levels and finishes the race.
        for (const lv of ['novice', 'casual', 'skilled']) {
          assert.equal(b[lv].frontDone, 20, lv + ' clears the front');
          assert.equal(b[lv].finished, 20, lv + ' finishes');
        }
        // Novices really do fall or get overtaken on the front in
        // the large majority of runs (measured 18/20 after tuning),
        // and the danger signal peaks high enough to feel.
        assert.ok(b.novice.fallOrOvertakenFront >= 14,
          'novice danger runs: ' + b.novice.fallOrOvertakenFront);
        assert.ok(b.novice.avgFallsFront >= 0.4,
          'novice falls/front: ' + b.novice.avgFallsFront);
        assert.ok(b.novice.avgOvertakenFront >= 2,
          'novice overtaken/front: ' + b.novice.avgOvertakenFront);
        assert.ok(b.novice.avgPeakFront >= 0.7,
          'novice danger peak: ' + b.novice.avgPeakFront);
        // Ordinary and skilled lines still register real tension on
        // the front instead of cruising in silence.
        assert.ok(b.casual.avgPeakFront >= 0.4,
          'casual danger peak: ' + b.casual.avgPeakFront);
        assert.ok(b.skilled.avgPeakFront >= 0.35,
          'skilled danger peak: ' + b.skilled.avgPeakFront);
        assert.ok(b.skilled.avgDangerFrontSecs > 0,
          'skilled danger seconds: ' + b.skilled.avgDangerFrontSecs);
        // Novices are pressed but not crushed: they still beat some
        // of the pack on average.
        assert.ok(b.novice.avgRank < 5, 'novice avg rank: ' + b.novice.avgRank);
        """)

    def test_weak_and_off_thrill_still_finish(self):
        self.run_js("""
        const assert = require('node:assert/strict');
        // #31 weak visuals (intensity 0.55) and off (0) change only
        // the feedback: every simulated level still finishes, the
        // peak scales down, and off is exactly silent.
        const weak = batch({intensity: 0.55});
        const off = batch({intensity: 0});
        for (const lv of ['novice', 'casual', 'skilled']) {
          assert.equal(weak[lv].finished, 20, lv + ' finishes on weak');
          assert.equal(off[lv].finished, 20, lv + ' finishes on off');
          assert.equal(off[lv].avgPeakFront, 0, lv + ' silent on off');
          assert.ok(weak[lv].avgPeakFront > 0, lv + ' still warns on weak');
        }
        """)


if __name__ == "__main__":
    unittest.main()
