import {test} from 'node:test';
import assert from 'node:assert/strict';
import {measureNarratorRegister,darkNarratorRegisterWarning} from '../lib/narratorRegisterReview.ts';
import {resample,resampleSteps} from '../lib/vendor/hyperframes/audioResample.ts';
import {pitchTrack} from '../lib/vendor/hyperframes/audioPitch.ts';
function fixture(rate,hz,seconds=3){
  const data=Float32Array.from({length:rate*seconds},(_,i)=>.3*Math.sin(2*Math.PI*hz*i/rate));
  return {data,buffer:{sampleRate:rate,length:data.length,numberOfChannels:1,getChannelData:()=>data}};
}
const timing={offsetSec:4,durationSec:3,sourceDurationSec:3,truncatedSourceSec:0,playbackRate:1,loop:false};
test('original resampler and pitch tracker agree across device rates and preserve source samples',()=>{
 for(const rate of [8000,16000,22050,44100,48000,96000]){
  const {data,buffer}=fixture(rate,110),copy=data.slice();const m=measureNarratorRegister(buffer,timing);
  assert.ok(m&&Math.abs(m.medianHz-110)<=3,JSON.stringify(m));assert.ok(m.analysedSeconds<=2.4+1e-9);assert.deepEqual(data,copy);
  assert.equal(darkNarratorRegisterWarning('restrained',m),undefined);
 }
});
test('higher measured pitch yields information only on the dark narration route',()=>{
 const {buffer}=fixture(48000,220);const m=measureNarratorRegister(buffer,timing);assert.ok(Math.abs(m.medianHz-220)<5);
 assert.match(darkNarratorRegisterWarning('dark-escalating',m),/Hz/);assert.equal(darkNarratorRegisterWarning('narrator-joyful',m),undefined);assert.equal(darkNarratorRegisterWarning('actor-urgent',m),undefined);
});
test('source offsets and incomplete or noncanonical media are not guessed',()=>{
 const {data,buffer}=fixture(16000,110,6);for(let i=0;i<3*16000;i++)data[i]=.3*Math.sin(2*Math.PI*220*i/16000);
 assert.ok(Math.abs(measureNarratorRegister(buffer,{...timing,sourceOffsetSec:3}).medianHz-110)<4);
 assert.equal(measureNarratorRegister(buffer,{...timing,sourceOffsetSec:4}),undefined);
 assert.equal(measureNarratorRegister(buffer,{...timing,playbackRate:1.05}),undefined);
 assert.equal(measureNarratorRegister(buffer,{...timing,truncatedSourceSec:1}),undefined);
 assert.equal(measureNarratorRegister({...buffer,numberOfChannels:2},timing),undefined);
 assert.throws(()=>measureNarratorRegister(buffer,timing,AbortSignal.abort()),{name:'AbortError'});
});
test('silence, deterministic noise and nonfinite PCM give no reliable register',()=>{
 const {data,buffer}=fixture(16000,110);data.fill(0);assert.equal(measureNarratorRegister(buffer,timing),undefined);
 let seed=1;for(let i=0;i<data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;data[i]=.6*(seed/2**32-.5);}assert.equal(measureNarratorRegister(buffer,timing),undefined);
 data[0]=NaN;assert.equal(measureNarratorRegister(buffer,timing),undefined);
});
test('windowed-sinc suppresses high frequency aliasing and step path matches synchronous source',()=>{
 const {data}=fixture(48000,6000,1);const output=resample(data,48000,8000);assert.equal(output.length,8000);
 assert.ok(Math.max(...output.subarray(100,7900).map(Math.abs))<.01);assert.equal(pitchTrack(output.subarray(100,7900)).length,0);
 const iter=resampleSteps(data,48000,8000);let item=iter.next(),count=0;while(!item.done){count++;item=iter.next();}assert.ok(count>0);assert.deepEqual(item.value,output);
});
