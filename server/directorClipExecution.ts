import { createHash, randomUUID } from 'node:crypto';
import type { AutomationRun, StudioProject } from '../src/types/zero.ts';
import { appendAutomationRun } from '../src/zero/kernel/projectReviewScheduler.ts';
import { modelJobClaimed } from '../src/zero/kernel/projectModelJob.ts';
import { directorClipOrigin, isDirectorClipEvent, isDirectorClipModelEndpoint, isDirectorClipSignature, readDirectorClipScope, type DirectorClipScope, type DurableDirectorClip } from '../lib/directorClipScope.ts';
import { productionArchiveId } from '../lib/productionSignature.ts';
import { directorSceneLipSyncIntents } from '../lib/directorModelRouter.ts';
import { assertDirectorSceneClipModel } from '../src/zero/compiler/lipSyncPlan.ts';
import { readZeroGpuJson } from '../lib/zeroGpuReadiness.ts';
import { readProviderMedia, discardProviderResponse } from '../src/zero/core/providerStream.ts';
import { readZeroGpuResult } from '../lib/zeroGpuResult.ts';
import { validZeroGpuResultPath } from '../src/zero/core/mediaContracts.ts';
import { ZeroGpuProxyError, type ZeroGpuProxyInput } from './zeroGpuQuota.ts';
import { isValidProjectVideoPayload, type ProjectVideoAsset } from './projectVideoStore.ts';

type State = { projects: StudioProject[]; automationRuns: AutomationRun[] };
type Ports<T extends State> = { load: () => Promise<T>; save: (state:T) => Promise<void>; isConflict: (error:unknown) => boolean; now: () => string };
type Archive = ProjectVideoAsset & {payload: Buffer};
const MAX_CLIP_BYTES = 20 * 1024 * 1024;
// Bound buffering independently of the global durable claim count.
let activeFileReads = 0;
type ProviderBytes = NonNullable<NonNullable<NonNullable<AutomationRun['execution']>['directorClip']>['providerBytes']>;
const validProof = (proof: unknown): proof is ProviderBytes => {
  const p = proof as Partial<ProviderBytes> | undefined;
  return Boolean(p && isDirectorClipSignature(p.sha256) && Number.isSafeInteger(p.sizeBytes) && p.sizeBytes! >= 1024 && p.sizeBytes! <= MAX_CLIP_BYTES && p.contentType === 'video/mp4');
};
const sameProof = (a: ProviderBytes, b: ProviderBytes) => a.sha256 === b.sha256 && a.sizeBytes === b.sizeBytes && a.contentType === b.contentType;
const providerLabel = (model:DurableDirectorClip['model']) => model==='ltx23'?'LTX 2.3 (Video)' as const:model==='ltx25audio'?'LTX 2.5 Audio (Lippenanimation)' as const:model==='ltx25'?'LTX 2.5 (Video)' as const:'SadTalker (Porträt)' as const;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export class DirectorClipConflict extends Error { constructor(readonly status: 400|404|409|429|503, message:string) { super(message); } }
function ownProject(state: State, owner: string, projectId: string) {
  const projects = state.projects.filter(p => p.id === projectId);
  return projects.length === 1 && projects[0].ownerId === owner ? projects[0] : undefined;
}
function currentProject(state: State, owner: string, scope: DirectorClipScope) {
  const project = ownProject(state, owner, scope.projectId);
  if (!project || project.scenes.filter(s=>s.id===scope.sceneId).length!==1) throw new DirectorClipConflict(404,'Projekt oder Szene nicht gefunden.');
  if (project.version !== scope.projectVersion || project.updatedAt !== scope.projectUpdatedAt) throw new DirectorClipConflict(409,'Projektstand geändert. Kein neuer Videoauftrag.');
  return project;
}
function assertScopedClipClaim(project: StudioProject, scope: DirectorClipScope, model: string) {
  const saved = project.directorInput;
  if (scope.surface || saved?.lipSyncScopeVersion === undefined) return;
  try {
    const intents = directorSceneLipSyncIntents(saved.idea, project.scenes.length, saved.lipSyncScopeVersion);
    const index = project.scenes.findIndex(scene => scene.id === scope.sceneId);
    if (index < 0) throw new Error('Szenenzuordnung fehlt.');
    assertDirectorSceneClipModel(project.scenes[index], intents[index], model);
  } catch (error) {
    throw new DirectorClipConflict(409, error instanceof Error ? error.message + ' Kein neuer Videoauftrag.' : 'Ungültige Szenenregie. Kein neuer Videoauftrag.');
  }
}
function activeClips(state:State, owner:string, projectId:string) {
  return state.automationRuns.filter(r=>modelJobClaimed(r) && r.execution?.ownerId===owner && r.execution.projectId===projectId && r.execution.directorClip!==undefined);
}
function checkedClip(run:AutomationRun): DurableDirectorClip {
  const e=run.execution, c=e?.directorClip;
  if (!e || !c || !/^[A-Za-z0-9_-]{1,128}$/u.test(c.sceneId) || !isDirectorClipSignature(c.signature) || !isDirectorClipSignature(c.requestDigest) ||
      !isDirectorClipModelEndpoint(c.model,c.endpoint,c.surface) || (c.eventId!==undefined && !isDirectorClipEvent(c.eventId)) ||
      (c.resultPath!==undefined && (!c.eventId||!validZeroGpuResultPath(c.resultPath))) ||
      (c.resultUrlDigest!==undefined && (!c.eventId||c.resultPath!==undefined||!isDirectorClipSignature(c.resultUrlDigest))) ||
      (c.providerBytes!==undefined && ((!c.resultPath&&!c.resultUrlDigest)||!validProof(c.providerBytes))) || c.archive!==undefined ||
      typeof e.modelClaimToken!=='string' || run.steps?.length!==2 || run.steps[0]?.modelId!==c.model || run.steps[0]?.status!==(c.eventId?'erfolgreich':'läuft') || run.steps[1]?.status!=='wartend') {
    throw new DirectorClipConflict(409,'Dauerhafter Videoauftrag ungültig. Keine Wiederholung.');
  }
  return {sceneId:c.sceneId,signature:c.signature,model:c.model,endpoint:c.endpoint,...(c.surface&&{surface:c.surface}),...(c.eventId && {eventId:c.eventId}), ...(c.resultPath && {resultPath:c.resultPath})};
}
export function listDirectorClipRuns(state:State,owner:string,projectId:string) {
  const project=ownProject(state,owner,projectId);
  if(!project) throw new DirectorClipConflict(404,'Projekt nicht gefunden.');
  const seen=new Set<string>();
  const jobs=activeClips(state,owner,projectId).map(run=>{
    const job=checkedClip(run);
    if(seen.has(job.sceneId)||project.scenes.filter(s=>s.id===job.sceneId).length!==1) throw new DirectorClipConflict(409,'Offener Videoauftrag nicht eindeutig zur aktuellen Szene zugeordnet.');
    seen.add(job.sceneId); return job;
  });
  return {projectRevision:{id:project.id,ownerId:project.ownerId,version:project.version,updatedAt:project.updatedAt},jobs};
}
async function writeClaim<T extends State>(owner:string,scope:DirectorClipScope,input:ZeroGpuProxyInput,endpoint:string,ports:Ports<T>,archiveExists:(id:string)=>Promise<boolean>) {
  for(let i=0;i<4;i++) {
    const state=await ports.load(), project=currentProject(state,owner,scope);
    assertScopedClipClaim(project,scope,input.model);
    if(activeClips(state,owner,project.id).some(r=>checkedClip(r).sceneId===scope.sceneId)) throw new DirectorClipConflict(409,'Ein Videoauftrag ist bereits gespeichert. Episode fortsetzen, nicht neu starten.');
    const claims=state.automationRuns.filter(modelJobClaimed);
    if(claims.length>=8 || claims.filter(r=>r.execution?.ownerId===owner).length>=2) throw new DirectorClipConflict(429,'Zu viele offene Modellaufträge. Kein neuer Videoauftrag.');
    if(await archiveExists(await productionArchiveId(project.id,scope.sceneId,scope.signature))) throw new DirectorClipConflict(409,'Signierter Archivclip vorhanden. Keine Neuerzeugung.');
    const token=randomUUID();
    const run:AutomationRun={id:`clip-${token}`,goal:`Videoauftrag · ${project.title.slice(0,100)}`,status:'läuft',createdAt:ports.now(),execution:{kind:'studio-model-v1',ownerId:owner,projectId:project.id,projectVersion:project.version,projectUpdatedAt:project.updatedAt,modelClaimToken:token,
      directorClip:{sceneId:scope.sceneId,signature:scope.signature,model:input.model as DurableDirectorClip['model'],endpoint,...(scope.surface&&{surface:scope.surface}),requestDigest:hash(JSON.stringify([input.model,input.target,input.contentType,input.bodyBase64]))}},steps:[
      {id:'model',title:'Video-Auftragsannahme',module:'model.explicit',modelId:input.model,status:'läuft',requiresConfirmation:false,outputSummary:'Start vor Provideranfrage gespeichert.'},
      {id:'verify',title:'Signierten Archivclip bestätigen',module:'evolution.model-result',modelId:'repository',status:'wartend',requiresConfirmation:false}]};
    state.automationRuns=appendAutomationRun(state.automationRuns,run);
    try {await ports.save(state);return run;}catch(e){if(!ports.isConflict(e)||i===3)throw e;}
  }
  throw new DirectorClipConflict(409,'Videoauftrag konnte nicht reserviert werden.');
}
async function updateClaim<T extends State>(claim:AutomationRun,ports:Ports<T>,change:(run:AutomationRun)=>AutomationRun) {
  for(let i=0;i<4;i++) {
    const state=await ports.load();const matches=state.automationRuns.filter(r=>r.id===claim.id);
    const run=matches.length===1?matches[0]:undefined;
    if(!run||!modelJobClaimed(run)||run.execution?.modelClaimToken!==claim.execution?.modelClaimToken||run.execution?.ownerId!==claim.execution?.ownerId||run.execution?.projectId!==claim.execution?.projectId||run.execution?.directorClip?.sceneId!==claim.execution?.directorClip?.sceneId||run.execution?.directorClip?.signature!==claim.execution?.directorClip?.signature||run.execution?.directorClip?.model!==claim.execution?.directorClip?.model||run.execution?.directorClip?.endpoint!==claim.execution?.directorClip?.endpoint||run.execution?.directorClip?.surface!==claim.execution?.directorClip?.surface||run.execution?.directorClip?.requestDigest!==claim.execution?.directorClip?.requestDigest) throw new DirectorClipConflict(409,'Videoauftrag geändert. Keine Wiederholung.');
    checkedClip(run);const next=change(run);
    state.automationRuns=state.automationRuns.map(r=>r===run?next:r);
    try{await ports.save(state);return;}catch(e){if(!ports.isConflict(e)||i===3)throw e;}
  }
}
/** Only scoped, explicit Director submissions use this path. Existing quota
 * and transport checks still run inside invoke. A successful provider ACK is
 * committed before the browser receives it. No provider retry on CAS failure. */
export async function executeDirectorClipSubmission<T extends State>(owner:string,rawScope:unknown,input:ZeroGpuProxyInput,ports:Ports<T>&{
  archiveExists:(id:string,projectId:string,sceneId?:string)=>Promise<boolean>;
  invoke:()=>Promise<Response>;
},signal:AbortSignal):Promise<Response> {
  const scope=readDirectorClipScope(rawScope);
  let target:URL;try{target=new URL(input.target);}catch{throw new DirectorClipConflict(400,'Videoziel ungültig.');}
  const endpoint=target.pathname.replace(/^\/gradio_api\/call/u,'');
  if(!owner||!scope||input.method!=='POST'||!isDirectorClipModelEndpoint(input.model,endpoint,scope.surface)||target.origin!==directorClipOrigin(input.model)||target.pathname!==`/gradio_api/call${endpoint}`||target.search||target.hash||target.username||target.password||typeof input.bodyBase64!=='string'||input.bodyBase64.length>128*1024||!/^application\/json(?:;\s*charset=utf-8)?$/iu.test(input.contentType??'')) throw new DirectorClipConflict(400,'Videoauftragsidentität ungültig.');
  // Invalid wire data is a preflight error, not an unresolved reservation.
  try {const bytes=Buffer.from(input.bodyBase64,'base64');const body=JSON.parse(bytes.toString('utf8'));if(bytes.toString('base64')!==input.bodyBase64||!body||!Array.isArray(body.data)||Object.keys(body).length!==1)throw new Error();}
  catch{throw new DirectorClipConflict(400,'Video-Auftragsdaten ungültig.');}
  signal.throwIfAborted();
  const claim=await writeClaim(owner,scope,input,endpoint,ports,id=>ports.archiveExists(id,scope.projectId,scope.surface==='video-studio'?undefined:scope.sceneId));
  // Re-read the exact persisted claim and project after CAS, before inference.
  const fresh=await ports.load();currentProject(fresh,owner,scope);
  const matches=fresh.automationRuns.filter(r=>r.id===claim.id);
  const reserved=matches.length===1 ? matches[0] : undefined;
  const reservedJob=reserved && checkedClip(reserved);
  if(!reserved||!reservedJob||reserved.execution?.modelClaimToken!==claim.execution?.modelClaimToken||reserved.execution?.ownerId!==owner||reserved.execution?.projectId!==scope.projectId||reserved.execution?.projectVersion!==scope.projectVersion||reserved.execution?.projectUpdatedAt!==scope.projectUpdatedAt||reserved.execution?.directorClip?.requestDigest!==claim.execution?.directorClip?.requestDigest||!modelJobClaimed(reserved)||reservedJob.eventId||reservedJob.sceneId!==scope.sceneId||reservedJob.signature!==scope.signature||reservedJob.model!==input.model||reservedJob.endpoint!==endpoint||reservedJob.surface!==scope.surface) throw new DirectorClipConflict(409,'Videoauftrag nicht eindeutig reserviert.');
  signal.throwIfAborted();
  let response:Response;
  try {response=await ports.invoke();}
  catch(error) {
    // Only the existing server-side, provably pre-dispatch quota rejection can release.
    if(error instanceof ZeroGpuProxyError && error.preSubmissionRejection) await updateClaim(claim,ports,r=>({...r,status:'fehler',finishedAt:ports.now(),steps:r.steps.map(s=>({...s,status:'fehler',failureCode:'unavailable',outputSummary:'Server hat vor Übermittlung gesperrt.'}))}));
    throw error;
  }
  if(!response.ok) return response; // HTTP failure alone does not establish non-execution.
  const value=await readZeroGpuJson(response,signal,providerLabel(input.model),128*1024) as {event_id?:unknown}|null;
  if(!isDirectorClipEvent(value?.event_id)) throw new DirectorClipConflict(409,'Providerbestätigung unbekannt. Keine Wiederholung.');
  const eventId=value.event_id;
  await updateClaim(claim,ports,r=>({...r,execution:{...r.execution!,directorClip:{...r.execution!.directorClip!,eventId}},steps:r.steps.map((s,i)=>i===0?{...s,status:'erfolgreich',outputSummary:'Provider-Event dauerhaft gespeichert. Ergebnis noch nicht bestätigt.'}:s)}));
  return Response.json({event_id:eventId});
}
/** Scoped event replay uses the same bounded SSE reader as the browser.
 * Forward upstream chunks unchanged. Persist the exact credential-free file
 * reference before the terminal event is visible to the client. */
export async function executeDirectorClipEvent<T extends State>(owner:string,rawScope:unknown,input:ZeroGpuProxyInput,ports:Ports<T>&{invoke:()=>Promise<Response>},signal:AbortSignal):Promise<Response> {
  const scope=readDirectorClipScope(rawScope);
  if(!scope||input.method!=='GET'||input.bodyBase64!==null||input.contentType!==null)throw new DirectorClipConflict(400,'Video-Ergebnisidentität ungültig.');
  const state=await ports.load();currentProject(state,owner,scope);
  const runs=activeClips(state,owner,scope.projectId).filter(r=>checkedClip(r).sceneId===scope.sceneId);
  if(runs.length!==1)throw new DirectorClipConflict(409,'Kein eindeutiger gespeicherter Videoauftrag.');
  const run=runs[0],job=checkedClip(run);
  const origin=directorClipOrigin(job.model);
  if(job.signature!==scope.signature||job.surface!==scope.surface||job.model!==input.model||!job.eventId||input.target!==`${origin}/gradio_api/call${job.endpoint}/${job.eventId}`)throw new DirectorClipConflict(409,'Video-Event passt nicht zum gespeicherten Auftrag.');
  signal.throwIfAborted();
  const upstream=await ports.invoke();if(!upstream.ok||!upstream.body)return upstream;
  const stream=new TransformStream<Uint8Array,Uint8Array>();const writer=stream.writable.getWriter();
  void (async()=>{
    try {
      await readZeroGpuResult(upstream,signal,providerLabel(job.model),{
        onChunk:bytes=>writer.write(bytes),
        onTerminalRejection:async error=>{
          await updateClaim(run,ports,current=>{
            const previous=current.execution!.directorClip!;
            if(previous.eventId!==job.eventId||previous.resultPath!==undefined||previous.resultUrlDigest!==undefined||previous.providerBytes!==undefined)throw new DirectorClipConflict(409,'Provider-Ablehnung widerspricht dem gespeicherten Ergebnis.');
            return {...current,status:'fehler',finishedAt:ports.now(),steps:current.steps.map((step,i)=>i===1?{...step,status:'fehler',failureCode:'unavailable',outputSummary:error.reason==='quota'?'Provider meldet ausgeschöpftes Kontingent.':'Provider meldet Auslastungsgrenze.'}:step)};
          });
        },
        onComplete:async result=>{
          const output=Array.isArray(result)?result[0]:null;const file=output?.video??output;
          if(typeof file?.url!=='string')throw new DirectorClipConflict(409,'Provider lieferte keine Videodatei.');
          const url=new URL(file.url,origin);
          if(url.origin!==origin||url.username||url.password||url.hash||!validZeroGpuResultPath(url.pathname))throw new DirectorClipConflict(409,'Provider-Videopfad ungültig.');
          // Store only the hash of a signed URL, never its credentials.
          const signed = url.search ? hash(url.href) : undefined;
          await updateClaim(run,ports,current=>{
            const previous=current.execution!.directorClip!;
            if(previous.eventId!==job.eventId||(previous.resultPath!==undefined&&(signed!==undefined||previous.resultPath!==url.pathname))||(previous.resultUrlDigest!==undefined&&previous.resultUrlDigest!==signed))throw new DirectorClipConflict(409,'Provider-Ergebnis widerspricht dem gespeicherten Pfad.');
            return {...current,execution:{...current.execution!,directorClip:{...previous,...(signed?{resultUrlDigest:signed}:{resultPath:url.pathname})}}};
          });
        },
      });
      await writer.close();
    } catch(error) {await writer.abort(error).catch(()=>undefined);}
    finally{writer.releaseLock();}
  })();
  return new Response(stream.readable,{status:upstream.status,headers:{'content-type':upstream.headers.get('content-type')??'text/event-stream'}});
}

/** Download only the exact terminal result of an owned, durable event. The
 * original bytes are bounded and committed before any bytes reach the client.
 * A repeated GET may recover the same result, never replace its receipt. */
export async function executeDirectorClipFile<T extends State>(owner:string,rawScope:unknown,input:ZeroGpuProxyInput,ports:Ports<T>&{invoke:()=>Promise<Response>},signal:AbortSignal):Promise<Response> {
  const scope=readDirectorClipScope(rawScope);
  if(!scope||input.method!=='GET'||input.bodyBase64!==null||input.contentType!==null)throw new DirectorClipConflict(400,'Video-Dateiidentität ungültig.');
  const state=await ports.load();currentProject(state,owner,scope);
  const runs=activeClips(state,owner,scope.projectId).filter(r=>checkedClip(r).sceneId===scope.sceneId);
  if(runs.length!==1)throw new DirectorClipConflict(409,'Kein eindeutiger gespeicherter Videoauftrag.');
  const run=runs[0],job=checkedClip(run),stored=run.execution!.directorClip!;
  const origin=directorClipOrigin(job.model);
  let url:URL;try{url=new URL(input.target);}catch{throw new DirectorClipConflict(400,'Video-Dateiziel ungültig.');}
  if(job.signature!==scope.signature||job.surface!==scope.surface||job.model!==input.model||!job.eventId||url.href!==input.target||url.origin!==origin||url.username||url.password||url.hash||!validZeroGpuResultPath(url.pathname)||
    !(stored.resultPath!==undefined ? !url.search&&url.pathname===stored.resultPath : url.search&&stored.resultUrlDigest===hash(url.href)))throw new DirectorClipConflict(409,'Video-Datei passt nicht zum gespeicherten Providerergebnis.');
  signal.throwIfAborted();
  if(activeFileReads>=2)throw new DirectorClipConflict(503,'Video-Dateiprüfung ausgelastet. Nur Abruf erneut versuchen.');
  activeFileReads++;
  try {
  const response=await ports.invoke();
  if(!response.ok)return response;
  const declared=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if(response.status!==200||(declared&&declared!=='video/mp4'&&declared!=='application/octet-stream')||response.headers.has('content-range')){discardProviderResponse(response);throw new DirectorClipConflict(409,'Provider lieferte keine vollständige MP4-Datei.');}
  let payload:Buffer;
  try {const blob=await readProviderMedia(response,signal,{maxBytes:MAX_CLIP_BYTES,mimeType:'video/mp4',missingMessage:'Videodaten fehlen.',oversizeMessage:'Videoclip überschreitet 20 MiB.'});payload=Buffer.from(await blob.arrayBuffer());}
  catch(error){signal.throwIfAborted();throw new DirectorClipConflict(409,'Provider-Datei konnte nicht vollständig gelesen werden.');}
  signal.throwIfAborted();
  const length=response.headers.get('content-length'), encoding=response.headers.get('content-encoding');
  if(length!==null&&(!/^\d+$/.test(length)||(!encoding||encoding==='identity')&&Number(length)!==payload.length))throw new DirectorClipConflict(409,'Provider-Dateilänge nicht bestätigt.');
  if(!isValidProjectVideoPayload(payload,'video/mp4'))throw new DirectorClipConflict(409,'Provider lieferte keine gültige MP4-Datei.');
  const proof:ProviderBytes={sha256:hash(payload),sizeBytes:payload.length,contentType:'video/mp4'};
  await updateClaim(run,ports,current=>{
    const previous=current.execution!.directorClip!;
    if(previous.eventId!==stored.eventId||previous.resultPath!==stored.resultPath||previous.resultUrlDigest!==stored.resultUrlDigest||
       (previous.providerBytes!==undefined&&!sameProof(previous.providerBytes,proof)))throw new DirectorClipConflict(409,'Provider-Datei wurde verändert. Keine Archivfreigabe.');
    return {...current,execution:{...current.execution!,directorClip:{...previous,providerBytes:proof}}};
  });
  // Recheck the project after the byte receipt commits, before delivery.
  currentProject(await ports.load(),owner,scope);signal.throwIfAborted();
  return new Response(new Uint8Array(payload),{headers:{'content-type':'video/mp4','content-length':String(payload.length)}});
  } finally {activeFileReads--;}
}

/** A signed upload cannot poison a durable result's archive. Legacy signed
 * archives without a corresponding server run keep their existing contract. */
export function assertDirectorClipArchiveBytes(state:State,owner:string,projectId:string,sceneId:string,signature:string,payload:Buffer,contentType:string) {
  const project=ownProject(state,owner,projectId);
  if(!project||project.scenes.filter(s=>s.id===sceneId).length!==1)throw new DirectorClipConflict(404,'Projekt oder Szene nicht gefunden.');
  const matching=state.automationRuns.filter(r=>r.execution?.ownerId===owner&&r.execution.projectId===projectId&&r.execution.directorClip?.sceneId===sceneId&&r.execution.directorClip.signature===signature&&(modelJobClaimed(r)||r.status==='abgeschlossen'));
  const proof={sha256:hash(payload),sizeBytes:payload.length,contentType:'video/mp4' as const};
  for(const run of matching){
    const stored=run.execution!.directorClip!;
    // Existing completed legacy runs retain their exact archive receipt, but
    // an open claim must have real provider bytes before any upload.
    const expected=stored.providerBytes??(run.status==='abgeschlossen'?stored.archive:undefined);
    if(contentType!=='video/mp4'||!validProof(expected)||!sameProof(expected,proof))throw new DirectorClipConflict(409,'Archivbytes entsprechen nicht dem bestätigten Videoauftrag.');
  }
}

/** Complete only by re-reading an owned, exact, signed archive. The existing
 * archive stores original bytes; runs contain only the small receipt. */
export async function confirmDirectorClipArchive<T extends State>(owner:string,rawScope:unknown,ports:Ports<T>&{readArchive:(id:string,projectId:string)=>Promise<Archive|null>; recoverProviderFile?:(input:ZeroGpuProxyInput)=>Promise<Response>; signal?:AbortSignal}) {
  const scope=readDirectorClipScope(rawScope);if(!scope)throw new DirectorClipConflict(400,'Archividentität ungültig.');
  let recoveryAttempted=false;
  for(let i=0;i<4;i++) {
    const state=await ports.load();currentProject(state,owner,scope);
    const runs=activeClips(state,owner,scope.projectId).filter(r=>checkedClip(r).sceneId===scope.sceneId);
    if(runs.length>1 || (runs.length===1&&(checkedClip(runs[0]).signature!==scope.signature||checkedClip(runs[0]).surface!==scope.surface)))throw new DirectorClipConflict(409,'Offener Videoauftrag passt nicht zum Archiv.');
    const run=runs[0],id=await productionArchiveId(scope.projectId,scope.sceneId,scope.signature);
    const archive=await ports.readArchive(id,scope.projectId);
    if(!archive||archive.id!==id||archive.projectId!==scope.projectId||archive.sceneId!==scope.sceneId||archive.jobId!==null||archive.contentType!=='video/mp4'||archive.sizeBytes>MAX_CLIP_BYTES||!isValidProjectVideoPayload(archive.payload,archive.contentType)||archive.payload.length!==archive.sizeBytes||hash(archive.payload)!==archive.sha256)throw new DirectorClipConflict(409,'Signierte Originalbytes nicht bestätigt. Auftrag bleibt erhalten.');
    const stored=run?.execution?.directorClip;
    // Migration of a previously downloaded older durable clip: only the
    // exact known provider file GET can establish missing evidence. Never POST.
    if(stored&&!stored.providerBytes&&stored.eventId&&stored.resultPath&&ports.recoverProviderFile&&ports.signal&&!recoveryAttempted){
      recoveryAttempted=true;
      const origin=directorClipOrigin(stored.model);
      const input:ZeroGpuProxyInput={model:stored.model,target:origin+stored.resultPath,method:'GET',bodyBase64:null,contentType:null};
      const response=await executeDirectorClipFile(owner,scope,input,{...ports,invoke:()=>ports.recoverProviderFile!(input)},ports.signal);
      discardProviderResponse(response);
      if(!response.ok)throw new DirectorClipConflict(409,'Ursprüngliche Providerdatei nicht mehr verfügbar. Archiv bleibt erhalten.');
      continue;
    }
    assertDirectorClipArchiveBytes(state,owner,scope.projectId,scope.sceneId,scope.signature,archive.payload,archive.contentType);
    if(!run)return {confirmed:true,reused:true}; // Verified existing archive; no new run or media write.
    const receipt={id,sha256:archive.sha256,sizeBytes:archive.sizeBytes,contentType:archive.contentType};
    const completed:AutomationRun={...run,status:'abgeschlossen',finishedAt:ports.now(),execution:{...run.execution!,directorClip:{...run.execution!.directorClip!,archive:receipt}},steps:run.steps.map(s=>({...s,status:'erfolgreich',checkpointDigest:hash(JSON.stringify([run.id,scope.signature,id,receipt.sha256,receipt.sizeBytes,receipt.contentType])),outputSummary:'Provider- und Archivbytes identisch; kreative Qualität nicht nachgewiesen.'}))};
    state.automationRuns=state.automationRuns.map(r=>r===run?completed:r);
    try{await ports.save(state);return {confirmed:true,reused:false};}catch(e){if(!ports.isConflict(e)||i===3)throw e;}
  }
  throw new DirectorClipConflict(409,'Archivbestätigung konnte nicht gespeichert werden.');
}
