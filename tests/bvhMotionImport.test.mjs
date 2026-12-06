import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBvh,sampleBvh,bvhToBodyCue,canAttachBvh,attachBvhCue,MAX_BVH_BYTES } from '../lib/bvhMotionImport.mjs';
import { actorBodyAt } from '../lib/actorMotionTrack.mjs';

const skeleton='HIERARCHY ROOT Hips { OFFSET 0 0 0 CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation '+
  'JOINT LeftArm { OFFSET -1 0 0 CHANNELS 3 Zrotation Xrotation Yrotation JOINT LeftHand { OFFSET -1 0 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET -.2 0 0 } } } '+
  'JOINT RightHand { OFFSET 2 0 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET .2 0 0 } } '+
  'JOINT LeftFoot { OFFSET -.5 -2 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET 0 -.2 0 } } '+
  'JOINT RightFoot { OFFSET .5 -2 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET 0 -.2 0 } } }';
const frame=(angle,x=0)=>[x,0,0,0,0,0,angle,0,0,...Array(12).fill(0)].join(' ');
const source=(a=0,b=90)=>skeleton+' MOTION Frames: 2 Frame Time: 0.033333 '+frame(a)+' '+frame(b,10);
const approx=(a,b)=>Math.abs(a-b)<1e-6;
test('BVH hierarchy and quaternion interpolation produce expected world motion',()=>{
  const clip=parseBvh(source());assert.equal(clip.joints.length,6);assert.equal(clip.channels,21);
  const p=sampleBvh(clip,.5),r=p[2].position;
  assert.ok(approx(r[0],5-1-Math.SQRT1_2));assert.ok(approx(r[1],-Math.SQRT1_2));
  const wrap=sampleBvh(parseBvh(source(170,-170)),.5)[2].position;
  assert.ok(approx(wrap[0],5));assert.ok(approx(wrap[1],0));
  for(let i=0;i<=100;i++){const world=sampleBvh(clip,i/100);assert.ok(world.every(j=>j.position.every(Number.isFinite)&&approx(Math.hypot(...j.rotation),1)));}
});
test('retargeted BVH cue is consumed by existing body runtime, ignoring translation',()=>{
  const imported=bvhToBodyCue(source());assert.equal(imported.frames,2);assert.equal(imported.keyframes,2);
  const context='Elias spricht. Renderstil: Figur 2D. '+imported.cue;
  const a=actorBodyAt(context,0,'speak'),b=actorBodyAt(context,1,'speak');
  assert.deepEqual(a.leftHand,[0,0,0]);assert.ok(b.leftHand[0]>.4&&b.leftHand[1]<-.4);
  assert.deepEqual(b.rightHand,[0,0,0]);assert.deepEqual(b.leftFoot,[0,0,0]);assert.equal(actorBodyAt(context,.5,'door'),undefined);
  assert.equal(attachBvhCue('Elias spricht',imported.cue),'Elias spricht. '+imported.cue);
  assert.throws(()=>attachBvhCue(context,imported.cue));
});
test('bounded parser rejects invalid or ambiguous inputs',()=>{
  for(const value of [source().replace('Frames: 2','Frames: 3'),source().replace('0.033333','0'),source()+' 0',source().replace('LeftArm','LeftHand'),source().replace('Zrotation Xrotation Yrotation','Zrotation Zrotation Yrotation'),source().replace('-.2','Infinity'),'x'.repeat(MAX_BVH_BYTES+1)])assert.throws(()=>parseBvh(value));
  assert.throws(()=>bvhToBodyCue(source().replace('RightFoot','Unknown')));
  const scene={characterIds:['elias'],videoPrompt:'Elias spricht. Renderstil: Figur 2D.'},project={directorMode:'storyboard',assets:[]};
  assert.equal(canAttachBvh(scene,project),true);
  for(const s of [{...scene,characterIds:['a','b']},{...scene,videoUrl:'blob:x'},{...scene,imageUrl:'x'},{...scene,videoPrompt:'Körperspur: x.'}])assert.equal(canAttachBvh(s,project),false);
  assert.equal(canAttachBvh(scene,{...project,directorMode:'ltx-full'}),false);
  assert.equal(canAttachBvh(scene,{...project,assets:[{type:'video'}]}),false);
});
test('local automatic choreography honors explicit cues, dialogue PCM and prop gates',()=>{
  const cue='Elias spricht. Choreografie: dialog.';
  assert.equal(actorBodyAt(cue,.4,'speak',0).leftHand[1],0);
  assert.ok(actorBodyAt(cue,.4,'speak',.8).leftHand[1]>.5);
  assert.equal(actorBodyAt(cue,.4,'door',.8),undefined);
  assert.equal(actorBodyAt(cue+' Choreografie: ruhig.',.4,'speak',1),undefined);
  assert.equal(actorBodyAt(cue+' Körperspur: invalid.',.4,'speak',1),undefined);
  for(const mode of ['ruhig','dialog','dynamisch'])for(let i=0;i<=100;i++){
    const b=actorBodyAt('Choreografie: '+mode+'.',i/100,'speak',.7);
    assert.ok([b.lean,b.crouch,...b.leftHand,...b.rightHand,...b.leftFoot,...b.rightFoot].every(v=>Number.isFinite(v)&&Math.abs(v)<=1));
  }
});
