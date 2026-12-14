import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAudioDrivenSceneWav } from '../lib/audioDrivenScene.ts';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';
import { assertZeroGpuPcmWav } from '../lib/zeroGpuContracts.ts';

function buffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  const pcm = Array.from({length:channels}, () => new Float32Array(length));
  return {numberOfChannels:channels,length,sampleRate,duration:length/sampleRate,getChannelData:(channel:number)=>pcm[channel]} as AudioBuffer;
}
function tone(channels=1, rate=16000, seconds=0.5, activeChannel=0) {
  const input = buffer(channels, Math.round(rate*seconds), rate);
  const pcm = input.getChannelData(activeChannel);
  for(let i=0;i<pcm.length;i++) pcm[i]=Math.sin(i/12)*0.3;
  return input;
}
const validate = (input:AudioBuffer) => assertZeroGpuPcmWav(audioBufferToWavBlob(input),10,'invalid WAV signal',true,1);

test('constant stereo channels with different offsets are not speech',async()=>{
  const input=buffer(2,16000,16000);
  input.getChannelData(0).fill(0.2);
  input.getChannelData(1).fill(-0.2);
  await assert.rejects(validate(input),/invalid WAV signal/);
});
test('one isolated click cannot satisfy the required signal check',async()=>{
  const input=buffer(1,16000,16000);
  input.getChannelData(0)[20]=0.5;
  await assert.rejects(validate(input),/invalid WAV signal/);
});
test('mono and a single active stereo channel are both valid',async()=>{
  for(const [channels,channel] of [[1,0],[2,0],[2,1]]) await validate(tone(channels,16000,1,channel));
});
test('oversized scene duration stops before PCM inspection or allocation',async()=>{
  const input=tone();
  let reads=0, allocations=0;
  const view={...input,getChannelData:(channel:number)=>{reads++;return input.getChannelData(channel);}} as AudioBuffer;
  const context={createBuffer:(c:number,l:number,r:number)=>{allocations++;return buffer(c,l,r);}};
  for(const [frame,clip] of [[10.01,10],[10,10.01],[15,15]]) await assert.rejects(buildAudioDrivenSceneWav(context,view,frame,clip),/Szenenlänge/);
  assert.equal(reads,0);assert.equal(allocations,0);
});
test('10-second stereo reference remains within the existing upload limit and preserves its complete speech',async()=>{
  const input=tone(2,48000,0.5,1);
  const result=await buildAudioDrivenSceneWav({createBuffer:buffer},input,10,10);
  assert.equal(result.size,44+48000*10*4);
  await assertZeroGpuPcmWav(result,10,'invalid WAV',true,1);
  const pcm=new DataView(await result.arrayBuffer());
  assert.equal(pcm.getInt16(44+4*100+2,true),Math.trunc(input.getChannelData(1)[100]*32767));
  assert.equal(pcm.getInt16(result.size-2,true),0);
});
test('short reference retains padding and does not truncate required overlong speech',async()=>{
  const context={createBuffer:buffer};
  const input=tone();
  const result=await buildAudioDrivenSceneWav(context,input,2,2);
  assert.equal(result.size,44+2*16000*2);
  await assert.rejects(buildAudioDrivenSceneWav(context,tone(1,16000,3),2,2),/passt nicht vollständig/);
});

test('verified cast animation WAV retains the renderer clock, including leading room silence', async () => {
  const input = tone(1, 16000, 2);
  input.getChannelData(0).fill(0, 0, 3200);
  const original = input.getChannelData(0).slice();
  const context = { createBuffer: buffer };
  // The final renderer preserves a fitting verified role clock. The old
  // animation-only reference removed 180 ms of its leading silence.
  const aligned = await buildAudioDrivenSceneWav(context, input, 2, 2, undefined, true);
  const bytes = new DataView(await aligned.arrayBuffer());
  for (let i = 0; i < original.length; i++) {
    assert.equal(bytes.getInt16(44 + 2 * i, true), Math.trunc(original[i] * (original[i] < 0 ? 32768 : 32767)) || 0, `sample ${i}`);
  }
  assert.deepEqual(input.getChannelData(0), original);
  const historical = await buildAudioDrivenSceneWav(context, input, 2, 2);
  assert.notDeepEqual(new Uint8Array(await historical.arrayBuffer()), new Uint8Array(await aligned.arrayBuffer()));
});

test('inconsistent decoded source length and output allocator cannot produce a confirmed LTX reference', async () => {
  const input = tone(1, 16000, 1);
  const short = { ...input, length: 8000, duration: 1 } as AudioBuffer;
  let allocated = 0;
  await assert.rejects(buildAudioDrivenSceneWav({ createBuffer: (c,l,r) => { allocated++; return buffer(c,l,r); } }, short, 2, 2), /Sampletakt|PCM/);
  assert.equal(allocated, 0);
  await assert.rejects(buildAudioDrivenSceneWav({ createBuffer: (c,l,r) => buffer(c,l/2,r/2) }, input, 2, 2), /Sampletakt/);
});

test('compressed reference checks the fitted sample clock before allocating the final clip', async () => {
  const input = tone(1, 16000, 2.1);
  let calls = 0;
  const context = { createBuffer: (c: number,l: number,r: number) => buffer(c, ++calls === 1 ? l + 160 : l, r) };
  await assert.rejects(buildAudioDrivenSceneWav(context, input, 2, 2.2, undefined, true), /Sampletakt/);
  assert.equal(calls, 1);
});

test('legacy and aligned animation WAVs retain exact distinct signed recovery identities', async () => {
  const {prepareDirectorClipIdentity, locateDirectorCutIdentity, resolveDirectorPendingCut} = await import('../src/zero/memory/clipPromptIdentity.ts');
  const input = tone(1, 16000, 2);
  input.getChannelData(0).fill(0, 0, 3200);
  const context = { createBuffer: buffer };
  const audio = await buildAudioDrivenSceneWav(context, input, 2, 2, undefined, true);
  const priorAudio = await buildAudioDrivenSceneWav(context, input, 2, 2);
  const base = {model:'ltx25audio',prompt:'Actor speaks',durationSec:2,seed:42,image:new Blob(['portrait']),audio};
  const prior = {...base,audio:priorAudio};
  const identify = (candidate: typeof base) => prepareDirectorClipIdentity(candidate,candidate.prompt,new Set(),undefined,{clock:'verified'});
  const old = await identify(prior), current = await identify(base);
  assert.notEqual(current.signature,old.signature);
  const historical = async function* () { yield prior; };
  const found = await locateDirectorCutIdentity(base,identify,async sigs=>sigs.includes(old.signature)?'archive':undefined,async()=>undefined,undefined,historical);
  assert.equal(found.archive,'archive'); assert.equal(found.input.audio,priorAudio);
  const resumed=await resolveDirectorPendingCut(old.signature,base,identify,async()=>undefined,undefined,historical);
  assert.equal(resumed?.audio,priorAudio);
  const missing=await locateDirectorCutIdentity(base,identify,async()=>undefined,async()=>undefined,undefined,historical);
  assert.equal(missing.input.audio,audio); assert.equal(missing.signature,current.signature);
});
