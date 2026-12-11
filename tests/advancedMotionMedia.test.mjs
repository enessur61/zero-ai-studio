import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorBodyAt, solveMotionLimb, motionLimb2d, actorPhonemeAt } from '../lib/actorMotionTrack.mjs';
import { localRhythmFrames } from '../lib/localSceneEdit.mjs';

const first=[0,...Array(14).fill(0)].join(':');
const last=[100,100,100,-100,100,0,100,100,100,-100,100,0,100,100,-100].join(':');
const body='Elias spricht. Körperspur: '+first+' | '+last+'.';
const length=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
test('normalized body data has deterministic bounded motion and rejects prop overrides',()=>{
  const start=actorBodyAt(body,0,'speak'),end=actorBodyAt(body,1,'speak');
  assert.equal(start.lean,0);assert.equal(end.lean,1);assert.equal(end.crouch,1);
  assert.deepEqual(end.leftHand,[-1,1,0]);assert.deepEqual(end.rightFoot,[1,1,-1]);
  for(let i=0;i<=200;i++){
    const p=i/200,a=actorBodyAt(body,p,'walk');
    assert.deepEqual(a,actorBodyAt(body,p,'walk'));
    assert.ok([a.lean,a.crouch,...a.leftHand,...a.rightHand,...a.leftFoot,...a.rightFoot].every(v=>Number.isFinite(v)&&Math.abs(v)<=1));
  }
  for(const action of ['door','phone','unknown'])assert.equal(actorBodyAt(body,.5,action),undefined);
  for(const invalid of [body+' '+body,body.replace(last,last.replace('100:100','90:100')),body.replace(first,'0:1'), 'Kein Körperspur: '+first+' | '+last+'.'])assert.equal(actorBodyAt(invalid,.5,'speak'),undefined);
});
test('fixed length analytic skeleton solves reachable and clamped targets in 3D and 2D',()=>{
  for(let i=0;i<180;i++){
    const a=i*Math.PI/90,start=[.1,.2,.3],target=[Math.cos(a)*2,Math.sin(a)*2,.5],pole=[.3,1,.1];
    const q=solveMotionLimb(start,target,pole,.55,.45);
    assert.ok(Math.abs(length(start,q.joint)-.55)<1e-7);
    assert.ok(Math.abs(length(q.joint,q.end)-.45)<1e-7);
    assert.ok(length(start,q.end)<=1+1e-8);
  }
  const exact=solveMotionLimb([0,0,0],[.6,0,0],[0,1,0],.5,.5);
  assert.ok(length(exact.end,[.6,0,0])<1e-8);
  assert.ok(exact.joint[1]>0);
  assert.equal(solveMotionLimb([0,0,0],[0,0,0],[0,1,0],.5,.5),undefined);
  assert.equal(solveMotionLimb([0,0,0],[NaN,0,0],[0,1,0],.5,.5),undefined);
  const plane=motionLimb2d([0,0],[0,1],[1,.5],[1,1,1],.2,.55,.45);
  assert.ok(Math.abs(length([0,0],plane.joint)-.55)<1e-7);
  assert.ok(Math.abs(length(plane.joint,plane.end)-.45)<1e-7);
  assert.ok(plane.end[0]>0&&plane.end[1]<1);
});
test('authored phoneme shapes are amplitude-gated and interpolate near key boundaries',()=>{
  const cue='Elias spricht. Phonemspur: 0:M | 25:A | 50:O | 75:I | 100:RUHE.';
  assert.equal(actorPhonemeAt(cue,0,.8).opening,0);
  assert.equal(actorPhonemeAt(cue,.25,.8).opening,.8);
  assert.ok(actorPhonemeAt(cue,.5,.8).width<actorPhonemeAt(cue,.75,.8).width);
  assert.equal(actorPhonemeAt(cue,1,.8).opening,0);
  for(let i=0;i<=200;i++){
    const p=i/200,shape=actorPhonemeAt(cue,p,.8);
    assert.ok(shape.width>=.5&&shape.width<=1.4&&shape.opening>=0&&shape.opening<=.8);
    assert.deepEqual(actorPhonemeAt(cue,p,0),{width:1,opening:0});
  }
  for(const invalid of [cue+' '+cue,cue.replace(':A',':XX'),cue.replace('100:RUHE','99:RUHE')])assert.equal(actorPhonemeAt(invalid,.5,.8),undefined);
});
test('rhythm only changes an authorized local dissolve and preserves short shot budget',()=>{
  const quick='Schnittrhythmus: kurz.',slow='Schnittrhythmus: lang.';
  assert.equal(localRhythmFrames(quick,13,80,24,false,false,false),4);
  assert.equal(localRhythmFrames(slow,13,80,24,false,false,false),20);
  assert.equal(localRhythmFrames(slow,2,4,24,false,false,false),2);
  assert.equal(localRhythmFrames(slow,0,80,24,false,false,false),0);
  assert.equal(localRhythmFrames(quick+' '+slow,13,80,24,false,false,false),13);
  for(const gates of [[true,false,false],[false,true,false],[false,false,true]])assert.equal(localRhythmFrames(slow,13,80,24,...gates),13);
});
