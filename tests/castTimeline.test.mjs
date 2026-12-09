import assert from 'node:assert/strict';
import {test} from 'node:test';
import {castMixSpans,readCastTimeline,sameCastTimeline,castFrameVoice,castAudioDigest,verifyCastTimeline} from '../lib/castTimeline.mjs';
import {compileEnsemble,ensembleAt,ensembleCamera,ensembleListener,ensembleHandTarget} from '../lib/ensembleStage.mjs';
const turns=[{speakerId:'elias'},{speakerId:'narrator'},{speakerId:'elena'},{speakerId:'elias'}],ids=['elias','elena'];
const spans=castMixSpans(turns,[800,800,800,800],[0,160,160,160]);
const timeline={version:1,sampleRate:8000,totalSamples:3680,audioDigest:'a'.repeat(64),spans};
test('sample clock includes real gap, repeated speaker and exact order',()=>{
 assert.deepEqual(spans,[{speakerId:'elias',startSample:0,endSample:800},{speakerId:'narrator',startSample:960,endSample:1760},{speakerId:'elena',startSample:1920,endSample:2720},{speakerId:'elias',startSample:2880,endSample:3680}]);
 assert.deepEqual(readCastTimeline(JSON.parse(JSON.stringify(timeline)),turns),timeline);
 assert.ok(sameCastTimeline(timeline,{...timeline,unused:true},turns));
 for(const bad of [{...timeline,totalSamples:3681},{...timeline,audioDigest:'x'},{...timeline,spans:spans.slice(1)},{...timeline,spans:spans.map((s,i)=>i===1?{...s,startSample:700}:s)},{...timeline,spans:spans.map((s,i)=>i===1?{...s,speakerId:'elias'}:s)}])assert.equal(readCastTimeline(bad,turns),undefined);
 assert.ok(!sameCastTimeline(timeline,undefined,turns));
 assert.throws(()=>castMixSpans(turns,[1,1,1,1],[1,0,0,0]));
});
test('frame assignment follows actual source samples, excludes gaps, narration and crossings',()=>{
 const frames=new Float32Array(23).fill(.8),timing={durationSec:.46,playbackRate:1};
 assert.equal(castFrameVoice(timeline,timing,frames,0,50,ids).speakerId,'elias');
 assert.equal(castFrameVoice(timeline,timing,frames,5,50,ids),undefined);
 assert.equal(castFrameVoice(timeline,timing,frames,6,50,ids),undefined);
 assert.equal(castFrameVoice(timeline,timing,frames,12,50,ids).speakerId,'elena');
 assert.equal(castFrameVoice(timeline,timing,frames,18,50,ids).speakerId,'elias');
 assert.equal(castFrameVoice(timeline,{...timing,sourceOffsetSec:.24},frames,0,50,ids).speakerId,'elena');
 assert.equal(castFrameVoice(timeline,{...timing,playbackRate:1.1},frames,4,50,ids),undefined);
 assert.equal(castFrameVoice(timeline,timing,frames,12,50,['elias']),undefined);
 frames[12]=0;assert.equal(castFrameVoice(timeline,timing,frames,12,50,ids).amplitude,0);
 for(let i=0;i<frames.length;i++){const v=castFrameVoice(timeline,timing,frames,i,50,ids);if(v)assert.ok(v.focus>=0&&v.focus<=1);}
});
test('hand-contact targets and speaker camera are bounded and role-aware',()=>{
 const p=compileEnsemble('Renderstil: Raum 3D. Ensemble: kontakt.',ids,'speak'),actors=ensembleAt(p,1);
 assert.ok(p);assert.equal(compileEnsemble('Renderstil: Raum 3D. Ensemble: kontakt. Rolle 1 Choreografie: ruhig.',ids,'speak'),undefined);
 const a=actors[0],b=actors[1],leftStart=[a.x+.22,1.4,a.z],rightStart=[b.x-.22,1.4,b.z];
 assert.deepEqual(ensembleHandTarget(p,a,1,1,leftStart,[-.4,.95,.15]),[-.064,1.14,.06]);
 assert.deepEqual(ensembleHandTarget(p,b,0,1,rightStart,[.4,.95,.15]),[.064,1.14,.06]);
 assert.equal(ensembleHandTarget(p,a,0,1,leftStart,[-.4,.95,.15]),undefined);
 assert.equal(ensembleHandTarget(p,a,1,.6,leftStart,[-.4,.95,.15]),undefined);
 assert.equal(ensembleHandTarget(p,a,1,1,[-3,1,0],[-.4,.95,.15]),undefined);
 const voice={speakerId:'elias',amplitude:.8,focus:1};
 assert.ok(ensembleCamera(actors,voice).target[0]<ensembleCamera(actors).target[0]);
 assert.equal(ensembleListener(a,voice,.4),0);assert.ok(Math.abs(ensembleListener(b,voice,.4))>0);
});
test('exact URL digest rejects altered audio and wrong decoded duration',async()=>{
 const url='data:audio/wav;base64,YQ==',digest=await castAudioDigest(url);
 if(!globalThis.crypto?.subtle||typeof TextEncoder==='undefined'){assert.equal(digest,undefined);return;}
 assert.match(digest,/^[0-9a-f]{64}$/u);
 const bound={...timeline,audioDigest:digest},decoded={sampleRate:8000,duration:.46,numberOfChannels:1};
 assert.deepEqual(await verifyCastTimeline(bound,turns,url,decoded),bound);
 assert.equal(await verifyCastTimeline(bound,turns,'data:audio/wav;base64,Yg==',decoded),undefined);
 assert.equal(await verifyCastTimeline(bound,turns,url,{...decoded,duration:.7}),undefined);
});

test('corrupt speaker timing never equals a missing or another corrupt timeline',()=>{
 const invalid={...timeline,totalSamples:3681};
 assert.equal(sameCastTimeline(undefined,undefined,turns),true);
 assert.equal(sameCastTimeline(invalid,undefined,turns),false);
 assert.equal(sameCastTimeline(undefined,invalid,turns),false);
 assert.equal(sameCastTimeline(invalid,invalid,turns),false);
 assert.equal(sameCastTimeline(null,undefined,turns),false);
});

test('decoded audio must have a positive duration and a usable sample clock',async()=>{
 const url='data:audio/wav;base64,YQ==',digest=await castAudioDigest(url);
 assert.ok(digest);
 const oneTurn=[{speakerId:'elias'}],short={version:1,sampleRate:8000,totalSamples:1,audioDigest:digest,spans:[{speakerId:'elias',startSample:0,endSample:1}]};
 for(const duration of [0,-1/8000])assert.equal(await verifyCastTimeline(short,oneTurn,url,{duration,sampleRate:8000,numberOfChannels:1}),undefined);
 assert.equal(await verifyCastTimeline({...timeline,audioDigest:digest},turns,url,{duration:12,sampleRate:0.1,numberOfChannels:1}),undefined);
 assert.deepEqual(await verifyCastTimeline({...timeline,audioDigest:digest},turns,url,{duration:.46,sampleRate:48000,numberOfChannels:1}),{...timeline,audioDigest:digest});
});
