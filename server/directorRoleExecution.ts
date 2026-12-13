import { createHash, randomUUID } from 'node:crypto';
import type { AutomationRun, FilmScene, ProjectAsset, StudioProject } from '../src/types/zero.ts';
import { appendAutomationRun } from '../src/zero/kernel/projectReviewScheduler.ts';
import { modelJobClaimed } from '../src/zero/kernel/projectModelJob.ts';
import { directorRoleSignature,directorRoleLineSignature,readDirectorRoleScope,readDirectorManualRoleScope,assertDurableRoleTake,roleDigest,validDirectorRoleProof,QWEN_ROLE_CALL,QWEN_ROLE_ORIGIN,MAX_ROLE_WAV_BYTES,type DirectorRoleScope,type DirectorRoleProof,type DurableDirectorRole } from '../lib/directorRoleScope.ts';
import { actorDirectionForLine,narratorDirectionForLine,NARRATOR_DIRECTIONS,isNarratorDirection } from '../lib/narratorDirection.ts';
import { spokenQwenText } from '../lib/sceneSpeech.ts';
import { readQwenRoleVoicePlan } from '../src/zero/memory/directorCastVoices.ts';
import { matchesQwenRoleTake,QWEN_ROLE_MODEL,qwenVoiceForRole,resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { validRoleEvent,validRoleResultPath } from '../src/zero/memory/roleJobJournal.ts';
import { readZeroGpuJson } from '../lib/zeroGpuReadiness.ts';
import { readZeroGpuResult } from '../lib/zeroGpuResult.ts';
import { providerStreamFailure } from '../lib/zeroGpuDiagnostics.ts';
import { readProviderMedia,discardProviderResponse } from '../src/zero/core/providerStream.ts';
import { assertZeroGpuPcmWav } from '../lib/zeroGpuContracts.ts';
import { ZeroGpuProxyError,type ZeroGpuProxyInput } from './zeroGpuQuota.ts';
import { DirectorClipConflict } from './directorClipExecution.ts';

type State={projects:StudioProject[];automationRuns:AutomationRun[]};
type Ports<T extends State>={load:()=>Promise<T>;save:(state:T)=>Promise<void>;isConflict:(e:unknown)=>boolean;now:()=>string;invoke:()=>Promise<Response>};
type RecordRole=NonNullable<NonNullable<AutomationRun['execution']>['directorRole']>;
const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const same=(a:DirectorRoleProof,b:DirectorRoleProof)=>a.sha256===b.sha256&&a.sizeBytes===b.sizeBytes;
const provider='Qwen3-TTS (Sprache)' as const;
const fail=(message:string,status:400|404|409|429|503=409)=>new DirectorClipConflict(status,message);
let reading=0;
function own(state:State,owner:string,id:string){const p=state.projects.filter(p=>p.id===id);if(p.length!==1||p[0].ownerId!==owner)throw fail('Projekt nicht gefunden.',404);return p[0];}
function current(state:State,owner:string,scope:DirectorRoleScope){
  const p=own(state,owner,scope.projectId);
  if(p.version!==scope.projectVersion||p.updatedAt!==scope.projectUpdatedAt)throw fail('Projektstand geändert. Kein neuer Sprachauftrag.');
  if(!p.directorMode||p.directorLocalRoleFallback||(scope.manualScope?p.directorInput?.offlineOnly===true:p.directorVoice==='none'||p.directorVoice==='gemini'||(scope.speakerId==='narrator'?p.directorVoice!=='qwen':p.directorVoice!=='qwen'&&p.directorInput?.roleDialogue!==true)))throw fail('Qwen-Rollenfreigabe fehlt.');
  let plan:ReturnType<typeof readQwenRoleVoicePlan>;try{plan=readQwenRoleVoicePlan(p.directorInput?.qwenRoleVoices);}catch{throw fail('Gespeicherte Qwen-Besetzung ungültig.');}
  if(p.directorInput?.qwenRoleVoices!==undefined&&(!scope.manualScope||plan?.has(scope.speakerId))&&plan?.get(scope.speakerId)!==scope.voice)throw fail('Stimme widerspricht gespeicherter Besetzung.');
  const knownVoices=new Set(p.assets.filter(a=>a.type==='audio'&&a.modelId===QWEN_ROLE_MODEL).map(a=>qwenVoiceForRole(a,scope.speakerId)).filter(Boolean));
  if(knownVoices.size>1||knownVoices.size===1&&!knownVoices.has(scope.voice))throw fail('Widersprüchliche archivierte Rollenstimme.');
  if(scope.manualScope){
    const m=scope.manualScope,scenes=p.scenes.filter(s=>s.id===m.sceneId),turn=scenes[0]?.speechTurns?.[m.turnIndex];
    if(scenes.length!==1||!turn||turn.speakerId!==scope.speakerId||turn.text!==scope.text||turn.performance!==scope.performance||(turn.audioAssetId??'')!==m.previousAssetId)throw fail('Manuelle Rollen-Zeile oder Vorgängeraufnahme geändert.');
    return p;
  }
  const turns=p.scenes.flatMap(scene=>(scene.speechTurns??[]).filter(t=>t.speakerId===scope.speakerId&&t.text===scope.text).map(t=>({t,scene})));
  if(!turns.some(({t,scene})=>t.performance===scope.performance||(!t.performance&&scope.performance===(scope.speakerId==='narrator'?narratorDirectionForLine(p.genre,scene,t.text):actorDirectionForLine(scene,t.text)))))throw fail('Rollenzeile oder Regie nicht bestätigt.');
  return p;
}
function records(state:State,owner:string,projectId:string){return state.automationRuns.filter(r=>r.execution?.kind==='studio-model-v1'&&r.execution.ownerId===owner&&r.execution.projectId===projectId&&r.execution.directorRole&&(r.status==='läuft'||r.status==='abgeschlossen'));}
function checked(run:AutomationRun):RecordRole {
  const r=run.execution?.directorRole;
  if(!r||!roleDigest(r.signature)||!roleDigest(r.lineSignature)||!roleDigest(r.requestDigest)||typeof run.execution?.modelClaimToken!=='string'||!/^([a-f0-9-]{36})$/u.test(run.execution.modelClaimToken)||run.id!==`role-${r.signature}-${run.execution.modelClaimToken}`||run.steps?.length!==2||run.steps[0]?.modelId!=='qwen3tts'||
    (r.manualScope!==undefined&&!readDirectorManualRoleScope(r.manualScope))||
    (r.eventId!==undefined&&!validRoleEvent(r.eventId))||(r.resultPath!==undefined&&(!r.eventId||!validRoleResultPath(r.resultPath)))||(r.resultUrlDigest!==undefined&&(!r.eventId||r.resultPath!==undefined||!roleDigest(r.resultUrlDigest)))||
    (r.providerBytes!==undefined&&(!validDirectorRoleProof(r.providerBytes)||(!r.resultPath&&!r.resultUrlDigest)))||
    (run.status==='läuft'&&(r.archive!==undefined||run.steps[0].status!==(r.eventId?'erfolgreich':'läuft')||run.steps[1].status!=='wartend'))||
    (run.status==='abgeschlossen'&&(!r.archive||!validRoleEvent(r.archive.id)||!validDirectorRoleProof(r.archive)||!r.providerBytes||!same(r.archive,r.providerBytes)||run.steps.some(s=>s.status!=='erfolgreich'))))throw fail('Dauerhaftes Rollenjournal ungültig.');
  return r;
}
const receiptId=/^role-([a-f0-9]{64})-[a-f0-9-]{36}$/u;
/** The existing project asset delivery receipt survives bounded task retention.
 * It is historical consistency evidence, never authority to call a provider. */
async function historicalRole(asset:ProjectAsset,project:StudioProject,allowBorrowed=false):Promise<DurableDirectorRole|undefined>{
  const receipt=asset.studioDelivery;
  if(receipt?.kind!=='studio-model-v1'||typeof receipt.runId!=='string'||!receipt.runId.startsWith('role-')){
    if(receipt?.manualScope!==undefined)throw fail('Historischer manueller Rollenbeleg ungültig.');
    return;
  }
  const match=receiptId.exec(receipt.runId),label=/^Qwen:(Vivian|Ryan):([\w-]{1,100})(?::([\w-]{1,40}))?$/u.exec(asset.voiceLabel??'');
  if(!match||!label||asset.type!=='audio'||asset.modelId!==QWEN_ROLE_MODEL||typeof asset.sourceText!=='string'||typeof receipt.projectId!=='string'||!validRoleEvent(receipt.projectId)||
    (receipt.projectId!==project.id&&(!allowBorrowed||receipt.manualScope!==undefined))||
    !Number.isSafeInteger(receipt.projectVersion)||receipt.projectVersion<1||!Number.isFinite(Date.parse(receipt.projectUpdatedAt))||
    (label[3]!==undefined&&!isNarratorDirection(label[3]))||!validRoleEvent(asset.id))throw fail('Historischer Qwen-Archivnachweis ungültig.');
  const manualScope=readDirectorManualRoleScope(receipt.manualScope);
  if(receipt.manualScope!==undefined&&!manualScope)throw fail('Historischer manueller Rollenbeleg ungültig.');
  const signature=await directorRoleSignature({projectId:receipt.projectId,speakerId:label[2],text:asset.sourceText,voice:label[1] as 'Vivian'|'Ryan',performance:label[3] as DirectorRoleScope['performance'],manualScope});
  const proof=wavProof(asset.url);
  if(signature!==match[1]||receipt.sha256!==proof.sha256)throw fail('Historische Qwen-Archivbytes oder Rollenidentität verändert.');
  return {signature,archived:true,assetId:asset.id,providerBytes:proof};
}
export async function listDirectorRoleRuns(state:State,owner:string,id:string){
  const p=own(state,owner,id),jobs=new Map<string,DurableDirectorRole>();
  for(const run of records(state,owner,id)){
    const r=checked(run);if(jobs.has(r.signature))throw fail('Mehrdeutiges Rollenjournal.');
    if(r.archive){
      const assets=p.assets.filter(a=>a.id===r.archive!.id);
      if(assets.length>1||assets.length===1&&!same(wavProof(assets[0].url),r.archive))throw fail('Archivierte Qwen-Aufnahme wurde verändert.');
      if(assets.length===1){const historical=await historicalRole(assets[0],p);if(!historical||historical.signature!==r.signature||assets[0].studioDelivery?.runId!==run.id)throw fail('Archivierte Qwen-Rollenidentität wurde verändert.');}
      // A deleted take retains its tombstone while the existing run survives.
      jobs.set(r.signature,{signature:r.signature,archived:true,assetId:r.archive.id,providerBytes:r.providerBytes});
    }else jobs.set(r.signature,{signature:r.signature,...(r.eventId&&{eventId:r.eventId}),...(r.resultPath&&{resultPath:r.resultPath}),...(r.providerBytes&&{providerBytes:r.providerBytes})});
  }
  for(const asset of p.assets){
    const historical=await historicalRole(asset,p,true);if(!historical)continue;
    // Series copies have verified original bytes, not a local provider claim.
    if(asset.studioDelivery?.projectId!==p.id)continue;
    const previous=jobs.get(historical.signature);
    if(previous&&(!previous.archived||previous.assetId!==historical.assetId||!previous.providerBytes||!same(previous.providerBytes,historical.providerBytes!)))throw fail('Qwen-Archivnachweise widersprechen sich.');
    jobs.set(historical.signature,historical);
  }
  return {projectRevision:{id:p.id,ownerId:p.ownerId,version:p.version,updatedAt:p.updatedAt},jobs:[...jobs.values()]};
}
function wavProof(url:string):DirectorRoleProof {
  const prefix='data:audio/wav;base64,';
  if(!url.startsWith(prefix)||url.length>3*1024*1024)throw fail('Qwen-Archivbytes ungültig.');
  const encoded=url.slice(prefix.length),bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded||bytes.length<44||bytes.length>MAX_ROLE_WAV_BYTES)throw fail('Qwen-Archivbytes ungültig.');
  return {sha256:hash(bytes),sizeBytes:bytes.length};
}
async function update<T extends State>(claim:AutomationRun,ports:Ports<T>,change:(run:AutomationRun,r:RecordRole)=>AutomationRun){
  for(let i=0;i<4;i++){
    const state=await ports.load(),matches=state.automationRuns.filter(r=>r.id===claim.id),run=matches[0];
    if(matches.length!==1||!run||!modelJobClaimed(run)||run.execution?.ownerId!==claim.execution?.ownerId||run.execution?.projectId!==claim.execution?.projectId||run.execution?.modelClaimToken!==claim.execution?.modelClaimToken)throw fail('Sprachauftrag geändert.');
    const role=checked(run),before=checked(claim);
    if(role.signature!==before.signature||role.lineSignature!==before.lineSignature||role.requestDigest!==before.requestDigest||!sameManual(role.manualScope,before.manualScope))throw fail('Sprachauftrag geändert.');
    state.automationRuns=state.automationRuns.map(r=>r===run?change(run,role):r);
    try{await ports.save(state);return;}catch(e){if(!ports.isConflict(e)||i===3)throw e;}
  }
}
const sameManual=(a:RecordRole['manualScope'],b:DirectorRoleScope['manualScope'])=>a===undefined?b===undefined:Boolean(b&&a.sceneId===b.sceneId&&a.turnIndex===b.turnIndex&&a.previousAssetId===b.previousAssetId);
const advance=(run:AutomationRun,r:RecordRole)=>({...run,execution:{...run.execution!,directorRole:r}});
async function findActive(state:State,owner:string,scope:DirectorRoleScope){
  current(state,owner,scope);const signature=await directorRoleSignature(scope);
  const matches=records(state,owner,scope.projectId).filter(r=>checked(r).signature===signature);
  if(matches.length!==1||!modelJobClaimed(matches[0])||!sameManual(checked(matches[0]).manualScope,scope.manualScope))throw fail('Kein eindeutiger offener Qwen-Auftrag.');return matches[0];
}
export async function executeDirectorRole<T extends State>(owner:string,rawScope:unknown,input:ZeroGpuProxyInput,ports:Ports<T>,signal:AbortSignal):Promise<Response>{
  const scope=readDirectorRoleScope(rawScope);
  if(!scope||input.model!=='qwen3tts')throw fail('Qwen-Auftragsidentität ungültig.',400);
  signal.throwIfAborted();
  if(input.method==='POST'){
    const expected=JSON.stringify({data:[spokenQwenText(scope.text).trim(),'German',scope.voice,scope.performance?NARRATOR_DIRECTIONS[scope.performance].style:'','0.6B']});
    const wire=typeof input.bodyBase64==='string'&&input.bodyBase64.length<=128*1024?Buffer.from(input.bodyBase64,'base64'):undefined;
    if(input.target!==QWEN_ROLE_CALL||!/^application\/json(?:;\s*charset=utf-8)?$/iu.test(input.contentType??'')||!wire||wire.toString('base64')!==input.bodyBase64||wire.toString('utf8')!==expected)throw fail('Qwen-Anfrage entspricht nicht der bestätigten Rolle.',400);
    const signature=await directorRoleSignature(scope),lineSignature=await directorRoleLineSignature(scope);let claim:AutomationRun|undefined;
    for(let i=0;i<4;i++){
      const state=await ports.load(),p=current(state,owner,scope);
      if(records(state,owner,p.id).some(r=>{const c=checked(r);return c.signature===signature||r.status==='läuft'&&c.lineSignature===lineSignature;}))throw fail('Rollenauftrag bereits gespeichert. Nur fortsetzen.');
      if(p.assets.some(a=>(typeof a.studioDelivery?.runId==='string'&&a.studioDelivery.runId.startsWith('role-'+signature+'-'))||(!scope.manualScope&&a.studioDelivery?.manualScope===undefined&&matchesQwenRoleTake(a,scope,scope.voice))))throw fail('Rollenaufnahme bereits archiviert.');
      const claims=state.automationRuns.filter(modelJobClaimed);if(claims.length>=8||claims.filter(r=>r.execution?.ownerId===owner).length>=2)throw fail('Zu viele offene Modellaufträge.',429);
      const token=randomUUID();const run:AutomationRun={id:'role-'+signature+'-'+token,goal:'Qwen-Rollenauftrag · '+p.title.slice(0,100),status:'läuft',createdAt:ports.now(),execution:{kind:'studio-model-v1',ownerId:owner,projectId:p.id,projectVersion:p.version,projectUpdatedAt:p.updatedAt,modelClaimToken:token,directorRole:{signature,lineSignature,requestDigest:hash(wire),...(scope.manualScope&&{manualScope:scope.manualScope})}},steps:[{id:'model',title:'Rollenauftrag annehmen',module:'model.explicit',modelId:'qwen3tts',status:'läuft',requiresConfirmation:false},{id:'verify',title:'Originalaufnahme archivieren',module:'evolution.model-result',modelId:'repository',status:'wartend',requiresConfirmation:false}]};
      state.automationRuns=appendAutomationRun(state.automationRuns,run);
      try{await ports.save(state);claim=run;break;}catch(e){if(!ports.isConflict(e)||i===3)throw e;}
    }
    if(!claim)throw fail('Rollenauftrag nicht reserviert.');
    const reserved=await findActive(await ports.load(),owner,scope);
    if(reserved.id!==claim.id||reserved.execution?.modelClaimToken!==claim.execution?.modelClaimToken||checked(reserved).requestDigest!==hash(wire)||checked(reserved).eventId)throw fail('Rollenreservierung geändert.');
    signal.throwIfAborted();let response:Response;
    try{response=await ports.invoke();}catch(e){if(e instanceof ZeroGpuProxyError&&e.preSubmissionRejection)await update(claim,ports,r=>({...r,status:'fehler',finishedAt:ports.now(),steps:r.steps.map(s=>({...s,status:'fehler',failureCode:'unavailable'}))}));throw e;}
    if(!response.ok)return response;
    const ack=await readZeroGpuJson(response,signal,provider,128*1024) as {event_id?:unknown};if(!validRoleEvent(ack?.event_id))throw fail('Qwen-Auftragsbestätigung unbekannt.');
    const eventId=ack.event_id;
    await update(claim,ports,(run,r)=>{if(r.eventId)throw fail('Event bereits bestätigt.');return {...advance(run,{...r,eventId}),steps:run.steps.map((s,i)=>i===0?{...s,status:'erfolgreich'}:s)};});
    return Response.json({event_id:eventId});
  }
  if(input.method!=='GET'||input.bodyBase64!==null||input.contentType!==null)throw fail('Qwen-Abruf ungültig.',400);
  const run=await findActive(await ports.load(),owner,scope),r=checked(run);
  if(!r.eventId)throw fail('Vorheriger Sprachauftrag unbestätigt.');
  if(input.target===QWEN_ROLE_CALL+'/'+r.eventId){
    const upstream=await ports.invoke();if(!upstream.ok||!upstream.body)return upstream;
    const stream=new TransformStream<Uint8Array,Uint8Array>(),writer=stream.writable.getWriter();
    const terminal=async()=>update(run,ports,(cur,c)=>{if(c.eventId!==r.eventId||c.resultPath||c.resultUrlDigest||c.providerBytes)throw fail('Qwen-Ablehnung widerspricht Ergebnis.');return {...cur,status:'fehler',finishedAt:ports.now(),steps:cur.steps.map((s,i)=>i===1?{...s,status:'fehler',failureCode:'unavailable'}:s)};});
    void(async()=>{try{await readZeroGpuResult(upstream,signal,provider,{onChunk:b=>writer.write(b),onTerminalRejection:terminal,onComplete:async result=>{
      if(Array.isArray(result)&&result.length===2&&result[0]===null&&typeof result[1]==='string'&&/^Error:\s/u.test(result[1])){const error=providerStreamFailure(result[1],provider);if(error.reason!=='unknown'){await terminal();return;}throw error;}
      const file=Array.isArray(result)?result[0]:null;if(typeof file?.url!=='string')throw fail('Qwen lieferte keine Audiodatei.');
      const url=new URL(file.url,QWEN_ROLE_ORIGIN);if(url.origin!==QWEN_ROLE_ORIGIN||url.username||url.password||url.hash||!validRoleResultPath(url.pathname))throw fail('Qwen-Dateipfad ungültig.');
      const signed=url.search?hash(url.href):undefined;
      await update(run,ports,(cur,c)=>{if(c.eventId!==r.eventId||(c.resultPath!==undefined&&(signed!==undefined||c.resultPath!==url.pathname))||(c.resultUrlDigest!==undefined&&c.resultUrlDigest!==signed))throw fail('Qwen-Ergebnis widerspricht gespeichertem Pfad.');return advance(cur,{...c,...(signed?{resultUrlDigest:signed}:{resultPath:url.pathname})});});
    }});await writer.close();}catch(e){await writer.abort(e).catch(()=>undefined);}finally{writer.releaseLock();}})();
    return new Response(stream.readable,{status:upstream.status,headers:{'content-type':upstream.headers.get('content-type')??'text/event-stream'}});
  }
  let url:URL;try{url=new URL(input.target);}catch{throw fail('Qwen-Dateiziel ungültig.',400);}
  if(url.href!==input.target||url.origin!==QWEN_ROLE_ORIGIN||url.username||url.password||url.hash||!validRoleResultPath(url.pathname)||!(r.resultPath?!url.search&&url.pathname===r.resultPath:url.search&&r.resultUrlDigest===hash(url.href)))throw fail('Qwen-Datei passt nicht zum Event.');
  if(reading>=2)throw fail('Audio-Dateiprüfung ausgelastet.',503);reading++;
  try{
    const response=await ports.invoke();if(!response.ok)return response;
    const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if(response.status!==200||response.headers.has('content-range')||(mime&&!['audio/wav','audio/wave','audio/x-wav','application/octet-stream'].includes(mime))){discardProviderResponse(response);throw fail('Keine vollständige WAV-Datei.');}
    const blob=await readProviderMedia(response,signal,{maxBytes:MAX_ROLE_WAV_BYTES,mimeType:'audio/wav',missingMessage:'Qwen-Audio fehlt.',oversizeMessage:'Qwen-Audio überschreitet 2 MiB.'});
    await assertZeroGpuPcmWav(blob,45,'Qwen-Audio ungültig oder stumm.',true);
    const bytes=Buffer.from(await blob.arrayBuffer()),length=response.headers.get('content-length'),encoding=response.headers.get('content-encoding');
    if(length!==null&&(!/^\d+$/.test(length)||(!encoding||encoding==='identity')&&Number(length)!==bytes.length))throw fail('Qwen-Dateilänge nicht bestätigt.');
    const proof={sha256:hash(bytes),sizeBytes:bytes.length};signal.throwIfAborted();
    await update(run,ports,(cur,c)=>{if(c.eventId!==r.eventId||c.resultPath!==r.resultPath||c.resultUrlDigest!==r.resultUrlDigest||(c.providerBytes&&!same(c.providerBytes,proof)))throw fail('Qwen-Ergebnisbytes verändert.');return advance(cur,{...c,providerBytes:proof});});
    current(await ports.load(),owner,scope);signal.throwIfAborted();return new Response(new Uint8Array(bytes),{headers:{'content-type':'audio/wav','content-length':String(bytes.length)}});
  }finally{reading--;}
}
/** Applied to the same CAS state as the actual asset insertion. No separate
 * completion write, and no bytes duplicated in the scheduler. */
export async function completeDirectorRoleAsset(state:State,owner:string,rawScope:unknown,asset:ProjectAsset,now:string):Promise<ProjectAsset|undefined>{
  const scope=readDirectorRoleScope(rawScope);if(!scope)throw fail('Qwen-Archividentität ungültig.',400);
  const p=current(state,owner,scope),signature=await directorRoleSignature(scope);
  if(!matchesQwenRoleTake(asset,scope,scope.voice))throw fail('Archivrolle widerspricht Auftrag.');
  const matches=records(state,owner,p.id).filter(r=>checked(r).signature===signature);if(matches.length!==1)throw fail('Kein eindeutiger Qwen-Archivauftrag.');
  const run=matches[0],r=checked(run),proof=wavProof(asset.url);
  if(!sameManual(r.manualScope,scope.manualScope)||!r.providerBytes||!same(r.providerBytes,proof))throw fail('Archivbytes entsprechen nicht dem bestätigten Qwen-Auftrag.');
  if(r.archive){const existing=p.assets.filter(a=>a.id===r.archive!.id);if(existing.length!==1||!matchesQwenRoleTake(existing[0],scope,scope.voice)||!same(wavProof(existing[0].url),proof)||existing[0].studioDelivery?.runId!==run.id||(await historicalRole(existing[0],p))?.signature!==signature)throw fail('Archivierte Rolle wurde verändert.');return existing[0];}
  if(p.assets.some(a=>a.id===asset.id||(typeof a.studioDelivery?.runId==='string'&&a.studioDelivery.runId.startsWith('role-'+signature+'-'))||(!scope.manualScope&&a.studioDelivery?.manualScope===undefined&&matchesQwenRoleTake(a,scope,scope.voice))))throw fail('Rollenaufnahme bereits vorhanden. Keine Überschreibung.');
  asset.studioDelivery={kind:'studio-model-v1',runId:run.id,projectId:p.id,projectVersion:run.execution!.projectVersion,projectUpdatedAt:run.execution!.projectUpdatedAt,sha256:proof.sha256,...(scope.manualScope&&{manualScope:scope.manualScope})};
  state.automationRuns=state.automationRuns.map(a=>a===run?{...advance(run,{...r,archive:{id:asset.id,...proof}}),status:'abgeschlossen',finishedAt:now,steps:run.steps.map(s=>({...s,status:'erfolgreich'}))}:a);
  return undefined;
}
export { QWEN_ROLE_MODEL };

/** The normal revisioned project update owns scene links and snapshots. A
 * manual take may be restored or explicitly selected, but never silently
 * attached to a different authored slot or over a newer project revision. */
export async function assertProjectManualRoleBindings(project:StudioProject,scenes:FilmScene[],assets:ProjectAsset[],revisionConfirmed:boolean){
  for(const scene of scenes)for(const [turnIndex,turn] of (scene.speechTurns??[]).entries()){
    if(!turn.audioAssetId)continue;
    const candidates=assets.filter(a=>a.id===turn.audioAssetId);
    const urls=new Set(candidates.map(a=>a.url));
    if(!assets.some(a=>urls.has(a.url)&&a.studioDelivery?.manualScope!==undefined))continue;
    if(!candidates.some(a=>a.studioDelivery?.manualScope!==undefined))throw fail('Manuelle Rollenaufnahme benötigt ihren ursprünglichen Rollenbeleg.');
    const previous=project.scenes.filter(s=>s.id===scene.id);
    if(scenes.filter(s=>s.id===scene.id).length!==1||candidates.length!==1||!resolveLinkedRoleTake(assets,turn))throw fail('Manuelle Rollenaufnahme nicht eindeutig.');
    const old=previous.length===1?previous[0].speechTurns?.[turnIndex]:undefined;
    if(old?.audioAssetId!==turn.audioAssetId&&!revisionConfirmed)throw fail('Manuelle Rollenbindung benötigt die aktuelle Projektrevision.');
    try{await assertDurableRoleTake(candidates[0],turn,{projectId:project.id,sceneId:scene.id,turnIndex});}
    catch(e){throw fail(e instanceof Error?e.message:'Manueller Qwen-Nachweis ungültig.');}
  }
}
