import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wantsVoiceLevelCorrection, createVoiceLevelReviewer, applyVoiceLevelCorrection } from '../lib/voiceLevelCorrection.ts';
const rate = 16000, cue = 'Sprachmix: ausgeglichen.', legacy = 'Tonregie: Pegel ausgleichen.';
function fixture(amplitudes) {
  const pcm = Float32Array.from({ length: amplitudes.length * rate }, (_,i) => amplitudes[Math.floor(i / rate)] * Math.sin(i * 2 * Math.PI * 180 / rate));
  return { pcm, buffer: { sampleRate:rate, length:pcm.length, numberOfChannels:1, getChannelData:()=>pcm }, timing: { durationSec:amplitudes.length, sourceDurationSec:amplitudes.length, playbackRate:1, truncatedSourceSec:0, loop:false } };
}
test('legacy and V6 cue share exactly one opt-in path; conflicting or incidental directives rejected', () => {
  assert.ok(wantsVoiceLevelCorrection(legacy)); assert.ok(wantsVoiceLevelCorrection(cue));
  for (const text of [cue+' '+legacy, cue+' '+cue, 'Kein '+cue, 'Sprachmix: ausgeglichen und laut.', 'Tonregie: original. '+cue]) assert.equal(wantsVoiceLevelCorrection(text), false);
  const f=fixture([.04,.04,.3,.3]); const a=createVoiceLevelReviewer()(cue,true,undefined,f.buffer,f.timing), b=createVoiceLevelReviewer()(legacy,true,undefined,f.buffer,f.timing); assert.deepEqual(a,b); assert.equal(a.status,'applied');
});
test('relative cut improves level contrast without raising or modifying PCM and retains original gain clock', () => {
  const f=fixture([.04,.04,.3,.3]);const original=f.pcm.slice(); const r=createVoiceLevelReviewer()(cue,true,undefined,f.buffer,f.timing);
  assert.equal(r.status,'applied');assert.equal(r.points[0].timeSec,0);assert.equal(r.points.at(-1).timeSec,4);assert.ok(r.points.some(p=>p.gain<.9)); assert.deepEqual(f.pcm,original);
  const points=[{timeSec:5,gain:0},{timeSec:5.008,gain:.81},{timeSec:8.985,gain:.81},{timeSec:9,gain:0}]; const out=applyVoiceLevelCorrection(points,r.points);
  assert.ok(out.length>4);assert.deepEqual(out[0],points[0]);assert.deepEqual(out.at(-1),points.at(-1));assert.ok(out.every((p,i)=>p.gain>=0&&p.gain<=.81&&(!i||p.timeSec>out[i-1].timeSec)));
  assert.ok(r.points.every(p=>p.gain>=10**(-3/20)&&p.gain<=1));
});
test('strict and cast-ineligible level correction does not read samples, no implicit emotional correction',()=>{
  const f=fixture([.2,.2,.2]);const noRead={...f.buffer,getChannelData:()=>assert.fail('read')};
  for(const [eligible,direction,options] of [[true,undefined,{strict:true}],[false,undefined,{}],[true,'dark-escalating',{}]])assert.equal(createVoiceLevelReviewer()(cue,eligible,direction,noRead,f.timing,options).status,'ineligible');
  assert.equal(createVoiceLevelReviewer()('',true,'actor-urgent',noRead,f.timing,{reviewArc:true}).status,'inactive');
});
test('explicit rising/falling arc is warning-only, including strict mode; neutral path is mutually exclusive',()=>{
  for(const [amps,d,w] of [[[.2,.2,.2],'dark-escalating',true],[[.04,.15,.3],'dark-escalating',false],[[.3,.15,.04],'dark-escalating',true],[[.3,.15,.04],'dark-release',false],[[0,.2,.2],'dark-release',false]]){
    const f=fixture(amps), copy=f.pcm.slice();let reads=0;const r=createVoiceLevelReviewer()(cue,true,d,{...f.buffer,getChannelData:()=>{reads++;return f.pcm;}},f.timing,{strict:true,reviewArc:true});assert.equal(r.status,'arc');assert.equal(Boolean(r.warning),w);assert.equal(r.points,undefined);assert.equal(reads,1);assert.deepEqual(f.pcm,copy);
  }
});
test('arcs share existing mobile scan budget and have additional three-analysis cap; bad input/abort fail closed',()=>{
  const f=fixture([.2,.2,.2]);const r=createVoiceLevelReviewer();for(let i=0;i<3;i++)assert.equal(r('',true,'dark-escalating',f.buffer,f.timing,{reviewArc:true}).status,'arc');assert.equal(r('',true,'dark-escalating',f.buffer,f.timing,{reviewArc:true}).status,'budget');
  const bad=fixture([.2,.2,.2]);bad.pcm[0]=NaN;assert.equal(createVoiceLevelReviewer()('',true,'dark-release',bad.buffer,bad.timing,{reviewArc:true}).status,'ineligible');
  const c=new AbortController();c.abort();assert.throws(()=>createVoiceLevelReviewer(c.signal)('',true,'dark-release',f.buffer,f.timing,{reviewArc:true}),{name:'AbortError'});
});
