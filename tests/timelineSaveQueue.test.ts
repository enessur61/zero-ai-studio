import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TimelineSaveQueue, samePersistedTimeline, type TimelineProject } from '../lib/timelineSaveQueue.ts';
const scene = (durationSec: number) => ({ id: 's', durationSec, subtitleText: 'Text', characterIds: ['c'], videoUrl: 'blob:clip' as string | undefined });
type Scene = ReturnType<typeof scene>;
type Project = TimelineProject<Scene>;
const project = (id: string, version = 1, duration = 10): Project => ({id,version,scenes:[scene(duration)]});
const noop = () => {};
const fail = (error: unknown) => { throw error; };
const save = async (id: string, scenes: Scene[], version: number): Promise<Project> => ({id,scenes,version:version+1});
function deferred<T>() { let resolve!: (value:T)=>void; const promise=new Promise<T>(done=>{resolve=done;}); return {promise,resolve}; }
test('export only after exact confirmation; transient clip URL excluded', async () => {
  const q = new TimelineSaveQueue<Scene,Project>(); const a=project('a'); const edits=[scene(12)];
  const draft=q.stage(a,edits)!; assert.equal(draft.scenes[0].videoUrl,undefined); assert.equal(q.canExport(a,edits),false);
  let confirmed!:Project;
  await q.enqueue(draft,save,p=>{confirmed=p;},fail);
  assert.equal(q.canExport(confirmed,edits),true); assert.equal(q.canExport(a,edits),false);
  assert.equal(edits[0].videoUrl,'blob:clip');
});
test('superseded queued edits never overwrite the latest draft', async()=>{
  const q=new TimelineSaveQueue<Scene,Project>(); const a=project('a'); const calls:number[]=[];
  const first=q.stage(a,[scene(11)])!; const one=q.enqueue(first,async(id,s,v)=>{calls.push(s[0].durationSec);return save(id,s,v);},noop,fail);
  const second=q.stage(a,[scene(12)])!; const two=q.enqueue(second,async(id,s,v)=>{calls.push(s[0].durationSec);return save(id,s,v);},noop,fail);
  await Promise.all([one,two]); assert.deepEqual(calls,[12]);
});
test('in-flight A, B and reverted A serialize with correct versions',async()=>{
  const q=new TimelineSaveQueue<Scene,Project>();const a=project('a'),b=project('b',7);const wait=deferred<Project>();const calls:string[]=[];
  const first=q.enqueue(q.stage(a,[scene(15)])!,async(id,s,v)=>{calls.push(`${id}:${v}:${s[0].durationSec}`);return wait.promise;},noop,fail);
  await Promise.resolve();
  const second=q.enqueue(q.stage(b,[scene(20)])!,async(id,s,v)=>{calls.push(`${id}:${v}:${s[0].durationSec}`);return save(id,s,v);},noop,fail);
  const last=q.stage(a,a.scenes)!; assert.ok(last); assert.equal(q.canExport(a,a.scenes),false);
  let confirmed!:Project;const third=q.enqueue(last,async(id,s,v)=>{calls.push(`${id}:${v}:${s[0].durationSec}`);return save(id,s,v);},p=>{confirmed=p;},fail);
  wait.resolve(project('a',2,15)); await Promise.all([first,second,third]);
  assert.deepEqual(calls,['a:1:15','b:7:20','a:2:10']);assert.equal(q.canExport(confirmed,a.scenes),true);
});
test('mismatched response fails closed and leaves retryable draft',async()=>{
  const q=new TimelineSaveQueue<Scene,Project>();const a=project('a');const edits=[scene(12)];const draft=q.stage(a,edits)!;let failures=0;
  await q.enqueue(draft,async()=>project('a',2,11),fail,()=>{failures++;});assert.equal(failures,1);assert.equal(q.canExport(a,edits),false);assert.equal(q.pending('a')?.[0].durationSec,12);
  await q.enqueue(draft,save,noop,fail);assert.equal(q.hasPending('a'),false);
});
test('conflict keeps local draft without silently rebasing',async()=>{
  const q=new TimelineSaveQueue<Scene,Project>();const a=project('a');const edits=[scene(12)];const draft=q.stage(a,edits)!;let errors=0;
  await q.enqueue(draft,async()=>{throw Error('409');},fail,()=>{errors++;});
  assert.equal(q.stage(project('a',9),edits),draft);assert.equal(q.canExport(project('a',9,12),edits),false);
  await q.enqueue(draft,async(_id,_s,v)=>{assert.equal(v,1);throw Error('409');},fail,()=>{errors++;});assert.equal(errors,2);
});
test('JSON optional fields and transient URLs do not force unnecessary saves',()=>{
  const a=scene(10);const b={...a,videoUrl:undefined};assert.equal(samePersistedTimeline([a],[b]),true);
  assert.equal(samePersistedTimeline([a],[{...b,characterIds:['different']}]),false);
  assert.equal(samePersistedTimeline([a],[{...b,subtitleText:'Different'}]),false);
});

const spokenScene = (durationSec: number) => ({
  ...scene(durationSec),
  speechTurns: [{ speaker: 'Elias', text: 'Warte.' }, { speaker: 'Narrator', text: 'Es war still.' }],
  voiceover: { modelId: 'piper', sourceText: 'Warte. Es war still.', castSignature: undefined as string | undefined },
});
type SpokenScene = ReturnType<typeof spokenScene>;
type SpokenProject = TimelineProject<SpokenScene>;

test('JSON round-trip confirms nested speech and voice metadata and unlocks export', async () => {
  const q = new TimelineSaveQueue<SpokenScene, SpokenProject>();
  const a = { id: 'a', version: 1, scenes: [spokenScene(10)] };
  const edits = [spokenScene(12)];
  const draft = q.stage(a, edits)!;
  let confirmed: SpokenProject | undefined;
  await q.enqueue(draft, async (id, scenes, version) => JSON.parse(JSON.stringify({ id, scenes, version: version + 1 })), p => { confirmed = p; }, fail);
  assert.ok(confirmed);
  assert.equal(q.canExport(confirmed, edits), true);
  assert.equal(q.hasPending('a'), false);
});
test('identical nested JSON content does not enqueue unnecessary project saves', () => {
  const q = new TimelineSaveQueue<SpokenScene, SpokenProject>();
  const a = { id: 'a', version: 1, scenes: [spokenScene(10)] };
  assert.equal(q.stage(a, JSON.parse(JSON.stringify(a.scenes))), null);
});
test('nested text, cast identity and speech order changes still fail exact comparison', () => {
  const original = spokenScene(12);
  const copy = (): SpokenScene => JSON.parse(JSON.stringify(original));
  const changedText = copy(); changedText.speechTurns[0].text = 'Geh.';
  const changedCast = copy(); changedCast.voiceover.castSignature = 'different';
  const changedOrder = copy(); changedOrder.speechTurns.reverse();
  const changedKey = copy(); delete (changedKey.voiceover as Partial<SpokenScene['voiceover']>).sourceText;
  for (const changed of [changedText, changedCast, changedOrder, changedKey]) {
    assert.equal(samePersistedTimeline([original], [changed]), false);
  }
});
test('different nested server content keeps the draft pending and export blocked', async () => {
  const q = new TimelineSaveQueue<SpokenScene, SpokenProject>();
  const a = { id: 'a', version: 1, scenes: [spokenScene(10)] };
  const edits = [spokenScene(12)];
  let errors = 0;
  await q.enqueue(q.stage(a, edits)!, async (id, scenes, version) => {
    const response: SpokenProject = JSON.parse(JSON.stringify({ id, scenes, version: version + 1 }));
    response.scenes[0].speechTurns[0].text = 'Falscher Text';
    return response;
  }, fail, () => { errors++; });
  assert.equal(errors, 1);
  assert.equal(q.canExport(a, edits), false);
  assert.equal(q.pending('a')?.[0].speechTurns[0].text, 'Warte.');
});

test('staged nested scene metadata and pending reads are isolated from later edits', async () => {
  const q = new TimelineSaveQueue<SpokenScene, SpokenProject>();
  const a = { id: 'a', version: 1, scenes: [spokenScene(10)] };
  const edits = [spokenScene(12)];
  const draft = q.stage(a, edits)!;
  edits[0].speechTurns[0].text = 'Unbestaetigte Aenderung';
  q.pending('a')![0].voiceover.sourceText = 'Unbestaetigter Lesepfad';
  await q.enqueue(draft, async (id, scenes, version) => {
    assert.equal(scenes[0].speechTurns[0].text, 'Warte.');
    assert.equal(scenes[0].voiceover.sourceText, 'Warte. Es war still.');
    return { id, scenes, version: version + 1 };
  }, noop, fail);
  assert.equal(q.hasPending('a'), false);
});
test('an adapter mutating its request cannot turn an altered response into an exact confirmation', async () => {
  const q = new TimelineSaveQueue<SpokenScene, SpokenProject>();
  const a = { id: 'a', version: 1, scenes: [spokenScene(10)] };
  const draft = q.stage(a, [spokenScene(12)])!;
  let errors = 0;
  await q.enqueue(draft, async (id, scenes, version) => {
    scenes[0].speechTurns[0].text = 'Falscher Servertext';
    return { id, scenes, version: version + 1 };
  }, () => assert.fail('mutated request is not an exact ACK'), () => { errors++; });
  assert.equal(errors, 1);
  assert.equal(q.pending('a')?.[0].speechTurns[0].text, 'Warte.');
});
test('a stale project revision cannot export a superseded confirmed cut', async () => {
  const q = new TimelineSaveQueue<Scene, Project>();
  const a = project('a');
  const old = [scene(10)];
  await q.enqueue(q.stage(a, [scene(12)])!, save, noop, fail);
  assert.equal(q.canExport(a, old), false);
  assert.equal(q.canExport(project('a', 2, 12), [scene(12)]), true);
});
