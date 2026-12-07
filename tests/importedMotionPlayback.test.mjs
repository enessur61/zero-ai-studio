import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeDenseBodyCue,denseBodyTrack,sampleDenseBody} from '../lib/denseMotionTrack.mjs';
import {appendImportedMotionTiming,motionSourceDuration,motionPlaybackProgress} from '../lib/motionPlayback.mjs';
const row=(stride,v)=>Array(stride).fill(v);
const cue=encodeDenseBodyCue([row(14,0),row(14,50),row(14,100)],14);
const timed=appendImportedMotionTiming(cue,2,'speak');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} vs ${b}`);
test('native timing round trips in actual dense body compiler with exact legacy behavior',()=>{
  assert.equal(motionSourceDuration(timed),2000);
  const original=denseBodyTrack(cue), track=denseBodyTrack(timed);
  assert.deepEqual(track.data,original.data); assert.equal(track.sourceDurationMs,2000); assert.equal(original.sourceDurationMs,undefined);
  near(sampleDenseBody(original,.25,8,'speak').lean,.25);
  near(sampleDenseBody(track,.25,8,'speak').lean,1);
  near(sampleDenseBody(track,.125,8,'speak').lean,.5);
  assert.deepEqual(sampleDenseBody(track,.25,8,'speak'),sampleDenseBody(track,1,8,'speak'));
});
test('elapsed body time is invariant across longer cuts; shorter cut fits complete source',()=>{
  const track=denseBodyTrack(timed);
  for(const duration of [2,3,8,80,1200]) for(let i=0;i<=200;i++){
    const sec=i/100;
    near(sampleDenseBody(track,sec/duration,duration,'reaction').lean,sampleDenseBody(track,sec/2,2,'reaction').lean);
  }
  near(sampleDenseBody(track,.5,1,'speak').lean,.5);
  near(sampleDenseBody(track,1,1,'speak').lean,1);
});
test('all 26 channels including elbow and knee targets use same source time, bounds preserved',()=>{
  const source=encodeDenseBodyCue([row(26,0),row(26,100)],26);
  const track=denseBodyTrack(appendImportedMotionTiming(source,1.5,'reaction'));
  const frame=sampleDenseBody(track,.25,3,'reaction');
  assert.deepEqual(frame.leftElbow,[.5,.5,.5]); assert.deepEqual(frame.rightKnee,[.5,.5,.5]);
  for(let i=0;i<=1000;i++){const f=sampleDenseBody(track,i/1000,3,'reaction');assert.ok(Object.values(f).flat().every(v=>Number.isFinite(v)&&v>=0&&v<=1));}
});
test('walk, other actions, absent duration and invalid clocks retain normalized legacy timing',()=>{
  const track=denseBodyTrack(timed);
  for(const a of ['walk','phone','door',undefined]) near(sampleDenseBody(track,.25,8,a).lean,.25);
  for(const d of [undefined,0,-1,NaN,Infinity,1201]) near(sampleDenseBody(track,.25,d,'speak').lean,.25);
  assert.equal(appendImportedMotionTiming(cue,2,'walk'),cue);
  assert.equal(appendImportedMotionTiming(cue,.1,'speak'),cue);
});
test('malformed, repeated and out-of-range timing cues never activate a timed track',()=>{
  for(const tail of ['Kein Bewegungszeit: 2000 ms.','Bewegungszeit: 249 ms.','Bewegungszeit: 120001 ms.','Bewegungszeit: 2000 ms. Bewegungszeit: 3000 ms.','Bewegungszeit: 2000 ms und mehr.','Bewegungszeit: 2 Sekunden.']){
    const t=denseBodyTrack(cue+' '+tail);assert.equal(t.sourceDurationMs,undefined);near(sampleDenseBody(t,.25,8,'speak').lean,.25);
  }
  assert.throws(()=>appendImportedMotionTiming(timed,2,'speak'));
  assert.throws(()=>appendImportedMotionTiming('other.',2,'speak'));
  assert.equal(motionPlaybackProgress(NaN,8,2000,'speak'),0);
});

test('original Hermite kernel smooths motion between exact imported samples without channel overshoot',()=>{
  const rows=[row(26,0),row(26,70),row(26,20),row(26,20),row(26,100)];
  const track=denseBodyTrack(appendImportedMotionTiming(encodeDenseBodyCue(rows,26),4,'reaction'));
  assert.equal(track.tangents.length,130);
  for(let i=0;i<rows.length;i++) near(sampleDenseBody(track,i/4,4,'reaction').lean,rows[i][0]/100);
  for(let i=0;i<4;i++) for(let j=0;j<=250;j++) {
    const values=Object.values(sampleDenseBody(track,(i+j/250)/4,4,'reaction')).flat();
    const lo=Math.min(rows[i][0],rows[i+1][0])/100,hi=Math.max(rows[i][0],rows[i+1][0])/100;
    assert.ok(values.every(v=>Number.isFinite(v)&&v>=lo-1e-10&&v<=hi+1e-10));
  }
  const eps=1e-6;
  const at=t=>sampleDenseBody(track,t,4,'reaction').lean;
  near(at(0),0);assert.ok(Math.abs((at(eps)-at(0))/eps)<.001);
  assert.ok(Math.abs((at(1)-at(1-eps))/eps)<.001);
  for(const t of [.25,.5,.75])assert.ok(Math.abs((at(t+eps)-at(t))/eps-(at(t)-at(t-eps))/eps)<.001);
  assert.equal(sampleDenseBody(track,.125,4,'walk').lean,.35);
  assert.notEqual(sampleDenseBody(track,.0625,4,'reaction').lean,sampleDenseBody(track,.0625,4,'walk').lean);
});
