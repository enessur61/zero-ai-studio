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
