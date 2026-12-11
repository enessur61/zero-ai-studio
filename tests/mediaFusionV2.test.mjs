import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorFaceAt } from '../lib/actorFaceTrack.mjs';
import { speechCaptionBoundaries } from '../lib/speechCaptionTiming.mjs';
import { compileLocalEdit, localTransitionKind, drawLocalTransition } from '../lib/localSceneEdit.mjs';

test('authored motion is deterministic, bounded and exact at keys',()=>{
  const text='Elias spricht. Mimikspur: 0:-100:0:100:-100 | 50:0:100:0:0 | 100:100:-100:100:100.';
  assert.deepEqual(actorFaceAt(text,0),{gaze:-1,brow:0,eyes:1,head:-1});
  assert.deepEqual(actorFaceAt(text,.5),{gaze:0,brow:1,eyes:0,head:0});
  assert.deepEqual(actorFaceAt(text,1),{gaze:1,brow:-1,eyes:1,head:1});
  for(let i=0;i<=1000;i++){
    const p=i/1000,a=actorFaceAt(text,p);
    assert.deepEqual(a,actorFaceAt(text,p));
    assert.ok(a.eyes>=0&&a.eyes<=1&&Math.abs(a.gaze)<=1&&Math.abs(a.brow)<=1&&Math.abs(a.head)<=1);
  }
  for(const s of ['Mimikspur: 1:0:0:100:0 | 100:0:0:100:0.',
    'Mimikspur: 0:0:0:100:0 | 0:0:0:100:0 | 100:0:0:100:0.',
    'Mimikspur: 0:101:0:100:0 | 100:0:0:100:0.',
    'Kein Mimikspur: 0:0:0:100:0 | 100:0:0:100:0.',text+' '+text,'x'.repeat(8193)])assert.equal(actorFaceAt(s,.4),undefined);
});
test('dip to black honors local-only gate and restores canvas state',()=>{
  const plan=compileLocalEdit('Bildwechsel: schwarzblende.');
  assert.equal(plan.transition,'schwarzblende');
  assert.equal(localTransitionKind(plan,true,false,false),undefined);
  assert.equal(localTransitionKind(plan,false,true,false),undefined);
  assert.equal(localTransitionKind(plan,false,false,true),undefined);
  assert.equal(localTransitionKind(plan,false,false,false),'schwarzblende');
  let depth=0,alpha=[],paint=[];
  const ctx={globalAlpha:.7,save(){depth++;this.old=this.globalAlpha},restore(){depth--;this.globalAlpha=this.old},fillRect(){alpha.push(this.globalAlpha)}};
  for(const p of [0,.25,.5,.75,1])drawLocalTransition(ctx,360,640,'schwarzblende',p,a=>paint.push(a));
  assert.deepEqual(alpha,[.5,1,.5]);assert.deepEqual(paint,[1,1]);assert.equal(depth,0);assert.equal(ctx.globalAlpha,.7);
});
test('speech activity redistributes estimates without dropping captions',()=>{
  const activity=new Float32Array(100);activity.fill(.8,5,20);activity.fill(.8,65,95);
  const b=speechCaptionBoundaries([10,10],90,5,activity);
  assert.ok(b[0]>45&&b[0]<75);assert.equal(b[1],90);
  assert.equal(speechCaptionBoundaries([10,10],90,5,new Float32Array(100)),undefined);
  assert.equal(speechCaptionBoundaries([10,10],90,5,new Float32Array(10)),undefined);
  for(let n=2;n<40;n++){
    const bounds=speechCaptionBoundaries(Array(n).fill(1),90,5,activity);
    if(bounds){assert.equal(bounds.length,n);assert.equal(bounds.at(-1),90);assert.ok(bounds.every((v,i)=>v>(bounds[i-1]??0)));}
  }
});
