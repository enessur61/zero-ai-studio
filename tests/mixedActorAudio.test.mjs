import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mixedActorId,mixedActorRouteId,assertMixedActorArchiveMiss,decodeMixedActorSource,reviewMixedActorAudio,buildMixedActorAudioWav} from '../lib/mixedActorAudio.ts';
import {castAudioDigest} from '../lib/castTimeline.mjs';
import {CAST_VOICE_MODEL,castSpeechSignature,sceneSpeechText} from '../lib/sceneSpeech.ts';
import {audioBufferToWavBlob} from '../lib/localAudioSynth.ts';
import {reviewDirectorVoiceTimeline} from '../lib/directorVoiceTools.ts';
const rate=8000;
function buffer(channels,length,sampleRate){
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {numberOfChannels:channels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>data[i]};
}
async function fixture(silentActor=false){
  const turns=[{speakerId:'narrator',text:'Er wartete.'},{speakerId:'elias',text:'Wer ist da?'},{speakerId:'narrator',text:'Niemand antwortete.'}];
  const spans=[{speakerId:'narrator',startSample:0,endSample:4800},{speakerId:'elias',startSample:5600,endSample:10400},{speakerId:'narrator',startSample:11200,endSample:16000}];
  const input=buffer(1,16000,rate),pcm=input.getChannelData(0);
  for(const [index,s] of spans.entries())if(!(silentActor&&index===1))for(let i=s.startSample;i<s.endSample;i++)pcm[i]=0.22*Math.cos(i*(index===1?.13:.31));
  const raw=await (audioBufferToWavBlob(input)).arrayBuffer();
  const audioDataUrl='data:audio/wav;base64,'+Buffer.from(raw).toString('base64');
  // Decode the actual WAV bytes into the controlled browser AudioBuffer.
  const view=new DataView(raw);
  for(let i=0;i<pcm.length;i++)pcm[i]=view.getInt16(44+2*i,true)/32768;
  const scene={title:'Dialog',characterIds:['elias'],speechTurns:turns,audioDataUrl};
  scene.voiceover={modelId:CAST_VOICE_MODEL,sourceText:sceneSpeechText(scene),castSignature:castSpeechSignature(turns),castTimeline:{version:1,sampleRate:rate,totalSamples:input.length,audioDigest:await castAudioDigest(audioDataUrl),spans}};
  return {scene,input,spans};
}
test('new route is limited to one visible actor plus off-screen roles with explicit role turns',async()=>{
  const {scene}=await fixture();
  assert.equal(mixedActorId(scene),'elias');
  assert.equal(mixedActorId({...scene,speechTurns:[...scene.speechTurns,{speakerId:'mara',text:'Nein.'}]}),'elias');
  for(const bad of [{...scene,characterIds:['elias','mara']},{...scene,characterIds:['narrator']},{...scene,speechTurns:scene.speechTurns.filter(t=>t.speakerId==='narrator')},{...scene,speechTurns:scene.speechTurns.filter(t=>t.speakerId==='elias')},{...scene,speechTurns:[...scene.speechTurns,{speakerId:'bad id',text:'Nein.'}]},{...scene,speechTurns:undefined}])assert.equal(mixedActorId(bad),undefined);
});
test('actual PCM16 animation WAV retains exact actor clock, silences narrator and pads clip; source is immutable',async()=>{
  const {scene,input,spans}=await fixture(),original=input.getChannelData(0).slice();
  const wav=await buildMixedActorAudioWav({createBuffer:buffer},scene,input,2,3);
  const bytes=new DataView(await wav.arrayBuffer());
  assert.equal(wav.type,'audio/wav');assert.equal(wav.size,44+rate*3*2);assert.equal(bytes.getUint32(24,true),rate);assert.equal(bytes.getUint16(22,true),1);
  const actor=spans[1];
  for(let i=0;i<rate*3;i++){
    const expected=i>=actor.startSample&&i<actor.endSample?Math.trunc(original[i]*(original[i]<0?32768:32767)):0;
    assert.equal(bytes.getInt16(44+2*i,true),expected);
  }
  assert.deepEqual(input.getChannelData(0),original);
});
test('stale cast text, digest, clock, and silent actor fail before output allocation',async()=>{
  const {scene,input}=await fixture();
  const context={createBuffer:()=>assert.fail('invalid mix cannot allocate reference')};
  await assert.rejects(buildMixedActorAudioWav(context,{...scene,voiceover:{...scene.voiceover,castSignature:'stale'}},input,2,3),/bestätigter Rollenmix/);
  await assert.rejects(buildMixedActorAudioWav(context,{...scene,voiceover:{...scene.voiceover,castTimeline:{...scene.voiceover.castTimeline,audioDigest:'0'.repeat(64)}}},input,2,3),/Sampletakt/);
  const resampled=buffer(1,32000,16000);
  await assert.rejects(buildMixedActorAudioWav(context,scene,resampled,2,3),/Sampletakt/);
  const silent=await fixture(true);
  await assert.rejects(buildMixedActorAudioWav(context,silent.scene,silent.input,2,3),/Schauspieler-Take/);
});
test('mixed actor timing never guesses speaker ownership after time compression or truncation',async()=>{
  const {scene,input}=await fixture();
  await assert.rejects(reviewMixedActorAudio(scene,input,1.8,2),/natürliche Sprechgeschwindigkeit/);
  await assert.rejects(reviewMixedActorAudio(scene,input,1,1),/passt nicht vollständig/);
  const c=new AbortController();c.abort();
  await assert.rejects(reviewMixedActorAudio(scene,input,2,2,c.signal),{name:'AbortError'});
});
test('actual timeline preflight checks later mixed role before any new clip work; ordinary route is unchanged',async()=>{
  const a=await fixture(),b=await fixture(true),calls=[];
  const frames=[{startSec:0,durationSec:2},{startSec:2,durationSec:2}];
  const scenes=[{...a.scene,title:'a'},{...b.scene,title:'b'}];
  let clipRequests=0;
  await assert.rejects(async()=>{
    await reviewDirectorVoiceTimeline(scenes,frames,async url=>url===a.scene.audioDataUrl?a.input:b.input,()=>2,undefined,async(scene,decoded,frame,duration,signal)=>{
      calls.push(scene.title);await reviewMixedActorAudio(scene,decoded,frame,duration,signal);
    });
    clipRequests++;
  },/Schauspieler-Take/);
  assert.deepEqual(calls,['a','b']);assert.equal(clipRequests,0);
  await reviewDirectorVoiceTimeline([a.scene],[frames[0]],async()=>a.input,()=>undefined,undefined,async()=>assert.fail('ordinary route does not call actor review'));
});
test('multiple actor turns retain their fitted film positions after ordinary leading-silence removal',async()=>{
  const {scene,input}=await fixture(),pcm=input.getChannelData(0);
  pcm.fill(0,0,800);
  scene.speechTurns[2]={speakerId:'elias',text:'Ich bin hier.'};
  const timeline=scene.voiceover.castTimeline;
  timeline.spans[2].speakerId='elias';
  const raw=await audioBufferToWavBlob(input).arrayBuffer();
  scene.audioDataUrl='data:audio/wav;base64,'+Buffer.from(raw).toString('base64');
  scene.voiceover.sourceText=sceneSpeechText(scene);scene.voiceover.castSignature=castSpeechSignature(scene.speechTurns);
  timeline.audioDigest=await castAudioDigest(scene.audioDataUrl);
  const view=new DataView(raw);
  for(let i=0;i<pcm.length;i++)pcm[i]=view.getInt16(44+2*i,true)/32768;
  const reviewed=await reviewMixedActorAudio(scene,input,2,2);
  assert.ok(reviewed.start>0);assert.equal(reviewed.ranges.length,2);
  const result=new DataView(await (await buildMixedActorAudioWav({createBuffer:buffer},scene,input,2,2)).arrayBuffer());
  for(let i=0;i<16000;i++){
    const source=i+reviewed.start;
    const sample=reviewed.ranges.some(r=>source>=r.start&&source<r.end)?pcm[source]:0;
    assert.equal(result.getInt16(44+2*i,true),Math.trunc(sample*(sample<0?32768:32767)));
  }
});

test('optional and excluded lip sync keep the historical mixed role route; required intent opts in',async()=>{
  const {scene}=await fixture();
  assert.equal(mixedActorRouteId(scene,false),undefined);
  assert.equal(mixedActorRouteId(scene,true),'elias');
  assert.equal(mixedActorRouteId({...scene,characterIds:['elias','mara']},true),undefined);
});
test('an existing mismatching archive blocks a mixed-scene replacement even across signature versions',()=>{
  const assets=[{projectId:'p',sceneId:'s',productionSignature:'old'},{projectId:'other',sceneId:'s'}];
  assert.throws(()=>assertMixedActorArchiveMiss('p','s',assets),/Keine automatische Neuerzeugung/);
  assert.doesNotThrow(()=>assertMixedActorArchiveMiss('p','new',assets));
  assert.doesNotThrow(()=>assertMixedActorArchiveMiss('third','s',assets));
});


test('different device rate decodes the hash-bound full cast at the original rate, before animation masking',async()=>{
  const {scene,input,spans}=await fixture(),original=input.getChannelData(0).slice();
  let ordinary=0;
  const context={sampleRate:48000,createBuffer:buffer};
  const decode=async()=>{ordinary++;return buffer(1,96000,48000);};
  const source=await decodeMixedActorSource(context,scene,decode);
  assert.equal(ordinary,0);assert.equal(source.buffer.sampleRate,rate);
  assert.deepEqual(source.buffer.getChannelData(0),original);
  const wav=await buildMixedActorAudioWav(context,scene,source.buffer,2,3);
  const reference=new DataView(await wav.arrayBuffer());
  const actor=spans[1];
  for(let i=0;i<rate*3;i++){
    const value=i>=actor.startSample&&i<actor.endSample?original[i]:0;
    assert.equal(reference.getInt16(44+2*i,true),Math.trunc(value*(value<0?32768:32767)));
  }
  // The final playback path receives the entire mix, not the masked reference.
  const playback=await decodeMixedActorSource(context,scene,decode);
  assert.deepEqual(playback.buffer.getChannelData(0),original);
  assert.deepEqual(playback.timeline.spans,spans);assert.equal(ordinary,0);
});
test('same-rate decoder retains the exact historical audio buffer and animation bytes',async()=>{
  const {scene,input}=await fixture();let calls=0;
  const context={sampleRate:rate,createBuffer:buffer};
  const source=await decodeMixedActorSource(context,scene,async url=>{calls++;assert.equal(url,scene.audioDataUrl);return input;});
  assert.equal(source.buffer,input);assert.equal(calls,1);
  const before=await buildMixedActorAudioWav(context,scene,input,2,3);
  const after=await buildMixedActorAudioWav(context,scene,source.buffer,2,3);
  assert.deepEqual(new Uint8Array(await before.arrayBuffer()),new Uint8Array(await after.arrayBuffer()));
});
test('source-rate fallback rejects stale metadata, changed bytes, unsupported rates and cancellation',async()=>{
  const {scene,input}=await fixture();let allocations=0;
  const context={sampleRate:48000,createBuffer(...args){allocations++;return buffer(...args);}};
  const forbidden=async()=>assert.fail('must not fall back to ambiguous resampled PCM');
  await assert.rejects(decodeMixedActorSource(context,{...scene,voiceover:{...scene.voiceover,castSignature:'stale'}},forbidden),/bestätigter Rollenmix/);
  const raw=Buffer.from(scene.audioDataUrl.split(',')[1],'base64');raw[44]^=1;
  await assert.rejects(decodeMixedActorSource(context,{...scene,audioDataUrl:'data:audio/wav;base64,'+raw.toString('base64')},forbidden),/Sampletakt/);
  assert.equal(allocations,0);
  await assert.rejects(decodeMixedActorSource({sampleRate:48000,createBuffer(){throw Error('unsupported');}},scene,forbidden),/Sampletakt/);
  await assert.rejects(decodeMixedActorSource({sampleRate:rate,createBuffer:buffer},scene,async()=>buffer(1,96000,48000)),/Sampletakt/);
  await assert.rejects(decodeMixedActorSource(context,scene,forbidden,AbortSignal.abort()),{name:'AbortError'});
  assert.equal(input.length,16000);
});
test('scene-aware preflight uses original rate for mixed roles without changing ordinary voice decoding',async()=>{
  const {scene,input}=await fixture();let ordinary=0,reviewed=0;
  const ordinaryScene={title:'Erzähler',narrationText:'Weiter.',audioDataUrl:scene.audioDataUrl};
  const context={sampleRate:48000,createBuffer:buffer};
  const decode=async(url,signal,s)=>{
    assert.equal(url,s.audioDataUrl);
    if(mixedActorRouteId(s,true))return (await decodeMixedActorSource(context,s,async()=>assert.fail('resampling forbidden'),signal)).buffer;
    ordinary++;return input;
  };
  await reviewDirectorVoiceTimeline([scene,ordinaryScene],[{startSec:0,durationSec:2},{startSec:2,durationSec:2}],decode,s=>mixedActorRouteId(s,true)?2:undefined,undefined,async(s,pcm,frame,clip,signal)=>{
    assert.equal(pcm.sampleRate,rate);await reviewMixedActorAudio(s,pcm,frame,clip,signal);reviewed++;
  });
  assert.equal(ordinary,1);assert.equal(reviewed,1);
});
