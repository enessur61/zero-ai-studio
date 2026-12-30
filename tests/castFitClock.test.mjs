import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createCastFitTracker,castFrameVoice} from '../lib/castTimeline.mjs';
import {fitVoiceAudioBuffer} from '../lib/fitVoiceAudioBuffer.ts';
import {dialogueShotAt,dialogueShots} from '../src/zero/studio/dialogueCamera.ts';

const rate=8000;
const timeline={version:1,sampleRate:rate,totalSamples:16000,audioDigest:'a'.repeat(64),spans:[
  {speakerId:'elias',startSample:0,endSample:7200},
  {speakerId:'elena',startSample:8000,endSample:16000},
]};
function audio(channels,length,sampleRate){
  const pcm=Array.from({length:channels},()=>new Float32Array(length));
  return {numberOfChannels:channels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>pcm[i]};
}
const context={createBuffer:audio};
test('real speech fitting preserves camera coverage only from its own original recording',()=>{
 const original={...timeline,totalSamples:40000,spans:[
   {speakerId:'narrator',startSample:0,endSample:8000},
   {speakerId:'elias',startSample:8800,endSample:24800},
   {speakerId:'elena',startSample:25600,endSample:40000},
 ]};
 const ids=['elias','elena'];
 const source=audio(1,40000,rate);
 for(let i=0;i<source.length;i++)source.getChannelData(0)[i]=.2*Math.sin(i/8);
 for(const speed of [1.01,1.05,1.1,1.15]){
   const fit=fitVoiceAudioBuffer(context,source,{...timing,durationSec:5/speed,sourceDurationSec:5,playbackRate:speed},undefined,original);
   const clock=fit.castClock,seconds=fit.timing.durationSec;
   const cuts=dialogueShots(clock,ids,seconds,original);
   assert.deepEqual(cuts.map(c=>c.actorId),ids);
   assert.equal(dialogueShotAt(cuts,0),undefined);
   for(const cut of cuts){
     assert.ok(cut.end-cut.start>=24);
     const span=clock.spans.find(s=>s.speakerId===cut.actorId);
     assert.equal(cut.start,Math.ceil(span.startSample*24/rate));
   }
   assert.deepEqual(dialogueShots(clock,ids,seconds),[]);
   assert.deepEqual(dialogueShots(structuredClone(clock),ids,seconds,original),[]);
   assert.deepEqual(dialogueShots(clock,ids,seconds,structuredClone(original)),[]);
   assert.deepEqual(dialogueShots(clock,ids,seconds-.1,original),[]);
 }
});
test('a missing narrator block cannot be mistaken for an inter-line pause',()=>{
 const original={...timeline,totalSamples:26800,spans:[
   {speakerId:'elias',startSample:0,endSample:12000},
   {speakerId:'narrator',startSample:12000,endSample:14000},
   {speakerId:'elena',startSample:14800,endSample:26800},
 ]};
 const tracker=createCastFitTracker(original,rate,26800,24800);
 tracker.write(0,0,12000,0);
 tracker.write(12000,14000,12800,0);
 const clock=tracker.finish();
 assert.deepEqual(clock.turnIndices,[0,2]);
 const cuts=dialogueShots(clock,['elias','elena'],3.1,original);
 assert.equal(cuts.length,2);
 assert.equal(cuts[0].end,36);
 assert.equal(dialogueShotAt(cuts,37),undefined);
});
const timing={offsetSec:0,durationSec:1.8,loop:false,sourceDurationSec:2,sourceOffsetSec:0,playbackRate:2/1.8,truncatedSourceSec:0};
test('exact selected blocks keep gaps and conflicting overlaps unassigned',()=>{
 const t=createCastFitTracker(timeline,rate,16000,6000);
 t.write(0,5000,3000,0);
 t.write(1500,8000,4500,1500);
 const clock=t.finish();
 assert.deepEqual(clock.spans,[{speakerId:'elias',startSample:0,endSample:1500},{speakerId:'elena',startSample:3000,endSample:6000}]);
 assert.equal(clock.totalSamples,6000);
 assert.equal(t.finish(),undefined);
 const invalid=createCastFitTracker(timeline,rate,16000,6000);
 invalid.write(1,0,6000,0);
 assert.equal(invalid.finish(),undefined);
 assert.equal(createCastFitTracker(timeline,16000,32000,6000),undefined);
 assert.equal(createCastFitTracker(timeline,rate,15999,6000),undefined);
});
test('actual WSOLA preserves PCM bit-for-bit while attributing unambiguous frames',()=>{
 const source=audio(1,16000,rate),pcm=source.getChannelData(0);
 // Opposite signs identify source roles without relying on the tracker itself.
 pcm.fill(.3,0,7200);pcm.fill(-.4,8000);
 const baseline=fitVoiceAudioBuffer(context,source,timing);
 const tracked=fitVoiceAudioBuffer(context,source,timing,undefined,timeline);
 assert.deepEqual(tracked.buffer.getChannelData(0),baseline.buffer.getChannelData(0));
 assert.deepEqual(tracked.timing,baseline.timing);
 assert.equal(tracked.castClock.totalSamples,14400);
 assert.equal(tracked.castClock.sampleRate,rate);
 const output=tracked.buffer.getChannelData(0);
 let positive=0,negative=0;
 for(const span of tracked.castClock.spans){
   const sign=span.speakerId==='elias'?1:-1;
   assert.ok(output.subarray(span.startSample,span.endSample).every(v=>sign*v>0));
   if(sign===1)positive+=span.endSample-span.startSample;else negative+=span.endSample-span.startSample;
 }
 assert.ok(positive>5000&&negative>5000);
 const frames=new Float32Array(90).fill(.8);
 let assigned=0,unknown=0;
 for(let f=0;f<90;f++){
  const v=castFrameVoice(tracked.castClock,tracked.timing,frames,f,50,['elias','elena']);
  if(!v){unknown++;continue;}
  assigned++;
  const sign=v.speakerId==='elias'?1:-1;
  assert.ok(output.subarray(f*160,(f+1)*160).every(x=>sign*x>0));
 }
 assert.ok(assigned>70&&unknown>0);
 assert.equal(fitVoiceAudioBuffer(context,source,{...timing,playbackRate:1},undefined,timeline).buffer,source);
 assert.throws(()=>fitVoiceAudioBuffer(context,source,timing,AbortSignal.abort(),timeline),{name:'AbortError'});
});
test('narration never drives an actor after fitting and resampled audio remains gated',()=>{
 const clock={...timeline,spans:[{speakerId:'elias',startSample:0,endSample:4800},
   {speakerId:'narrator',startSample:5200,endSample:10000},
   {speakerId:'elena',startSample:10400,endSample:16000}]};
 const source=audio(1,16000,rate),pcm=source.getChannelData(0);
 pcm.fill(.3,0,4800);pcm.fill(.1,5200,10000);pcm.fill(-.4,10400);
 const result=fitVoiceAudioBuffer(context,source,timing,undefined,clock);
 const frames=new Float32Array(90).fill(.8),output=result.buffer.getChannelData(0);
 assert.ok(result.castClock.spans.some(s=>s.speakerId==='narrator'));
 let left=0,right=0,narration=0;
 for(let f=0;f<90;f++){
   const samples=output.subarray(f*160,(f+1)*160);
   const voice=castFrameVoice(result.castClock,result.timing,frames,f,50,['elias','elena']);
   if(samples.every(x=>Math.abs(x-.1)<1e-6)){narration++;assert.equal(voice,undefined);}
   if(voice?.speakerId==='elias'){left++;assert.ok(samples.every(x=>Math.abs(x-.3)<1e-6));}
   if(voice?.speakerId==='elena'){right++;assert.ok(samples.every(x=>Math.abs(x+.4)<1e-6));}
 }
 assert.ok(left>10&&right>10&&narration>10);
 const resampled=audio(1,32000,16000);
 assert.equal(fitVoiceAudioBuffer(context,resampled,timing,undefined,clock).castClock,undefined);
});
