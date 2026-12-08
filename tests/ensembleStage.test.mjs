import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compileEnsemble,ensembleAt,ensembleCamera,ensembleSingleSpeaker,ensembleAccent} from '../lib/ensembleStage.mjs';
import {distance} from '../src/zero/vendor/gl-matrix/vec3.mjs';
const ids=['elias','elena'],base='Renderstil: Raum 3D. Ensemble: begegnung.';
const near=(a,b)=>Math.abs(a-b)<1e-8;
test('exact cast and role slots, no guessed actors or prop overrides',()=>{
 const context=base+' Rolle 1 Mimik: spannung. Rolle 2 Choreografie: ruhig. Rolle 1 Körperspur: 0:0:0:0:0:0:0:0:0:0:0:0:0:0:0 | 100:0:0:0:0:0:0:0:0:0:0:0:0:0:0.';
 const p=compileEnsemble(context,ids,'speak');
 assert.deepEqual(p.roles.map(r=>r.id),ids);
 assert.ok(p.roles[0].context.includes('Mimik: spannung.')&&p.roles[0].context.includes('Körperspur:'));
 assert.ok(p.roles[1].context.includes('Choreografie: ruhig.')&&!p.roles[1].context.includes('Körperspur:'));
 for(const bad of [[],['elias'],['elias','elias'],['elias','narrator'],['elias','elena','x']])assert.equal(compileEnsemble(context,bad,'speak'),undefined);
 for(const action of ['door','phone'])assert.equal(compileEnsemble(context,ids,action),undefined);
 assert.equal(compileEnsemble(base+' Ensemble: dialog.',ids,'speak'),undefined);
 assert.equal(compileEnsemble('Ensemble: dialog.',ids,'speak'),undefined);
 assert.deepEqual(compileEnsemble(context,[...ids].reverse(),'speak').roles.map(r=>r.id),[...ids].reverse());
 assert.equal(ensembleAccent('elias'),ensembleAccent('elias'));assert.notEqual(ensembleAccent('elias'),ensembleAccent('elena'));
});
test('two actual world positions and time-dependent planted feet, common camera and mutual glance',()=>{
 const plan=compileEnsemble(base,ids,'walk'),start=ensembleAt(plan,0),end=ensembleAt(plan,1);
 assert.ok(distance([start[0].x,0,start[0].z],[start[1].x,0,start[1].z])>distance([end[0].x,0,end[0].z],[end[1].x,0,end[1].z]));
 for(let i=0;i<=200;i++){
  const p=i/200,actors=ensembleAt(plan,p),cam=ensembleCamera(actors);
  assert.ok(actors[1].x-actors[0].x>=1.29);
  assert.ok(actors.every(a=>a.feet.every(f=>f.every(Number.isFinite)&&f[1]>=.13-1e-10)));
  assert.ok(cam.eye.every(Number.isFinite)&&near(cam.target[0],0));
  for(let k=0;k<2;k++){
    if(p<=.12)assert.deepEqual(actors[k].feet[0],start[k].feet[0]);
    if(p>=.42)assert.ok(actors[k].feet[0].every((v,j)=>near(v,end[k].feet[0][j])));
    if(p<=.42)assert.deepEqual(actors[k].feet[1],start[k].feet[1]);
    if(p>=.72)assert.ok(actors[k].feet[1].every((v,j)=>near(v,end[k].feet[1][j])));
  }
 }
 assert.ok(end[0].yaw<0&&end[1].yaw>0&&end[0].gaze>0&&end[1].gaze<0);
 const stand=compileEnsemble(base.replace('begegnung','dialog'),ids,'speak');
 assert.deepEqual(ensembleAt(stand,0).map(a=>a.feet),ensembleAt(stand,1).map(a=>a.feet));
});
test('speaker assignment requires exact persisted cast metadata, mixed dialogue stays unassigned',()=>{
 const model='ZERO Rollenmix',scene={characterIds:ids,speechTurns:[{speakerId:'elena',text:'Hallo'}],audioDataUrl:'audio',voiceover:{modelId:model,sourceText:'Hallo',castSignature:'sig'}};
 assert.equal(ensembleSingleSpeaker(scene,'sig','Hallo',model),'elena');
 for(const bad of [{...scene,speechTurns:[...scene.speechTurns,{speakerId:'elias',text:'Hi'}]},{...scene,speechTurns:[{speakerId:'narrator',text:'Hallo'}]},{...scene,voiceover:undefined},{...scene,audioDataUrl:undefined}])assert.equal(ensembleSingleSpeaker(bad,'sig','Hallo',model),undefined);
 assert.equal(ensembleSingleSpeaker(scene,'wrong','Hallo',model),undefined);
 assert.equal(ensembleSingleSpeaker(scene,'sig','other',model),undefined);
 assert.equal(ensembleSingleSpeaker(scene,'sig','Hallo','other'),undefined);
});

test('spatial contact intent requires an authored mutual approach and no conflicting action',async()=>{
 const {selectEnsembleSpatialInteraction}=await import('../lib/ensembleStage.mjs');
 assert.equal(selectEnsembleSpatialInteraction('They walk toward each other and touch hands.',true),'handkontakt');
 assert.equal(selectEnsembleSpatialInteraction('Sie gehen aufeinander zu und berühren sich an den Händen.',true),'handkontakt');
 assert.equal(selectEnsembleSpatialInteraction('They step back from each other.',false),'trennung');
 assert.equal(selectEnsembleSpatialInteraction('Sie treten voneinander zurück.',false),'trennung');
 assert.equal(selectEnsembleSpatialInteraction('They talk.',false),undefined);
 for(const [text,approach] of [['They touch hands.',false],['They do not touch hands.',true],['They touch hands and hug.',true],['They step back from each other.',true],['They step back from each other and touch hands.',false]])assert.equal(selectEnsembleSpatialInteraction(text,approach),null);
});
test('contact sequence has planted feet before reaching, shared palm targets and a timed release',async()=>{
 const {ensembleHandTarget}=await import('../lib/ensembleStage.mjs');
 const plan=compileEnsemble('Renderstil: Raum 3D. Ensemble: kontakt. Raumweg: handkontakt.',ids,'walk');
 assert.equal(plan.blocking,'handkontakt');
 const start=ensembleAt(plan,0,8),end=ensembleAt(plan,1,8),feet=actors=>actors.map(a=>a.feet);
 assert.ok(start[1].x-start[0].x>end[1].x-end[0].x);
 for(const duration of [5,8,20,1200]){
  const clock=Math.min(6,duration);
  for(let f=0;f<=240;f++){
   const phase=f/240,p=phase*clock/duration,actors=ensembleAt(plan,p,duration);
   for(const a of actors){
    assert.ok(a.feet.some(foot=>near(foot[1],.13)));assert.ok(a.feet.every(foot=>foot[1]>=.13-1e-8));
    assert.ok(a.feet[1][0]>a.feet[0][0]);
    if(phase>.5)assert.deepEqual(a.feet,end.find(b=>b.id===a.id).feet);
    const sign=a.x<0?-1:1,arm=sign<0?1:0,shoulder=[a.x-sign*.22,1.405,a.z],ordinary=[a.x-sign*.18,.95,a.z];
    const target=ensembleHandTarget(plan,a,arm,p,shoulder,ordinary,duration);
    if(phase<.52||phase>.93)assert.equal(target,undefined);
    if(phase>.64&&phase<.80)assert.ok(target.every((v,i)=>near(v,[sign*.064,1.14,.06][i])));
    if(target)assert.ok(distance(shoulder,target)<.58);
    assert.equal(ensembleHandTarget(plan,a,1-arm,p,shoulder,ordinary,duration),undefined);
   }
  }
  assert.deepEqual(feet(ensembleAt(plan,1,duration)),feet(end));
 }
});
test('reverse spatial sequence starts at previous approach end, holds final stance and never crosses',()=>{
 const approach=compileEnsemble(base+' Raumweg: diagonal.',ids,'walk'),reverse=compileEnsemble(base+' Raumweg: trennung.',ids,'walk');
 assert.equal(reverse.blocking,'trennung');
 const feet=actors=>actors.map(a=>a.feet);
 assert.deepEqual(feet(ensembleAt(reverse,0,8)),feet(ensembleAt(approach,1,8)));
 assert.deepEqual(feet(ensembleAt(reverse,1,8)),feet(ensembleAt(approach,0,8)));
 for(let f=0;f<=240;f++){
  const time=f/240*4.5,a=ensembleAt(reverse,time/8,8),b=ensembleAt(reverse,time/20,20);
  assert.ok(a[1].x-a[0].x>=1.29);assert.ok(a.every(x=>x.feet.some(foot=>near(foot[1],.13))));
  for(let i=0;i<2;i++)for(let j=0;j<2;j++)assert.ok(a[i].feet[j].every((v,k)=>near(v,b[i].feet[j][k])));
 }
 assert.deepEqual(ensembleAt(reverse,.5,20),ensembleAt(reverse,1,20));
});
test('legacy contact remains held and invalid new route combinations are not reinterpreted',async()=>{
 const {ensembleHandTarget}=await import('../lib/ensembleStage.mjs');
 const old=compileEnsemble('Renderstil: Raum 3D. Ensemble: kontakt.',ids,'walk');
 const a=ensembleAt(old,1)[0],start=[-.43,1.405,.15],target=[-.4,.95,.15];
 assert.deepEqual(ensembleHandTarget(old,a,1,1,start,target,20),[-.064,1.14,.06]);
 for(const s of [base+' Raumweg: handkontakt.',base+' Raumweg: trennung. Raumweg: diagonal.',base+' Raumweg: trennung. Gangart: vorsichtig.','Renderstil: Raum 3D. Ensemble: kontakt. Raumweg: handkontakt. Rolle 1 Choreografie: ruhig.'])assert.equal(compileEnsemble(s,ids,'walk'),undefined);
});
