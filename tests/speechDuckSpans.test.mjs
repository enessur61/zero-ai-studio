import {test} from 'node:test';
import assert from 'node:assert/strict';
import {speechDuckSpans} from '../lib/videoAudioMix.ts';
import {musicGainEnvelope,sceneSoundDialogueEnvelope,duckSceneSound,scheduleMusicGain} from '../lib/videoAudioEnvelope.ts';
const rate=8000;
function fixture(seconds=6,channels=1){
  const length=seconds*rate;
  const data=Array.from({length:channels},()=>Float32Array.from({length},(_,i)=>.2*Math.sin(i*.17)));
  return {data,buffer:{sampleRate:rate,length,numberOfChannels:channels,getChannelData:i=>data[i]}};
}
const timing={offsetSec:4,durationSec:6,sourceDurationSec:6,playbackRate:1,loop:false,truncatedSourceSec:0};
const window={startSec:0,endSec:6};
function at(points,time){
  const i=points.findIndex(p=>p.timeSec>=time);
  if(i<=0)return points[0].gain;
  const a=points[i-1],b=points[i];
  return a.gain+(b.gain-a.gain)*(time-a.timeSec)/(b.timeSec-a.timeSec);
}
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,`${actual} != ${expected}`);
test('long verified pause restores music and scene effects on the original playback clock',()=>{
  const {data,buffer}=fixture();data[0].fill(0,2*rate,4*rate);
  const copy=data[0].slice(),spans=speechDuckSpans(buffer,timing,window);
  assert.equal(spans.length,2);
  assert.ok(Math.abs(spans[0].durationSec-2.06)<.000001);
  assert.ok(Math.abs(spans[1].offsetSec-7.94)<.000001);
  const music=musicGainEnvelope(12,spans),fx=sceneSoundDialogueEnvelope(12,spans);
  near(at(music,5),.22);near(at(music,7),.85);near(at(music,9),.22);
  near(at(fx,5),.55);near(at(fx,7),1);near(at(fx,9),.55);
  const effect=duckSceneSound([{timeSec:4,gain:.05},{timeSec:10,gain:.05}],fx);
  near(at(effect,7),.05);near(at(effect,9),.05*.55);
  const calls=[];scheduleMusicGain({setValueAtTime:(...a)=>calls.push(a),linearRampToValueAtTime:(...a)=>calls.push(a)},20,music);
  assert.deepEqual(calls,music.map(p=>[p.gain,p.timeSec+20]));
  assert.deepEqual(data[0],copy);
});
test('short pauses, edge pauses, quiet nonzero speech and one active channel never lift ducking',()=>{
  for(const kind of ['short','edge','tail','quiet','stereo']){
    const {buffer,data}=fixture(6,kind==='stereo'?2:1);
    if(kind==='short')data[0].fill(0,2*rate,2.7*rate);
    if(kind==='edge')data[0].fill(0,0,2*rate);
    if(kind==='tail')data[0].fill(0,4*rate,6*rate);
    if(kind==='quiet')data[0].fill(.0002,2*rate,4*rate);
    if(kind==='stereo')data[0].fill(0,2*rate,4*rate);
    assert.deepEqual(speechDuckSpans(buffer,timing,window),[{offsetSec:4,durationSec:6}],kind);
  }
});
test('source offsets and playback speed convert pauses to film time, not source time',()=>{
  const {buffer,data}=fixture(8);
  data[0].fill(0,3*rate,5*rate);
  const t={...timing,sourceOffsetSec:1,playbackRate:1.1,sourceDurationSec:6.6};
  const spans=speechDuckSpans(buffer,t,window);
  assert.equal(spans.length,2);
  assert.ok(Math.abs(spans[0].durationSec-(2/1.1+.06))<.000001);
  assert.ok(Math.abs(spans[1].offsetSec-(4+4/1.1-.06))<.000001);
  assert.ok(Math.abs(spans[1].offsetSec+spans[1].durationSec-10)<.000001);
});
test('invalid PCM, mismatched source range, excessive segmentation and abort preserve fail-closed behavior',()=>{
  const {buffer,data}=fixture();data[0].fill(0,2*rate,4*rate);data[0][5*rate]=NaN;
  assert.deepEqual(speechDuckSpans(buffer,timing,window),[{offsetSec:4,durationSec:6}]);
  assert.deepEqual(speechDuckSpans(buffer,{...timing,sourceOffsetSec:2},window),[{offsetSec:4,durationSec:6}]);
  const many=fixture(90);for(let i=1;i<89;i+=2)many.data[0].fill(0,i*rate,(i+1.5)*rate);
  assert.deepEqual(speechDuckSpans(many.buffer,{...timing,durationSec:90,sourceDurationSec:90},{startSec:0,endSec:90}),[{offsetSec:4,durationSec:90}]);
  assert.throws(()=>speechDuckSpans(buffer,timing,window,AbortSignal.abort()),{name:'AbortError'});
});
