import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseLevelling } from '../lib/vendor/hyperframes/audioLeveller.ts';
import { windowDb, windowSizeFor } from '../lib/vendor/hyperframes/audioLevelWindows.ts';
import { wantsVoiceLevelCorrection, createVoiceLevelReviewer, applyVoiceLevelCorrection } from '../lib/voiceLevelCorrection.ts';
const cue = 'Tonregie: Pegel ausgleichen.';
const rate = 16000, duration = 10;
function fixture(amplitude = t => t >= 6 && t < 7.5 ? .8 : .12, sec = duration) {
  const pcm = Float32Array.from({ length: Math.round(rate * sec) }, (_,i) => amplitude(i / rate) * Math.sin(i * 2 * Math.PI * 200 / rate));
  return { pcm, buffer: { sampleRate:rate,length:pcm.length,numberOfChannels:1,getChannelData:()=>pcm }, timing:{durationSec:sec,sourceDurationSec:sec,sourceOffsetSec:0,playbackRate:1,truncatedSourceSec:0,loop:false} };
}
test('original upstream analysis: exact RMS dB and uneven phrase correction',()=>{
  assert.equal(windowSizeFor(48000,4096/48000),4096);
  assert.equal(windowDb(Float32Array.of(0,0),0,2),-Infinity);
  assert.ok(Math.abs(windowDb(Float32Array.of(.5,-.5),0,2)+6.020599913279624)<1e-12);
  const f=fixture();assert.ok(analyseLevelling(f.pcm,rate).some(p=>p.v<0));
});
test('strict opt-in only, no conflicting or repeated direction',()=>{
  assert.equal(wantsVoiceLevelCorrection(cue),true);
  assert.equal(wantsVoiceLevelCorrection('Regen; '+cue),true);
  for(const s of ['Pegel ausgleichen', 'Tonregie: Pegel ausgleichen und flüstern.',cue+' '+cue,'Tonregie: unverändert. '+cue,'Kein '+cue])assert.equal(wantsVoiceLevelCorrection(s),false,s);
});
test('actual fitted source is reduced by no more than 3 dB, original PCM and duration unchanged',()=>{
  const f=fixture();const original=f.pcm.slice();
  const result=createVoiceLevelReviewer()(cue,true,'restrained',f.buffer,f.timing);
  assert.equal(result.status,'applied');
  assert.equal(result.points[0].timeSec,0);assert.equal(result.points.at(-1).timeSec,duration);
  assert.ok(result.points.every(p=>p.gain>=10**(-3/20)&&p.gain<=1));
  assert.ok(result.points.some(p=>p.gain<.95));assert.deepEqual(f.pcm,original);
  const padded=new Float32Array(f.pcm.length+rate*2);padded.set(f.pcm,rate);
  const offset=createVoiceLevelReviewer()(cue,true,undefined,{...f.buffer,length:padded.length,getChannelData:()=>padded},{...f.timing,sourceOffsetSec:1});
  assert.deepEqual(offset,result);
});
test('emotional, cast, accelerated, truncated, stereo, malformed and absent cues do not read PCM',()=>{
  const f=fixture(), fail={...f.buffer,getChannelData:()=>assert.fail('read')};
  const review=createVoiceLevelReviewer();
  for(const dir of ['quiet','urgent','dark-escalating','actor-sad','narrator-joyful'])assert.equal(review(cue,true,dir,fail,f.timing).status,'ineligible');
  assert.equal(review(cue,false,undefined,fail,f.timing).status,'ineligible');
  for(const t of [{playbackRate:1.04},{truncatedSourceSec:1},{loop:true},{sourceOffsetSec:11},{durationSec:31},{sourceDurationSec:0}])assert.equal(review(cue,true,undefined,fail,{...f.timing,...t}).status,'ineligible');
  assert.equal(review(cue,true,undefined,{...fail,numberOfChannels:2},f.timing).status,'ineligible');
  assert.equal(review('',true,undefined,fail,f.timing).status,'inactive');
});
test('even, quiet-only, invalid PCM, cancellation and global budget',()=>{
  const even=fixture(()=>.15,2), silent=fixture(()=>0,2), bad=fixture(()=>.2,2);bad.pcm[100]=NaN;
  const r=createVoiceLevelReviewer();assert.equal(r(cue,true,undefined,even.buffer,even.timing).status,'unchanged');
  assert.equal(r(cue,true,undefined,silent.buffer,silent.timing).status,'unchanged');
  assert.equal(r(cue,true,undefined,bad.buffer,bad.timing).status,'ineligible');
  for(let i=0;i<5;i++)r(cue,true,undefined,even.buffer,even.timing);
  assert.equal(r(cue,true,undefined,even.buffer,even.timing).status,'budget');
  const c=new AbortController();c.abort();assert.throws(()=>createVoiceLevelReviewer(c.signal)(cue,true,undefined,even.buffer,even.timing),{name:'AbortError'});
});
test('existing gain clock and edge fades retained, correction never boosts at any intermediate sample',()=>{
  const f=fixture();const r=createVoiceLevelReviewer()(cue,true,undefined,f.buffer,f.timing);assert.equal(r.status,'applied');
  const base=[{timeSec:5,gain:0},{timeSec:5.008,gain:.81},{timeSec:14.985,gain:.81},{timeSec:15,gain:0}];
  const output=applyVoiceLevelCorrection(base,r.points);assert.ok(output.length>4);assert.deepEqual(output[0],base[0]);assert.deepEqual(output.at(-1),base.at(-1));
  assert.equal(output[1].timeSec,base[1].timeSec);assert.equal(output.at(-2).timeSec,base.at(-2).timeSec);
  const gainAt=(ps,t)=>{const j=ps.findIndex(p=>p.timeSec>=t);if(j<=0)return ps[0].gain;const a=ps[j-1],b=ps[j];return a.gain+(b.gain-a.gain)*(t-a.timeSec)/(b.timeSec-a.timeSec);};
  for(let i=0;i<=10000;i++){const t=5+i/1000;assert.ok(gainAt(output,t)<=gainAt(base,t)+1e-12);}
  assert.equal(applyVoiceLevelCorrection(base),base);assert.equal(applyVoiceLevelCorrection(base,[{timeSec:0,gain:2}]),base);
  assert.equal(applyVoiceLevelCorrection(base,[{timeSec:0,gain:.8},{timeSec:3,gain:.8}]),base);
});
