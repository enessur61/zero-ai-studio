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
