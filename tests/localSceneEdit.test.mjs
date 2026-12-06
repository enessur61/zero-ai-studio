import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileLocalEdit, focusedCover, localTransitionKind, drawLocalTransition } from '../lib/localSceneEdit.mjs';

test('standalone editing cues are bounded and resolve conflicts independently',()=>{
  assert.deepEqual(compileLocalEdit('Motivfokus: links. Bildwechsel: Iris.'),{focus:'links',transition:'iris'});
  assert.equal(compileLocalEdit('Kein Motivfokus: links. Bildwechsel: Iris. Bildwechsel: wischen links.'),undefined);
  assert.equal(compileLocalEdit('x'.repeat(8193)),undefined);
  assert.deepEqual(compileLocalEdit('Motivfokus: links. Motivfokus: rechts. Bildwechsel: wischen rechts.'),{focus:undefined,transition:'wischen rechts'});
});
test('focus keeps the full viewport covered for portrait and landscape media',()=>{
  for(const [w,h] of [[360,640],[640,360],[480,480]])for(const [sw,sh] of [[1920,1080],[1080,1920],[800,800]])for(const z of [1,1.02,1.14,1.16]){
    const scale=Math.max(w/sw,h/sh)*z,dw=sw*scale,dh=sh*scale;
    for(const f of ['links','rechts','oben','unten','mitte'])for(const x of [-.06,0,.06])for(const y of [-.06,0,.06]){
      const q=focusedCover(f,w,h,dw,dh,x,y);assert.ok(q.x<=1e-8&&q.y<=1e-8&&q.x+dw>=w-1e-8&&q.y+dh>=h-1e-8);
    }
  }
  assert.ok(focusedCover('links',360,640,1200,640,0,0).x>focusedCover('rechts',360,640,1200,640,0,0).x);
  assert.deepEqual(focusedCover(undefined,360,640,1200,640,.02,0),{x:-412.8,y:0});
});
test('masks never apply to strict or real-video transitions',()=>{
  const plan=compileLocalEdit('Bildwechsel: Iris.');
  for(const strict of [false,true])for(const prev of [false,true])for(const next of [false,true])assert.equal(localTransitionKind(plan,strict,prev,next),strict||prev||next?undefined:'iris');
});
test('real spatial masks have bounded monotonic geometry and exact endpoints',()=>{
  let depth=0,mask,painted=[];const ctx={save(){depth++},restore(){depth--},beginPath(){},clip(){},arc(...v){mask=v},rect(...v){mask=v}};
  for(const kind of ['wischen links','wischen rechts','iris']){
    let last=0;
    for(let i=1;i<100;i++){painted=[];drawLocalTransition(ctx,360,640,kind,i/100,a=>painted.push(a));assert.deepEqual(painted,[1]);assert.equal(depth,0);const size=mask[2];assert.ok(Number.isFinite(size)&&size>=last);last=size;}
    painted=[];drawLocalTransition(ctx,360,640,kind,0,a=>painted.push(a));assert.deepEqual(painted,[]);drawLocalTransition(ctx,360,640,kind,1,a=>painted.push(a));assert.deepEqual(painted,[1]);
  }
  painted=[];drawLocalTransition(ctx,360,640,undefined,.4,a=>painted.push(a));assert.deepEqual(painted,[.4]);
  assert.throws(()=>drawLocalTransition(ctx,360,640,'iris',.5,()=>{throw Error('paint')}),/paint/);assert.equal(depth,0);
});
