import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileSceneCameraRhythm,compileVisualRatePreset} from '../lib/sceneCameraRhythm.ts';
import {SPEED_PRESETS} from '../lib/vendor/hyperframes/speedPresets.ts';
import {evaluateSpringEase} from '../lib/vendor/hyperframes/springEase.ts';
import {createDirectorClipToolSelector} from '../src/zero/intelligence/directorClipTool.ts';
const scene = {imageUrl:'local',videoPrompt:'Kamerarhythmus: Montage.'};
test('all nine upstream rate presets integrate to an exact bounded monotonic path, with no duration change',()=>{
 for(const {id} of SPEED_PRESETS){const f=compileVisualRatePreset(id);assert.equal(f(0),0);assert.equal(f(1),1);let last=0;for(let i=1;i<=2000;i++){const p=f(i/2000);assert.ok(Number.isFinite(p)&&p>=last&&p<=1,id);last=p;}assert.equal(f(NaN),0);}
});
test('local motion profiles have distinct pace and fixed endpoints; spring is bounded',()=>{
 const slow=compileVisualRatePreset('slowmo-middle'), start=compileVisualRatePreset('ramp-in'), end=compileVisualRatePreset('ramp-out');
 assert.ok(slow(.3)>.3);assert.ok(start(.5)<.5);assert.ok(end(.5)>.5);
 const s=compileSceneCameraRhythm({...scene,videoPrompt:'Kamerarhythmus: Einschwingen.'});assert.equal(s(0),0);assert.equal(s(1),1);assert.ok(s(.1)>.1);
 assert.equal(evaluateSpringEase(0,.15),0);assert.equal(evaluateSpringEase(1,.15),1);for(let i=0;i<=2000;i++)assert.ok(s(i/2000)>=0&&s(i/2000)<=1);
});
test('explicit visual cue only: malformed, ambiguous, artistic tempo, video and strict paths unchanged',()=>{
 assert.equal(typeof compileSceneCameraRhythm(scene),'function');
 for(const videoPrompt of ['Kamerarhythmus: Montage und Hero.','Kein Kamerarhythmus: Montage.','Kamerarhythmus: Montage. Kamerarhythmus: Hero.','Kameratempo: sanft. Kamerarhythmus: Montage.','Kamerarhythmus: unbekannt.','Kamerarhythmus: Montage. kein Kamerarhythmus: Hero.'])assert.equal(compileSceneCameraRhythm({...scene,videoPrompt}),undefined);
 for(const s of [{...scene,videoUrl:'clip'},{...scene,imageUrl:undefined}])assert.equal(compileSceneCameraRhythm(s),undefined);assert.equal(compileSceneCameraRhythm(scene,true),undefined);
});
const audio = new Blob(['voice']); const base={model:'ltx25audio',audio,seed:42};
test('preferred archive is authoritative; strict lip-sync never checks alternate or metadata',async()=>{
 const choose=createDirectorClipToolSelector(()=>assert.fail('provider check'));
 assert.deepEqual(await choose(base,true,async input=>{assert.equal(input,base);return {archive:'preferred'};}),{selected:{archive:'preferred'},downgraded:false});
 assert.deepEqual(await choose(base,false,async input=>{assert.equal(input,base);return {archive:undefined};}),{selected:{archive:undefined},downgraded:false});
});
test('permitted alternate archive avoids provider call, strips only audio, and does not mutate base',async()=>{
 const choose=createDirectorClipToolSelector(()=>assert.fail('provider check'));let calls=[];
 const r=await choose(base,true,async input=>{calls.push(input);return {archive:input.model==='ltx23'?'saved':undefined};});
 assert.deepEqual(r,{selected:{archive:'saved'},downgraded:true});assert.deepEqual(calls,[base,{model:'ltx23',audio:undefined,seed:42}]);assert.equal(base.audio,audio);
});
test('metadata-only check is shared, but every scene retains its own exact archive lookup',async()=>{
 for(const contract of ['audio','separate-track']){let checks=0,lookups=0;const choose=createDirectorClipToolSelector(async()=>{checks++;return contract;});
 const run=()=>choose(base,true,async input=>{lookups++;return {input};});const a=await run(), b=await run();assert.equal(checks,1);assert.equal(lookups,4);assert.equal(a.selected.input.model,contract==='audio'?'ltx25audio':'ltx23');assert.equal(b.downgraded,contract==='separate-track');}
});
test('archive failures, unknown metadata errors and cancellation are terminal, not a fallback',async()=>{
 const choose=createDirectorClipToolSelector(()=>assert.fail('metadata'));await assert.rejects(choose(base,true,async()=>{throw Error('archive read');}),/archive read/);
 let calls=0;const failed=createDirectorClipToolSelector(async()=>{calls++;throw Error('unknown quota');});for(let i=0;i<2;i++)await assert.rejects(failed(base,true,async()=>({})),/unknown quota/);assert.equal(calls,1);
 const c=new AbortController();await assert.rejects(choose(base,true,async()=>{c.abort();return {};},c.signal),{name:'AbortError'});
});
test('concurrent independent lookups share one in-flight metadata check and retain distinct scene inputs',async()=>{
 let checks=0;let release;const barrier=new Promise(resolve=>{release=resolve;});
 const choose=createDirectorClipToolSelector(async()=>{checks++;await barrier;return 'audio';});
 const run=seed=>choose({...base,seed},true,async input=>({input}));
 const a=run(1),b=run(2);await Promise.resolve();await Promise.resolve();await Promise.resolve();release();
 const results=await Promise.all([a,b]);assert.equal(checks,1);assert.deepEqual(results.map(r=>r.selected.input.seed),[1,2]);assert.ok(results.every(r=>!r.downgraded));
});
test('unrecognized status and cancellation during metadata selection cannot authorize alternate',async()=>{
 const malformed=createDirectorClipToolSelector(async()=> 'unverified');await assert.rejects(malformed(base,true,async()=>({})),/Unbekannter Modellstatus/);
 const c=new AbortController();const choose=createDirectorClipToolSelector(async()=>{c.abort();return 'separate-track';});await assert.rejects(choose(base,true,async()=>({}),c.signal),{name:'AbortError'});
});
