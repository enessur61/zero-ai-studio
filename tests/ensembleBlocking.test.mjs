import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileEnsemble, ensembleAt, ensembleCamera } from '../lib/ensembleStage.mjs';
import { solveGroundedLimb, actorBodyAt } from '../lib/actorMotionTrack.mjs';
import { distance, rotateY, bezier } from '../src/zero/vendor/gl-matrix/vec3.mjs';
import { prepareLocalStoryboardTools } from '../src/zero/intelligence/storyboardTool.ts';
import { resolveNarrativeAction } from '../lib/narrativeActionIntent.ts';
import { applyFilmStyle, detectFilmStyleIntent } from '../lib/filmStyleIntent.ts';
import { generateDirectorDraftInBatches } from '../server/filmDirectorBatch.ts';
const ids=['elias','mara'];
const base='Renderstil: Raum 3D. Ensemble: begegnung.';
const diagonal=base+' Raumweg: diagonal.';
const options={fullClipMode:false,offlineOnly:true,generateImages:false,styles:['3d-cgi'],styleSource:'explicit',excludedStyles:[]};
const scene=(id,videoPrompt,extra={})=>({id,videoPrompt,durationSec:8,characterIds:ids,imagePrompt:'Actors',narrationText:'Erzähler',subtitleText:'Text',...extra});
const near=(a,b)=>Math.abs(a-b)<1e-8;
const same=(a,b)=>a.every((v,i)=>near(v,b[i]));

test('original gl-matrix rotation and cubic Bézier keep exact endpoints and world pivot',()=>{
  assert.ok(same(rotateY([], [2,3,4], [1,3,4],Math.PI/2),[1,3,3]));
  const a=[0,.13,0],b=[1,.2,0],c=[2,.2,1],d=[3,.13,1];
  assert.deepEqual(bezier([],a,b,c,d,0),a);assert.deepEqual(bezier([],a,b,c,d,1),d);
  assert.ok(same(bezier([],a,b,c,d,.5),[1.5,.1825,.5]));
});
test('actual 3D stage staggered diagonal route plants one foot and never crosses legs',()=>{
  const plan=compileEnsemble(diagonal,ids,'walk');assert.equal(plan.blocking,'diagonal');
  const start=ensembleAt(plan,0),end=ensembleAt(plan,1);let moved=0;
  assert.ok(distance([start[0].x,0,start[0].z],[start[1].x,0,start[1].z])>distance([end[0].x,0,end[0].z],[end[1].x,0,end[1].z]));
  assert.notEqual(start[0].z,start[1].z);assert.notEqual(start[0].z,end[0].z);
  for(let f=0;f<=240;f++){
    const p=f/240,actors=ensembleAt(plan,p),cam=ensembleCamera(actors);
    assert.ok(actors[1].x-actors[0].x>=1.29);
    assert.ok([...cam.eye,...cam.target].every(Number.isFinite));
    for(const [i,actor] of actors.entries()){
      const side=i===0?-1:1,first=side<0?1:0;
      assert.ok(actor.feet[1][0]>actor.feet[0][0]+.1);
      assert.ok(actor.feet.some(foot=>near(foot[1],.13)));
      for(const [j,foot] of actor.feet.entries()){
        const begin=(j===first?.10:.44)+i*.08,finish=begin+.28;
        assert.ok(foot.every(Number.isFinite)&&foot[1]>=.13-1e-10&&foot[1]<=.185+1e-10);
        if(p<=begin)assert.deepEqual(foot,start[i].feet[j]);
        else if(p>=finish)assert.deepEqual(foot,end[i].feet[j]);
        else if(foot[1]>.130001)moved++;
      }
    }
  }
  assert.ok(moved>100);assert.ok(end[0].yaw<0&&end[1].yaw>0);
  assert.deepEqual(ensembleAt(plan,1.1),end);
  assert.deepEqual(ensembleAt(plan,NaN),start);
});
test('actual existing grounded limb solver keeps the moving and planted targets without stretching',()=>{
  const plan=compileEnsemble(diagonal,ids,'walk');
  // These are the existing narrativeScene3d ensemble leg equations: 0.035
  // standing drop, step bob, body crouch, fixed 0.44/0.42 m leg lengths.
  for(const duration of [5,8,10,20])for(let f=0;f<=240;f++){
    const p=f/240;
    for(const actor of ensembleAt(plan,p,duration)){
      const gait=actor.stride,bob=Math.abs(gait)*.014+Math.sin(p*duration*Math.PI)*.004;
      const body=actorBodyAt(actor.context,p,'speak',0,duration);
      for(const [index,side] of [-1,1].entries()){
        const hip=[actor.x+side*.105,.94+bob-(body?.crouch??0)*.18-.035,actor.z];
        const pole=[actor.x+side*.13,.5+bob,actor.z+side*gait*.11-.025];
        const target=actor.feet[index],leg=solveGroundedLimb(hip,target,pole,.44,.42,.13);
        assert.ok(leg);assert.ok(same(leg.end,target),'foot target clipped');
        assert.ok(near(distance(hip,leg.joint),.44));assert.ok(near(distance(leg.joint,leg.end),.42));
      }
    }
  }
});
test('legacy encounter, dialogue, contact and explicit body control retain their prior path',()=>{
  const normal=compileEnsemble(base,ids,'walk');assert.equal(normal.blocking,undefined);
  for(const context of [base+' Raumweg: diagonal. Raumweg: diagonal.',base+' Raumweg: unbekannt.',diagonal+' Rolle 1 Choreografie: ruhig.',diagonal+' Gangart: vorsichtig.',diagonal.replace('begegnung','dialog'),diagonal.replace('begegnung','kontakt')]){
    assert.equal(compileEnsemble(context,ids,'walk')?.blocking,undefined);
  }
  for(const p of [0,.5,1])assert.ok(ensembleAt(normal,p).every(a=>a.z===.15));
  assert.equal(compileEnsemble(diagonal,new Array(2),'walk'),undefined);
  assert.equal(compileEnsemble(diagonal,ids,'phone'),undefined);
  assert.equal(compileEnsemble(diagonal,ids,'door'),undefined);
});
test('actual automatic film tool selection chooses approach only for explicit supported new local two-actor shots',()=>{
  const input=[scene('a','Elias und Mara gehen aufeinander zu.'),scene('b','Elias and Mara walk toward each other.'),scene('c','Elias and Mara approach each other.')];
  for(const model of [false,true]){
    const src=model?input.map(s=>applyFilmStyle(s,detectFilmStyleIntent('3D-Animation'))):input;
    const out=prepareLocalStoryboardTools(src,{...options,offlineOnly:!model,newModelDraft:model});
    assert.equal(out.counts['ensemble-3d'],3);
    for(const [i,s] of out.scenes.entries()){
      assert.deepEqual({...s,videoPrompt:src[i].videoPrompt},src[i]);
      const plan=compileEnsemble(s.videoPrompt,s.characterIds,resolveNarrativeAction(s.videoPrompt));
      assert.equal(plan.mode,'begegnung');assert.equal(plan.blocking,'diagonal');
      assert.ok(ensembleAt(plan,.5).some(a=>a.feet.some(f=>f[1]>.13)));
    }
    assert.equal(prepareLocalStoryboardTools(out.scenes,{...options,offlineOnly:!model,newModelDraft:model}).scenes,out.scenes);
  }
});
test('preserve archives, strict mode, negation, contact and unknown speakers; no arbitrary trajectory',()=>{
  const text='Elias and Mara walk toward each other.';
  const src=[scene('a','Elias and Mara do not approach each other.'),scene('b','Elias und Mara gehen nicht aufeinander zu.'),scene('c','Elias and Mara approach each other and hug.'),scene('d',text+' Tür.'),scene('e',text,{videoUrl:'archive'}),scene('f',text,{imageUrl:'image'}),scene('g',text+' Raumweg: diagonal.'),scene('h',text,{speechTurns:[{speakerId:'unknown',text:'Hi'}]}),scene('i',text,{characterIds:['elias','elias']})];
  assert.equal(prepareLocalStoryboardTools(src,options).scenes,src);
  const valid=[scene('ok',text)];
  for(const patch of [{fullClipMode:true},{generateImages:true},{styles:['cartoon']},{styleSource:'model'},{styles:['3d-cgi','cartoon']},{excludedStyles:['3d-cgi']},{offlineOnly:false,newModelDraft:false}])assert.equal(prepareLocalStoryboardTools(valid,{...options,...patch}).scenes,valid);
});
test('real existing batched director guidance and automatic tool chain compose an 80-second timeline in two model slots',async()=>{
  let calls=0;
  const draft=await generateDirectorDraftInBatches(8,80,1200,async batch=>{
    calls++;assert.match(batch.context,/walk towards each other/);
    return {title:'Film',logline:'Prämisse',concept:'Stil',story:'Handlung',screenplay:'',scenes:Array.from({length:batch.count},(_,i)=>({...scene('s'+(batch.start+i),'Elias and Mara walk toward each other.'),title:'Shot '+(batch.start+i),location:'Flur',timeOfDay:'Nacht',durationSec:10}))};
  },{styles:['3d-cgi'],styleSource:'explicit',excludedStyles:[],generateImages:false});
  assert.equal(calls,2);assert.equal(draft.scenes.reduce((n,s)=>n+s.durationSec,0),80);
  const out=prepareLocalStoryboardTools(draft.scenes,{...options,offlineOnly:false,newModelDraft:true});
  assert.equal(out.counts['ensemble-3d'],8);
  for(const s of out.scenes){const plan=compileEnsemble(s.videoPrompt,s.characterIds,resolveNarrativeAction(s.videoPrompt));assert.equal(plan.blocking,'diagonal');assert.equal(ensembleAt(plan,1).length,2);}
});

test('new spatial route has bounded scene-clock steps and signed swing for existing torso/arm rig',()=>{
  const plan=compileEnsemble(diagonal,ids,'walk'),legacy=compileEnsemble(base,ids,'walk');
  for(const time of [0,.5,1,1.5,2,2.5,3,4,4.5]){
    const short=ensembleAt(plan,time/5,5),long=ensembleAt(plan,time/20,20);
    for(let i=0;i<2;i++){
      assert.ok(short[i].feet.every((foot,j)=>same(foot,long[i].feet[j])));
      assert.ok(near(short[i].stride,long[i].stride));
      assert.ok(Math.abs(short[i].stride)<=1);
    }
  }
  const end=ensembleAt(plan,1,20);
  assert.deepEqual(ensembleAt(plan,.5,20),end);
  assert.ok(end.every(actor=>actor.stride===0));
  assert.ok(ensembleAt(plan,.2,5).some(a=>Math.abs(a.stride)>.1));
  assert.deepEqual(ensembleAt(legacy,.4,20),ensembleAt(legacy,.4));
  assert.ok(ensembleAt(legacy,.4).every(a=>a.stride===undefined));
});

test('explicit pair walking follows a short shared path with alternating grounded feet, even in a 20-minute shot',()=>{
  const text='Die beiden gehen auf dem Steg entlang. Eine sichtbare Figur spricht.';
  const source=scene('together',text,{speechTurns:[{speakerId:'mara',text:'Wir sind da.'}]});
  const prepared=prepareLocalStoryboardTools([source],options).scenes[0];
  const plan=compileEnsemble(prepared.videoPrompt,ids,'speak');
  assert.equal(plan.blocking,'gemeinsam');
  assert.deepEqual({...prepared,videoPrompt:text},source);
  const end=ensembleAt(plan,1,8);
  assert.ok(end.every(actor=>near(actor.z,-.75)));
  assert.deepEqual(ensembleAt(plan,.5,1200),end);
  assert.deepEqual(ensembleAt(plan,.25,8),ensembleAt(plan,2/1200,1200));
  let prev=ensembleAt(plan,0,8), lifted=0;
  for(let sample=1;sample<=360;sample++){
    const current=ensembleAt(plan,sample/800,8);
    for(const [i,actor] of current.entries()){
      assert.equal(actor.id,ids[i]);
      assert.ok(actor.z<=prev[i].z+1e-8 && Math.abs(actor.z-prev[i].z)<.016);
      assert.ok(actor.feet.some((foot,k)=>near(foot[1],.13) && same(foot,prev[i].feet[k])));
      if(actor.feet.some(foot=>foot[1]>.145)) lifted++;
      for(const [k,target] of actor.feet.entries()){
        const side=k===0?-1:1;
        const hip=[actor.x+side*.105,.92,actor.z];
        const leg=solveGroundedLimb(hip,target,[actor.x+side*.122,.52,actor.z-.34],.44,.42,.13);
        assert.ok(leg && same(leg.end,target));
        assert.ok(near(distance(hip,leg.joint),.44)&&near(distance(leg.joint,leg.end),.42));
      }
    }
    prev=current;
  }
  assert.ok(lifted>300);
  for(const prompt of ['Beide gehen nicht zusammen.','Mara geht allein.','Beide gehen zur Tür.',
    'Die beiden gehen rückwärts.','Beide gehen zusammen. Choreografie: ruhig.']){
    assert.doesNotMatch(prepareLocalStoryboardTools([{...source,videoPrompt:prompt}],options).scenes[0].videoPrompt,/Raumweg: gemeinsam/u);
  }
  for(const patch of [{videoUrl:'archive'},{imageUrl:'archive'},{durationSec:1}]){
    assert.doesNotMatch(prepareLocalStoryboardTools([{...source,...patch}],options).scenes[0].videoPrompt,/Raumweg: gemeinsam/u);
  }
  assert.equal(compileEnsemble(prepared.videoPrompt+' Raumweg: trennung.',ids,'speak'),undefined);
});
