import assert from 'node:assert/strict';
import {test} from 'node:test';
import {castActorFrames,localCastActorId,localCastMotionMode} from '../lib/castActorFrames.mjs';
import {speechMouthFrames,smoothSpeechMouthFrames} from '../lib/cinematicMotion.ts';
import {fitVoiceAudioBuffer} from '../lib/fitVoiceAudioBuffer.ts';
const ids=['elias','elena'];
const rate=8000;
const pcmInfo={sampleRate:rate,length:16000,numberOfChannels:1};
const clock={sampleRate:rate,totalSamples:16000,spans:[{speakerId:'narrator',startSample:0,endSample:3200},{speakerId:'elias',startSample:3360,endSample:6400},{speakerId:'elena',startSample:6400,endSample:9600},{speakerId:'elias',startSample:9760,endSample:16000}]};
const timing={durationSec:2,playbackRate:1};
test('local single actor uses only explicitly assigned lines, never neural media or protected actions',()=>{
 const s={characterIds:['elias'],speechTurns:[{speakerId:'narrator',text:'Erzählung.'},{speakerId:'elias',text:'Antwort.'}]};
 assert.equal(localCastActorId(s,'speak',false),'elias');assert.equal(localCastActorId(s,null,false),'elias');
 for(const a of ['door','phone','walk','reaction'])assert.equal(localCastActorId(s,a,false),undefined);
 for(const bad of [{...s,videoUrl:'clip'},{...s,imageUrl:'image'},{...s,characterIds:['elias','elena']},{...s,characterIds:['narrator']},{...s,speechTurns:[s.speechTurns[0]]}])assert.equal(localCastActorId(bad,'speak',false),undefined);
 assert.equal(localCastActorId(s,'speak',true),undefined);
});
test('narration, gaps, unlisted roles and cross-turn smoothing are excluded',()=>{
 const raw=new Float32Array(100).fill(.8);
 raw[38]=.2;raw[39]=.2;raw[40]=1;raw[41]=1;
 const before=raw.slice(),single=castActorFrames(clock,timing,raw,50,['elias'],pcmInfo),duo=castActorFrames(clock,timing,raw,50,ids,pcmInfo);
 assert.ok(single.subarray(0,21).every(x=>x===0));
 assert.ok(single.subarray(21,40).every(x=>x>0));
 assert.ok(single.subarray(40,61).every(x=>x===0));
 assert.ok(single.subarray(61).every(x=>x>0));
 assert.equal(duo[39],raw[39]);assert.equal(duo[40],raw[40]);
 assert.ok(duo[38]>raw[38]);assert.equal(duo[60],0);
 assert.deepEqual(raw,before);
 for(const bad of [{...pcmInfo,sampleRate:16000},{...pcmInfo,length:15999},{...pcmInfo,numberOfChannels:2}])assert.equal(castActorFrames(clock,timing,raw,50,ids,bad),undefined);
 assert.equal(castActorFrames(clock,{...timing,sourceOffsetSec:.00001},raw,50,ids,pcmInfo),undefined);
});
test('actual WSOLA output retains independent actor frames; no cross-speaker PCM enters a role',()=>{
 const audio=(channels,length,sampleRate)=>{const a=Array.from({length:channels},()=>new Float32Array(length));return {numberOfChannels:channels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>a[i]};};
 const input=audio(1,16000,rate),data=input.getChannelData(0);data.fill(.1,0,3200);data.fill(.3,3360,6400);data.fill(-.4,6400,9600);data.fill(.3,9760);
 const fit={offsetSec:0,durationSec:1.8,loop:false,sourceDurationSec:2,sourceOffsetSec:0,playbackRate:2/1.8,truncatedSourceSec:0};
 const fitted=fitVoiceAudioBuffer({createBuffer:audio},input,fit,undefined,{...clock,version:1,audioDigest:'a'.repeat(64)});
 assert.ok(fitted.castClock);
 const output=fitted.buffer.getChannelData(0),raw=speechMouthFrames(fitted.buffer,fitted.timing.durationSec,fitted.timing.playbackRate,50,fitted.timing.sourceOffsetSec,false);
 const a=castActorFrames(fitted.castClock,fitted.timing,raw,50,['elias'],fitted.buffer),b=castActorFrames(fitted.castClock,fitted.timing,raw,50,['elena'],fitted.buffer);
 let left=0,right=0,unassigned=0;
 for(let f=0;f<90;f++){
  assert.ok(!(a[f]>0&&b[f]>0));
  const samples=output.subarray(f*160,(f+1)*160);
  if(a[f]>0){left++;assert.ok(samples.every(x=>Math.abs(x-.3)<1e-6));}
  else if(b[f]>0){right++;assert.ok(samples.every(x=>Math.abs(x+.4)<1e-6));}else unassigned++;
 }
 assert.ok(left>30&&right>10&&unassigned>10);
});
test('fractional frame boundary cannot import a neighbouring sample',()=>{
 const c={sampleRate:rate,totalSamples:8000,spans:[{speakerId:'elena',startSample:0,endSample:333},{speakerId:'elias',startSample:333,endSample:8000}]};
 const out=castActorFrames(c,{durationSec:1,playbackRate:1},new Float32Array(24).fill(.9),24,['elias'],{sampleRate:rate,length:8000,numberOfChannels:1});
 assert.equal(out[0],0);assert.ok(out[1]>0);
});

test('existing PCM frame analysis keeps legacy smoothing bit-identical and isolates turn-aware processing',()=>{
 const samples=new Float32Array(8000);
 for(let f=0;f<50;f++)samples.fill(f%2?.1:.2,f*160,(f+1)*160);
 const buffer={sampleRate:rate,length:samples.length,numberOfChannels:1,getChannelData:()=>samples};
 const raw=speechMouthFrames(buffer,1,1,50,0,false),legacy=speechMouthFrames(buffer,1,1,50),copy=raw.slice();
 assert.notDeepEqual(raw,legacy);
 smoothSpeechMouthFrames(copy,50);assert.deepEqual(copy,legacy);
 const c={sampleRate:rate,totalSamples:8000,spans:[{speakerId:'narrator',startSample:0,endSample:4000},{speakerId:'elias',startSample:4000,endSample:8000}]};
 const actor=castActorFrames(c,{durationSec:1,playbackRate:1},raw,50,['elias'],buffer);
 assert.ok(actor.subarray(0,25).every(x=>x===0));
 assert.equal(actor[25],raw[25]);assert.equal(actor[26],legacy[26]);
 assert.equal(actor[49],raw[49]);
 assert.deepEqual(raw,speechMouthFrames(buffer,1,1,50,0,false));
});

test('malformed or mismatched turn clocks cannot drive a different role or silently fall back',()=>{
 const turns=clock.spans.map(s=>({speakerId:s.speakerId})),raw=new Float32Array(100).fill(.8);
 assert.ok(castActorFrames(clock,timing,raw,50,ids,pcmInfo,turns));
 for(const bad of [
  {...clock,turnIndices:[0,1,1,3]},
  {...clock,turnIndices:[0,-1,2,3]},
  {...clock,turnIndices:[0,1,2]},
  {...clock,spans:clock.spans.map((s,i)=>i===1?{...s,startSample:100}:s)},
  {...clock,spans:clock.spans.map((s,i)=>i===1?{...s,speakerId:'elena'}:s)},
 ]) assert.equal(castActorFrames(bad,timing,raw,50,ids,pcmInfo,turns),undefined);
 assert.equal(localCastMotionMode(true,true,false),'unverified');
 assert.equal(localCastMotionMode(true,true,true),'timed');
 assert.equal(localCastMotionMode(true,false,false),'legacy');
 assert.equal(localCastMotionMode(false,true,false),'legacy');
});
