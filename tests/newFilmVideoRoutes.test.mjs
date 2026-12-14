import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDirectorSceneVideoRoutes, planNewFilmSpeakerRoutes, reviewNewFilmVideoRoutes, prepareNewFilmVideoRoutes } from '../src/zero/intelligence/filmMediaRouter.ts';
const fixture = (route='audio', overrides={}) => {
  const calls=[];
  return {calls,probes:{review:async(models)=>{calls.push([...models]);},optionalAudio:async()=>{calls.push('optional');return route;},...overrides}};
};
test('all required contracts reviewed exactly once; no optional probe for required-only film', async()=>{
  const f=fixture();assert.equal(await reviewNewFilmVideoRoutes({required:['ltx23','ltx25audio','ltx23'],optionalAudio:false},f.probes),undefined);
  assert.deepEqual(f.calls,[['ltx23','ltx25audio']]);
});
test('optional-only film confirms audio route before speech; no ordinary video probe',async()=>{
  const f=fixture();assert.equal(await reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),'audio');assert.deepEqual(f.calls,['optional']);
});
test('definite audio contract rejection requires ordinary video readiness before speech',async()=>{
  const f=fixture('separate-track');assert.equal(await reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),'separate-track');assert.deepEqual(f.calls,['optional',['ltx23']]);
  const g=fixture('separate-track');assert.equal(await reviewNewFilmVideoRoutes({required:['ltx23'],optionalAudio:true},g.probes),'separate-track');assert.deepEqual(g.calls,[['ltx23'],'optional']);
});
test('already required audio contract is reused, not probed twice',async()=>{
  const f=fixture();assert.equal(await reviewNewFilmVideoRoutes({required:['ltx25audio'],optionalAudio:true},f.probes),'audio');assert.deepEqual(f.calls,[['ltx25audio']]);
});
test('uncertain audio status never authorizes ordinary fallback',async()=>{
  const f=fixture('audio',{optionalAudio:async()=>{throw Error('network uncertain')}});await assert.rejects(reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),/network uncertain/);assert.deepEqual(f.calls,[]);
});
test('mandatory or fallback failure stops the plan before any further work',async()=>{
  const f=fixture('separate-track',{review:async()=>{throw Error('unavailable')}});
  await assert.rejects(reviewNewFilmVideoRoutes({required:['ltx23'],optionalAudio:true},f.probes),/unavailable/);assert.deepEqual(f.calls,[]);
  await assert.rejects(reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),/unavailable/);assert.deepEqual(f.calls,['optional']);
});
test('malformed runtime contracts and optional decisions fail closed',async()=>{
  const f=fixture('unknown');await assert.rejects(reviewNewFilmVideoRoutes({required:['unknown'],optionalAudio:true},f.probes),/Unbekannter/);assert.deepEqual(f.calls,[]);
  await assert.rejects(reviewNewFilmVideoRoutes({required:[],optionalAudio:true},f.probes),/Unbekannter/);assert.deepEqual(f.calls,['optional']);
});
test('cancellation before and after each probe cannot authorize a route',async()=>{
  const f=fixture();await assert.rejects(reviewNewFilmVideoRoutes({required:['ltx23'],optionalAudio:true},f.probes,AbortSignal.abort()),{name:'AbortError'});assert.deepEqual(f.calls,[]);
  for(const phase of ['required','optional','fallback']){
    const c=new AbortController(),calls=[];
    const probes={review:async(models)=>{calls.push([...models]);if(phase!=='optional')c.abort()},optionalAudio:async()=>{calls.push('optional');if(phase==='optional')c.abort();return 'separate-track'}};
    await assert.rejects(reviewNewFilmVideoRoutes({required:phase==='required'?['ltx23']:[],optionalAudio:true},probes,c.signal),{name:'AbortError'});
    assert.deepEqual(calls,phase==='required'?[['ltx23']]:phase==='optional'?['optional']:['optional',['ltx23']]);
  }
});

test('only optional single-speaker shots with a planned reference probe an audio route',async()=>{
  const without={title:'Erster Dialog',hasReference:false};
  const withPortrait={title:'Späterer Dialog',hasReference:true};
  const f=fixture();
  const plan=planNewFilmSpeakerRoutes({required:[],lipSync:'optional',audioAllowed:true,speakers:[without]});
  assert.deepEqual(plan,{required:['ltx23'],optionalAudio:false});
  await reviewNewFilmVideoRoutes(plan,f.probes);
  assert.deepEqual(f.calls,[['ltx23']]);
  assert.deepEqual(planNewFilmSpeakerRoutes({required:[],lipSync:'optional',audioAllowed:true,speakers:[without,withPortrait]}),
    {required:['ltx23'],optionalAudio:true});
  assert.deepEqual(planNewFilmSpeakerRoutes({required:['ltx23'],lipSync:'excluded',audioAllowed:false,speakers:[withPortrait]}),
    {required:['ltx23'],optionalAudio:false});
});

test('required lip sync without a planned reference stops before any role or provider probe',()=>{
  const base={required:['ltx25audio'],lipSync:'required',audioAllowed:true};
  assert.throws(()=>planNewFilmSpeakerRoutes({...base,speakers:[{title:'Erster Dialog',hasReference:false}]}),/Erster Dialog.*Keine Rollenaufnahme/);
  assert.deepEqual(planNewFilmSpeakerRoutes({...base,speakers:[{title:'Dialog',hasReference:true}]}),
    {required:['ltx25audio'],optionalAudio:false});
});


import {assertDirectorSceneLipSyncPlan, assertRequiredDirectorRoleClocks} from '../src/zero/compiler/lipSyncPlan.ts';
const scopedShots = [
  {title:'Gruppenszene',characterIds:['a','b'],speechTurns:[{speakerId:'a',text:'Hallo'},{speakerId:'b',text:'Hi'}],hasVoiceAudio:false},
  {title:'Nahaufnahme',characterIds:['a'],speechTurns:[{speakerId:'a',text:'Ich komme.'},{speakerId:'narrator',text:'Er blieb stehen.'}],hasVoiceAudio:true},
  {title:'Optional',characterIds:['a'],speechTurns:[{speakerId:'a',text:'Ja.'}],hasVoiceAudio:true},
];
const scopedIntents = ['excluded','required','optional'];
const scopedSettings = {sendClipReferences:true,sendAudioReferences:true,useVoice:true};
test('mixed film probes each required adapter once and never requests forbidden references', async () => {
  const refs=[]; const f=fixture();
  const plan=planDirectorSceneVideoRoutes({...scopedSettings,scenes:scopedShots,intents:scopedIntents,hasReference:scene=>{refs.push(scene.title);return true;}});
  assert.deepEqual(plan,{required:['ltx23','ltx25audio'],optionalAudio:true});
  assert.deepEqual(refs,['Nahaufnahme','Optional']);
  assert.equal(await reviewNewFilmVideoRoutes(plan,f.probes),'audio');
  assert.deepEqual(f.calls,[['ltx23','ltx25audio']]);
  assert.throws(()=>planDirectorSceneVideoRoutes({...scopedSettings,scenes:scopedShots,intents:scopedIntents,hasReference:scene=>scene.title!=='Nahaufnahme'}),/Szenenbild/);
});
test('all required visible role clocks are verified before clips; excluded group needs none', () => {
  const inputs={...scopedSettings,scenes:scopedShots,intents:scopedIntents,phase:'media'};
  assert.doesNotThrow(()=>assertDirectorSceneLipSyncPlan(inputs));
  assert.throws(()=>assertDirectorSceneLipSyncPlan({...inputs,intents:['required','required','optional']}),/Gruppenszene/);
  assert.throws(()=>assertRequiredDirectorRoleClocks(scopedShots,scopedIntents,()=>false),/Nahaufnahme/);
  assert.doesNotThrow(()=>assertRequiredDirectorRoleClocks(scopedShots,scopedIntents,scene=>scene.title==='Nahaufnahme'));
  assert.throws(()=>assertRequiredDirectorRoleClocks(scopedShots,['excluded','required','required'],scene=>scene.title==='Nahaufnahme'),/Optional/);
});


test('new draft checks mandatory video before deferred images and reuses confirmed contracts', async () => {
  const draft = { scenes: scopedShots, imageReady: false };
  const calls = [];
  const io = {
    plan: (project, phase) => planDirectorSceneVideoRoutes({ ...scopedSettings, scenes: project.scenes, intents: scopedIntents,
      ...(phase === 'structure' ? {phase} : {hasReference: () => project.imageReady}) }),
    prepareImages: async project => { calls.push('images'); return {...project, imageReady: true}; },
    review: async models => { calls.push([...models]); },
    optionalAudio: async () => { calls.push('optional'); return 'audio'; },
  };
  const result = await prepareNewFilmVideoRoutes(draft, io);
  assert.deepEqual(calls, [['ltx23','ltx25audio'], 'images']);
  assert.equal(result.project.imageReady, true);
  assert.equal(result.optionalAudioRoute, 'audio');
  calls.length = 0;
  await assert.rejects(prepareNewFilmVideoRoutes(draft,{...io,review:async models=>{calls.push([...models]);throw Error('quota blocked');}}),/quota blocked/);
  assert.deepEqual(calls,[['ltx23','ltx25audio']]);
  calls.length = 0;
  await assert.rejects(prepareNewFilmVideoRoutes(draft,{...io,prepareImages:async p=>{calls.push('images');return p;}}),/Szenenbild/);
  assert.deepEqual(calls,[['ltx23','ltx25audio'],'images']);
});
test('optional shots do not probe audio before images, and missing reference requires ordinary video', async () => {
  const draft={scenes:[scopedShots[2]],imageReady:false};
  const calls=[];
  const io={plan:(project,phase)=>planDirectorSceneVideoRoutes({...scopedSettings,scenes:project.scenes,intents:['optional'],
    ...(phase==='structure'?{phase}:{hasReference:()=>project.imageReady})}),
    prepareImages:async p=>{calls.push('images');return p;},review:async models=>{calls.push([...models]);},
    optionalAudio:async()=>{calls.push('optional');return 'audio';}};
  assert.equal((await prepareNewFilmVideoRoutes(draft,io)).optionalAudioRoute,undefined);
  assert.deepEqual(calls,['images',['ltx23']]);
  calls.length=0;
  assert.equal((await prepareNewFilmVideoRoutes(draft,{...io,prepareImages:async p=>{calls.push('images');return {...p,imageReady:true};}})).optionalAudioRoute,'audio');
  assert.deepEqual(calls,['images','optional']);
  calls.length=0;
  const c=new AbortController();
  await assert.rejects(prepareNewFilmVideoRoutes(draft,{...io,prepareImages:async p=>{calls.push('images');c.abort();return p;}},c.signal),{name:'AbortError'});
  assert.deepEqual(calls,['images']);
  assert.throws(()=>planDirectorSceneVideoRoutes({...scopedSettings,scenes:draft.scenes,intents:['optional']}),/Bildreferenzprüfung fehlt/);
});
