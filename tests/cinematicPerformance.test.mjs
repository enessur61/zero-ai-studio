import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveLightCue, resolvePostCue, speechGesture, stageLighting, shadeStageFace, drawCinematicFinish } from '../lib/cinematicPerformance.mjs';
import { drawNarrativeAction } from '../lib/narrativeActionMotion.ts';
import { drawNarrativeScene3d } from '../lib/narrativeScene3d.ts';
import { compileVisualEffects, drawVisualEffects } from '../lib/proceduralMedia.mjs';
import { speechMouthFrames, mouthAtFrame } from '../lib/cinematicMotion.ts';
function canvas() {
  const ops=[], stack=[];
  const record=(tag,...v)=>{assert.ok(v.filter(x=>typeof x==='number').every(Number.isFinite));ops.push([tag,...v]);};
  const gradient=(...v)=>{record('gradient',...v);return {addColorStop(...a){record('stop',...a)}};};
  return {ops,stack,globalAlpha:.65,globalCompositeOperation:'multiply',
    save(){stack.push([this.globalAlpha,this.globalCompositeOperation,this.fillStyle]);},
    restore(){[this.globalAlpha,this.globalCompositeOperation,this.fillStyle]=stack.pop();},
    beginPath(){},closePath(){},stroke(){},fill(){record('fill',this.fillStyle);},
    fillRect(...v){record('rect',...v);},strokeRect(...v){record('strokeRect',...v);},
    moveTo(...v){record('move',...v);},lineTo(...v){record('line',...v);},
    arc(...v){record('arc',...v);},ellipse(...v){record('ellipse',...v);},
    createLinearGradient:gradient,createRadialGradient:gradient,
    measureText(t){return {width:t.length*9}},fillText(t,...v){record('text',t,...v)}
  };
}
test('explicit cues conflict safely; long text and negation do not activate',()=>{
  assert.equal(resolveLightCue('Lichtregie: Suchlicht.'),'suchlicht');
  assert.equal(resolveLightCue('Lichtregie: Suchlicht. Lichtregie: Notlicht.'),undefined);
  assert.equal(resolveLightCue('Keine Lichtregie: Suchlicht.'),undefined);
  assert.equal(resolvePostCue('x'.repeat(8193)),undefined);
  assert.equal(resolvePostCue('Nachbearbeitung: Lichtsaum.'),'lichtsaum');
});
test('world-space lights change material shading smoothly with bounded values',()=>{
  for(const mode of ['suchlicht','notlicht','fensterlicht']){
    const a=stageLighting(mode,0,10),b=stageLighting(mode,.15,10);
    assert.notDeepEqual(a,b);assert.deepEqual(a,stageLighting(mode,0,10));
    for(let i=0;i<=120;i++){
      const light=stageLighting(mode,i/120,10);
      assert.ok(Math.abs(Math.hypot(...light.direction)-1)<1e-10);
      for(const normal of [[1,0,0],[-1,0,0],[0,1,0],[0,0,-1]]){
        const c=shadeStageFace([200,130,80],normal,.2,light);
        assert.ok(c.every(x=>Number.isInteger(x)&&x>=0&&x<=255));
      }
    }
  }
  assert.equal(stageLighting(undefined,0,10),undefined);
});
test('actual PCM envelope drives only an explicitly speaking character',()=>{
  const pcm=new Float32Array(4000);pcm.fill(.19,1000,2000);
  const frames=speechMouthFrames({sampleRate:1000,length:4000,numberOfChannels:1,getChannelData:()=>pcm},4,1,20);
  assert.equal(speechGesture('Sprechgestik: ausdrucksstark.','speak',mouthAtFrame(frames,5)),0);
  assert.ok(speechGesture('Sprechgestik: ausdrucksstark.','speak',mouthAtFrame(frames,25))>.8);
  assert.equal(speechGesture('Sprechgestik: ausdrucksstark.','speak',mouthAtFrame(frames,60)),0);
  for(const action of ['walk','door','phone','reaction'])assert.equal(speechGesture('Sprechgestik: ausdrucksstark.',action,1),0);
  assert.equal(speechGesture('Sprechgestik: dezent. Sprechgestik: ausdrucksstark.','speak',1),0);
  assert.ok(speechGesture('Sprechgestik: dezent.','speak',1)<speechGesture('Sprechgestik: ausdrucksstark.','speak',1));
});
test('actual 2D and 3D renderers use gestures but preserve silent/prop poses',()=>{
  for(const spatial of [false,true]){
    const shot=(action,cue,level)=>{
      const ctx=canvas(),text=(spatial?'Renderstil: Raum 3D. ':'')+action+cue;
      const result=spatial?drawNarrativeScene3d(ctx,360,640,.4,text,4,'Flur','',level):drawNarrativeAction(ctx,360,640,.4,text,4,'elias',level,'Flur');
      assert.equal(result,true);assert.equal(ctx.stack.length,0);assert.equal(ctx.globalAlpha,.65);return ctx.ops;
    };
    assert.deepEqual(shot('Elias spricht.','',0),shot('Elias spricht.',' Sprechgestik: ausdrucksstark.',0));
    assert.notDeepEqual(shot('Elias spricht.','',.9),shot('Elias spricht.',' Sprechgestik: ausdrucksstark.',.9));
    for(const action of ['Elias öffnet die Tür.','Elias liest sein Handy.'])assert.deepEqual(shot(action,'',.9),shot(action,' Sprechgestik: ausdrucksstark.',.9));
    if(spatial){
      const base=shot('Elias spricht.','',.9);
      for(const light of ['Suchlicht','Notlicht','Fensterlicht'])assert.notDeepEqual(base,shot('Elias spricht.',' Lichtregie: '+light+'.',.9));
      assert.deepEqual(base,shot('Elias spricht.',' Lichtregie: Suchlicht. Lichtregie: Notlicht.',.9));
    }
  }
});
test('finishing runs in existing effect path and restores Canvas state',()=>{
  for(const post of ['vignette','lichtsaum']){
    const a=canvas(),b=canvas(),plan=compileVisualEffects('Nachbearbeitung: '+post+'. Bildeffekt: Regen.',3);
    assert.equal(plan.post,post);assert.equal(plan.particles.length,44);
    drawVisualEffects(a,360,640,.2,10,plan);drawVisualEffects(b,360,640,.8,10,plan);
    assert.notDeepEqual(a.ops,b.ops);assert.equal(a.stack.length,0);assert.equal(a.globalAlpha,.65);assert.equal(a.globalCompositeOperation,'multiply');
    assert.ok(a.ops.some(x=>x[0]==='gradient'));
  }
  const a=canvas();drawCinematicFinish(a,360,640,0,10,undefined);assert.equal(a.ops.length,0);
});
