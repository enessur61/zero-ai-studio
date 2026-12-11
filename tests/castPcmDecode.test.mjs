import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {decodeVerifiedCastPcm,decodeCastPlayback} from '../lib/castPcmDecode.mjs';
import {castFrameVoice} from '../lib/castTimeline.mjs';
import {fitVoiceAudioBuffer} from '../lib/fitVoiceAudioBuffer.ts';

const rate=24000, samples=rate*2;
const turns=[{speakerId:'elias'},{speakerId:'elena'}];
const spans=[{speakerId:'elias',startSample:0,endSample:21600},{speakerId:'elena',startSample:24000,endSample:samples}];
const toUrl=b=>'data:audio/wav;base64,'+b.toString('base64');
const digest=url=>createHash('sha256').update(url).digest('hex');
function fixture(){
  const bytes=Buffer.alloc(44+samples*2);
  bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*2,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);
  bytes.write('data',36);bytes.writeUInt32LE(samples*2,40);
  for(let i=0;i<samples;i++)bytes.writeInt16LE(i<21600?12000:i>=24000?-10000:0,44+2*i);
  const url=toUrl(bytes);
  return {bytes,url,timeline:{version:1,sampleRate:rate,totalSamples:samples,spans,audioDigest:digest(url)}};
}
function audio(channels,length,sampleRate){
  const pcm=Array.from({length:channels},()=>new Float32Array(length));
  return {numberOfChannels:channels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>pcm[i]};
}
const context={sampleRate:48000,createBuffer:audio,decodeAudioData(){assert.fail('native source clock must not resample');}};
test('canonical source PCM retains exact sample clock on a different device rate',async()=>{
  const {url,timeline}=fixture(),decoded=await decodeVerifiedCastPcm(context,timeline,turns,url);
  assert.deepEqual(decoded.timeline,timeline);assert.equal(decoded.buffer.sampleRate,rate);assert.equal(decoded.buffer.length,samples);
  const pcm=decoded.buffer.getChannelData(0);
  assert.ok(pcm.subarray(0,21600).every(x=>x===12000/32768));
  assert.ok(pcm.subarray(21600,24000).every(x=>x===0));
  assert.ok(pcm.subarray(24000).every(x=>x===-10000/32768));
  assert.equal(decoded.buffer.duration,2);
});
test('source clock survives actual WSOLA and only correct actor samples drive frame attribution',async()=>{
  const {url,timeline}=fixture(),{buffer}=await decodeVerifiedCastPcm(context,timeline,turns,url);
  const timing={offsetSec:0,durationSec:1.8,loop:false,sourceDurationSec:2,sourceOffsetSec:0,playbackRate:2/1.8,truncatedSourceSec:0};
  const ordinary=fitVoiceAudioBuffer(context,buffer,timing),tracked=fitVoiceAudioBuffer(context,buffer,timing,undefined,timeline);
  assert.deepEqual(tracked.buffer.getChannelData(0),ordinary.buffer.getChannelData(0));
  assert.equal(tracked.castClock.sampleRate,rate);assert.equal(tracked.castClock.totalSamples,43200);
  const output=tracked.buffer.getChannelData(0),frames=new Float32Array(90).fill(.8);
  let left=0,right=0,unknown=0;
  for(let i=0;i<90;i++){
    const v=castFrameVoice(tracked.castClock,tracked.timing,frames,i,50,['elias','elena']);
    if(!v){unknown++;continue;}
    const sign=v.speakerId==='elias'?1:-1;
    assert.ok(output.subarray(i*480,(i+1)*480).every(x=>sign*x>0));
    if(sign>0)left++;else right++;
  }
  assert.ok(left>30&&right>30&&unknown>0);
});
test('wrong bytes, invalid WAV shape and inconsistent speaker metadata fail closed',async()=>{
  const {url,timeline,bytes}=fixture();let allocations=0;
  const guarded={createBuffer(...args){allocations++;return audio(...args);}};
  const changed=Buffer.from(bytes);changed[44]^=1;
  assert.equal(await decodeVerifiedCastPcm(guarded,timeline,turns,toUrl(changed)),undefined);
  for(const [offset,value] of [[22,2],[24,44100],[28,1234],[40,2],[34,8]]){
    const b=Buffer.from(bytes);if(offset===22||offset===34)b.writeUInt16LE(value,offset);else b.writeUInt32LE(value,offset);
    const malformed=toUrl(b);
    assert.equal(await decodeVerifiedCastPcm(guarded,{...timeline,audioDigest:digest(malformed)},turns,malformed),undefined);
  }
  assert.equal(await decodeVerifiedCastPcm(guarded,timeline,[...turns].reverse(),url),undefined);
  assert.equal(await decodeVerifiedCastPcm(guarded,timeline,turns,url.slice(0,-4)),undefined);
  assert.equal(allocations,0);
  assert.equal(await decodeVerifiedCastPcm({createBuffer(){throw Error('unsupported rate');}},timeline,turns,url),undefined);
  await assert.rejects(decodeVerifiedCastPcm(context,timeline,turns,url,AbortSignal.abort()),{name:'AbortError'});
});

test('real clip playback retains the original decoder while local ensemble preserves the source rate',async()=>{
  const {url,timeline}=fixture(),resampled=audio(1,96000,48000);let calls=0;
  const decode=async(value)=>{assert.equal(value,url);calls++;return resampled;};
  const strict=await decodeCastPlayback({createBuffer(){assert.fail('strict clip path must not allocate a replacement');}},timeline,turns,url,decode,false);
  assert.equal(strict.buffer,resampled);assert.deepEqual(strict.timeline,timeline);assert.equal(calls,1);
  const local=await decodeCastPlayback(context,timeline,turns,url,decode,true);
  assert.equal(local.buffer.sampleRate,rate);assert.equal(calls,1);
  const stale=await decodeCastPlayback(context,{...timeline,audioDigest:'0'.repeat(64)},turns,url,decode,true);
  assert.equal(stale.buffer,resampled);assert.equal(stale.timeline,undefined);assert.equal(calls,2);
});
