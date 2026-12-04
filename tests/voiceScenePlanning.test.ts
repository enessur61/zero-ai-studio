import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planVoiceSceneDurations, prepareVoiceSceneTiming } from '../lib/voiceScenePlanning.ts';
const scene=(id:string,durationSec:number,audio=true)=>({id,durationSec,audioDataUrl:audio?'data:audio/wav;base64,'+id:undefined,subtitleText:'Text '+id});
const total=(s:readonly {durationSec:number}[])=>s.reduce((sum,x)=>sum+x.durationSec,0);
test('redistribution preserves total, identity, order and subtitle text',()=>{
  const input=[scene('a',10),scene('b',10),scene('c',10,false)];
  const result=planVoiceSceneDurations(input,new Map([['a',13.2],['b',9]]));
  assert.equal(total(result.scenes),30);assert.deepEqual(result.scenes.map(s=>s.durationSec),[14,9,7]);
  assert.deepEqual(result.scenes.map(s=>[s.id,s.subtitleText]),input.map(s=>[s.id,s.subtitleText]));
  assert.equal(input[0].durationSec,10);
});
test('expand only when needed to preserve full speech',()=>{
  const result=planVoiceSceneDurations([scene('a',10),scene('b',10)],new Map([['a',12.1],['b',10]]));
  assert.deepEqual(result.scenes.map(s=>s.durationSec),[13,10]);assert.equal(total(result.scenes),23);assert.ok(result.warnings.length);
});
test('hard cap distributes insufficient budget without removing scenes',()=>{
  const result=planVoiceSceneDurations([scene('a',590),scene('b',600)],new Map([['a',700],['b',700]]));
  assert.equal(total(result.scenes),1200);assert.deepEqual(result.scenes.map(s=>s.id),['a','b']);assert.ok(result.warnings.length>=2);
});
test('unmeasured voices retain time; no unnecessary changes',()=>{
  const input=[scene('a',10),scene('b',10)];assert.deepEqual(planVoiceSceneDurations(input,new Map()).scenes,input);
  assert.deepEqual(planVoiceSceneDurations(input,new Map([['a',13]])).scenes.map(s=>s.durationSec),[13,10]);
});
test('measure existing audio sequentially, keep unknown duration and report failure',async()=>{
  const input=[scene('a',10),scene('b',10),scene('c',5,false)];const calls:string[]=[];
  const result=await prepareVoiceSceneTiming(input,async url=>{calls.push(url);if(url.endsWith('b'))throw Error('decode');return 12;});
  assert.deepEqual(calls,[input[0].audioDataUrl,input[1].audioDataUrl]);assert.deepEqual(result.scenes.map(s=>s.durationSec),[12,10,3]);assert.ok(result.warnings.some(w=>w.includes('nicht ermittelbar')));
});
test('cancelled measurements do not proceed',async()=>{
  const c=new AbortController();let calls=0;
  await assert.rejects(prepareVoiceSceneTiming([scene('a',10),scene('b',10)],async()=>{calls++;c.abort();return 5;},c.signal),{name:'AbortError'});assert.equal(calls,1);
});
test('invalid timeline fails before rendering',()=>{
  assert.throws(()=>planVoiceSceneDurations([scene('a',1201)],new Map()),RangeError);
  assert.throws(()=>planVoiceSceneDurations([scene('a',NaN)],new Map()),RangeError);
  assert.throws(()=>planVoiceSceneDurations([scene('a',10),scene('a',10)],new Map()),RangeError);
});
test('varied duration budgets retain every scene and respect limits',()=>{
  for(let n=1;n<=30;n++) for(const factor of [0.2,1,1.15,2,100]){
    const input=Array.from({length:n},(_,i)=>scene(String(i),Math.floor(1200/n)));
    const result=planVoiceSceneDurations(input,new Map(input.map(s=>[s.id,s.durationSec*factor])));
    assert.ok(total(result.scenes)<=1200);assert.ok(result.scenes.every(s=>Number.isInteger(s.durationSec)&&s.durationSec>=2));assert.deepEqual(result.scenes.map(s=>s.id),input.map(s=>s.id));
  }
});

test('strict clip timing preserves episode duration while redistributing dialogue space', async () => {
  const planned = await prepareVoiceSceneTiming([
    { id: 'a', durationSec: 8, audioDataUrl: 'a' },
    { id: 'b', durationSec: 10, audioDataUrl: 'b' },
  ], async url => url === 'a' ? 9.5 : 6, undefined, 10);
  assert.deepEqual(planned.scenes.map(scene => scene.durationSec), [10, 8]);
});
