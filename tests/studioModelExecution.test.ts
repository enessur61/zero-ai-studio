import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AutomationRun, BudgetGuardState, ModelDefinition, StudioProject } from '../src/types/zero.ts';
import { encodeStudioModelCommand, readStudioModelCommand, readStudioModelResult } from '../src/zero/studio/projectModelCommand.ts';
import { modelJobInput, makeModelClaim, presentModelJob, verifiedModelArtifact } from '../src/zero/kernel/projectModelJob.ts';
import { executePersistentStudioModel, StudioModelDispatchBlocked } from '../server/studioModelExecution.ts';
import { createStudioModelAdapters } from '../server/studioModelAdapters.ts';
import { appendAutomationRun, advanceProjectReview, listStudioWorkspaceTasks, listVerifiedStudioDeliveries, verifiedStudioDelivery, controlStudioWorkspaceTask, prepareProjectReview } from '../src/zero/kernel/projectReviewScheduler.ts';
import { materializeStudioDelivery, readStudioWorkspaceTasks } from '../src/zero/studio/localArtifactShelf.ts';
import { generateOpenCodeText, getOpenCodeStatus, OPENCODE_FREE_MODEL_ID } from '../server/opencodeBridge.ts';
import { getZeroPrincipalContext } from '../server/zeroPrincipalContext.ts';

const now = '2026-12-12T12:00:00Z';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const project: StudioProject = { id: 'p', ownerId: 'owner', title: 'Nachtzug', logline: '', genre: 'Thriller', version: 3, updatedAt: now, createdAt: now, targetDurationSec: 8, concept: 'PRIVATE CONCEPT', story: 'PRIVATE STORY', screenplay: 'PRIVATE SCREENPLAY', characterIds: [], scenes: [], assets: [{ id: 'img', type: 'image', title: 'Original', modelId: 'original', url: png, createdAt: now }], snapshots: [], status: 'Konzept' };
const TEXT = 'cloudflare-glm-4.7-flash', VISION = 'cloudflare-moondream-3.1-9b-a2b';
const request = { ownerId: 'owner', projectId: 'p', projectVersion: 3, projectUpdatedAt: now, confirmed: true, query: encodeStudioModelCommand('chat','Antworte BEREIT')! };
const budget: BudgetGuardState = { budgetLimitEur: 0, totalSpentEur: 0, paidProvidersDisabled: true, autoFallbackDisabled: true, autoUpgradeDisabled: true, freeQuotaUsage: {}, auditLog: [] };
function makeModel(id: string): ModelDefinition { return { id, name: id, family: 'fixture', category: id === VISION ? 'Multimodal & Vision' : 'Text & Reasoning', executionMode: 'FREE CLOUD', status: 'FUNKTIONIERT', license: 'fixture', commercialUse: 'fixture', sizeGB: 0, ramRequirementGB: 0, iosCompatible: true, iosNotes: '', provider: 'Cloudflare Workers AI', adapterId: 'cloudflare-workers-ai', hasRealAdapter: true, requiresPaidKey: false, requiresExternalGpu: false, costEur: 0, enabled: true, capabilities: ['Code'], lastTestedAt: now, lastTestLatencyMs: 1, lastTestMessage: 'fixture', testPassed: true, version: 'fixture', limitations: '' }; }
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
test('project revision changed during dispatch prevents result publication; pre-dispatch failure is terminal', async () => {
  const f=fixture();
  const result=resultRun(await executePersistentStudioModel(request,{...f.deps,invoke:async(_s,_i,modelId)=>{f.mutate(s=>{s.projects[0].version++;});return {modelId,text:'BEREIT'};}}));
  assert.equal(result.status,'fehler'); assert.ok(!result.steps[0].artifact); assert.equal(result.steps[0].failureCode,'stale-input');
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
  const adapters=createStudioModelAdapters({cloudReady:()=>true,openStatus:()=>getOpenCodeStatus(env,openFetch),
    cloudText:async p=>{checkCloud(); assert.equal(p.prompt,'Antworte BEREIT'); assert.ok(!JSON.stringify(p).includes('PRIVATE')); return {modelId:'@cf/zai-org/glm-4.7-flash',text:'BEREIT'};},
    cloudVision:async p=>{checkCloud(); assert.equal(p.imageDataUrl,png); assert.equal(p.question,'Bild?'); return {modelId:'@cf/moondream/moondream3.1-9B-A2B',answer:'Bild erkannt'};},
    openText:(p,m)=>generateOpenCodeText(p,m,env,openFetch)});
    const f=fixture(); const deps={...f.deps,select:adapters.select,invoke:(state:State,input:NonNullable<ReturnType<typeof modelJobInput>>,modelId:string,id:string)=>adapters.invoke(state,input,modelId,'owner',id)};
    const chat=resultRun(await executePersistentStudioModel<State>(request,deps)); assert.equal(chat.steps[0].modelId,TEXT); assert.equal(chat.status,'abgeschlossen');
    const coding=resultRun(await executePersistentStudioModel<State>({...request,query:encodeStudioModelCommand('coding','Schreibe TypeScript')},deps)); assert.equal(coding.steps[0].modelId,'opencode/'+OPENCODE_FREE_MODEL_ID); assert.equal(coding.status,'abgeschlossen');
    const vision=resultRun(await executePersistentStudioModel<State>({...request,query:encodeStudioModelCommand('vision','Bild?','img')},deps)); assert.equal(vision.steps[0].modelId,VISION); assert.equal(vision.status,'abgeschlossen');
    assert.equal(cloudCalls,2); assert.equal(openCalls,1);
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
