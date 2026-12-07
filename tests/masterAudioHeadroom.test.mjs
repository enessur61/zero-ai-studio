import {test} from 'node:test';
import assert from 'node:assert/strict';
import {audioDbToGain,audioGainToDb,truePeak} from '../lib/vendor/hyperframes/audioPeak.ts';
import {createMixPeakReader,masterAudioHeadroom} from '../lib/masterAudioHeadroom.ts';
import {voiceGainEnvelope,videoAudioGains} from '../lib/videoAudioMix.ts';
import {musicGainEnvelope,sceneSoundDialogueEnvelope,duckSceneSound,scheduleMusicGain} from '../lib/videoAudioEnvelope.ts';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const fixture=(channels)=>({numberOfChannels:channels.length,length:channels[0].length,getChannelData:i=>channels[i]});
const wave=(length,amplitude,phase=0)=>Float32Array.from({length},(_,i)=>amplitude*Math.sin(i*Math.PI/2+phase));
const at=(points,t)=>{
  if(t<points[0].timeSec||t>points.at(-1).timeSec)return 0;
  const i=points.findIndex(p=>p.timeSec>=t);if(i===0)return points[0].gain;
  const a=points[i-1],b=points[i];return a.gain+(b.gain-a.gain)*(t-a.timeSec)/(b.timeSec-a.timeSec);
};
test('original HyperFrames dB conversions and intersample peak estimator run on actual PCM',()=>{
  near(audioGainToDb(audioDbToGain(-1)),-1);
  const pcm=wave(4096,1,Math.PI/4),sample=Math.max(...pcm.map(Math.abs));
  assert.ok(truePeak(pcm)>sample+.15);assert.ok(truePeak(pcm)<1.1);
  const before=pcm.slice();const measure=createMixPeakReader();const buffer=fixture([pcm]);
  near(measure(buffer,sample),truePeak(pcm));assert.deepEqual(pcm,before);
});
test('mix peaks use immutable cached audio and bounded oversampling, preserve wider-layout reserve',()=>{
  const pcm=wave(24000,.5,Math.PI/4),original=pcm.slice();let reads=0;
  const reader=createMixPeakReader();const buffer={...fixture([pcm]),getChannelData(){reads++;return pcm;}};
  const p=reader(buffer);near(reader(buffer),p);assert.equal(reads,1);assert.deepEqual(pcm,original);
  assert.ok(reader(fixture([pcm,pcm,pcm]))>=3*Math.max(...pcm.map(Math.abs)));
  const longer=wave(48001,.5,Math.PI/4);near(reader(fixture([longer])),Math.max(...longer.map(Math.abs)));
  assert.throws(()=>reader(fixture([Float32Array.of(NaN)])),/Mixsignal/);
});
test('actual music, narrator and effects automation retains mix dynamics with conservative master attenuation',()=>{
  const duration=12,voice={offsetSec:4,durationSec:4,loop:false};
  const spans=[{offsetSec:4,durationSec:4}],mix=videoAudioGains(true,true);
  const tracks=[{peak:1,points:musicGainEnvelope(duration,spans)},{peak:1,points:voiceGainEnvelope(voice,mix.voice)},
    {peak:1,points:duckSceneSound([{timeSec:5,gain:0},{timeSec:5.1,gain:.3},{timeSec:6.9,gain:.3},{timeSec:7,gain:0}],sceneSoundDialogueEnvelope(duration,spans))}];
  const {gain,estimatedPeak,attenuationDb}=masterAudioHeadroom(tracks);
  assert.ok(gain<1&&attenuationDb>0);near(estimatedPeak,.22+.72+.3*.55);
  for(let i=0;i<=12000;i++)assert.ok(tracks.reduce((sum,t)=>sum+t.peak*at(t.points,i/1000),0)*gain<=audioDbToGain(-1)+1e-9);
  const calls=[];const adjusted=tracks[1].points.map(p=>({...p,gain:p.gain*gain}));
  scheduleMusicGain({setValueAtTime:(...a)=>calls.push(a),linearRampToValueAtTime:(...a)=>calls.push(a)},20,adjusted);
  assert.deepEqual(calls,adjusted.map(p=>[p.gain,p.timeSec+20]));
  assert.equal(tracks[1].points[1].gain,.72);
});
test('sequential nonoverlapping speech is not summed; normal quiet productions are unchanged',()=>{
  const tracks=Array.from({length:120},(_,i)=>({peak:.7,points:voiceGainEnvelope({offsetSec:i*10,durationSec:10,loop:false},.9)}));
  const result=masterAudioHeadroom(tracks);near(result.estimatedPeak,.63);assert.equal(result.gain,1);
  assert.equal(masterAudioHeadroom([]).gain,1);
});
test('invalid envelopes and cancellation fail closed; overlapping ramp knots match independent dense evaluation',()=>{
  const t={peak:.9,points:[{timeSec:0,gain:0},{timeSec:1,gain:1},{timeSec:2,gain:0}]};
  const other={peak:.8,points:[{timeSec:.5,gain:0},{timeSec:1.5,gain:1},{timeSec:2.5,gain:0}]};
  near(masterAudioHeadroom([t,other]).estimatedPeak,1.3);
  for(const bad of [{...t,peak:NaN},{...t,points:[{timeSec:0,gain:0},{timeSec:0,gain:1},{timeSec:2,gain:0}]},{...t,points:[{timeSec:0,gain:1},{timeSec:2,gain:0}]}])assert.throws(()=>masterAudioHeadroom([bad]),/Mixautomation/);
  assert.throws(()=>masterAudioHeadroom([t],AbortSignal.abort()),{name:'AbortError'});
  assert.throws(()=>createMixPeakReader(AbortSignal.abort())(fixture([Float32Array.of(0)])),{name:'AbortError'});
});
