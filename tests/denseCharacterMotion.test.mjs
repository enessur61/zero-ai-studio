import assert from 'node:assert/strict';
import {test} from 'node:test';
import {encodeDenseBodyCue,denseBodyTrack,sampleDenseBody} from '../lib/denseMotionTrack.mjs';
import {actorBodyAt,groundContactMode,solveGroundedLimb,groundedLimb2d,solveMotionLimb} from '../lib/actorMotionTrack.mjs';
import {bvhToDenseBodyCue,bvhToBodyCue,canAttachBvh,attachBvhCue} from '../lib/bvhMotionImport.mjs';
import {actorFaceAt} from '../lib/actorFaceTrack.mjs';
import {directedSpatialCamera} from '../lib/spatialStage.mjs';

const near=(a,b,tol=1e-6)=>Math.abs(a-b)<tol;
const len=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const bodyRows=Array.from({length:240},(_,i)=>[Math.round(100*Math.sin(i/8)),i%101,...Array.from({length:12},(_,j)=>Math.round(100*Math.sin(i/4+j)))]);
test('packed 240-frame motion round trips and uses linear sampling',()=>{
  const cue=encodeDenseBodyCue(bodyRows,14),track=denseBodyTrack(cue);
  assert.equal(track.count,240);assert.equal(cue.length,6739);
  for(let i=0;i<240;i++){
    const sample=sampleDenseBody(track,i/239),actual=[sample.lean,sample.crouch,...sample.leftHand,...sample.rightHand,...sample.leftFoot,...sample.rightFoot];
    assert.ok(actual.every((v,j)=>near(v,bodyRows[i][j]/100)));
    assert.deepEqual(actorBodyAt(cue,i/239,'speak'),sample);
  }
  const short=encodeDenseBodyCue([Array(14).fill(0),Array(14).fill(100)],14);
  assert.ok(near(actorBodyAt(short,.25,'speak').leftHand[0],.25));
  assert.equal(actorBodyAt(cue,.5,'door'),undefined);
  assert.equal(actorBodyAt(cue+' Körperspur: invalid.',.5,'speak'),undefined);
  assert.equal(actorBodyAt('Körperspur HD: 14:zz. Choreografie: dialog.',.5,'speak',1),undefined);
  assert.equal(denseBodyTrack(cue+' '+cue),undefined);
  assert.equal(denseBodyTrack(short.replace('6464','ff64')),undefined);
  assert.throws(()=>encodeDenseBodyCue([...bodyRows,bodyRows[0]],14));
  assert.throws(()=>encodeDenseBodyCue([Array(14).fill(-100),Array(14).fill(0)],14));
});
const joint=(name,offset,children='')=>'JOINT '+name+' { OFFSET '+offset+' CHANNELS 3 Zrotation Xrotation Yrotation '+(children||'End Site { OFFSET 0 .1 0 }')+' } ';
const limb=(name,offset,pole,poleOffset,end,endOffset)=>joint(name,offset,joint(pole,poleOffset,joint(end,endOffset)));
const hierarchy='HIERARCHY ROOT Hips { OFFSET 0 0 0 CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation '+
 limb('LeftArm','-1 0 0','LeftForeArm','-.6 0 0','LeftHand','-.4 0 0')+
 limb('RightArm','1 0 0','RightForeArm','.6 0 0','RightHand','.4 0 0')+
 limb('LeftUpLeg','-.5 0 0','LeftLeg','0 -1 0','LeftFoot','0 -1 0')+
 limb('RightUpLeg','.5 0 0','RightLeg','0 -1 0','RightFoot','0 -1 0')+' }';
const source=(count)=>hierarchy+' MOTION Frames: '+count+' Frame Time: 0.033333 '+Array.from({length:count},(_,i)=>{
 const f=Array(42).fill(0);f[6]=45*Math.sin(i/9);f[9]=60*Math.sin(i/7);f[24]=30*Math.sin(i/5);return f.join(' ');
}).join(' ');
test('BVH mapping retains elbow and knee hints and fits scene budget',()=>{
 const full=bvhToDenseBodyCue(source(180));assert.equal(full.keyframes,128);assert.equal(full.channels,26);
 const track=denseBodyTrack(full.cue);assert.equal(track.count,128);
 const a=actorBodyAt(full.cue,0,'walk'),b=actorBodyAt(full.cue,.23,'walk');
 assert.deepEqual(a.leftElbow,[0,0,0]);assert.ok(b.leftElbow.some(x=>Math.abs(x)>.01));
 assert.ok(b.leftKnee.some(x=>Math.abs(x)>.01));
 assert.equal(bvhToBodyCue(source(180)).keyframes,12);
 const short=bvhToDenseBodyCue(source(180),1000);assert.ok(short.cue.length<=1000&&short.keyframes<128);
 const base=bvhToDenseBodyCue(source(180).replace('LeftForeArm','Unknown'));assert.equal(base.channels,14);assert.equal(base.keyframes,180);
 assert.throws(()=>bvhToDenseBodyCue(source(180),30));
 const p={directorMode:'storyboard',assets:[]},s={characterIds:['elias'],videoPrompt:'Elias spricht.'};
 assert.equal(canAttachBvh(s,p),true);
 assert.equal(canAttachBvh({...s,videoPrompt:attachBvhCue(s.videoPrompt,full.cue)},p),false);
});
test('floor constraints and standing foot lock preserve feasible contact',()=>{
 assert.equal(groundContactMode('Bodenkontakt: fixiert.','speak'),'fixed');
 assert.equal(groundContactMode('Bodenkontakt: fixiert.','walk'),'floor');
 assert.equal(groundContactMode('Bodenkontakt: fixiert.','phone'),undefined);
 assert.equal(groundContactMode('Bodenkontakt: fixiert. Bodenkontakt: stabil.','speak'),undefined);
 for(let i=0;i<100;i++){
   const start=[0,.7,0],target=[Math.sin(i)*2,-.4,Math.cos(i)*2],r=solveGroundedLimb(start,target,[.1,.4,.2],.44,.42,.13);
   assert.ok(r&&near(r.end[1],.13));assert.ok(near(len(start,r.joint),.44));assert.ok(near(len(r.joint,r.end),.42));
   const flat=groundedLimb2d([0,0],[.1,.8],[.2,.4],[Math.sin(i),Math.cos(i),0],.2,.45,.45,.8,'fixed');
   assert.ok(flat&&near(flat.end[0],.1)&&near(flat.end[1],.8));assert.ok(near(len([0,0],flat.joint),.45));
 }
 assert.equal(solveGroundedLimb([0,0,0],[0,1,0],[1,0,0],.2,.2,2),undefined);
 const a=solveMotionLimb([0,0,0],[0,.6,0],[1,.3,0],.5,.5),b=solveMotionLimb([0,0,0],[0,.6,0],[-1,.3,0],.5,.5);
 assert.ok(a.joint[0]>0&&b.joint[0]<0);
});
test('camera and face direction preserve explicit overrides and protected shots',()=>{
 const baseline={eye:[0,1,-3],target:[0,1,0]},cue='Kameraregie: annäherung.';
 const start=directedSpatialCamera(cue,baseline,.2,.4,'speak',0),end=directedSpatialCamera(cue,baseline,.2,.4,'speak',1);
 assert.ok(len(end.eye,end.target)<len(start.eye,start.target));
 assert.equal(directedSpatialCamera(cue,baseline,.2,.4,'phone',.5),baseline);
 assert.equal(directedSpatialCamera(cue,baseline,.2,.4,'speak',.5,true),baseline);
 assert.equal(directedSpatialCamera(cue+' Kameraregie: verfolgen.',baseline,0,0,'walk',.5),baseline);
 const a=directedSpatialCamera('Kameraregie: verfolgen.',baseline,-.5,.9,'walk',0),b=directedSpatialCamera('Kameraregie: verfolgen.',baseline,.26,.2,'walk',1);
 assert.ok(near(b.target[0]-a.target[0],.76));assert.ok(near(b.target[2]-a.target[2],-.7));
 assert.ok(actorFaceAt('Mimik: dialog.',.4,.8).brow>actorFaceAt('Mimik: dialog.',.4,0).brow);
 assert.equal(actorFaceAt('Mimik: dialog. Mimikspur: invalid.',.5,1),undefined);
 for(let i=0;i<=100;i++){const f=actorFaceAt('Mimik: spannung.',i/100);assert.ok(Object.values(f).every(v=>Number.isFinite(v)&&Math.abs(v)<=1));}
});
