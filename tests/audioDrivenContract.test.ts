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
