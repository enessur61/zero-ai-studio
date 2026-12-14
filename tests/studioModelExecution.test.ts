import { testedModel as makeModel, routingEnvironment } from './modelRoutingFixture.ts';
import { createHash } from 'node:crypto';
import { readStudioCloudflareJournal, studioCloudflareJournalIdentity, readStudioGeminiSpeechJournal, studioGeminiSpeechJournalIdentity } from '../server/studioModelJournal.ts';
import { adoptStudioDeliveryImage, adoptStudioDeliveryAudio, commitStudioDeliveryMedia, commitStudioDeliveryBatch, readArchivedStudioSceneImage } from '../server/studioDeliveryAsset.ts';
import { test } from 'node:test';
import { assignMatchingProjectMedia } from '../lib/productionMedia.ts';
import assert from 'node:assert/strict';
import type { AutomationRun, BudgetGuardState, ModelDefinition, StudioProject } from '../src/types/zero.ts';
import { encodeStudioModelCommand, readStudioModelCommand, readStudioModelResult, preparePersistentStudioOrder, readPersistentStudioOrderAck, expectedPersistentStudioModelRunId, prepareStudioMediaBatch } from '../src/zero/studio/projectModelCommand.ts';
import { modelJobInput, makeModelClaim, presentModelJob, verifiedModelArtifact, readModelMediaArchive, modelWorkspaceTask, removeDeletedProjectModelMedia } from '../src/zero/kernel/projectModelJob.ts';
import { executePersistentStudioModel, reconcilePersistentStudioModel, StudioModelDispatchBlocked } from '../server/studioModelExecution.ts';
import { createStudioModelAdapters, STUDIO_MODEL_SYSTEM_PROMPT } from '../server/studioModelAdapters.ts';
import { appendAutomationRun, advanceProjectReview, listStudioWorkspaceTasks, listVerifiedStudioDeliveries, verifiedStudioDelivery, controlStudioWorkspaceTask, prepareProjectReview } from '../src/zero/kernel/projectReviewScheduler.ts';
import { materializeStudioDelivery, readStudioDeliveryList, readStudioWorkspaceTasks, verifyStudioMediaBatchAck, verifyStudioModelMediaAsset } from '../src/zero/studio/localArtifactShelf.ts';
import { generateOpenCodeText, getOpenCodeStatus, OPENCODE_FREE_MODEL_ID } from '../server/opencodeBridge.ts';
import { getZeroPrincipalContext, cloudflareOperationKeys, createZeroIdempotencyKey, runWithZeroPrincipal } from '../server/zeroPrincipalContext.ts';

const now = '2026-12-12T12:00:00Z';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const project: StudioProject = { id: 'p', ownerId: 'owner', title: 'Nachtzug', logline: '', genre: 'Thriller', version: 3, updatedAt: now, createdAt: now, targetDurationSec: 8, concept: 'PRIVATE CONCEPT', story: 'PRIVATE STORY', screenplay: 'PRIVATE SCREENPLAY', characterIds: [], scenes: [], assets: [{ id: 'img', type: 'image', title: 'Original', modelId: 'original', url: png, createdAt: now }], snapshots: [], status: 'Konzept' };
const TEXT = 'cloudflare-glm-4.7-flash', VISION = 'cloudflare-moondream-3.1-9b-a2b';
const request = { ownerId: 'owner', projectId: 'p', projectVersion: 3, projectUpdatedAt: now, confirmed: true, query: encodeStudioModelCommand('chat','Antworte BEREIT')! };
const budget: BudgetGuardState = { budgetLimitEur: 0, totalSpentEur: 0, paidProvidersDisabled: true, autoFallbackDisabled: true, autoUpgradeDisabled: true, freeQuotaUsage: {}, auditLog: [] };
type State = { projects: StudioProject[]; automationRuns: AutomationRun[]; memories: []; models: ModelDefinition[]; budgetGuard: BudgetGuardState };
class Conflict extends Error {}
function fixture() {
  let persisted: State = { projects: [structuredClone(project)], automationRuns: [], memories: [], models: [makeModel(TEXT), makeModel(VISION)], budgetGuard: structuredClone(budget) };
  let revision = 0;
  const versions = new WeakMap<State, number>();
  let calls = 0;
  const deps = {
    load: async () => { const copy = structuredClone(persisted); versions.set(copy, revision); return copy; },
    save: async (state: State) => { if (versions.get(state) !== revision) throw new Conflict(); persisted = structuredClone(state); revision++; },
    isConflict: (error: unknown) => error instanceof Conflict,
    select: async (_state: State, _input: NonNullable<ReturnType<typeof modelJobInput>>) => TEXT as string | undefined,
    invoke: async (_state: State, _input: NonNullable<ReturnType<typeof modelJobInput>>, modelId: string, _id: string) => { calls++; assert.equal(persisted.automationRuns[0].status,'läuft'); return { modelId, text: 'BEREIT' }; },
    now: () => now,
  };
  return { deps, get state() { return structuredClone(persisted); }, get calls() { return calls; }, mutate: (fn: (state: State) => void) => { fn(persisted); revision++; } };
}
function resultRun(result: Awaited<ReturnType<typeof executePersistentStudioModel>>) { assert.ok('run' in result); return result.run; }

test('closed model commands require explicit bounded prompt and image selection', () => {
  assert.deepEqual(readStudioModelCommand(request.query), { mode: 'chat', prompt: 'Antworte BEREIT' });
  for (const q of ['', 'x', '{"mode":"chat","prompt":"x","memory":true}', '{"mode":"chat","prompt":"x","assetId":"img"}', '{"mode":"vision","prompt":"x"}', '{"mode":"chat","prompt":" x "}']) assert.equal(readStudioModelCommand(q), undefined);
  assert.equal(encodeStudioModelCommand('chat','x'.repeat(8001)),undefined);
  assert.equal(encodeStudioModelCommand('vision','x','https://outside.test/a.png'),undefined);
  assert.equal(modelJobInput(project,encodeStudioModelCommand('vision','Was ist sichtbar?','missing')),undefined);
});
test('model workspace metadata requires explicit owned execution and project identities', () => {
  const run = makeModelClaim(project, modelJobInput(project, request.query)!, request.query, TEXT, now)!;
  assert.ok(modelWorkspaceTask(run, project));
  const legacyProject = { ...project, ownerId: undefined };
  const legacyRun = { ...run, execution: { ...run.execution!, ownerId: undefined } } as unknown as AutomationRun;
  assert.equal(modelWorkspaceTask(legacyRun, legacyProject), undefined);
  assert.equal(modelWorkspaceTask({ ...run, execution: undefined }, legacyProject), undefined);
  assert.equal(modelWorkspaceTask(run, { ...project, ownerId: 'foreign' }), undefined);
});
test('model dispatch is durably claimed, verified and delivered as exact text; duplicate never dispatches', async () => {
  const f=fixture();
  const final=resultRun(await executePersistentStudioModel(request,f.deps));
  assert.equal(final.status,'abgeschlossen'); assert.equal(f.calls,1);
  const duplicate=resultRun(await executePersistentStudioModel(request,f.deps)); assert.equal(duplicate.id,final.id); assert.equal(f.calls,1);
  assert.ok(!presentModelJob(final,project).execution?.query); assert.ok(!presentModelJob(final,project).execution?.modelClaimToken);
  assert.ok(presentModelJob(final,project).steps.every(s=>!s.artifact && !s.checkpointDigest));
  const delivery=verifiedStudioDelivery(final,project,'owner')!; assert.equal(delivery.kind,'studio-model-v1');
  const [summary]=listVerifiedStudioDeliveries(f.state,'owner'); const [file]=await materializeStudioDelivery(summary,delivery);
  assert.match(file.name,/modellergebnis\.txt$/); assert.equal(readStudioModelResult(await file.blob.text())?.answer,'BEREIT');
  assert.equal(readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner'))[0].completedSteps,2);
  assert.equal(verifiedStudioDelivery(final,project,'foreign'),undefined);
  assert.equal(verifiedStudioDelivery(final,{...project,version:4},'owner'),undefined);
  const altered=structuredClone(final); altered.steps[0].artifact!.text+='!'; assert.equal(verifiedModelArtifact(altered,project),undefined);
  const alteredReceipt=structuredClone(final); alteredReceipt.execution!.modelClaimToken='00000000-0000-0000-0000-000000000000'; assert.equal(verifiedModelArtifact(alteredReceipt,project),undefined);
  await assert.rejects(materializeStudioDelivery(summary,{...delivery,files:[{...delivery.files[0],text:delivery.files[0].text+'!'}]}));
});
test('unconsented, foreign, stale or unavailable requests never invoke inference', async () => {
  const f=fixture();
  for (const [changes,status] of [[{confirmed:false},400],[{ownerId:'foreign'},404],[{projectVersion:2},409],[{query:'bad'},400]] as const) assert.equal((await executePersistentStudioModel({...request,...changes},f.deps)).status,status);
  assert.equal((await executePersistentStudioModel(request,{...f.deps,select:async()=>undefined})).status,503);
  assert.equal(f.calls,0); assert.equal(f.state.automationRuns.length,0);
});
test('concurrent identical submissions perform one invocation, including CAS conflict on final save', async () => {
  const f=fixture(); let finalConflict=true;
  const deps={...f.deps,save:async (state:State)=>{ if(finalConflict && state.automationRuns[0]?.status==='abgeschlossen') { finalConflict=false; f.mutate(()=>{}); throw new Conflict(); } await f.deps.save(state); }};
  const results=await Promise.all([executePersistentStudioModel<State>(request,deps),executePersistentStudioModel<State>(request,deps)]);
  assert.equal(f.calls,1); assert.equal(f.state.automationRuns.length,1); assert.equal(f.state.automationRuns[0].status,'abgeschlossen');
  assert.ok(results.every(r=>'run' in r)); assert.equal(resultRun(results[0]).id,resultRun(results[1]).id);
});
test('unknown provider outcome stays reserved after reload and cannot be restarted by local scheduler or controls', async () => {
  const f=fixture(); let attempts=0;
  const deps={...f.deps,invoke:async()=>{attempts++; throw new Error('timeout after dispatch');}};
  const result=await executePersistentStudioModel<State>(request,deps); assert.equal(result.status,202);
  const run=resultRun(result); assert.equal(run.status,'läuft'); assert.equal(attempts,1);
  assert.equal((await executePersistentStudioModel<State>(request,deps)).status,202); assert.equal(attempts,1);
  assert.equal(await advanceProjectReview(f.state,now),undefined);
  assert.equal(prepareProjectReview([],project,'owner','b',now,'studio-model-v1',undefined,request.query),undefined);
  const [task]=readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner'));
  assert.equal(task.canCancel,false); assert.equal(task.canResume,false);
  for(const action of ['cancel','retry','resume'] as const) assert.equal(controlStudioWorkspaceTask(f.state,'owner',run.id,task.revision,action,'new',now),undefined);
  let retained=f.state.automationRuns;
  for(let i=0;i<30;i++) retained=appendAutomationRun(retained,{id:'old-'+i,goal:'old',status:'abgeschlossen',steps:[],createdAt:now});
  assert.ok(retained.some(r=>r.id===run.id)); assert.equal(retained.length,20);
  assert.deepEqual(listVerifiedStudioDeliveries(f.state,'owner'),[]);
});
test('project revision changed during dispatch retains a historical result, never a current publication; pre-dispatch failure is terminal', async () => {
  const f=fixture();
  const result=resultRun(await executePersistentStudioModel(request,{...f.deps,invoke:async(_s,_i,modelId)=>{f.mutate(s=>{s.projects[0].version++;});return {modelId,text:'BEREIT'};}}));
  assert.equal(result.status,'abgeschlossen'); assert.ok(result.steps[0].artifact);
  assert.equal(verifiedStudioDelivery(result,f.state.projects[0],'owner'),undefined);
  const historical=verifiedStudioDelivery(result,f.state.projects[0],'owner',undefined,true)!;
  assert.equal(historical.historical,true);assert.equal(historical.projectVersion,project.version);
  assert.equal((await executePersistentStudioModel(request,f.deps)).status,409);assert.equal(f.calls,0);
  const blocked=fixture(); const terminal=resultRun(await executePersistentStudioModel(request,{...blocked.deps,invoke:async()=>{throw new StudioModelDispatchBlocked('preflight');}})); assert.equal(terminal.status,'fehler');
  const invalid=fixture(); const bad=resultRun(await executePersistentStudioModel(request,{...invalid.deps,invoke:async()=>({modelId:'paid-model',text:'Antwort'})})); assert.equal(bad.status,'fehler');
});
test('vision source identity binds exact embedded bytes even under unchanged project revision', async () => {
  const f=fixture(); const query=encodeStudioModelCommand('vision','Was ist sichtbar?','img')!;
  const result=resultRun(await executePersistentStudioModel({...request,query},{...f.deps,select:async()=>VISION,invoke:async(_s,input,modelId)=>{assert.equal(input.imageDataUrl,png);return {modelId,text:'Ein Bild'};}}));
  assert.ok(verifiedStudioDelivery(result,project,'owner'));
  const bytes=Buffer.from(png.split(',')[1],'base64'); bytes[45]^=1;
  const changed=structuredClone(project); changed.assets[0].url='data:image/png;base64,'+bytes.toString('base64');
  assert.notEqual(modelJobInput(changed,query)?.planDigest,modelJobInput(project,query)?.planDigest);
  assert.equal(verifiedStudioDelivery(result,changed,'owner'),undefined);
});
test('adapter routing uses cloud catalog evidence and existing OpenCode bridge pricing; only consented input reaches ports', async () => {
  const env={ZERO_OPENCODE_ENABLED:'true',ZERO_OPENCODE_SERVER_URL:'http://127.0.0.1:4096',ZERO_OPENCODE_SERVER_PASSWORD:'fixture-password-long-enough'};
  let cloudCalls=0,openCalls=0,price=0;
  const checkCloud = () => { cloudCalls++; assert.equal(getZeroPrincipalContext()?.principal,'owner'); assert.ok(getZeroPrincipalContext()?.requestIdempotencyKey.startsWith('model-')); };
  const openFetch:typeof fetch=async (url,init)=>{if(String(url).endsWith('/api/info')) return new Response(JSON.stringify({version:'fixture'})); if(String(url).includes('/api/model?types=chat')) return new Response(JSON.stringify({data:[{modelID:OPENCODE_FREE_MODEL_ID,providerID:'opencode',enabled:true,status:'active',cost:[{input:price,output:0,cache:{read:0,write:0}}]}]})); openCalls++; const body=JSON.parse(String(init?.body)); assert.ok(body.prompt.endsWith('Schreibe TypeScript')); assert.ok(!body.prompt.includes('PRIVATE')); assert.equal(body.model.id,OPENCODE_FREE_MODEL_ID); return new Response(JSON.stringify({data:{text:'const x = 1;'}})); };
  const adapters=createStudioModelAdapters({env: routingEnvironment, cloudReady:()=>true,openStatus:()=>getOpenCodeStatus(env,openFetch),
    cloudText:async p=>{checkCloud(); assert.equal(p.prompt,'Antworte BEREIT'); assert.ok(!JSON.stringify(p).includes('PRIVATE')); return {modelId:'@cf/zai-org/glm-4.7-flash',text:'BEREIT'};},
    cloudVision:async p=>{checkCloud(); assert.equal(p.imageDataUrl,png); assert.equal(p.question,'Bild?'); return {modelId:'@cf/moondream/moondream3.1-9B-A2B',answer:'Bild erkannt'};},
    openText:(p,m)=>generateOpenCodeText(p,m,env,openFetch)});
    const f=fixture(); const deps={...f.deps,select:adapters.select,invoke:(state:State,input:NonNullable<ReturnType<typeof modelJobInput>>,modelId:string,id:string)=>adapters.invoke(state,input,modelId,'owner',id)};
    const chat=resultRun(await executePersistentStudioModel<State>(request,deps)); assert.equal(chat.steps[0].modelId,TEXT); assert.equal(chat.status,'abgeschlossen');
    const coding=resultRun(await executePersistentStudioModel<State>({...request,query:encodeStudioModelCommand('coding','Schreibe TypeScript')},deps)); assert.equal(coding.steps[0].modelId,'opencode/'+OPENCODE_FREE_MODEL_ID); assert.equal(coding.status,'abgeschlossen');
    const vision=resultRun(await executePersistentStudioModel<State>({...request,query:encodeStudioModelCommand('vision','Bild?','img')},deps)); assert.equal(vision.steps[0].modelId,VISION); assert.equal(vision.status,'abgeschlossen');
    assert.equal(cloudCalls,2); assert.equal(openCalls,1);
    const expired = { ...f.state, models: f.state.models.map(m => ({ ...m, lastTestedAt: '2021-01-01T00:00:00Z' })) };
    const visionInput = modelJobInput(project, encodeStudioModelCommand('vision','Bild?','img'))!;
    assert.equal(await adapters.select(expired, visionInput), undefined);
    await assert.rejects(adapters.invoke(expired, visionInput, VISION, 'owner', 'late-vision'), /nicht freigegeben/);
    await assert.rejects(adapters.invoke(expired, modelJobInput(project,request.query)!, TEXT, 'owner', 'late-chat'), /nicht freigegeben/);
    assert.equal(cloudCalls, 2, 'a stale queued job must not reach a provider');
    price=1; assert.equal(await adapters.select(f.state,modelJobInput(project,encodeStudioModelCommand('coding','Neu'))!),TEXT);
    const disabled={...f.state,models:f.state.models.map(m=>({...m,testPassed:false}))}; assert.equal(await adapters.select(disabled,modelJobInput(project,request.query)!),undefined);
    assert.equal(await adapters.select(disabled,modelJobInput(project,encodeStudioModelCommand('vision','Bild?','img'))!),undefined);
    assert.equal(cloudCalls,2); assert.equal(openCalls,1);
    assert.equal(await adapters.select({...f.state,budgetGuard:{...budget,paidProvidersDisabled:false}},modelJobInput(project,request.query)!),undefined);
});


test('ambiguous reservations and per-owner outstanding claim cap fail closed without dispatch', async () => {
  const f=fixture();
  const deps={...f.deps,invoke:async()=>{throw new Error('unknown');}};
  assert.equal((await executePersistentStudioModel<State>(request,deps)).status,202);
  assert.equal((await executePersistentStudioModel({...request,query:encodeStudioModelCommand('chat','Zweiter Auftrag')},deps)).status,202);
  assert.equal((await executePersistentStudioModel({...request,query:encodeStudioModelCommand('chat','Dritter Auftrag')},deps)).status,429);
  f.mutate(s=>s.automationRuns.push(structuredClone(s.automationRuns.find(r=>r.execution?.query===request.query)!)));
  assert.equal((await executePersistentStudioModel<State>(request,deps)).status,409);
});
test('source changes between durable reservation and provider dispatch stop the invocation', async () => {
  const f=fixture(); let saves=0;
  const result=resultRun(await executePersistentStudioModel(request,{...f.deps,save:async s=>{await f.deps.save(s); if(saves++===0) f.mutate(db=>{db.projects[0].version++;});}}));
  assert.equal(result.status,'fehler'); assert.equal(f.calls,0); assert.equal(result.steps[0].failureCode,'stale-input');
});

// Real JPEG fixture, shared with the existing FLUX container tests. No provider inference.
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABAAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxqiiiu45AooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/2Q==';
const FLUX = 'flux-1-schnell-free';
const imageRequest = { ...request, query: encodeStudioModelCommand('image', 'Ein Nachtzug im Regen')! };
const imageResult = { modelId: FLUX, imageDataUrl: `data:image/jpeg;base64,${JPEG}` };
const imageDeps = (f: ReturnType<typeof fixture>) => ({ ...f.deps, select: async () => FLUX, invoke: async () => imageResult });

test('persistent image routes only through confirmed FLUX, never a text fallback or implicit source', async () => {
  const f = fixture();
  f.mutate(state => state.models.push({ ...makeModel(FLUX), category: 'Bildgenerierung' }));
  let calls = 0;
  const adapters = createStudioModelAdapters({env: routingEnvironment,  cloudReady: () => true,
    openStatus: async () => { throw new Error('No OpenCode fallback'); },
    cloudText: async () => { throw new Error('No text fallback'); },
    cloudVision: async () => { throw new Error('No vision fallback'); },
    openText: async () => { throw new Error('No OpenCode fallback'); },
    cloudImage: async params => { calls++; assert.deepEqual(params, { prompt: 'Ein Nachtzug im Regen', steps: 4 });
      assert.equal(getZeroPrincipalContext()?.principal, 'owner');
      return { modelId: '@cf/black-forest-labs/flux-1-schnell', imageDataUrl: imageResult.imageDataUrl, width: 96, height: 64 }; } });
  assert.equal(encodeStudioModelCommand('image', 'x'.repeat(2049)), undefined);
  assert.equal(readStudioModelCommand(JSON.stringify({ mode: 'image', prompt: 'x', assetId: 'img' })), undefined);
  const input = modelJobInput(project, imageRequest.query)!;
  assert.equal(input.imageDataUrl, undefined);
  assert.equal(await adapters.select({ ...f.state, models: f.state.models.filter(m => m.id !== FLUX) }, input), undefined);
  assert.equal(await adapters.select({ ...f.state, budgetGuard: { ...budget, paidProvidersDisabled: false } }, input), undefined);
  const deps = { ...f.deps, select: adapters.select, invoke: (state: State, input: NonNullable<ReturnType<typeof modelJobInput>>, modelId: string, id: string) => adapters.invoke(state, input, modelId, 'owner', id) };
  assert.equal((await executePersistentStudioModel<State>({ ...imageRequest, confirmed: false }, deps)).status, 400);
  const [a,b] = await Promise.all([executePersistentStudioModel<State>(imageRequest, deps), executePersistentStudioModel<State>(imageRequest, deps)]);
  assert.equal(calls, 1); assert.equal(resultRun(a).id, resultRun(b).id);
  const run = f.state.automationRuns[0];
  assert.equal(run.status, 'abgeschlossen'); assert.equal(run.steps[0].artifact?.format, 'jpg');
  assert.equal(run.steps[0].artifact?.text, JPEG);
  assert.ok(presentModelJob(run, project).steps.every(s => !s.artifact));
  assert.equal(verifiedStudioDelivery(run, project, 'owner')?.files[0].sha256, createHash('sha256').update(Buffer.from(JPEG, 'base64')).digest('hex'));
  assert.equal(verifiedStudioDelivery(run, { ...project, updatedAt: '2026-12-12T13:00:00Z' }, 'owner'), undefined);
});

test('verified JPEG transfer is byte-bound and requires successful client raster decode', async () => {
  const f = fixture(); const run = resultRun(await executePersistentStudioModel(imageRequest, imageDeps(f)));
  const delivery = verifiedStudioDelivery(run, project, 'owner')!;
  const [summary] = listVerifiedStudioDeliveries(f.state, 'owner');
  const originalImage = globalThis.Image;
  let decodes = 0, rejectDecode = false;
  class ImageFixture {
    naturalWidth = 96; naturalHeight = 64;
    onload: (() => void) | null = null; onerror: (() => void) | null = null;
    set src(value: string) { assert.equal(value, imageResult.imageDataUrl); decodes++; queueMicrotask(() => (rejectDecode ? this.onerror : this.onload)?.()); }
    removeAttribute() {}
  }
  Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: ImageFixture });
  try {
    const [file] = await materializeStudioDelivery(summary, delivery);
    assert.equal(file.blob.type, 'image/jpeg'); assert.match(file.name, /\.jpg$/u);
    assert.deepEqual(Buffer.from(await file.blob.arrayBuffer()), Buffer.from(JPEG, 'base64'));
    const altered = structuredClone(delivery); altered.files[0].text = JPEG.slice(0,-8) + 'AAAAAP/Z';
    await assert.rejects(materializeStudioDelivery(summary, altered)); assert.equal(decodes, 1);
    rejectDecode = true; await assert.rejects(materializeStudioDelivery(summary, delivery), /dekodiert/); assert.equal(decodes, 2);
  } finally { if (originalImage === undefined) Reflect.deleteProperty(globalThis, 'Image'); else Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: originalImage }); }
  const target = { ...project, id: 'target', assets: [] };
  const state = { ...f.state, projects: [project, target] };
  const body = { confirmed: true, projectId: target.id, projectVersion: target.version, projectUpdatedAt: target.updatedAt, sha256: delivery.files[0].sha256 };
  const adopted = await adoptStudioDeliveryImage(state, 'owner', run.id, body, 'new-image', now);
  assert.ok(!('error' in adopted)); assert.equal(adopted.status, 201); assert.equal(adopted.asset.url, imageResult.imageDataUrl);
  assert.equal(adopted.asset.modelId, FLUX); assert.equal(adopted.asset.type, 'image'); assert.equal(adopted.asset.studioDelivery?.sha256, body.sha256);
  assert.equal(target.assets.length, 0); assert.equal(state.automationRuns[0].steps[0].artifact?.text, JPEG);
  const repeat = await adoptStudioDeliveryImage({ ...state, projects: [project, adopted.project] }, 'owner', run.id, { ...body, projectUpdatedAt: adopted.project.updatedAt }, 'other-id', now);
  assert.ok(!('error' in repeat)); assert.equal(repeat.reused, true); assert.equal(repeat.asset.id, 'new-image');
  assert.equal((await adoptStudioDeliveryImage(state, 'owner', run.id, { ...body, confirmed: false }, 'bad', now)).status, 400);
  assert.equal((await adoptStudioDeliveryImage(state, 'foreign', run.id, body, 'bad', now)).status, 404);
  assert.equal((await adoptStudioDeliveryImage(state, 'owner', run.id, { ...body, sha256: '0'.repeat(64) }, 'bad', now)).status, 409);
});

test('invalid JPEG, wrong model, oversized image geometry and mixed result types never publish', async () => {
  const bytes = Buffer.from(JPEG, 'base64'); const frame = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  bytes.writeUInt16BE(4096, frame + 5);
  for (const result of [ { modelId: FLUX, imageDataUrl: png }, { modelId: TEXT, imageDataUrl: imageResult.imageDataUrl },
    { modelId: FLUX, imageDataUrl: 'data:image/jpeg;base64,' + bytes.toString('base64') }, { modelId: FLUX, text: 'not an image' } ]) {
    const f = fixture(); const run = resultRun(await executePersistentStudioModel(imageRequest, { ...imageDeps(f), invoke: async () => result }));
    assert.equal(run.status, 'fehler'); assert.equal(verifiedStudioDelivery(run, project, 'owner'), undefined);
  }
});

test('four retained image jobs bound persistent binary storage; duplicates remain readable', async () => {
  const f = fixture();
  for (let i=0;i<4;i++) assert.equal(resultRun(await executePersistentStudioModel({ ...imageRequest, query: encodeStudioModelCommand('image', 'Motiv '+i) }, imageDeps(f))).status, 'abgeschlossen');
  assert.equal((await executePersistentStudioModel(imageRequest, imageDeps(f))).status, 429);
  assert.equal((await executePersistentStudioModel({ ...imageRequest, query: encodeStudioModelCommand('image', 'Motiv 0') }, imageDeps(f))).status, 200);
  assert.equal(f.state.automationRuns.length, 4);
});

test('journal identity reconstructs the exact legacy-compatible scoped Cloudflare wire key', async () => {
  const hash = (value:string) => createHash('sha256').update(value).digest('hex');
  const cases = [
    [imageRequest.query, FLUX, '@cf/black-forest-labs/flux-1-schnell', 'CLOUDFLARE_IMAGE', 'image', JSON.stringify({prompt: 'Ein Nachtzug im Regen', steps: 4})],
    [request.query, TEXT, '@cf/zai-org/glm-4.7-flash', 'CLOUDFLARE_TEXT', 'text', JSON.stringify({messages:[{role:'system',content:STUDIO_MODEL_SYSTEM_PROMPT},{role:'user',content:'Antworte BEREIT'}],max_completion_tokens:1600,temperature:0.3,chat_template_kwargs:{enable_thinking:false}})],
    [encodeStudioModelCommand('vision','Bild?','img')!, VISION, '@cf/moondream/moondream3.1-9B-A2B', 'CLOUDFLARE_VISION', 'image', JSON.stringify({task:'query',image:png,question:'Bild?',reasoning:false,max_tokens:512,stream:false})],
  ] as const;
  for (const [q, model, providerModel, action, resource, body] of cases) {
    const input = modelJobInput(project,q)!; const runId = `model-${input.planDigest}`;
    const actual = studioCloudflareJournalIdentity(input, model, 'owner', runId, 'acct')!;
    const key = runWithZeroPrincipal('owner',runId,()=>cloudflareOperationKeys(providerModel,action,`https://api.cloudflare.com/client/v4/accounts/acct/ai/run/${providerModel}`,body).idempotencyKey);
    assert.deepEqual(actual, { ownerHash: hash('owner'), keyHash: hash(key), providerModel, resource });
    assert.equal(studioCloudflareJournalIdentity(input, model, 'owner','different-run','acct'), undefined);
    assert.notEqual(studioCloudflareJournalIdentity(input, model, 'owner',runId,'different-account')?.keyHash,actual.keyHash);
    assert.notEqual(studioCloudflareJournalIdentity(input, model, 'foreign',runId,'acct')?.ownerHash,actual.ownerHash);
    assert.equal(await readStudioCloudflareJournal(input, model,'owner',runId,'acct',async (sql, values)=>{ assert.match(sql,/SELECT status FROM zero_cost_operations/u); assert.deepEqual(values,[actual.ownerHash,actual.keyHash,providerModel,resource]); return {rows:[{status:'FAILED'}]}; }), 'FAILED');
    assert.equal(await readStudioCloudflareJournal(input, model,'owner',runId,'acct',async ()=>({rows:[{status:'FAILED'},{status:'FAILED'}]})), 'NOT_FOUND');
  }
  const input = modelJobInput(project,request.query)!;
  assert.equal(await readStudioCloudflareJournal(input,'opencode/'+OPENCODE_FREE_MODEL_ID,'owner',`model-${input.planDigest}`,'acct',async ()=>{throw new Error('No lookup');}),'NOT_FOUND');
});

test('journal reconciliation never invokes a provider and releases only definitive failed HTTP outcomes', async () => {
  const f=fixture(); let invocations=0, lookups=0;
  const deps={...imageDeps(f),invoke:async()=>{invocations++;throw new Error('unknown after dispatch');}};
  const run=resultRun(await executePersistentStudioModel(imageRequest,deps));
  for(const journal of ['RESERVED','UNKNOWN','SUCCEEDED','NOT_FOUND'] as const) {
    const response=await reconcilePersistentStudioModel('owner',run.id,{...f.deps,lookup:async()=>{lookups++;return journal;}});
    assert.equal(response.status,202); assert.equal(f.state.automationRuns[0].status,'läuft');
    assert.equal(verifiedStudioDelivery(f.state.automationRuns[0],project,'owner'),undefined);
  }
  assert.equal((await reconcilePersistentStudioModel('foreign',run.id,{...f.deps,lookup:async()=>{throw new Error('foreign lookup');}})).status,404);
  let conflict=true;
  const response=await reconcilePersistentStudioModel('owner',run.id,{...f.deps,lookup:async()=>{lookups++;return 'FAILED';},save:async s=>{if(conflict){conflict=false; f.mutate(()=>{});throw new Conflict();}await f.deps.save(s);}});
  assert.equal(response.status,200); assert.equal(f.state.automationRuns[0].status,'fehler');
  assert.equal((await executePersistentStudioModel(imageRequest,deps)).status,200); assert.equal(invocations,1); assert.equal(lookups,6);
});

test('ambiguous and stale model claims cannot use journal receipts to release unrelated reservations', async () => {
  const f=fixture(); const run=resultRun(await executePersistentStudioModel(imageRequest,{...imageDeps(f),invoke:async()=>{throw new Error('unknown');}}));
  const deps={...f.deps,lookup:async()=>{throw new Error('must not inspect journal');}};
  f.mutate(s=>s.projects.push({...s.projects[0],ownerId:'foreign'}));
  assert.equal((await reconcilePersistentStudioModel('owner',run.id,deps)).status,409);
  assert.equal((await executePersistentStudioModel(imageRequest,imageDeps(f))).status,404);
  f.mutate(s=>{s.projects.pop();s.projects[0].version++;});
  assert.equal((await reconcilePersistentStudioModel('owner',run.id,deps)).status,409);
  f.mutate(s=>{s.projects[0].version--;s.automationRuns.push(structuredClone(s.automationRuns[0]));});
  assert.equal((await reconcilePersistentStudioModel('owner',run.id,deps)).status,404);
});

// PCM fixture, not speech inference: 0.8 seconds of non-clipped alternating signal.
import { GEMINI_CAST_TTS_MODEL } from '../lib/sceneSpeech.ts';
import { NARRATOR_DIRECTIONS } from '../lib/narratorDirection.ts';
import { pcmBase64ToWavDataUrl } from '../server/audioUtils.ts';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { LocalArtifactShelf } from '../src/zero/studio/localArtifactShelf.ts';
const speechModel = GEMINI_CAST_TTS_MODEL;
const speechQuery = encodeStudioModelCommand('speech', 'Ich bin hier.', undefined, { voice: 'Charon', direction: 'actor-sad' })!;
const speechRequest = { ...request, query: speechQuery };
const pcm = Buffer.alloc(24000 * 2 * 8 / 10);
for (let offset=0;offset<pcm.length;offset+=2) pcm.writeInt16LE(offset % 4 === 0 ? 1200 : -1200,offset);
const wav = pcmBase64ToWavDataUrl(pcm.toString('base64'),'audio/l16',{sampleRate:24000,channels:1});
const speechResult = { modelId: speechModel, audioDataUrl: wav };
const speechDeps = (f: ReturnType<typeof fixture>) => ({ ...f.deps, select: async () => speechModel, invoke: async () => speechResult });

test('persistent speech requires a closed consented voice/performance command and confirmed free quota', async () => {
  const f=fixture(); let calls=0, ready=true;
  f.mutate(state=>{ state.models.push({...makeModel(speechModel),category:'Sprache & Audio'}); state.budgetGuard.freeQuotaUsage[speechModel]={requestsToday:0,dailySoftLimit:5,exhausted:false,lastResetDate:new Date().toISOString().slice(0,10)}; });
  const adapters=createStudioModelAdapters<State>({env: routingEnvironment, cloudReady:()=>false,openStatus:async()=>{throw new Error('No fallback');},cloudText:async()=>{throw new Error('No fallback');},cloudVision:async()=>{throw new Error('No fallback');},openText:async()=>{throw new Error('No fallback');},
    speechReady:()=>ready,geminiSpeech:async (_state,params)=>{calls++;assert.equal(getZeroPrincipalContext()?.principal,'owner');assert.deepEqual(params,{text:'Ich bin hier.',voice:'Charon',style:NARRATOR_DIRECTIONS['actor-sad'].style});return wav;}});
  assert.equal(encodeStudioModelCommand('speech','x'),undefined);
  assert.equal(readStudioModelCommand('{"mode":"speech","prompt":"x","voice":"Charon","direction":"wrong"}'),undefined);
  assert.equal(readStudioModelCommand('{"mode":"chat","prompt":"x","voice":"Charon","direction":"actor-sad"}'),undefined);
  assert.equal(encodeStudioModelCommand('speech','x'.repeat(501),undefined,{voice:'Kore',direction:'actor-quiet'}),undefined);
  const input=modelJobInput(project,speechQuery)!;
  assert.equal(makeModelClaim(project,input,speechQuery,TEXT,now),undefined);
  ready=false;assert.equal(await adapters.select(f.state,input),undefined);ready=true;
  assert.equal(await adapters.select({...f.state,budgetGuard:{...f.state.budgetGuard,freeQuotaUsage:{}}},input),undefined);
  assert.equal(await adapters.select({...f.state,budgetGuard:{...f.state.budgetGuard,paidProvidersDisabled:false}},input),undefined);
  const deps={...f.deps,select:adapters.select,invoke:(state:State,input:NonNullable<ReturnType<typeof modelJobInput>>,modelId:string,id:string)=>adapters.invoke(state,input,modelId,'owner',id)};
  assert.equal((await executePersistentStudioModel({...speechRequest,confirmed:false},deps)).status,400);
  const [a,b]=await Promise.all([executePersistentStudioModel(speechRequest,deps),executePersistentStudioModel(speechRequest,deps)]);
  assert.equal(calls,1);assert.equal(resultRun(a).id,resultRun(b).id);
  const run=f.state.automationRuns[0];assert.equal(run.status,'abgeschlossen');assert.equal(run.steps[0].artifact?.format,'wav');
  assert.equal(verifiedStudioDelivery(run,project,'owner')?.files[0].text,wav.split(',')[1]);
  assert.ok(presentModelJob(run,project).steps.every(step=>!step.artifact));
  assert.notEqual(input.planDigest,modelJobInput(project,encodeStudioModelCommand('speech','Ich bin hier.',undefined,{voice:'Kore',direction:'actor-sad'}))?.planDigest);
});

test('persistent speech rejects silent, clipped, truncated, wrong-model and mixed-result WAVs', async()=>{
  const corrupt=(mutate:(bytes:Buffer)=>void)=>{const bytes=Buffer.from(wav.split(',')[1],'base64');mutate(bytes);return 'data:audio/wav;base64,'+bytes.toString('base64');};
  for(const result of [{modelId:speechModel,audioDataUrl:corrupt(b=>b.fill(0,44))},{modelId:speechModel,audioDataUrl:corrupt(b=>b.writeInt16LE(32767,44))},
    {modelId:speechModel,audioDataUrl:corrupt(b=>b.writeUInt32LE(40,40))},{modelId:TEXT,audioDataUrl:wav},{modelId:speechModel,text:'fake audio'}]){
    const f=fixture();const run=resultRun(await executePersistentStudioModel(speechRequest,{...speechDeps(f),invoke:async()=>result}));
    assert.equal(run.status,'fehler');assert.equal(verifiedStudioDelivery(run,project,'owner'),undefined);
  }
});

test('speech delivery preserves exact bytes and manual voice provenance without implicit scene assignment',async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(speechRequest,speechDeps(f)));
  const delivery=verifiedStudioDelivery(run,project,'owner')!;const [summary]=listVerifiedStudioDeliveries(f.state,'owner');
  const [file]=await materializeStudioDelivery(summary,delivery);
  assert.equal(file.blob.type,'audio/wav');assert.equal(file.sha256,createHash('sha256').update(Buffer.from(wav.split(',')[1],'base64')).digest('hex'));
  assert.deepEqual(Buffer.from(await file.blob.arrayBuffer()),Buffer.from(wav.split(',')[1],'base64'));
  const shelf=new LocalArtifactShelf();assert.equal((await shelf.publish({source:'brain',name:file.name,blob:file.blob,deliveryOrigin:file.origin})).artifact.kind,'audio');
  const changed=structuredClone(run);changed.steps[0].artifact!.text=changed.steps[0].artifact!.text.replace(/A/u,'B');
  assert.equal(verifiedStudioDelivery(changed,project,'owner'),undefined);
  const target={...project,id:'target',assets:[]};const state={...f.state,projects:[project,target]};
  const body={confirmed:true,projectId:target.id,projectVersion:target.version,projectUpdatedAt:target.updatedAt,sha256:file.sha256};
  const accepted=await adoptStudioDeliveryAudio(state,'owner',run.id,body,'speech-asset',now);assert.ok(!('error' in accepted));
  assert.equal(accepted.asset.url,wav);assert.equal(accepted.asset.sourceText,'Ich bin hier.');assert.equal(accepted.asset.voiceLabel,'StudioSpeech:Charon:actor-sad');assert.equal(accepted.asset.modelId,speechModel);assert.equal(accepted.asset.durationSec,.8);
  assert.equal(assignMatchingVoiceAssets([{narrationText:'Ich bin hier.'}], [accepted.asset], 'gemini').assigned,0);
  const repeat=await adoptStudioDeliveryAudio({...state,projects:[project,accepted.project]},'owner',run.id,{...body,projectUpdatedAt:accepted.project.updatedAt},'other',now);assert.ok(!('error' in repeat));assert.equal(repeat.reused,true);
  const conflict={...target,assets:[{...accepted.asset,voiceLabel:'StudioSpeech:Kore:actor-sad'}]};
  assert.equal((await adoptStudioDeliveryAudio({...state,projects:[project,conflict]},'owner',run.id,body,'bad',now)).status,409);
  assert.equal((await adoptStudioDeliveryAudio(state,'foreign',run.id,body,'bad',now)).status,404);
  assert.equal((await adoptStudioDeliveryAudio(state,'owner',run.id,{...body,sha256:'0'.repeat(64)},'bad',now)).status,409);
});

test('speech journal reconstructs exact Gemini wire key; only FAILED frees the open claim', async()=>{
  const input=modelJobInput(project,speechQuery)!;const runId='model-'+input.planDigest;const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
  const body={model:speechModel,store:false,input:[{type:'user_input',content:[{type:'text',text:'Ich bin hier.',annotations:[{type:'speech_metadata',style:NARRATOR_DIRECTIONS['actor-sad'].style}]}]}],response_format:{type:'audio'},generation_config:{speech_config:[{voice:'Charon'}]}};
  const key=runWithZeroPrincipal('owner',runId,()=>createZeroIdempotencyKey('gemini.interactions.tts:'+JSON.stringify(body)));
  const identity=studioGeminiSpeechJournalIdentity(input,speechModel,'owner',runId)!;assert.deepEqual(identity,{ownerHash:hash('owner'),keyHash:hash(key),providerModel:speechModel,resource:'audio'});
  assert.equal(studioGeminiSpeechJournalIdentity(input,speechModel,'owner','other'),undefined);
  assert.notEqual(studioGeminiSpeechJournalIdentity(input,speechModel,'foreign',runId)?.ownerHash,identity.ownerHash);
  const f=fixture();let calls=0;const deps={...speechDeps(f),invoke:async()=>{calls++;throw new Error('unknown');}};
  const run=resultRun(await executePersistentStudioModel(speechRequest,deps));
  for(const status of ['SUCCEEDED','UNKNOWN','RESERVED','FAILED'] as const){
    const result=await reconcilePersistentStudioModel('owner',run.id,{...f.deps,lookup:(i,m,o,r)=>readStudioGeminiSpeechJournal(i,m,o,r,async(sql,values)=>{assert.match(sql,/provider = 'google-gemini-free'/u);assert.deepEqual(values,[identity.ownerHash,identity.keyHash,speechModel,'audio']);return {rows:[{status}]};})});
    assert.equal(result.status,status==='FAILED'?200:202);
  }
  assert.equal(await readStudioGeminiSpeechJournal(input,speechModel,'owner',runId,async()=>({rows:[{status:'FAILED'},{status:'FAILED'}]})),'NOT_FOUND');
  assert.equal((await executePersistentStudioModel(speechRequest,deps)).status,200);assert.equal(calls,1);
});

test('four retained speech results bound the extra binary storage and duplicates remain readable',async()=>{
  const f=fixture();for(let i=0;i<4;i++)assert.equal(resultRun(await executePersistentStudioModel({...speechRequest,query:encodeStudioModelCommand('speech','Satz '+i,undefined,{voice:'Kore',direction:'actor-quiet'})},speechDeps(f))).status,'abgeschlossen');
  assert.equal((await executePersistentStudioModel(speechRequest,speechDeps(f))).status,429);
  assert.equal((await executePersistentStudioModel({...speechRequest,query:encodeStudioModelCommand('speech','Satz 0',undefined,{voice:'Kore',direction:'actor-quiet'})},speechDeps(f))).status,200);
});

import { archiveGeminiRoleTake, geminiRoleArchiveLabel } from '../src/zero/memory/geminiRoleArchive.ts';
test('explicit film role delivery is reusable by Director without synthesis; mismatched or existing takes are protected',async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(speechRequest,speechDeps(f)));
  const file=verifiedStudioDelivery(run,project,'owner')!.files[0];
  const target:StudioProject={...project,id:'target',directorVoice:'gemini',characterIds:['mara'],assets:[],scenes:[{id:'scene',index:0,title:'Abschied',location:'',timeOfDay:'',durationSec:8,cameraMovement:'Statisch',characterIds:['mara'],narrationText:'',dialogueText:'Ich bin hier.',speechTurns:[{speakerId:'mara',text:'Ich bin hier.',geminiVoice:'Charon'}],subtitleText:'',soundCue:'',imagePrompt:'',videoPrompt:'',status:'Entwurf'}]};
  const state={...f.state,projects:[project,target]};
  const body={confirmed:true,projectId:target.id,projectVersion:target.version,projectUpdatedAt:target.updatedAt,sha256:file.sha256,roleTarget:{sceneId:'scene',turnIndex:0}};
  const accepted=await adoptStudioDeliveryAudio(state,'owner',run.id,body,'role-asset',now);assert.ok(!('error' in accepted));
  const input={projectId:'target',speakerId:'mara',text:'Ich bin hier.',spoken:'Ich bin hier.',voice:'Charon',direction:'actor-sad'};
  assert.equal(accepted.asset.voiceLabel,await geminiRoleArchiveLabel(input));assert.deepEqual(accepted.project.scenes,target.scenes);
  assert.equal(await archiveGeminiRoleTake(input,{current:()=>accepted.project,refresh:async()=>accepted.project,ready:async()=>assert.fail('provider readiness'),synthesize:async()=>assert.fail('synthesis'),validate:async url=>url===wav,save:async()=>assert.fail('duplicate archive'),accept:()=>{}},false),wav);
  for(const change of [{geminiVoice:'Kore' as const},{text:'Andere Zeile'},{audioAssetId:'existing'}]){
    const altered=structuredClone(target);Object.assign(altered.scenes[0].speechTurns![0],change);
    assert.equal((await adoptStudioDeliveryAudio({...state,projects:[project,altered]},'owner',run.id,body,'bad',now)).status,409);
  }
  const changed=structuredClone(target);changed.scenes[0].title='Freude';
  assert.equal((await adoptStudioDeliveryAudio({...state,projects:[project,changed]},'owner',run.id,body,'bad',now)).status,409);
  assert.equal((await adoptStudioDeliveryAudio({...state,projects:[project,{...target,assets:[{...accepted.asset,url:'data:audio/wav;base64,AAAA'}]}]},'owner',run.id,body,'bad',now)).status,409);
  assert.equal((await adoptStudioDeliveryAudio({...state,projects:[project,accepted.project]},'owner',run.id,body,'bad',now)).status,409);
  const repeat=await adoptStudioDeliveryAudio({...state,projects:[project,accepted.project]},'owner',run.id,{...body,projectUpdatedAt:accepted.project.updatedAt},'repeat',now);assert.ok(!('error' in repeat));assert.equal(repeat.reused,true);
});

function transferDeps(f: ReturnType<typeof fixture>) {
  let id = 0;
  return { load: f.deps.load, save: f.deps.save, isConflict: f.deps.isConflict, now: f.deps.now, assetId: () => `transfer-${++id}` };
}
function releaseBody(run: AutomationRun, target: StudioProject, format: 'jpg' | 'wav') {
  const artifact = run.steps[0].artifact!;
  assert.equal(artifact.format, format);
  return { confirmed: true, archiveAndRelease: true, projectId: target.id, projectVersion: target.version, projectUpdatedAt: target.updatedAt,
    sha256: createHash('sha256').update(Buffer.from(artifact.text, 'base64')).digest('hex') };
}

test('native studio order commands bind explicit revision and provider input for all seven modes', async () => {
  const commands = [
    ['chat', 'Frage', undefined, undefined], ['coding', 'TypeScript', undefined, undefined],
    ['image', 'Bild', undefined, undefined], ['vision', 'Was ist sichtbar?', 'img', undefined],
    ['speech', 'Rollenstimme', undefined, { voice: 'Charon', direction: 'actor-sad' }],
    ['score', 'private draft not sent', undefined, undefined], ['sfx', 'private draft not sent', undefined, undefined],
  ] as const;
  for (const [mode, prompt, asset, speech] of commands) {
    const prepared = preparePersistentStudioOrder(project, mode, prompt, asset, speech)!;
    assert.ok(prepared);
    const { request: body, consentKey } = prepared;
    assert.equal(body.projectId, project.id);
    assert.equal(body.projectVersion, project.version);
    assert.equal(body.projectUpdatedAt, project.updatedAt);
    assert.ok(!JSON.stringify(body).includes('PRIVATE'));
    if (mode === 'score' || mode === 'sfx') {
      assert.equal(body.query, undefined); assert.equal(body.confirmedModel, undefined);
      assert.equal(body.workflow, mode === 'score' ? 'studio-score-v1' : 'scene-sfx-v1');
      assert.ok(!JSON.stringify(body).includes('private draft'));
    } else {
      assert.equal(body.confirmedModel, true);
      assert.deepEqual(readStudioModelCommand(body.query), { mode, prompt, ...(asset && { assetId: asset }), ...(speech && speech) });
    }
    assert.notEqual(preparePersistentStudioOrder({...project, version: project.version+1}, mode, prompt, asset, speech)?.consentKey, consentKey);
    assert.notEqual(preparePersistentStudioOrder({...project, ownerId:'other'}, mode, prompt, asset, speech)?.consentKey, consentKey);
    const expected = await expectedPersistentStudioModelRunId(project,body);
    if (body.workflow === 'studio-model-v1') {
      const imageBytes = Buffer.from(png.split(',')[1], 'base64');
      const imageIdentity = mode === 'vision' ? ['img','image/png',imageBytes.byteLength,createHash('sha256').update(imageBytes).digest('hex')] : undefined;
      const legacyDigest = createHash('sha256').update(JSON.stringify(['studio-model-v1',project.ownerId,project.id,project.version,project.updatedAt,body.query,imageIdentity])).digest('hex');
      assert.equal(expected,`model-${legacyDigest}`);
      assert.equal(expected,`model-${modelJobInput(project,body.query)!.planDigest}`);
    } else assert.equal(expected,undefined);
    const runId = expected ?? 'stored-run';
    const ack = {run:{id:runId,status:'läuft',execution:{ownerId:project.ownerId,kind:body.workflow,projectId:body.projectId,projectVersion:body.projectVersion,projectUpdatedAt:body.projectUpdatedAt}}};
    assert.deepEqual(readPersistentStudioOrderAck(ack,body,'owner',expected),{runId,status:'läuft'});
    assert.equal(readPersistentStudioOrderAck({run:{...ack.run,execution:{...ack.run.execution,projectId:'other'}}},body,'owner',expected),undefined);
    assert.equal(readPersistentStudioOrderAck({run:{...ack.run,execution:{...ack.run.execution,ownerId:'other'}}},body,'owner',expected),undefined);
    assert.equal(readPersistentStudioOrderAck({run:{...ack.run,status:'bereit'}},body,'owner',expected),undefined);
    if(expected) {
      assert.equal(readPersistentStudioOrderAck({run:{...ack.run,id:'model-'+ 'b'.repeat(64)}},body,'owner',expected),undefined);
      assert.equal(readPersistentStudioOrderAck(ack,body,'owner'),undefined);
    }
  }
  assert.equal(preparePersistentStudioOrder({...project,ownerId:undefined},'chat','test'),undefined);
  assert.equal(preparePersistentStudioOrder(project,'chat',''),undefined);
  assert.equal(preparePersistentStudioOrder(project,'image','x'.repeat(2049)),undefined);
  assert.equal(preparePersistentStudioOrder(project,'vision','test','missing'),undefined);
  assert.equal(preparePersistentStudioOrder({...project,assets:[...project.assets,...project.assets]},'vision','test','img'),undefined);
  assert.equal(preparePersistentStudioOrder(project,'speech','test'),undefined);
});

test('archiving a verified FLUX result frees the existing four-result limit without deleting source media or the dispatch identity', async () => {
  const f=fixture();
  const target={...project,id:'target',assets:[]};
  f.mutate(state=>state.projects.push(target));
  let invokes=0;
  const deps={...imageDeps(f),invoke:async()=>{invokes++;return imageResult;}};
  const requests=Array.from({length:5},(_,i)=>({...imageRequest,query:encodeStudioModelCommand('image',`Motiv ${i}`)!}));
  const runs=[];
  for(const r of requests.slice(0,4)) runs.push(resultRun(await executePersistentStudioModel(r,deps)));
  assert.equal((await executePersistentStudioModel(requests[4],deps)).status,429);
  const original = structuredClone(f.state.projects[0]);
  const body=releaseBody(runs[0],target,'jpg');
  const archived=await commitStudioDeliveryMedia('owner',runs[0].id,body,'jpg',transferDeps(f));
  assert.ok(!('error' in archived)); assert.equal(archived.archived,true); assert.equal(archived.asset.url,imageResult.imageDataUrl);
  assert.deepEqual(f.state.projects[0],original); assert.equal(f.state.projects[1].assets.length,1);
  const receiptRun=f.state.automationRuns.find(run=>run.id===runs[0].id)!;
  assert.equal(receiptRun.steps[0].artifact,undefined); assert.equal(readModelMediaArchive(receiptRun)?.sha256,body.sha256);
  assert.equal(verifiedStudioDelivery(receiptRun,project,'owner'),undefined);
  assert.equal(presentModelJob(receiptRun,project).status,'abgeschlossen');
  const task=readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner')).find(t=>t.runId===receiptRun.id)!;
  assert.equal(task.modelMediaArchived,true); assert.equal(task.status,'abgeschlossen'); assert.equal(task.completedSteps,2);
  assert.equal(resultRun(await executePersistentStudioModel(requests[0],deps)).id,receiptRun.id);
  assert.equal(invokes,4); assert.equal((await executePersistentStudioModel(requests[4],deps)).status,200); assert.equal(invokes,5);
  const corrupted=structuredClone(receiptRun);corrupted.execution!.modelMediaArchive!.sha256='0'.repeat(64);
  assert.equal(readModelMediaArchive(corrupted),undefined); assert.equal(presentModelJob(corrupted,project).status,'fehler');
});

test('concurrent archive-and-release writes are single-copy and replay only an exact accepted transfer', async () => {
  const f=fixture();const run=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const target={...project,id:'target',assets:[]};
  f.mutate(state=>state.projects.push(target,{...target,id:'other'}));
  const body=releaseBody(run,target,'jpg'), deps=transferDeps(f);
  const pair=await Promise.all([commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps),commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps)]);
  assert.ok(pair.every(result=>!('error' in result)&&result.archived));
  assert.deepEqual(pair.map(result=>'error' in result?'error':result.asset.id),[f.state.projects[1].assets[0].id,f.state.projects[1].assets[0].id]);
  assert.equal(f.state.projects[1].assets.length,1);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,projectId:'other'},'jpg',deps)).status,409);
  assert.equal((await commitStudioDeliveryMedia('foreign',run.id,body,'jpg',deps)).status,404);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,sha256:'0'.repeat(64)},'jpg',deps)).status,409);
  assert.equal(f.state.projects[2].assets.length,0);
  f.mutate(state=>{state.projects[1].assets[0].url='data:image/jpeg;base64,AAAA';});
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps)).status,409);
});

test('CAS conflicts and stale or foreign targets leave the full result intact',async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const target={...project,id:'target',assets:[]};f.mutate(state=>state.projects.push(target));
  const body=releaseBody(run,target,'jpg');const before=f.state;let saves=0;
  const deps={...transferDeps(f),save:async()=>{saves++;throw new Conflict();}};
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps)).status,409);assert.equal(saves,4);assert.deepEqual(f.state,before);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,projectVersion:999},'jpg',deps)).status,409);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,confirmed:false},'jpg',deps)).status,400);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,sha256:'f'.repeat(64)},'jpg',deps)).status,409);
  assert.equal(saves,4);assert.deepEqual(f.state,before);
});

test('same-project speech archive supports a lost acknowledgement and retains exact voice metadata',async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(speechRequest,speechDeps(f)));
  const body=releaseBody(run,project,'wav'),deps=transferDeps(f);
  const accepted=await commitStudioDeliveryMedia('owner',run.id,body,'wav',deps);
  assert.ok(!('error'in accepted));assert.equal(accepted.asset.url,wav);assert.equal(accepted.asset.voiceLabel,'StudioSpeech:Charon:actor-sad');
  assert.notEqual(accepted.project.updatedAt,project.updatedAt);
  const replay=await commitStudioDeliveryMedia('owner',run.id,body,'wav',deps);
  assert.ok(!('error'in replay));assert.equal(replay.asset.id,accepted.asset.id);assert.equal(replay.reused,true);assert.equal(replay.archived,true);
  assert.equal(f.state.projects[0].assets.length,project.assets.length+1);
  assert.equal(readModelMediaArchive(f.state.automationRuns[0])?.format,'wav');
  assert.equal(listVerifiedStudioDeliveries(f.state,'owner').length,0);
  assert.equal(readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner'))[0].modelMediaArchived,true);
  f.mutate(state=>{state.projects[0].assets[0].voiceLabel='other';});
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'wav',deps)).status,409);
});

test('existing identical media permits an explicit archive receipt without another copy',async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const empty={...project,id:'target',assets:[]};
  const copy=await adoptStudioDeliveryImage({...f.state,projects:[project,empty]},'owner',run.id,{...releaseBody(run,empty,'jpg'),archiveAndRelease:undefined},'already',now);
  assert.ok(!('error' in copy));
  const target=copy.project;
  f.mutate(state=>state.projects.push(target));const before=structuredClone(f.state.projects[1]);
  const summary=listVerifiedStudioDeliveries(f.state,'owner').find(item=>item.runId===run.id)!;
  const accepted=await commitStudioDeliveryMedia('owner',run.id,releaseBody(run,target,'jpg'),'jpg',transferDeps(f));
  assert.ok(!('error'in accepted));assert.equal(accepted.reused,true);assert.equal(accepted.archived,true);assert.deepEqual(f.state.projects[1],before);
  await verifyStudioModelMediaAsset(target,accepted.project,{result:summary},accepted.asset.id,accepted.reused);
  assert.equal(readArchivedStudioSceneImage(accepted.project,'Ein Nachtzug im Regen'),imageResult.imageDataUrl);
  assert.equal(f.state.automationRuns[0].steps[0].artifact,undefined);
});


test('a single image transfer cannot release the only production evidence into an unproven legacy duplicate', async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const target={...project,id:'target',assets:[{...project.assets[0],id:'legacy',modelId:FLUX,url:imageResult.imageDataUrl}]};
  f.mutate(state=>state.projects.push(target));
  const before=f.state, body=releaseBody(run,target,'jpg');
  assert.equal(readArchivedStudioSceneImage(target,'Ein Nachtzug im Regen'),undefined);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'jpg',transferDeps(f))).status,409);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,archiveAndRelease:undefined},'jpg',transferDeps(f))).status,409);
  assert.deepEqual(f.state,before);
  assert.ok(verifiedModelArtifact(f.state.automationRuns[0],project));
});

test('single image lost-ack replay refuses missing destination production evidence',async()=>{
  const f=fixture();const run=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const target={...project,id:'target',assets:[]};f.mutate(state=>state.projects.push(target));
  const body=releaseBody(run,target,'jpg'),deps=transferDeps(f);
  const accepted=await commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps);
  assert.ok(!('error' in accepted));
  f.mutate(state=>{delete state.projects[1].assets[0].studioDelivery;});
  const before=f.state;
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps)).status,409);
  assert.deepEqual(f.state,before);
});

test('archived FLUX original joins the existing Director image path only with its full exact prompt and intact bytes', async () => {
  const f = fixture();
  const target = {...project, id:'target', assets:[]};
  const run = resultRun(await executePersistentStudioModel(imageRequest, imageDeps(f)));
  const result = await adoptStudioDeliveryImage({...f.state, projects:[project,target]}, 'owner', run.id, releaseBody(run,target,'jpg'), 'archived-image', now);
  assert.ok(!('error' in result));
  const prompt = 'Ein Nachtzug im Regen';
  assert.equal(result.asset.sourceText,prompt);
  assert.equal(readArchivedStudioSceneImage(result.project,prompt),imageResult.imageDataUrl);
  assert.equal(readArchivedStudioSceneImage(result.project,'Ein Nachtzug'),undefined);
  const scene = {id:'scene',durationSec:8,narrationText:'',imagePrompt:prompt};
  assert.equal(assignMatchingProjectMedia([scene],result.project.assets).imagesAssigned,1);
  assert.equal(assignMatchingProjectMedia([{...scene,imageUrl:'explicit'}],result.project.assets).imagesAssigned,0);
  const altered = {...result.asset,studioDelivery:{...result.asset.studioDelivery!,sha256:'0'.repeat(64)}};
  assert.throws(()=>readArchivedStudioSceneImage({...result.project,assets:[altered]},prompt),/Quellnachweis/);
  assert.throws(()=>readArchivedStudioSceneImage({...result.project,assets:[result.asset,{...result.asset,id:'alias',sourceText:'Falscher Prompt'}]},prompt),/Quellnachweis/);
});


async function batchFixture() {
  const f=fixture();
  const target:StudioProject={...project,directorVoice:'gemini',characterIds:['mara'],scenes:[{id:'scene',index:0,title:'Abschied',location:'',timeOfDay:'',durationSec:8,cameraMovement:'Statisch',characterIds:['mara'],narrationText:'',dialogueText:'Ich bin hier.',speechTurns:[{speakerId:'mara',text:'Ich bin hier.',geminiVoice:'Charon'}],subtitleText:'',soundCue:'',imagePrompt:'Ein Nachtzug im Regen',videoPrompt:'',status:'Entwurf'}]};
  f.mutate(state=>{state.projects=[structuredClone(target)];});
  const image=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const speech=resultRun(await executePersistentStudioModel(speechRequest,speechDeps(f)));
  const results=listVerifiedStudioDeliveries(f.state,'owner');
  const selections=results.map(result=>({result,...(result.runId===speech.id&&{roleTarget:{sceneId:'scene',turnIndex:0}})}));
  const body=prepareStudioMediaBatch(target,selections)!;
  assert.ok(body);assert.equal(body.items.length,2);
  return {f,target,image,speech,body,selections};
}

test('same-project image and role WAV are adopted in one CAS and reused in the real Director paths',async()=>{
  const {f,target,image,speech,body,selections}=await batchFixture();
  let writes=0; const deps={...transferDeps(f),save:async(state:State)=>{writes++;await f.deps.save(state);}};
  const first=await commitStudioDeliveryBatch('owner',body,deps);
  assert.ok(!('error' in first)); assert.equal(first.status,201);assert.equal(writes,1);
  assert.equal(first.items.length,2);assert.equal(first.project.assets.length,target.assets.length+2);
  assert.equal(Date.parse(first.project.updatedAt),Date.parse(target.updatedAt)+1);
  assert.equal(first.project.version,target.version);assert.deepEqual(first.project.scenes,target.scenes);assert.deepEqual(first.project.snapshots,target.snapshots);
  assert.equal(readArchivedStudioSceneImage(first.project,'Ein Nachtzug im Regen'),imageResult.imageDataUrl);
  assert.equal(assignMatchingProjectMedia([{id:'scene',durationSec:8,narrationText:'',imagePrompt:'Ein Nachtzug im Regen'}],first.project.assets).imagesAssigned,1);
  const input={projectId:'p',speakerId:'mara',text:'Ich bin hier.',spoken:'Ich bin hier.',voice:'Charon',direction:'actor-sad'} as const;
  assert.equal(await archiveGeminiRoleTake(input,{current:()=>first.project,refresh:async()=>first.project,ready:async()=>assert.fail('provider readiness'),synthesize:async()=>assert.fail('synthesis'),validate:async url=>url===wav,save:async()=>assert.fail('duplicate archive'),accept:()=>{}},false),wav);
  assert.ok(f.state.automationRuns.every(run=>readModelMediaArchive(run)&&run.steps[0].artifact===undefined));
  assert.deepEqual(await verifyStudioMediaBatchAck(target,selections,first),first.project);
  const replay=await commitStudioDeliveryBatch('owner',{...body,items:[...body.items].reverse()},deps);
  assert.ok(!('error' in replay));assert.equal(replay.status,200);assert.equal(writes,1);assert.ok(replay.items.every(item=>item.reused));
  assert.deepEqual(replay.items.map(item=>item.assetId),first.items.map(item=>item.assetId));
  // Single receipt cannot be replayed as a standalone transfer.
  const item=body.items.find(item=>item.runId===image.id)!;
  assert.equal((await commitStudioDeliveryMedia('owner',image.id,{...releaseBody(image,target,'jpg'),sha256:item.sha256},'jpg',deps)).status,409);
  assert.equal((await commitStudioDeliveryBatch('owner',{...body,items:body.items.map(item=>item.runId===speech.id?{...item,roleTarget:undefined}:item)},deps)).status,409);
  assert.equal(writes,1);
});

test('batch fails atomically on invalid final item, foreign source, stale target, duplicate IDs and role conflicts',async()=>{
  const {f,target,image,body}=await batchFixture();const before=f.state;let saves=0;
  const deps={...transferDeps(f),save:async(state:State)=>{saves++;await f.deps.save(state);}};
  for(const [request,status] of [
    [{...body,confirmed:false},400],
    [{...body,items:[body.items[0],body.items[0]]},400],
    [{...body,items:body.items.map(item=>({...item,roleTarget:{sceneId:'scene',turnIndex:0}}))},400],
    [{...body,items:[body.items[0],{...body.items[1],sha256:'f'.repeat(64)}]},409],
    [{...body,items:[body.items[0],{...body.items[1],runId:'missing'}]},404],
    [{...body,projectVersion:target.version+1},409],
    [{...body,projectId:'missing'},404],
  ] as const) assert.equal((await commitStudioDeliveryBatch('owner',request,deps)).status,status);
  assert.equal((await commitStudioDeliveryBatch('foreign',body,deps)).status,404);
  assert.equal(saves,0);assert.deepEqual(f.state,before);
  f.mutate(state=>{state.automationRuns.find(run=>run.id===image.id)!.execution!.ownerId='foreign';});
  assert.equal((await commitStudioDeliveryBatch('owner',body,deps)).status,404);assert.equal(saves,0);
});

test('concurrent identical batch and lost response are idempotent, CAS failure leaves every original intact',async()=>{
  const {f,body}=await batchFixture();const before=f.state;
  let failed=0; const failure={...transferDeps(f),save:async()=>{failed++;throw new Conflict();}};
  assert.equal((await commitStudioDeliveryBatch('owner',body,failure)).status,409);assert.equal(failed,4);assert.deepEqual(f.state,before);
  const deps=transferDeps(f);
  const pair=await Promise.all([commitStudioDeliveryBatch('owner',body,deps),commitStudioDeliveryBatch('owner',body,deps)]);
  assert.ok(pair.every(result=>!('error' in result)&&result.archived));
  assert.ok(!('error' in pair[0]));
  const expected=pair[0].items.map(item=>item.assetId);
  assert.deepEqual(pair.map(result=>'error' in result?[]:result.items.map(item=>item.assetId)),[expected,expected]);
  assert.equal(f.state.projects[0].assets.length,before.projects[0].assets.length+2);
  const result=pair[0];assert.ok(!('error' in result));
  f.mutate(state=>{state.projects[0].assets=state.projects[0].assets.filter(asset=>asset.id!==result.items[0].assetId);});
  assert.equal((await commitStudioDeliveryBatch('owner',body,deps)).status,409);
});

test('media adoption never invalidates another current active production in the destination',async()=>{
  const {f,body,target,image}=await batchFixture();
  const pending=resultRun(await executePersistentStudioModel(request,{...f.deps,invoke:async()=>{throw new Error('unknown provider outcome');}}));
  assert.equal(pending.status,'läuft');const before=f.state;
  assert.equal((await commitStudioDeliveryBatch('owner',body,transferDeps(f))).status,409);
  assert.equal((await commitStudioDeliveryMedia('owner',image.id,releaseBody(image,target,'jpg'),'jpg',transferDeps(f))).status,409);
  assert.deepEqual(f.state,before);
});

test('byte-identical images with different prompts never discard one result under the other prompt',async()=>{
  const f=fixture();const first=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const second=resultRun(await executePersistentStudioModel({...imageRequest,query:encodeStudioModelCommand('image','Anderes Motiv')!},imageDeps(f)));
  const body=prepareStudioMediaBatch(project,listVerifiedStudioDeliveries(f.state,'owner').map(result=>({result})))!;
  const before=f.state;
  assert.equal((await commitStudioDeliveryBatch('owner',body,transferDeps(f))).status,409);
  assert.deepEqual(f.state,before);
  const target={...project,id:'target',assets:[{...project.assets[0],id:'existing',modelId:FLUX,url:imageResult.imageDataUrl,sourceText:'Anderer Prompt'}]};
  f.mutate(state=>state.projects.push(target));
  assert.equal((await commitStudioDeliveryMedia('owner',first.id,releaseBody(first,target,'jpg'),'jpg',transferDeps(f))).status,409);
  assert.ok(verifiedModelArtifact(f.state.automationRuns.find(run=>run.id===second.id)!,project));
});

test('batch consent builder and client reject partial, corrupt, unowned and misassigned result acknowledgements',async()=>{
  const {f,target,body,selections}=await batchFixture();
  assert.equal(prepareStudioMediaBatch(target,[selections[0],selections[0]]),undefined);
  assert.equal(prepareStudioMediaBatch({...target,ownerId:undefined},selections),undefined);
  assert.equal(prepareStudioMediaBatch(target,selections.map(selection=>({...selection,roleTarget:{sceneId:'scene',turnIndex:0}}))),undefined);
  const result=await commitStudioDeliveryBatch('owner',body,transferDeps(f));assert.ok(!('error' in result));
  for(const invalid of [{...result,archived:false},{...result,items:result.items.slice(1)},{...result,project:{...result.project,ownerId:'foreign'}},{...result,items:result.items.map(item=>({...item,sha256:'0'.repeat(64)}))},
    {...result,project:{...result.project,assets:result.project.assets.map(asset=>asset.id===result.items[0].assetId?{...asset,url:asset.url.slice(0,-4)+'AAAA'}:asset)}},
    {...result,items:result.items.map(item=>({...item,roleTarget:{sceneId:'wrong',turnIndex:0}}))},
    {...result,project:{...result.project,assets:result.project.assets.map(asset=>asset.type==='audio'?{...asset,voiceLabel:'wrong-role'}:asset)}},
    {...result,project:{...result.project,assets:result.project.assets.map(asset=>asset.type==='image'&&asset.modelId===FLUX?{...asset,studioDelivery:undefined}:asset)}},
    {...result,project:{...result.project,scenes:[]}}]) await assert.rejects(verifyStudioMediaBatchAck(target,selections,invalid));
  const controller=new AbortController();controller.abort();await assert.rejects(verifyStudioMediaBatchAck(target,selections,result,controller.signal));
});


test('current unselected model media are protected from revision changes; the full batch can release all',async()=>{
  const {f,body,target,image}=await batchFixture();
  const extra=resultRun(await executePersistentStudioModel({...speechRequest,query:encodeStudioModelCommand('speech','Zusätzlicher Satz',undefined,{voice:'Kore',direction:'actor-quiet'})!},speechDeps(f)));
  const before=f.state;
  assert.equal((await commitStudioDeliveryBatch('owner',body,transferDeps(f))).status,409);
  assert.equal((await commitStudioDeliveryMedia('owner',image.id,releaseBody(image,target,'jpg'),'jpg',transferDeps(f))).status,409);
  assert.deepEqual(f.state,before);
  // Preserve the extra take in a different project first; no source revision changes.
  const destination={...target,id:'other',assets:[]};f.mutate(state=>state.projects.push(destination));
  const single=await commitStudioDeliveryMedia('owner',extra.id,releaseBody(extra,destination,'wav'),'wav',transferDeps(f));
  assert.ok(!('error' in single));assert.equal(single.archived,true);
  assert.equal(f.state.projects[0].updatedAt,target.updatedAt);
  const batch=await commitStudioDeliveryBatch('owner',body,transferDeps(f));assert.ok(!('error' in batch));
  assert.ok(f.state.automationRuns.every(run=>readModelMediaArchive(run)));
});

test('combined project asset limit rolls back every staged media and receipt',async()=>{
  const {f,body}=await batchFixture();
  f.mutate(state=>{state.projects[0].assets=Array.from({length:199},(_,i)=>({...project.assets[0],id:`old-${i}`}));});
  const before=f.state;
  assert.equal((await commitStudioDeliveryBatch('owner',body,transferDeps(f))).status,409);
  assert.deepEqual(f.state,before);
});

test('historical explicit chat and coding results are listed only by opt-in and retain their original revision and bytes',async()=>{
  const f=fixture();
  const chat=resultRun(await executePersistentStudioModel(request,f.deps));
  const code=resultRun(await executePersistentStudioModel({...request,query:encodeStudioModelCommand('coding','Schreibe eine Funktion')},f.deps));
  const old=structuredClone(f.state.projects[0]);
  f.mutate(s=>{s.projects[0].updatedAt='2026-12-12T14:00:00Z';s.projects[0].screenplay='OTHER';});
  const current=f.state.projects[0];
  assert.deepEqual(listVerifiedStudioDeliveries(f.state,'owner'),[]);
  const list=readStudioDeliveryList(listVerifiedStudioDeliveries(f.state,'owner',true));
  assert.equal(list.length,2);
  for(const run of [chat,code]){
    const summary=list.find(s=>s.runId===run.id)!;
    assert.equal(summary.historical,true);assert.equal(summary.projectUpdatedAt,old.updatedAt);
    const delivery=verifiedStudioDelivery(run,current,'owner',undefined,true)!;
    const [file]=await materializeStudioDelivery(summary,delivery);
    assert.match(file.name,/historisch/u);assert.equal(file.origin.projectUpdatedAt,old.updatedAt);
    assert.equal(readStudioModelResult(await file.blob.text())?.answer,'BEREIT');
    await assert.rejects(materializeStudioDelivery(summary,{...delivery,historical:undefined}));
    const altered=structuredClone(run);altered.steps[0].artifact!.text+='!';
    assert.equal(verifiedStudioDelivery(altered,current,'owner',undefined,true),undefined);
    assert.equal(verifiedStudioDelivery(run,{...current,ownerId:'foreign'},'owner',undefined,true),undefined);
    assert.equal(verifiedStudioDelivery(run,{...current,version:2},'owner',undefined,true),undefined);
    assert.equal(verifiedStudioDelivery(run,old,'owner',undefined,true),undefined);
  }
  assert.ok(readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner')).every(t=>!t.current&&t.historicalModel&&t.completedSteps===2&&t.status==='abgeschlossen'));
  assert.equal(listVerifiedStudioDeliveries(f.state,'foreign',true).length,0);
  assert.equal(f.calls,2);
  f.mutate(s=>s.automationRuns.push(structuredClone(chat)));
  assert.ok(!listVerifiedStudioDeliveries(f.state,'owner',true).some(s=>s.runId===chat.id));
  f.mutate(s=>s.projects.push({...s.projects[0],ownerId:'foreign'}));
  assert.deepEqual(listVerifiedStudioDeliveries(f.state,'owner',true),[]);
  f.mutate(s=>{s.projects=[];});
  assert.deepEqual(listVerifiedStudioDeliveries(f.state,'owner',true),[]);
});

test('historical vision requires the exact still-owned original image; changed or removed source remains blocked',async()=>{
  const f=fixture(),query=encodeStudioModelCommand('vision','Was ist sichtbar?','img')!;
  const run=resultRun(await executePersistentStudioModel({...request,query},{...f.deps,select:async()=>VISION,invoke:async()=>({modelId:VISION,text:'Bild'})}));
  const current={...project,version:4};
  assert.ok(verifiedStudioDelivery(run,current,'owner',undefined,true));
  assert.equal(verifiedStudioDelivery(run,{...current,assets:[]},'owner',undefined,true),undefined);
  const bytes=Buffer.from(png.split(',')[1],'base64');bytes[45]^=1;
  assert.equal(verifiedStudioDelivery(run,{...current,assets:[{...project.assets[0],url:'data:image/png;base64,'+bytes.toString('base64')}]},'owner',undefined,true),undefined);
  const g=fixture();
  const lost=resultRun(await executePersistentStudioModel({...request,query},{...g.deps,select:async()=>VISION,invoke:async()=>{g.mutate(s=>{s.projects[0].version++;s.projects[0].assets=[];});return {modelId:VISION,text:'Bild'};}}));
  assert.equal(lost.status,'fehler');assert.equal(lost.steps[0].artifact,undefined);
  assert.deepEqual(listVerifiedStudioDeliveries(g.state,'owner',true),[]);
});

test('historical JPEG release is explicit, frees the original slot, preserves source revision and supports exact lost ACK',async()=>{
  const f=fixture(); const run=resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const current={...project,version:4,updatedAt:'2026-12-12T14:00:00Z'};
  f.mutate(s=>{s.projects=[structuredClone(current)];});
  const body=releaseBody(run,current,'jpg'),deps=transferDeps(f);
  const before=f.state;
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps)).status,409);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,historicalSource:true,archiveAndRelease:undefined},'jpg',deps)).status,400);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,historicalSource:true,sha256:'f'.repeat(64)},'jpg',deps)).status,409);
  assert.deepEqual(f.state,before);
  const summary=listVerifiedStudioDeliveries(f.state,'owner',true)[0];
  const recovered=await commitStudioDeliveryMedia('owner',run.id,{...body,historicalSource:true},'jpg',deps);
  assert.ok(!('error' in recovered));assert.ok(recovered.archived);
  assert.equal(recovered.asset.studioDelivery?.projectVersion,project.version);
  assert.equal(recovered.asset.studioDelivery?.projectUpdatedAt,project.updatedAt);
  assert.equal(readArchivedStudioSceneImage(recovered.project,'Ein Nachtzug im Regen'),imageResult.imageDataUrl);
  await verifyStudioModelMediaAsset(current,recovered.project,{result:summary},recovered.asset.id,recovered.reused);
  await assert.rejects(verifyStudioModelMediaAsset(current,{...recovered.project,assets:recovered.project.assets.map(a=>a.id===recovered.asset.id?{...a,studioDelivery:{...a.studioDelivery!,projectVersion:4}}:a)},{result:summary},recovered.asset.id,false));
  assert.equal(readModelMediaArchive(f.state.automationRuns[0])?.sha256,body.sha256);
  assert.equal(f.state.automationRuns[0].steps[0].artifact,undefined);
  assert.equal(listVerifiedStudioDeliveries(f.state,'owner',true).length,0);
  const replay=await commitStudioDeliveryMedia('owner',run.id,{...body,historicalSource:true},'jpg',deps);
  assert.ok(!('error' in replay));assert.equal(replay.asset.id,recovered.asset.id);assert.equal(replay.reused,true);
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,body,'jpg',deps)).status,409);
  f.mutate(s=>{s.projects[0].assets.find(a=>a.id===recovered.asset.id)!.studioDelivery=undefined;});
  assert.equal((await commitStudioDeliveryMedia('owner',run.id,{...body,historicalSource:true},'jpg',deps)).status,409);
});

test('historical FLUX and current Gemini WAV can be archived together with exact role and original provenance',async()=>{
  const {f,target,image}=await batchFixture();
  // Retain the previous image, but generate the speech job at the new revision.
  const current={...target,version:target.version+1,updatedAt:'2026-12-12T14:00:00Z'};
  f.mutate(s=>{s.projects=[structuredClone(current)];s.automationRuns=s.automationRuns.filter(r=>r.id===image.id);});
  const speech=resultRun(await executePersistentStudioModel({...speechRequest,projectVersion:current.version,projectUpdatedAt:current.updatedAt},speechDeps(f)));
  const selections=listVerifiedStudioDeliveries(f.state,'owner',true).map(result=>({result,...(result.runId===speech.id&&{roleTarget:{sceneId:'scene',turnIndex:0}})}));
  const body=prepareStudioMediaBatch(current,selections)!;
  assert.equal(body.items.find(i=>i.runId===image.id)?.historicalSource,true);
  assert.equal(body.items.find(i=>i.runId===speech.id)?.historicalSource,undefined);
  const deps=transferDeps(f),before=f.state;
  const noHistory={...body,items:body.items.map(i=>({...i,historicalSource:undefined}))};
  assert.equal((await commitStudioDeliveryBatch('owner',noHistory,deps)).status,409);assert.deepEqual(f.state,before);
  assert.equal((await commitStudioDeliveryBatch('owner',{...body,items:body.items.map(i=>({...i,historicalSource:true}))},deps)).status,409);assert.deepEqual(f.state,before);
  const result=await commitStudioDeliveryBatch('owner',body,deps);
  assert.ok(!('error' in result));assert.equal(result.items.length,2);
  assert.deepEqual(await verifyStudioMediaBatchAck(current,selections,result),result.project);
  assert.equal(result.project.assets.find(a=>a.modelId===FLUX)?.studioDelivery?.projectVersion,target.version);
  assert.equal(result.project.assets.find(a=>a.modelId===speechModel)?.studioDelivery?.projectVersion,current.version);
  assert.equal(readArchivedStudioSceneImage(result.project,'Ein Nachtzug im Regen'),imageResult.imageDataUrl);
  const role={projectId:'p',speakerId:'mara',text:'Ich bin hier.',spoken:'Ich bin hier.',voice:'Charon',direction:'actor-sad'} as const;
  assert.equal(await archiveGeminiRoleTake(role,{current:()=>result.project,refresh:async()=>result.project,ready:async()=>assert.fail('provider readiness'),synthesize:async()=>assert.fail('synthesis'),validate:async url=>url===wav,save:async()=>assert.fail('duplicate archive'),accept:()=>{}},false),wav);
  assert.ok(f.state.automationRuns.every(r=>readModelMediaArchive(r)&&r.steps[0].artifact===undefined));
  await assert.rejects(verifyStudioMediaBatchAck(current,selections,{...result,items:result.items.map(i=>({...i,historicalSource:undefined}))}));
  assert.equal((await commitStudioDeliveryBatch('owner',body,deps)).status,200);
  assert.equal((await commitStudioDeliveryBatch('owner',noHistory,deps)).status,409);
});

test('historical outstanding model claims reconcile only exact explicit journal evidence, never dispatch or fabricate media',async()=>{
  const f=fixture();let calls=0,lookups=0;
  const run=resultRun(await executePersistentStudioModel(imageRequest,{...imageDeps(f),invoke:async()=>{calls++;throw new Error('unknown');}}));
  f.mutate(s=>{s.projects[0].version++;});
  const task=readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner'))[0];
  assert.equal(task.current,false);assert.equal(task.historicalModel,true);assert.equal(task.canResume,false);
  const deps={...f.deps,lookup:async(input:NonNullable<ReturnType<typeof modelJobInput>>,model:string,owner:string,id:string)=>{lookups++;assert.equal(input.planDigest,run.execution!.modelPlanDigest);assert.equal(model,FLUX);assert.equal(owner,'owner');assert.equal(id,run.id);return 'SUCCEEDED' as const;}};
  assert.equal((await reconcilePersistentStudioModel('owner',run.id,deps)).status,409);assert.equal(lookups,0);
  assert.equal((await reconcilePersistentStudioModel('owner',run.id,deps,true)).status,202);assert.equal(lookups,1);
  assert.equal(f.state.automationRuns[0].status,'läuft');assert.deepEqual(listVerifiedStudioDeliveries(f.state,'owner',true),[]);
  const failed=await reconcilePersistentStudioModel('owner',run.id,{...deps,lookup:async(...args)=>{await deps.lookup(...args);return 'FAILED';}},true);
  assert.equal(failed.status,200);assert.equal(f.state.automationRuns[0].status,'fehler');assert.equal(lookups,2);assert.equal(calls,1);
  assert.equal((await reconcilePersistentStudioModel('owner',run.id,deps,true)).status,404);
});

test('historical Gemini role recovery still requires the exact current role and rejects a conflicting take',async()=>{
  const {f,target,speech}=await batchFixture();
  const current={...target,version:target.version+1,updatedAt:'2026-12-12T14:00:00Z'};
  f.mutate(s=>{s.projects=[structuredClone(current)];s.projects[0].scenes[0].speechTurns![0].text='Ein anderer Satz.';});
  const body={...releaseBody(speech,current,'wav'),historicalSource:true,roleTarget:{sceneId:'scene',turnIndex:0}};
  const deps=transferDeps(f),before=f.state;
  assert.equal((await commitStudioDeliveryMedia('owner',speech.id,body,'wav',deps)).status,409);
  assert.deepEqual(f.state,before);
  f.mutate(s=>{s.projects=[structuredClone(current)];});
  const summary=listVerifiedStudioDeliveries(f.state,'owner',true).find(s=>s.runId===speech.id)!;
  const result=await commitStudioDeliveryMedia('owner',speech.id,body,'wav',deps);
  assert.ok(!('error' in result));assert.ok(result.archived);
  assert.equal(result.asset.studioDelivery?.projectVersion,target.version);
  await verifyStudioModelMediaAsset(current,result.project,{result:summary,roleTarget:body.roleTarget},result.asset.id,result.reused);
  const role={projectId:'p',speakerId:'mara',text:'Ich bin hier.',spoken:'Ich bin hier.',voice:'Charon',direction:'actor-sad'} as const;
  assert.equal(await archiveGeminiRoleTake(role,{current:()=>result.project,refresh:async()=>result.project,ready:async()=>assert.fail('provider readiness'),synthesize:async()=>assert.fail('synthesis'),validate:async url=>url===wav,save:async()=>assert.fail('duplicate archive'),accept:()=>{}},false),wav);
  assert.equal((await commitStudioDeliveryMedia('owner',speech.id,body,'wav',deps)).status,200);
  f.mutate(s=>{s.projects[0].assets.find(a=>a.id===result.asset.id)!.studioDelivery=undefined;});
  assert.equal((await commitStudioDeliveryMedia('owner',speech.id,body,'wav',deps)).status,409);
});


test('a redacted receipt cannot confirm another prompt on the same project revision', async () => {
  const first = preparePersistentStudioOrder(project,'chat','Erste Frage')!.request;
  const second = preparePersistentStudioOrder(project,'chat','Zweite Frage')!.request;
  const firstId = await expectedPersistentStudioModelRunId(project,first);
  const secondId = await expectedPersistentStudioModelRunId(project,second);
  assert.notEqual(firstId,secondId);
  const stored = makeModelClaim(project,modelJobInput(project,first.query)!,first.query!,TEXT,now)!;
  const receipt = {run:presentModelJob(stored,project)};
  assert.equal(receipt.run.execution!.query,undefined);
  assert.equal(readPersistentStudioOrderAck(receipt,first,'owner',firstId)?.runId,firstId);
  assert.equal(readPersistentStudioOrderAck(receipt,second,'owner',secondId),undefined);
  await assert.rejects(expectedPersistentStudioModelRunId({...project,version:4},first));
});

test('unarchived image and speech bytes survive ordinary history rotation and keep their storage limits', async () => {
  const f = fixture();
  const target = { ...project, id: 'target', assets: [] };
  f.mutate(state => state.projects.push(target));
  let images = 0, voices = 0;
  const image = { ...imageDeps(f), invoke: async () => { images++; return imageResult; } };
  const voice = { ...speechDeps(f), invoke: async () => { voices++; return speechResult; } };
  const imageRequests = Array.from({ length: 5 }, (_, i) => ({ ...imageRequest, query: encodeStudioModelCommand('image', `Retention Bild ${i}`)! }));
  const voiceRequests = Array.from({ length: 5 }, (_, i) => ({ ...speechRequest, query: encodeStudioModelCommand('speech', `Retention Sprache ${i}`, undefined, { voice: 'Charon', direction: 'actor-sad' })! }));
  const originals: AutomationRun[] = [];
  for (let i = 0; i < 4; i++) {
    originals.push(resultRun(await executePersistentStudioModel(imageRequests[i], image)));
    originals.push(resultRun(await executePersistentStudioModel(voiceRequests[i], voice)));
  }
  for (let i = 0; i < 30; i++) {
    assert.equal((await executePersistentStudioModel({ ...request, query: encodeStudioModelCommand('chat', `Retention Text ${i}`)! }, f.deps)).status, 200);
  }
  const retained = f.state;
  assert.equal(retained.automationRuns.length, 20);
  const summaries = readStudioDeliveryList(listVerifiedStudioDeliveries(retained, 'owner'));
  const tasks = readStudioWorkspaceTasks(listStudioWorkspaceTasks(retained, 'owner'));
  for (const original of originals) {
    const stored = retained.automationRuns.find(run => run.id === original.id);
    assert.deepEqual(stored, original, 'unarchived original bytes must survive unrelated history rotation');
    assert.ok(summaries.some(summary => summary.runId === original.id));
    assert.ok(tasks.some(task => task.runId === original.id && task.status === 'abgeschlossen'));
  }
  assert.deepEqual(listVerifiedStudioDeliveries(retained, 'foreign'), []);
  assert.equal((await executePersistentStudioModel(imageRequests[4], image)).status, 429);
  assert.equal((await executePersistentStudioModel(voiceRequests[4], voice)).status, 429);
  assert.equal(resultRun(await executePersistentStudioModel(imageRequests[0], image)).id, originals[0].id);
  assert.equal(resultRun(await executePersistentStudioModel(voiceRequests[0], voice)).id, originals[1].id);
  assert.equal(images, 4); assert.equal(voices, 4);
  // Only an explicit verified archive-and-release may free a binary slot.
  const archived = await commitStudioDeliveryMedia('owner', originals[0].id, releaseBody(originals[0], target, 'jpg'), 'jpg', transferDeps(f));
  assert.ok(!('error' in archived)); assert.equal(archived.archived, true);
  assert.equal((await executePersistentStudioModel(imageRequests[4], image)).status, 200);
  assert.equal(images, 5); assert.equal(voices, 4);
  assert.equal((await executePersistentStudioModel(voiceRequests[4], voice)).status, 429);
});

test('full protected history keeps open claims, verified historical media and the newly appended ordinary run', async () => {
  const f = fixture();
  const old = resultRun(await executePersistentStudioModel(imageRequest, imageDeps(f)));
  const voice = resultRun(await executePersistentStudioModel(speechRequest, speechDeps(f)));
  const media: AutomationRun[] = [old, voice];
  for (let i = 0; i < 3; i++) {
    media.push(resultRun(await executePersistentStudioModel({ ...imageRequest, query: encodeStudioModelCommand('image', `Bild ${i}`)! }, imageDeps(f))));
    media.push(resultRun(await executePersistentStudioModel({ ...speechRequest, query: encodeStudioModelCommand('speech', `Stimme ${i}`, undefined, { voice: 'Charon', direction: 'actor-sad' })! }, speechDeps(f))));
  }
  const claims: AutomationRun[] = [], pending: AutomationRun[] = [];
  for (let i = 0; i < 8; i++) {
    const owner = `other-${Math.floor(i / 2)}`;
    const p = { ...project, id: `other-project-${i}`, ownerId: owner };
    claims.push(makeModelClaim(p, modelJobInput(p, request.query)!, request.query, TEXT, now)!);
    pending.push(prepareProjectReview([], p, owner, `review-${i}`, now)!);
  }
  const recent = { id: 'newest', goal: 'newest', status: 'abgeschlossen', steps: [], createdAt: now } as const;
  const retained = appendAutomationRun([...claims, ...pending, ...media], { ...recent, steps: [] });
  assert.equal(retained.length, 25);
  assert.equal(retained[0].id, 'newest');
  for (const original of [...claims, ...pending, ...media]) assert.ok(retained.includes(original));
  const changed = { ...project, version: project.version + 1, updatedAt: '2026-12-12T13:00:00Z' };
  const state = { ...f.state, automationRuns: retained, projects: [changed] };
  assert.deepEqual(listVerifiedStudioDeliveries(state, 'owner'), []);
  assert.equal(readStudioDeliveryList(listVerifiedStudioDeliveries(state, 'owner', true)).filter(item => item.historical).length, 8);
  assert.equal(readStudioWorkspaceTasks(listStudioWorkspaceTasks(state, 'owner')).filter(item => item.historicalModel).length, 8);
});


test('explicit source deletion releases only its own terminal binary results, not open claims or surviving media', async () => {
  const f = fixture();
  const ownImage = resultRun(await executePersistentStudioModel(imageRequest, imageDeps(f)));
  const ownVoice = resultRun(await executePersistentStudioModel(speechRequest, speechDeps(f)));
  const ownText = resultRun(await executePersistentStudioModel(request, f.deps));
  const target = { ...project, id: 'target', assets: [] };
  f.mutate(state => state.projects.push(target));
  const foreign = { ...project, id: 'foreign-project', ownerId: 'foreign' };
  f.mutate(state => state.projects.push(foreign));
  const foreignImage = resultRun(await executePersistentStudioModel({ ...imageRequest, projectId: foreign.id, ownerId: 'foreign' }, imageDeps(f)));
  const archived = await commitStudioDeliveryMedia('owner', ownImage.id, releaseBody(ownImage, target, 'jpg'), 'jpg', transferDeps(f));
  assert.ok(!('error' in archived));
  const receipt = f.state.automationRuns.find(run => run.id === ownImage.id)!;
  assert.ok(readModelMediaArchive(receipt));
  const otherImage = resultRun(await executePersistentStudioModel({ ...imageRequest, projectId: target.id, projectVersion: archived.project.version, projectUpdatedAt: archived.project.updatedAt }, imageDeps(f)));
  const open = resultRun(await executePersistentStudioModel({ ...request, query: encodeStudioModelCommand('chat', 'Pending deletion')! }, { ...f.deps, invoke: async () => { throw new Error('unknown provider outcome'); } }));
  const original = f.state.automationRuns;
  assert.deepEqual(removeDeletedProjectModelMedia(original, { id: project.id }), original);
  assert.deepEqual(removeDeletedProjectModelMedia(original, { id: 'missing', ownerId: 'owner' }), original);
  assert.deepEqual(removeDeletedProjectModelMedia(original, { id: project.id, ownerId: 'foreign' }), original);
  const retained = removeDeletedProjectModelMedia(original, project);
  assert.equal(retained.some(run => run.id === ownVoice.id), false);
  for (const run of [ownText, receipt, open, foreignImage, otherImage]) assert.deepEqual(retained.find(item => item.id === run.id), run);
  assert.deepEqual(f.state.automationRuns, original);
  f.mutate(state => { state.projects = state.projects.filter(p => p.id !== project.id); state.automationRuns = retained; });
  assert.ok(f.state.projects.find(p => p.id === target.id)?.assets.some(asset => asset.url === imageResult.imageDataUrl));
  assert.equal((await executePersistentStudioModel(speechRequest, speechDeps(f))).status, 404);
  assert.equal((await executePersistentStudioModel({ ...speechRequest, projectId: target.id, projectVersion: archived.project.version, projectUpdatedAt: archived.project.updatedAt }, speechDeps(f))).status, 200);
});

test('lost archive acknowledgement survives deletion of the original owned source, never writes or dispatches', async () => {
  const f = fixture();
  const run = resultRun(await executePersistentStudioModel(imageRequest, imageDeps(f)));
  const target = { ...project, id: 'target', assets: [] };
  f.mutate(state => state.projects.push(target));
  const body = releaseBody(run, target, 'jpg');
  const deps = transferDeps(f);
  const archived = await commitStudioDeliveryMedia('owner', run.id, body, 'jpg', deps);
  assert.ok(!('error' in archived));
  f.mutate(state => {
    state.automationRuns = removeDeletedProjectModelMedia(state.automationRuns, project);
    state.projects = state.projects.filter(p => p.id !== project.id);
  });
  const before = f.state;
  const readOnly = { ...deps, save: async () => assert.fail('receipt replay must not write') };
  const replay = await commitStudioDeliveryMedia('owner', run.id, body, 'jpg', readOnly);
  assert.ok(!('error' in replay));
  assert.equal(replay.status, 200);
  assert.equal(replay.reused, true);
  assert.equal(replay.asset.id, archived.asset.id);
  assert.deepEqual(f.state, before);
  assert.equal((await commitStudioDeliveryMedia('owner', run.id, {...body, sha256:'0'.repeat(64)}, 'jpg', readOnly)).status,409);
  assert.equal((await commitStudioDeliveryMedia('foreign', run.id, body, 'jpg', readOnly)).status,404);
  // A deleted source is not equivalent to a conflicting or foreign source.
  f.mutate(state => state.projects.push({...project, ownerId:'foreign'}));
  assert.equal((await commitStudioDeliveryMedia('owner', run.id, body, 'jpg', readOnly)).status,404);
  f.mutate(state => {state.projects=state.projects.filter(p=>p.id!==project.id);});
  f.mutate(state => {state.projects[0].assets[0].url='data:image/jpeg;base64,AAAA';});
  assert.equal((await commitStudioDeliveryMedia('owner', run.id, body, 'jpg', readOnly)).status,409);
});

test('exact batch receipt remains replayable after source deletion, but an unarchived orphan cannot be transferred', async () => {
  const f = fixture();
  const image = resultRun(await executePersistentStudioModel(imageRequest,imageDeps(f)));
  const speech = resultRun(await executePersistentStudioModel(speechRequest,speechDeps(f)));
  const unarchived = resultRun(await executePersistentStudioModel({...imageRequest, query:encodeStudioModelCommand('image','Other unarchived motif')!},imageDeps(f)));
  const target = {...project,id:'target',assets:[]};
  f.mutate(state => state.projects.push(target));
  const selections = listVerifiedStudioDeliveries(f.state,'owner').filter(summary=>summary.runId===image.id||summary.runId===speech.id).map(result=>({result}));
  const body=prepareStudioMediaBatch(target,selections)!;
  assert.ok(body);
  const deps=transferDeps(f);
  const first=await commitStudioDeliveryBatch('owner',body,deps);
  assert.ok(!('error' in first));
  f.mutate(state=>{state.projects=state.projects.filter(p=>p.id!==project.id);});
  const before=f.state;
  const readOnly={...deps,save:async()=>assert.fail('replay must be read only')};
  const replay=await commitStudioDeliveryBatch('owner',{...body,items:[...body.items].reverse()},readOnly);
  assert.ok(!('error' in replay));assert.equal(replay.status,200);
  assert.deepEqual(replay.items.map(item=>item.assetId),first.items.map(item=>item.assetId));
  assert.deepEqual(f.state,before);
  assert.equal((await commitStudioDeliveryMedia('owner',unarchived.id,releaseBody(unarchived,first.project,'jpg'),'jpg',readOnly)).status,404);
  assert.equal((await commitStudioDeliveryMedia('owner',image.id,releaseBody(image,target,'jpg'),'jpg',readOnly)).status,409);
  f.mutate(state=>{state.projects[0].assets=state.projects[0].assets.filter(asset=>asset.id!==first.items[0].assetId);});
  assert.equal((await commitStudioDeliveryBatch('owner',body,readOnly)).status,409);
});

test('persistent vision excludes contradictory catalog identities during selection and dispatch', async () => {
  const f = fixture();
  const vision = makeModel(VISION);
  const state = { ...f.state, models: [vision, { ...vision, testPassed: false }] };
  let calls = 0;
  const adapters = createStudioModelAdapters({ cloudReady: () => true,
    openStatus: async () => ({configured:false,reachable:false,modelReady:false,modelId:OPENCODE_FREE_MODEL_ID,availableModels:[],message:''}),
    cloudText: async () => { throw new Error('unexpected text'); },
    cloudVision: async () => { calls++; return { modelId:'@cf/moondream/moondream3.1-9B-A2B',answer:'unexpected' }; },
    openText: async () => { throw new Error('unexpected OpenCode'); } });
  const input = modelJobInput(project, encodeStudioModelCommand('vision','Bild?','img'))!;
  assert.equal(await adapters.select(state, input), undefined);
  await assert.rejects(adapters.invoke(state,input,VISION,'owner',`model-${input.planDigest}`), StudioModelDispatchBlocked);
  assert.equal(calls,0);
});

test('media batch acknowledgement cannot erase original assets, snapshots or unrelated project content', async () => {
  const {f,target,body,selections}=await batchFixture();
  const result=await commitStudioDeliveryBatch('owner',body,transferDeps(f));
  assert.ok(!('error' in result));
  assert.deepEqual(await verifyStudioMediaBatchAck(target,selections,result),result.project);
  const original=target.assets[0];
  const extra={...original,id:'unexpected'};
  for(const changed of [
    {...result.project,assets:result.project.assets.filter(asset=>asset.id!==original.id)},
    {...result.project,assets:result.project.assets.map(asset=>asset.id===original.id?{...asset,url:png+'AAAA'}:asset)},
    {...result.project,assets:[...result.project.assets,extra]},
    {...result.project,assets:[...result.project.assets,original]},
    {...result.project,story:'overwritten'},
    {...result.project,snapshots:[{id:'foreign',version:1,note:'',createdAt:now,sceneCount:0,totalDurationSec:0}]},
    {...result.project,updatedAt:target.updatedAt},
  ]) await assert.rejects(verifyStudioMediaBatchAck(target,selections,{...result,project:changed}));
  // An exact lost response is still a valid acknowledgement of the same additions.
  const replay=await commitStudioDeliveryBatch('owner',body,transferDeps(f));
  assert.ok(!('error' in replay));
  assert.deepEqual(await verifyStudioMediaBatchAck(target,selections,replay),result.project);
});

test('persistent duplicate submission refuses damaged receipts without a new dispatch or write', async () => {
  for(const mutate of [
    (run:AutomationRun)=>{run.execution!.query=encodeStudioModelCommand('chat','Andere Eingabe')!;},
    (run:AutomationRun)=>{run.execution!.projectId='other';},
    (run:AutomationRun)=>{run.steps[0].artifact!.text+='!';},
    (run:AutomationRun)=>{run.steps[1].checkpointDigest='0'.repeat(64);},
  ]) {
    const f=fixture();
    assert.equal((await executePersistentStudioModel(request,f.deps)).status,200);
    f.mutate(state=>mutate(state.automationRuns[0]));
    const before=f.state;
    assert.equal((await executePersistentStudioModel(request,{...f.deps,save:async()=>assert.fail('write')})).status,409);
    assert.equal(f.calls,1);
    assert.deepEqual(f.state,before);
  }
});
