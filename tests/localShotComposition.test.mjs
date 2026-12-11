import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paintLocalShot, singleSceneCharacterKey } from '../lib/localShotComposition.mjs';
import { stageCostume } from '../lib/cinematicPerformance.mjs';
import { narrativeCostumeAccent } from '../lib/narrativeActionMotion.ts';
import { drawNarrativeScene3d } from '../lib/narrativeScene3d.ts';
import { compileVisualEffects, drawVisualEffects } from '../lib/proceduralMedia.mjs';
import { createSceneLayerRenderer } from '../lib/sceneLayer.ts';
import { drawLocalTransition } from '../lib/localSceneEdit.mjs';

function trace() {
  let stack=[], ops=[], transform=0;
  const record=(tag,...v)=>{assert.ok(v.filter(x=>typeof x==='number').every(Number.isFinite));ops.push([tag,transform,...v]);};
  const gradient=(...v)=>{record('gradient',...v);return {addColorStop(...a){record('stop',...a)}};};
  return {ops,globalAlpha:1,globalCompositeOperation:'source-over',depth:()=>stack.length,transform:()=>transform,
    save(){stack.push([transform,this.globalAlpha,this.globalCompositeOperation,this.fillStyle]);},
    restore(){[transform,this.globalAlpha,this.globalCompositeOperation,this.fillStyle]=stack.pop();},
    translate(...v){transform++;record('translate',...v)},scale(...v){transform++;record('scale',...v)},
    beginPath(){},closePath(){},stroke(){},fill(){record('fill',this.fillStyle);},clip(){record('clip')},rect(...v){record('mask',...v)},
    fillRect(...v){record('rect',...v)},strokeRect(...v){record('strokeRect',...v)},moveTo(...v){record('move',...v)},lineTo(...v){record('line',...v)},
    arc(...v){record('arc',...v)},ellipse(...v){record('ellipse',...v)},createLinearGradient:gradient,createRadialGradient:gradient,
    measureText(t){return {width:t.length*9}},fillText(t,...v){record('text',t,...v)}
  };
}
test('camera-space geometry and screen-space finishing are isolated even on throw',()=>{
  const ctx=trace();paintLocalShot(ctx,360,640,{zoom:1.16,x:.03,y:0},c=>{assert.equal(c.transform(),3);},c=>{assert.equal(c.transform(),0);});
  assert.equal(ctx.depth(),0);assert.throws(()=>paintLocalShot(ctx,360,640,{zoom:1.16,x:0,y:0},()=>{throw Error('paint')},()=>assert.fail()),/paint/);assert.equal(ctx.depth(),0);
});
test('single character identity is shared with stable 3D accents; ambiguous cast stays unassigned',()=>{
  assert.equal(singleSceneCharacterKey(['elias']),'elias');for(const ids of [undefined,[],['elias','other'],[''],[' x ']])assert.equal(singleSceneCharacterKey(ids),undefined);
  assert.deepEqual(stageCostume(),{sleeve:[44,54,67],hood:[27,35,48]});
  const variants=new Set();for(const id of ['elias','anna','mira','jon','leo','max','nora','sam']){
    const accent=narrativeCostumeAccent(id),costume=stageCostume(accent);assert.deepEqual(costume.sleeve,[1,3,5].map(i=>parseInt(accent.slice(i,i+2),16)));assert.deepEqual(costume,stageCostume(accent));variants.add(costume.sleeve.join(','));
  }
  assert.ok(variants.size>1);
});
test('unified 3D scene, lighting, gestures, effects and iris use one existing shot layer',()=>{
  const ctx=trace(),layer=createSceneLayerRenderer(360,640,()=>{assert.fail('opaque layer should not allocate')});
  const prompt='Renderstil: Raum 3D. Elias spricht. Figurenbewegung: Gelenke. Kameraperspektive: halbnah. Raumausstattung: Labor. Lichtregie: Suchlicht. Sprechgestik: ausdrucksstark. Bildeffekt: Regen. Farblook: kühl. Nachbearbeitung: Lichtsaum.';
  const plan=compileVisualEffects(prompt,1),shot=(p,alpha)=>layer.draw(ctx,alpha,c=>paintLocalShot(c,360,640,{zoom:1.16,x:.03,y:0},c=>assert.equal(drawNarrativeScene3d(c,360,640,p,prompt,4,'Labor','',.9,'elias'),true),c=>{assert.equal(c.transform(),0);drawVisualEffects(c,360,640,p,4,plan)}));
  shot(.2,1);const first=JSON.stringify(ctx.ops);ctx.ops.length=0;drawLocalTransition(ctx,360,640,'iris',.5,a=>shot(.7,a));assert.ok(ctx.ops.some(x=>x[0]==='clip'));assert.notEqual(first,JSON.stringify(ctx.ops));assert.equal(ctx.depth(),0);assert.equal(ctx.transform(),0);layer.release();
});
