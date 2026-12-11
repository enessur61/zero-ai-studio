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

test('invalid input is rejected before any audio decode', async () => {
  let calls = 0;
  const measure = async () => { calls++; return 5; };
  await assert.rejects(prepareVoiceSceneTiming([scene('a', 10), scene('a', 10)], measure), RangeError);
  await assert.rejects(prepareVoiceSceneTiming([scene('a', 10), scene('b', 1201)], measure), RangeError);
  await assert.rejects(prepareVoiceSceneTiming([scene('a', 11)], measure, undefined, 10), RangeError);
  await assert.rejects(prepareVoiceSceneTiming([scene('a', NaN)], measure), RangeError);
  assert.equal(calls, 0);
});
test('identical inline recordings are measured once per planning run', async () => {
  const first = scene('a', 10);
  const input = [first, { ...scene('b', 10), audioDataUrl: first.audioDataUrl }];
  let calls = 0;
  const result = await prepareVoiceSceneTiming(input, async () => { calls++; return 11; });
  assert.deepEqual(result.scenes.map(s => s.durationSec), [11, 11]);
  assert.equal(calls, 1);
  await prepareVoiceSceneTiming(input, async () => { calls++; return 10; });
  assert.equal(calls, 2);
});
test('failed inline measurement is not reused for another scene', async () => {
  const first = scene('a', 10);
  let calls = 0;
  const result = await prepareVoiceSceneTiming([first, { ...scene('b', 10), audioDataUrl: first.audioDataUrl }], async () => {
    if (++calls === 1) throw Error('decode');
    return 12;
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.scenes.map(s => s.durationSec), [10, 12]);
  assert.ok(result.warnings.some(w => w.includes('Szene a: Audiodauer nicht ermittelbar')));
});
test('non-inline audio references are not cached', async () => {
  const input = ['a', 'b'].map(id => ({ ...scene(id, 10), audioDataUrl: 'https://example.invalid/audio' }));
  let calls = 0;
  const result = await prepareVoiceSceneTiming(input, async () => ++calls === 1 ? 10 : 12);
  assert.equal(calls, 2);
  assert.deepEqual(result.scenes.map(s => s.durationSec), [10, 12]);
});

test('hard clip budget recovers speech time from recordings that safely fit at bounded speed', () => {
  const input = [scene('a', 8), scene('b', 10), scene('c', 2, false)];
  const measured = new Map([['a', 13], ['b', 10.1]]);
  const result = planVoiceSceneDurations(input, measured, 20, 10, 1);
  assert.deepEqual(result.scenes.map(s => s.durationSec), [9, 9, 2]);
  assert.equal(total(result.scenes), 20);
  assert.ok(result.warnings.some(w => w.includes('Szene a:') && w.includes('nicht vollständig')));
  assert.ok(!result.warnings.some(w => w.includes('Szene b:') && w.includes('nicht vollständig')));
});
test('unavoidable shortfall allocates scarce seconds by actual recoverable speech, protecting unmeasured audio', () => {
  const input = [scene('a', 2), scene('b', 2), scene('unknown', 4), scene('silent', 4, false)];
  const result = planVoiceSceneDurations(input, new Map([['a', 2.31], ['b', 4.7]]), 12, 10);
  assert.deepEqual(result.scenes.map(s => s.durationSec), [2, 4, 4, 2]);
  assert.equal(total(result.scenes), 12);
  assert.deepEqual(result.scenes.map(s => [s.id, s.subtitleText]), input.map(s => [s.id, s.subtitleText]));
});
test('infeasible timing maximizes recoverable speech within protected original coverage and clip limits', () => {
  const rate = 1.15;
  for (const a of [2.31, 4.1, 8.2, 20]) for (const b of [2.31, 4.7, 9.2, 20]) {
    const input = [scene('a', 2), scene('b', 2), scene('silent', 4, false)];
    const measured = new Map([['a', a], ['b', b]]);
    if (Math.max(2, Math.min(6, Math.ceil(a / rate))) + Math.max(2, Math.min(6, Math.ceil(b / rate))) + 2 <= 8) continue;
    const result = planVoiceSceneDurations(input, measured, 8, 6);
    const [x, y, z] = result.scenes.map(s => s.durationSec);
    const covered = (i: number, j: number) => Math.min(a, i * rate) + Math.min(b, j * rate);
    let best = 0;
    for (let i = 2; i <= 6; i++) for (let j = 2; j <= 6; j++) if (i + j + 2 <= 8) best = Math.max(best, covered(i, j));
    assert.ok(Math.abs(covered(x, y) - best) < 1e-8, `${a},${b}: ${x},${y}`);
    assert.ok(x >= 2 && y >= 2 && z >= 2 && x <= 6 && y <= 6 && x+y+z === 8);
  }
});
