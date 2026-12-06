import assert from 'node:assert/strict';
import {test} from 'node:test';
import {drawNarrativeScene3d} from '../lib/narrativeScene3d.ts';
import {narrativeCostumeAccent} from '../lib/narrativeActionMotion.ts';
import {ensembleAccent} from '../lib/ensembleStage.mjs';

const cast=['elias','elena'];
const prefix='Renderstil: Raum 3D. Elias spricht. ';
function render(text,p=.45,ids=cast,voice,characterKey, width=360,height=640){
 let stack=0;const ops=[],shadows=[];
 const record=(...args)=>{if(!args.every(Number.isFinite))throw Error('nonfinite projected coordinates');ops.push(args);};
 const ctx={globalAlpha:.65,save(){stack++},restore(){stack--},fillRect:record,strokeRect:record,moveTo:record,lineTo:record,
  ellipse(...args){record(...args);shadows.push(args.slice(0,2));},beginPath(){},closePath(){},fill(){},stroke(){},
  createRadialGradient(){return{addColorStop(){}}},measureText(t){return{width:t.length*9}},fillText(t,...args){record(...args)}};
 assert.equal(drawNarrativeScene3d(ctx,width,height,p,text,8,'Werkhalle','',0,characterKey,ids,voice),true);
 assert.equal(stack,0);assert.equal(ctx.globalAlpha,.65);
 return {ops,shadows};
}
test('real shared 3D renderer paints two figures in portrait and landscape, independent voice and role geometry',()=>{
 const single=render(prefix,.45,['elias'],undefined,'elias'),duo=render(prefix+'Ensemble: dialog.');
 assert.equal(single.shadows.length,1);assert.equal(duo.shadows.length,2);
 assert.ok(duo.ops.length>single.ops.length*1.35);
 for(const [w,h] of [[360,640],[640,360]]){
  const first=render(prefix+'Ensemble: begegnung.',0,cast,undefined,undefined,w,h);
  const last=render(prefix+'Ensemble: begegnung.',1,cast,undefined,undefined,w,h);
  assert.equal(first.shadows.length,2);assert.equal(last.shadows.length,2);
  assert.ok(first.shadows.every(s=>s[0]>0&&s[0]<w)&&last.shadows.every(s=>s[0]>0&&s[0]<w));
  assert.notDeepEqual(first.ops,last.ops);
 }
 const context=prefix+'Ensemble: dialog.';
 const left=render(context,.45,cast,{speakerId:'elias',amplitude:.8});
 const right=render(context,.45,cast,{speakerId:'elena',amplitude:.8});
 assert.notDeepEqual(left.ops,right.ops);assert.notDeepEqual(left.ops,duo.ops);
 assert.deepEqual(render(context,.45,cast,{speakerId:'narrator',amplitude:1}),duo);
 assert.notDeepEqual(render(context+' Rolle 2 Mimik: spannung.').ops,duo.ops);
 for(const id of cast)assert.equal(ensembleAccent(id),narrativeCostumeAccent(id));
});
test('protected phone action retains single actor and unassigned mouth behavior',()=>{
 const phone='Renderstil: Raum 3D. Elias liest sein Handy.';
 const a=render(phone),b=render(phone+' Ensemble: dialog.',.45,cast,{speakerId:'elias',amplitude:1});
 assert.deepEqual(a,b);assert.equal(b.shadows.length,1);
});
