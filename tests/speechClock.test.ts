import assert from 'node:assert/strict';
import {test} from 'node:test';
import { castAudioDigest, type CastTimeline } from '../lib/castTimeline.mjs';
import { castActorTrack } from '../lib/castActorFrames.mjs';
import { renderFilmCast } from '../lib/filmCastAudio.ts';
import { fitVoiceAudioBuffer } from '../lib/fitVoiceAudioBuffer.ts';
import {isolatedSpeechClock} from '../src/zero/studio/speechMatch.ts';
import { bindSpeechClock } from '../src/zero/studio/speechClock.ts';
import { speechCues, articulateMouth } from '../src/zero/studio/speechSpectrum.ts';
import { encodePiperTake, readPiperTake, PIPER_ROLE_MODEL } from '../src/zero/studio/piperTake.mjs';
import { localRoleLabel } from '../src/zero/memory/localCast.ts';
import type { ProjectAsset } from '../src/types/zero.ts';

function audio(numberOfChannels:number,length:number,sampleRate:number) {
  const pcm=new Float32Array(length);
  return {length,sampleRate,numberOfChannels,duration:length/sampleRate,getChannelData:()=>pcm} as unknown as AudioBuffer;
}
const turn={speakerId:'jaro',text:'Mona?',audioAssetId:'asset'};
const turns=[{speakerId:'narrator',text:'Still.'},turn,{speakerId:'ida',text:'Ja!'}];
const pcm=Float32Array.from({length:22016},(_,i)=>
  i<2048 || i>=20480 ? 0 : .17*Math.sin(i/15)+.04*Math.sin(i*i/23000));
const bytes=encodePiperTake(pcm,[[2048,0],[5888,1],[14208,5],[20480,4],[pcm.length,0]]);
const take=readPiperTake(bytes)!;
const url='data:audio/wav;base64,'+Buffer.from(bytes).toString('base64');

async function fixture(rate:number) {
  const asset={id:'asset',url,voiceLabel:localRoleLabel(turn,'thorsten'),modelId:PIPER_ROLE_MODEL,
    type:'audio',sourceText:turn.text,audioDigest:await castAudioDigest(url)} as ProjectAsset;
  const length=Math.round(take.length*rate/22050), offset=Math.round(rate*.4), end=offset+length;
  const total=end+offset;
  const clock:CastTimeline={version:1,totalSamples:total,sampleRate:rate,audioDigest:'a'.repeat(64),spans:[
    {speakerId:'narrator',startSample:0,endSample:Math.round(rate*.3)},
    {speakerId:'jaro',startSample:offset,endSample:end},
    {speakerId:'ida',startSample:end+Math.round(rate*.1),endSample:total},
  ]};
  const mix=audio(1,total,rate);
  for (let i=0;i<length;i++) {
    const x=i*22050/rate, k=Math.floor(x);
    const mono=take.sample(k)*(1-x+k)+take.sample(Math.min(k+1,take.length-1))*(x-k);
    mix.getChannelData(0)[offset+i]=mono*(.6+.1*i/length);
  }
  return {asset,clock,mix,offset,end};
}
test('standalone takes retain the same midpoint clock after resampling and refuse unrelated recordings',async()=>{
  for(const sampleRate of [22050,44100,48000]){
    const {mix,offset,end}=await fixture(sampleRate);
    const line=audio(1,end-offset,sampleRate);
    line.getChannelData(0).set(mix.getChannelData(0).subarray(offset,end));
    for(const fps of [12,24,30]){
      const clock=isolatedSpeechClock(bytes,line,fps)!;
      assert.equal(clock.length,Math.ceil(line.length*fps/sampleRate));
      const markers=Uint8Array.from({length:line.length},(_,i)=>
        (take.cues.find(([stop])=>i<Math.round(stop*sampleRate/take.sampleRate))?.[1]??0)+17);
      const measured=speechCues(line,{playbackRate:1,durationSec:line.length/sampleRate},fps,
        {frames:new Float32Array(clock.length).fill(1),labels:new Int16Array(clock.length)},[false],markers);
      assert.deepEqual(Array.from(clock),measured?.map(v=>v?.code));
      assert.deepEqual([...new Set(clock)],[0,1,5,4]);
    }
    assert.equal(isolatedSpeechClock(bytes.slice(0,-2),line,24),undefined);
    assert.equal(isolatedSpeechClock(bytes,line,0),undefined);
    assert.equal(isolatedSpeechClock(bytes,audio(2,line.length,sampleRate),24),undefined);
    line.getChannelData(0).reverse();
    assert.equal(isolatedSpeechClock(bytes,line,24),undefined);
  }
});

test('the real mixer retains both silent edges on timed takes, validates the archive before decode and rejects a shifted clock',async t=>{
  const {asset}=await fixture(22050);
  const old=Object.getOwnPropertyDescriptor(globalThis,'FileReader');
  class Reader {
    result='';
    onload?:()=>void;
    async readAsDataURL(blob:Blob) {
      this.result='data:audio/wav;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload?.();
    }
  }
  Object.defineProperty(globalThis,'FileReader',{value:Reader,configurable:true});
  t.after(()=>{if(old) Object.defineProperty(globalThis,'FileReader',old); else Reflect.deleteProperty(globalThis,'FileReader');});
  const native=audio(1,take.length,22050);
  for(let i=0;i<native.length;i++) native.getChannelData(0)[i]=take.sample(i);
  const context={sampleRate:22050,createBuffer:audio};
  const closed=async():Promise<never>=>{throw Error('kein Ersatz');};
  await assert.rejects(renderFilmCast([turn],[{...asset,audioDigest:'0'.repeat(64)}],context,closed,closed,String),/verändert/);
  const short=audio(1,take.length-128,22050);
  short.getChannelData(0).set(native.getChannelData(0).subarray(0,short.length));
  await assert.rejects(renderFilmCast([turn],[asset],context,async()=>short,closed,String),/Lautzeiten/);
  const result=await renderFilmCast([turn],[asset],context,async()=>native,closed,String);
  assert.equal(result.castTimeline?.totalSamples,take.length);
  assert.equal(result.castTimeline?.audioDigest,await castAudioDigest(result.audioDataUrl));
});
test('native synthesis clocks preserve the speaker, pause and vowel positions after decoding at 22.05, 44.1 or 48 kHz',async()=>{
  for (const rate of [22050,44100,48000]) {
    const {asset,clock,mix,offset,end}=await fixture(rate);
    const marks=await bindSpeechClock(clock,turns,[asset],mix);
    assert.ok(marks);
    assert.ok(!marks.subarray(0,offset).some(Boolean));
    assert.ok(!marks.subarray(end).some(Boolean));
    assert.equal(marks[offset],0x21);
    assert.equal(marks[offset+Math.round(2048*rate/22050)-1],0x21);
    assert.equal(marks[offset+Math.round(2048*rate/22050)],0x22);
    assert.equal(marks[offset+Math.round(5888*rate/22050)],0x26);
    assert.equal(marks[end-1],0x21);
    for(const speed of [1,1.08]) {
      const timing={durationSec:mix.duration/speed,playbackRate:speed};
      const raw=new Float32Array(Math.ceil(timing.durationSec*25)).fill(.8);
      const track=castActorTrack(clock,timing,raw,25,['jaro','ida'],mix,turns)!;
      const cues=speechCues(mix,timing,25,track,[false,false,false],marks)!;
      assert.deepEqual([...new Set(cues.filter(Boolean).map(x=>x!.code))],[0,1,5,4]);
      for (const [i,c] of cues.entries()) if (c) {
        assert.equal(track.labels[i],1); assert.equal(c.source,'synthesis');
        const pose=articulateMouth(c,.8,{opening:.9,width:1})!;
        if(c.code<=1)assert.equal(pose.opening,0);
        if(c.code===5)assert.ok(pose.width<.8);
      }
    }
  }
});
test('wrong waveform, role, clock, digest, stale links, silence and mismatched turn markers cannot drive the mouth',async()=>{
  const {asset,clock,mix,offset}=await fixture(44100);
  assert.equal(await bindSpeechClock(clock,turns,[{...asset,audioDigest:'0'.repeat(64)}],mix),undefined);
  assert.equal(await bindSpeechClock(clock,turns,[{...asset,sourceText:'Fremd'}],mix),undefined);
  assert.equal(await bindSpeechClock(clock,turns,[asset,{...asset,voiceLabel:'other'}],mix),undefined);
  assert.equal(await bindSpeechClock({...clock,sampleRate:48000},turns,[asset],mix),undefined);
  assert.equal(await bindSpeechClock(clock,turns,[],mix),undefined);
  const signal=AbortSignal.abort();
  await assert.rejects(bindSpeechClock(clock,turns,[asset],mix,signal),{name:'AbortError'});
  const marks=await bindSpeechClock(clock,turns,[asset],mix);
  const timing={durationSec:.2,playbackRate:1,sourceOffsetSec:offset/mix.sampleRate};
  const track={labels:Int16Array.from([1,1,1,2,-1]),frames:Float32Array.from([.4,.4,0,.7,.7])};
  assert.deepEqual(Array.from(speechCues(mix,timing,25,track,[false,false,false],marks)!,c=>c?.code),[0,0,undefined,undefined,undefined]);
  mix.getChannelData(0).reverse();
  assert.equal(await bindSpeechClock(clock,turns,[asset],mix),undefined);
  mix.getChannelData(0).fill(0);
  assert.equal(await bindSpeechClock(clock,turns,[asset],mix),undefined);
});
test('WSOLA transports the selected audio blocks, rejects disagreements and cannot change samples or speaker provenance',async()=>{
  const {asset,clock,mix}=await fixture(48000);
  const marks=await bindSpeechClock(clock,turns,[asset],mix);
  assert.ok(marks);
  const original=marks.slice();
  for(const speed of [1.01,1.09,1.15]) {
    const timing={offsetSec:0,durationSec:mix.duration/speed,playbackRate:speed,loop:false,sourceDurationSec:mix.duration,truncatedSourceSec:0};
    const context={createBuffer:audio};
    const result=fitVoiceAudioBuffer(context,mix,timing,undefined,clock,marks);
    const clean=fitVoiceAudioBuffer(context,mix,timing,undefined,clock);
    assert.ok(result.castClock && result.mouthClock);
    assert.equal(result.mouthClock.length,result.buffer.length);
    assert.equal(fitVoiceAudioBuffer(context,mix,timing,undefined,undefined,marks).mouthClock,undefined);
    assert.equal(fitVoiceAudioBuffer(context,mix,timing,undefined,clock,marks.subarray(1)).mouthClock,undefined);
    assert.deepEqual(result.castClock,clean.castClock);
    assert.deepEqual(result.buffer.getChannelData(0),clean.buffer.getChannelData(0));
    const clockCodes=result.mouthClock;
    const start=clockCodes.indexOf(0x22),vowel=clockCodes.indexOf(0x26);
    assert.ok(start>0 && vowel>start && clockCodes.indexOf(0x25)>vowel);
    const raw=new Float32Array(Math.ceil(result.timing.durationSec*25)).fill(.6);
    const track=castActorTrack(result.castClock,result.timing,raw,25,['jaro','ida'],result.buffer,turns)!;
    const cues=speechCues(result.buffer,result.timing,25,track,[false,false,false],clockCodes)!;
    assert.ok(cues.some(c=>c?.code===5));
    for (const [i,c] of cues.entries()) if(c) assert.equal(track.labels[i],1);
  }
  assert.deepEqual(original,marks);
});
test('an exact 107-sample overlap between dissimilar shapes is erased without touching either neighbour',()=>{
  // A quiet test buffer makes the target deterministic. The second 960-sample
  // hop starts at source 1067. A boundary at 1400 conflicts from 1293 to 1399.
  const buffer=audio(1,48000,48000);
  const clock:CastTimeline={version:1,totalSamples:48000,sampleRate:48000,audioDigest:'a'.repeat(64),
    spans:[{speakerId:'jaro',startSample:0,endSample:48000}]};
  const marks=new Uint8Array(48000).fill(0x12,0,1400).fill(0x16,1400);
  const timing={offsetSec:0,durationSec:.9,playbackRate:1/.9,loop:false,sourceDurationSec:1,truncatedSourceSec:0};
  const result=fitVoiceAudioBuffer({createBuffer:audio},buffer,timing,undefined,clock,marks);
  assert.ok(result.mouthClock);
  assert.equal(result.mouthClock[1292],0x12);
  assert.deepEqual(result.mouthClock.slice(1293,1400),new Uint8Array(107));
  assert.equal(result.mouthClock[1400],0x16);
});
