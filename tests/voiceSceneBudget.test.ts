import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planVoiceSceneDurations } from '../lib/voiceScenePlanning.ts';
import { fitVideoVoiceTiming, assertCompleteVoiceTiming } from '../lib/videoAudioMix.ts';
const scene=(id:string,durationSec:number,audio=true)=>({id,durationSec,audioDataUrl:audio?'data:audio/wav;base64,'+id:undefined,subtitleText:'Text '+id});
function check(input: ReturnType<typeof scene>[], measured: Map<string,number>, cap: number) {
  const result=planVoiceSceneDurations(input,measured,cap);
  const total=result.scenes.reduce((n,s)=>n+s.durationSec,0);
  assert.ok(total<=cap);
  assert.deepEqual(result.scenes.map(s=>[s.id,s.subtitleText]),input.map(s=>[s.id,s.subtitleText]));
  let offset=0;
  for(const s of result.scenes){
    if(measured.has(s.id)) assertCompleteVoiceTiming(fitVideoVoiceTiming(measured.get(s.id)!,total,offset,s.durationSec),true,s.id);
    offset+=s.durationSec;
  }
  return result;
}
test('hard 1200s limit reallocates speech before truncating a feasible recording',()=>{
  const r=check([scene('a',590),scene('b',600)],new Map([['a',700],['b',600]]),1200);
  assert.ok(r.scenes[0].durationSec>=609);
});
test('80s budget supports complete speech within the existing speed limit',()=>{
  check([scene('a',20),scene('b',20),scene('c',20),scene('d',20)],new Map([['a',29],['b',19],['c',19],['d',19]]),80);
});
test('unmeasured voice remains protected during redistribution',()=>{
  const r=check([scene('a',30),scene('b',30),scene('c',20)],new Map([['a',40],['b',15]]),80);
  assert.ok(r.scenes[2].durationSec>=20);
});
test('genuinely impossible budget remains bounded and reports potential truncation',()=>{
  const r=planVoiceSceneDurations([scene('a',40),scene('b',40)],new Map([['a',100],['b',100]]),80);
  assert.equal(r.scenes.reduce((n,s)=>n+s.durationSec,0),80);
  assert.ok(r.warnings.some(w=>w.includes('Kürzung')));
});
