import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AutomationRun,StudioProject,ProjectAsset } from '../src/types/zero.ts';
import { executeDirectorRole,listDirectorRoleRuns,completeDirectorRoleAsset,assertProjectManualRoleBindings } from '../server/directorRoleExecution.ts';
import { DirectorClipConflict } from '../server/directorClipExecution.ts';
import { ZeroGpuProxyError,type ZeroGpuProxyInput } from '../server/zeroGpuQuota.ts';
import { QWEN_ROLE_CALL,QWEN_ROLE_ORIGIN,directorRoleSignature,readDirectorRoleScope,assertDurableRoleTake,type DirectorRoleScope } from '../lib/directorRoleScope.ts';
import { QWEN_ROLE_MODEL,generateQwenGermanTake,prepareQwenCast } from '../lib/zeroGpuVoice.ts';
import { NARRATOR_DIRECTIONS } from '../lib/narratorDirection.ts';
import { createRoleJobJournal } from '../src/zero/memory/roleJobJournal.ts';
import { appendAutomationRun,listStudioWorkspaceTasks,verifiedStudioDelivery } from '../src/zero/kernel/projectReviewScheduler.ts';
import { presentModelJob } from '../src/zero/kernel/projectModelJob.ts';
import { readStudioWorkspaceTasks } from '../src/zero/studio/localArtifactShelf.ts';
const now='2026-12-12T12:00:00Z';
const turn={speakerId:'mara',text:'Ich vermisse dich.',performance:'actor-quiet' as const};
const scene:StudioProject['scenes'][number]={id:'s',index:0,title:'Mara',location:'',timeOfDay:'',durationSec:3,cameraMovement:'Statisch',characterIds:[],imagePrompt:'',videoPrompt:'',subtitleText:'',soundCue:'',narrationText:'',dialogueText:turn.text,speechTurns:[turn],status:'Entwurf'};
const project:StudioProject={id:'p',ownerId:'owner',title:'Nachtzug',logline:'',genre:'Thriller',version:3,updatedAt:now,createdAt:now,targetDurationSec:3,concept:'',story:'',screenplay:'',characterIds:[],scenes:[scene],assets:[],snapshots:[],status:'In Produktion',directorMode:'ltx-full',directorVoice:'qwen',directorInput:{idea:'Nachtzug',characterId:'',offlineOnly:false,generateImages:false,roleDialogue:true,mixProjectMusic:false,qwenRoleVoices:[{speakerId:'mara',voice:'Vivian'}]}};
const scope:DirectorRoleScope={projectId:'p',projectVersion:3,projectUpdatedAt:now,...turn,voice:'Vivian'};
const call:ZeroGpuProxyInput={model:'qwen3tts',target:QWEN_ROLE_CALL,method:'POST',contentType:'application/json',bodyBase64:Buffer.from(JSON.stringify({data:[turn.text,'German','Vivian',NARRATOR_DIRECTIONS['actor-quiet'].style,'0.6B']})).toString('base64')};
const event:ZeroGpuProxyInput={model:'qwen3tts',target:QWEN_ROLE_CALL+'/accepted',method:'GET',contentType:null,bodyBase64:null};
const path='/gradio_api/file=/anon/example.wav',file={...event,target:QWEN_ROLE_ORIGIN+path};
const active=()=>new AbortController().signal;
const status=(n:number)=>(e:unknown)=>e instanceof DirectorClipConflict&&e.status===n;
function wav(){const b=Buffer.alloc(44+1920);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);b.writeUInt32LE(48000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);for(let i=44;i<b.length;i+=2)b.writeInt16LE(i%4?100:-100,i);return b;}
const wave=wav(),digest=createHash('sha256').update(wave).digest('hex');
const result=(url=file.target)=>new Response(`event: complete\ndata: ${JSON.stringify([{url}])}\n\n`,{headers:{'content-type':'text/event-stream'}});
const asset=(bytes=wave):ProjectAsset=>({id:'asset-a',type:'audio',title:'Mara',url:'data:audio/wav;base64,'+bytes.toString('base64'),modelId:QWEN_ROLE_MODEL,sourceText:turn.text,voiceLabel:'Qwen:Vivian:mara:actor-quiet',createdAt:now});
class Conflict extends Error{}
type State={projects:StudioProject[];automationRuns:AutomationRun[];memories:[]};
function fixture(){let persisted:State={projects:[structuredClone(project)],automationRuns:[],memories:[]},version=0,calls=0;const versions=new WeakMap<State,number>();
 const ports={load:async()=>{const s=structuredClone(persisted);versions.set(s,version);return s;},save:async(s:State)=>{if(versions.get(s)!==version)throw new Conflict();persisted=structuredClone(s);version++;},isConflict:(e:unknown)=>e instanceof Conflict,now:()=>now,invoke:async()=>{calls++;assert.equal(persisted.automationRuns[0].status,'läuft');return Response.json({event_id:'accepted'});}};
 return {ports,get state(){return structuredClone(persisted);},get calls(){return calls;},mutate:(fn:(s:State)=>void)=>{fn(persisted);version++;}};}
async function accepted(f=fixture()){await executeDirectorRole('owner',scope,call,f.ports,active());return f;}
async function received(f=fixture()){await accepted(f);await (await executeDirectorRole('owner',scope,event,{...f.ports,invoke:async()=>result()},active())).text();await (await executeDirectorRole('owner',scope,file,{...f.ports,invoke:async()=>new Response(wave)},active())).arrayBuffer();return f;}
function storage(){const m=new Map<string,string>();return {getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);}};}
const openJournal=(store=storage())=>createRoleJobJournal('p','mara',turn.text,'Vivian',store,undefined,turn.performance);

test('CAS reservation and ACK survive a save conflict; one inference for concurrent calls',async()=>{
 const f=fixture();let conflict=true;const ports={...f.ports,save:async(s:State)=>{if(conflict&&s.automationRuns[0]?.execution?.directorRole?.eventId){conflict=false;f.mutate(()=>{});throw new Conflict();}await f.ports.save(s);}};
 const r=await Promise.allSettled([executeDirectorRole('owner',scope,call,ports,active()),executeDirectorRole('owner',scope,call,ports,active())]);assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.calls,1);
 assert.equal((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0].eventId,'accepted');
});
test('foreign, stale, unauthorized, changed line, wrong voice and mismatched wire are blocked before dispatch',async()=>{
 const f=fixture();await assert.rejects(executeDirectorRole('foreign',scope,call,f.ports,active()),status(404));await assert.rejects(executeDirectorRole('owner',{...scope,projectVersion:2},call,f.ports,active()),status(409));
 await assert.rejects(executeDirectorRole('owner',{...scope,voice:'Ryan'},call,f.ports,active()),status(400));await assert.rejects(executeDirectorRole('owner',{...scope,text:'Anderer Satz'},{...call,bodyBase64:Buffer.from(JSON.stringify({data:['Anderer Satz','German','Vivian',NARRATOR_DIRECTIONS['actor-quiet'].style,'0.6B']})).toString('base64')},f.ports,active()),status(409));
 f.mutate(s=>{s.projects[0].directorLocalRoleFallback=true;});await assert.rejects(executeDirectorRole('owner',scope,call,f.ports,active()),status(409));assert.equal(f.calls,0);assert.equal(f.state.automationRuns.length,0);
});
test('unknown dispatch blocks repeats after retention; only local pre-submission refusal permits a new explicit call',async()=>{
 const f=fixture();await assert.rejects(executeDirectorRole('owner',scope,call,{...f.ports,invoke:async()=>{throw new Error('lost ACK');}},active()),/lost ACK/);
 f.mutate(s=>{for(let i=0;i<30;i++)s.automationRuns=appendAutomationRun(s.automationRuns,{id:'old-'+i,goal:'old',status:'abgeschlossen',steps:[],createdAt:now});});assert.equal((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0].eventId,undefined);
 await assert.rejects(executeDirectorRole('owner',scope,call,f.ports,active()),status(409));assert.equal(f.calls,0);
 const g=fixture();await assert.rejects(executeDirectorRole('owner',scope,call,{...g.ports,invoke:async()=>{throw new ZeroGpuProxyError(403,'quota','quota');}},active()),ZeroGpuProxyError);assert.equal(g.state.automationRuns[0].status,'fehler');await accepted(g);assert.equal(g.calls,1);
});
test('event and file are exact; signed URLs retain only a digest; changed, partial and silent bytes fail closed',async()=>{
 const f=await accepted();let reads=0;const ports={...f.ports,invoke:async()=>{reads++;return result();}};
 await assert.rejects(executeDirectorRole('owner',scope,{...event,target:event.target+'-wrong'},ports,active()),status(409));assert.equal(reads,0);
 const signed=file.target+'?token=private';await (await executeDirectorRole('owner',scope,event,{...ports,invoke:async()=>result(signed)},active())).text();assert.ok(!JSON.stringify(f.state).includes('token=private'));assert.equal((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0].resultPath,undefined);
 await assert.rejects(executeDirectorRole('owner',scope,file,ports,active()),status(409));const get={...file,target:signed};
 await assert.rejects(executeDirectorRole('owner',scope,get,{...ports,invoke:async()=>new Response(wave,{status:206})},active()),status(409));
 const silent=Buffer.from(wave);silent.fill(0,44);await assert.rejects(executeDirectorRole('owner',scope,get,{...ports,invoke:async()=>new Response(silent)},active()),/stumm/);
 await (await executeDirectorRole('owner',scope,get,{...ports,invoke:async()=>new Response(wave)},active())).arrayBuffer();
 const changed=Buffer.from(wave);changed.writeInt16LE(200,44);await assert.rejects(executeDirectorRole('owner',scope,get,{...ports,invoke:async()=>new Response(changed)},active()),status(409));assert.equal(f.state.automationRuns[0].execution?.directorRole?.providerBytes?.sha256,digest);
});
test('fresh browser restores accepted role without metadata, quota check or new POST and completes the original WAV',async()=>{
 const f=await accepted(),journal=await openJournal();journal.restore((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0]);const trace:string[]=[];
 const fetcher:typeof fetch=async(_input,init)=>{const wire=JSON.parse(String(init?.body)) as ZeroGpuProxyInput&{directorRole:DirectorRoleScope};trace.push(wire.method+' '+wire.target);assert.deepEqual(wire.directorRole,scope);
   return executeDirectorRole('owner',wire.directorRole,wire,{...f.ports,invoke:async()=>wire.target===event.target?result():new Response(wave)},active());};
 const audio=await generateQwenGermanTake(turn.text,'Vivian',undefined,fetcher,journal,turn.performance,scope);assert.deepEqual(Buffer.from(await audio.arrayBuffer()),wave);assert.deepEqual(trace,['GET '+event.target,'GET '+file.target]);assert.equal(f.calls,1);assert.equal(journal.read()?.providerBytes?.sha256,digest);
});
test('archive requires original role and bytes and same CAS save; receipt survives task retention and detects tampering',async()=>{
 const f=await received(),changed=Buffer.from(wave);changed.writeInt16LE(200,44);
 await assert.rejects(completeDirectorRoleAsset(await f.ports.load(),'owner',scope,asset(changed),now),status(409));
 const state=await f.ports.load(),original=asset();assert.equal(await completeDirectorRoleAsset(state,'owner',scope,original,now),undefined);assert.equal(f.state.automationRuns[0].status,'läuft');state.projects[0].assets.unshift(original);await f.ports.save(state);
 assert.equal(f.state.automationRuns[0].status,'abgeschlossen');assert.equal(original.studioDelivery?.sha256,digest);const receipt=(await listDirectorRoleRuns(f.state,'owner','p')).jobs[0];assert.equal(receipt.assetId,original.id);
 const retry=await completeDirectorRoleAsset(await f.ports.load(),'owner',scope,asset(),now);assert.equal(retry?.id,original.id);
 f.mutate(s=>{for(let i=0;i<30;i++)s.automationRuns=appendAutomationRun(s.automationRuns,{id:'other-'+i,goal:'old',status:'abgeschlossen',steps:[],createdAt:now});});assert.equal(f.state.automationRuns.some(r=>r.execution?.directorRole),false);
 assert.deepEqual((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0],receipt);
 f.mutate(s=>{s.projects[0].assets[0].url=asset(changed).url;});await assert.rejects(listDirectorRoleRuns(f.state,'owner','p'),status(409));
});
test('server result survives browser checkpoint loss and contradictory local receipt never overwrites',async()=>{
 const f=await received(),job=(await listDirectorRoleRuns(f.state,'owner','p')).jobs[0],journal=await openJournal();journal.begin(true);journal.restore(job);assert.equal(journal.read()?.durable,true);assert.equal(journal.read()?.providerBytes?.sha256,digest);
 const contradictory=await openJournal();contradictory.begin();contradictory.accepted('wrong');assert.throws(()=>contradictory.restore(job),/widerspricht/);assert.equal(contradictory.read()?.eventId,'wrong');
 const fresh=await openJournal();assert.throws(()=>fresh.restore({...job,signature:'a'.repeat(64)}),/ungültig/);
});
test('role task remains a protected model claim, is not generic downloadable output, and is projected in Task Center',async()=>{
 const f=await accepted();const run=f.state.automationRuns[0];const presented=presentModelJob(run,project);assert.equal(presented.execution?.directorRole,undefined);assert.equal(presented.execution?.modelClaimToken,undefined);
 const tasks=readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner'));assert.equal(tasks[0].directorRole,true);assert.equal(tasks[0].canCancel,false);assert.equal(tasks[0].completedSteps,1);assert.equal(verifiedStudioDelivery(run,project,'owner'),undefined);
});

test('Film Director reuses an archived original after a browser reset and binds the role to the scene',async t=>{
 const f=await received(),state=await f.ports.load(),take=asset();await completeDirectorRoleAsset(state,'owner',scope,take,now);state.projects[0].assets.unshift(take);state.projects[0].updatedAt='2026-12-12T12:01:00Z';await f.ports.save(state);
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage()});t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else Reflect.deleteProperty(globalThis,'localStorage');});
 const current=f.state.projects[0],jobs=(await listDirectorRoleRuns(f.state,'owner','p')).jobs;
 const prepared=await prepareQwenCast(current,()=>assert.fail('pinned voice must be reused'),{
  restoreJournal:async(journal,turn,voice)=>{const signature=await directorRoleSignature({projectId:current.id,...turn,voice});const saved=jobs.find(j=>j.signature===signature);if(saved)journal.restore(saved);},
  synthesize:async()=>assert.fail('no new synthesis'),save:async()=>assert.fail('no duplicate asset'),validateArchivedTake:async url=>url===take.url,
 },undefined,0,false,true);
 assert.equal(prepared.scenes[0].speechTurns?.[0].audioAssetId,take.id);assert.equal(f.calls,1);
 f.mutate(s=>{s.projects[0].assets[0].sourceText='Changed';});await assert.rejects(listDirectorRoleRuns(f.state,'owner','p'),status(409));
});
test('a stale revision after provider receipt and an unsuccessful asset CAS never confirm an archive',async()=>{
 const f=await received();const before=await f.ports.load(),take=asset();await completeDirectorRoleAsset(before,'owner',scope,take,now);before.projects[0].assets.push(take);
 f.mutate(s=>{s.projects[0].version++;});await assert.rejects(f.ports.save(before),Conflict);assert.equal(f.state.automationRuns[0].status,'läuft');assert.equal(f.state.projects[0].assets.length,0);
 await assert.rejects(completeDirectorRoleAsset(await f.ports.load(),'owner',scope,asset(),now),status(409));
 const refreshed={...scope,projectVersion:4},state=await f.ports.load();await completeDirectorRoleAsset(state,'owner',refreshed,asset(),now);assert.equal(state.automationRuns[0].status,'abgeschlossen');assert.equal(f.state.automationRuns[0].status,'läuft');
});

test('new browser role uses existing readiness and quota gates then makes one scoped German synthesis request',async()=>{
 const f=fixture(),journal=await openJournal(),trace:string[]=[];
 const fetcher:typeof fetch=async(input,init)=>{
  if(String(input).startsWith('/api/zero-gpu/quota?')){trace.push('quota');return Response.json({status:'available',model:'qwen3tts',requiredGpuSeconds:60,remainingGpuSeconds:300,accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'});}
  const wire=JSON.parse(String(init?.body)) as ZeroGpuProxyInput&{directorRole?:DirectorRoleScope};trace.push(wire.method+' '+wire.target);
  if(wire.target.endsWith('/runtime')){assert.equal(wire.directorRole,undefined);return Response.json({stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}});}
  if(wire.target.endsWith('/gradio_api/info')){assert.equal(wire.directorRole,undefined);return Response.json({named_endpoints:{'/generate_custom_voice':{parameters:['text','language','speaker','instruct','model_size'].map(parameter_name=>({parameter_name}))}}});}
  assert.deepEqual(wire.directorRole,scope);
  return executeDirectorRole('owner',wire.directorRole,wire,{...f.ports,invoke:wire.method==='POST'?f.ports.invoke:async()=>wire.target===event.target?result():new Response(wave)},active());
 };
 const audio=await generateQwenGermanTake(turn.text,'Vivian',undefined,fetcher,journal,turn.performance,scope);
 assert.deepEqual(Buffer.from(await audio.arrayBuffer()),wave);assert.equal(f.calls,1);assert.equal(trace.filter(x=>x.startsWith('POST ')).length,1);assert.ok(trace.indexOf('quota')<trace.indexOf('POST '+QWEN_ROLE_CALL));assert.equal(journal.read()?.durable,true);
});
test('Qwen shares the existing global and owner model claim caps',async()=>{
 for(const [count,owner] of [[2,'owner'],[8,'another']] as const){
  const f=fixture();f.mutate(s=>{for(let i=0;i<count;i++)s.automationRuns.push({id:'busy-'+i,goal:'busy',status:'läuft',createdAt:now,steps:[],execution:{kind:'studio-model-v1',ownerId:owner,projectId:'other',projectVersion:1,projectUpdatedAt:now}});});
  await assert.rejects(executeDirectorRole('owner',scope,call,f.ports,active()),status(429));assert.equal(f.calls,0);assert.equal(f.state.automationRuns.length,count);
 }
});


// A manual retake is a separate exact slot, not a second automatic take.
const manual:DirectorRoleScope={...scope,manualScope:{sceneId:'s',turnIndex:0,previousAssetId:'asset-old'}};
function manualFixture(){const f=fixture(),oldWave=Buffer.from(wave);oldWave.writeInt16LE(150,44);f.mutate(s=>{s.projects[0].assets=[{...asset(oldWave),id:'asset-old'}];s.projects[0].scenes[0].speechTurns![0].audioAssetId='asset-old';});return f;}
async function manualReceived(f=manualFixture()){
 await executeDirectorRole('owner',manual,call,f.ports,active());
 await (await executeDirectorRole('owner',manual,event,{...f.ports,invoke:async()=>result()},active())).text();
 await (await executeDirectorRole('owner',manual,file,{...f.ports,invoke:async()=>new Response(wave)},active())).arrayBuffer();return f;
}
async function archiveManual(f:ReturnType<typeof manualFixture>){const s=await f.ports.load(),take=asset();await completeDirectorRoleAsset(s,'owner',manual,take,now);s.projects[0].assets.unshift(take);s.projects[0].updatedAt='2026-12-12T12:01:00Z';await f.ports.save(s);return take;}

test('manual identity exactly matches the existing browser key; predecessor, slot and automatic keys are distinct',async()=>{
 const journal=await createRoleJobJournal('p','mara',turn.text,'Vivian',storage(),manual.manualScope,turn.performance);
 assert.equal(journal.key,'zero:role-job:v1:'+await directorRoleSignature(manual));
 assert.notEqual(await directorRoleSignature(manual),await directorRoleSignature(scope));
 for(const changed of [{sceneId:'other'},{turnIndex:1},{previousAssetId:'other'}])assert.notEqual(await directorRoleSignature(manual),await directorRoleSignature({...manual,manualScope:{...manual.manualScope!,...changed}}));
 for(const bad of [null,{sceneId:'s',turnIndex:-1,previousAssetId:''},{sceneId:'s',turnIndex:12,previousAssetId:''},{sceneId:'s',turnIndex:0,previousAssetId:'bad id'}])assert.equal(readDirectorRoleScope({...manual,manualScope:bad}),undefined);
});
test('manual replacement requires the exact slot, revision, predecessor and pinned voice before provider dispatch',async()=>{
 const f=manualFixture();
 for(const changed of [{sceneId:'other'},{turnIndex:1},{previousAssetId:''}])await assert.rejects(executeDirectorRole('owner',{...manual,manualScope:{...manual.manualScope!,...changed}},call,f.ports,active()),status(409));
 await assert.rejects(executeDirectorRole('foreign',manual,call,f.ports,active()),status(404));
 await assert.rejects(executeDirectorRole('owner',{...manual,projectUpdatedAt:'2026-12-12T11:00:00Z'},call,f.ports,active()),status(409));
 const wrongVoice={...call,bodyBase64:Buffer.from(JSON.stringify({data:[turn.text,'German','Ryan',NARRATOR_DIRECTIONS['actor-quiet'].style,'0.6B']})).toString('base64')};
 await assert.rejects(executeDirectorRole('owner',{...manual,voice:'Ryan'},wrongVoice,f.ports,active()),status(409));
 f.mutate(s=>{s.projects[0].directorInput!.offlineOnly=true;});await assert.rejects(executeDirectorRole('owner',manual,call,f.ports,active()),status(409));
 assert.equal(f.calls,0);assert.equal(f.state.automationRuns.length,0);
});
test('manual retake allows an existing original and concurrent attempts reserve exactly one provider call',async()=>{
 const f=manualFixture();const results=await Promise.allSettled([executeDirectorRole('owner',manual,call,f.ports,active()),executeDirectorRole('owner',manual,call,f.ports,active())]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.calls,1);assert.equal(f.state.projects[0].assets[0].id,'asset-old');
 await assert.rejects(executeDirectorRole('owner',scope,call,f.ports,active()),status(409));
 // A changed predecessor, even at the same project revision, cannot consume the old provider result.
 f.mutate(s=>{s.projects[0].scenes[0].speechTurns![0].audioAssetId=undefined;});
 let reads=0;await assert.rejects(executeDirectorRole('owner',manual,event,{...f.ports,invoke:async()=>{reads++;return result();}},active()),status(409));assert.equal(reads,0);
});
test('manual accepted job survives an empty browser journal and lost archive response without duplicate synthesis',async()=>{
 const f=manualFixture();await executeDirectorRole('owner',manual,call,f.ports,active());
 const journal=await createRoleJobJournal('p','mara',turn.text,'Vivian',storage(),manual.manualScope,turn.performance);
 journal.restore((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0]);const trace:string[]=[];
 const fetcher:typeof fetch=async(_input,init)=>{const wire=JSON.parse(String(init?.body)) as ZeroGpuProxyInput&{directorRole:DirectorRoleScope};trace.push(wire.method+' '+wire.target);assert.deepEqual(wire.directorRole,manual);return executeDirectorRole('owner',wire.directorRole,wire,{...f.ports,invoke:async()=>wire.target===event.target?result():new Response(wave)},active());};
 assert.deepEqual(Buffer.from(await (await generateQwenGermanTake(turn.text,'Vivian',undefined,fetcher,journal,turn.performance,manual)).arrayBuffer()),wave);
 assert.deepEqual(trace,['GET '+event.target,'GET '+file.target]);assert.equal(f.calls,1);
 const take=await archiveManual(f),p=f.state.projects[0];assert.deepEqual(p.assets.map(a=>a.id),['asset-a','asset-old']);assert.equal(p.scenes[0].speechTurns![0].audioAssetId,'asset-old');assert.deepEqual(take.studioDelivery?.manualScope,manual.manualScope);
 const restored=await createRoleJobJournal('p','mara',turn.text,'Vivian',storage(),manual.manualScope,turn.performance);restored.restore((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0]);assert.equal(restored.read()?.assetId,take.id);await restored.verifyDataUrl(take.url);
 const currentScope={...manual,projectUpdatedAt:p.updatedAt};const retry=await completeDirectorRoleAsset(await f.ports.load(),'owner',currentScope,asset(),now);assert.equal(retry?.id,take.id);
 f.mutate(s=>{for(let i=0;i<30;i++)s.automationRuns=appendAutomationRun(s.automationRuns,{id:'old-'+i,goal:'old',status:'abgeschlossen',steps:[],createdAt:now});});assert.equal(f.state.automationRuns.some(r=>r.execution?.directorRole),false);
 assert.equal((await listDirectorRoleRuns(f.state,'owner','p')).jobs[0].assetId,take.id);await assert.rejects(executeDirectorRole('owner',currentScope,call,f.ports,active()),status(409));assert.equal(f.calls,1);
});
test('manual result binds only to its original scene slot and original bytes; normal revisioned link preserves both assets',async()=>{
 const f=await manualReceived(),take=await archiveManual(f),p=f.state.projects[0];const next=structuredClone(p.scenes);next[0].speechTurns![0].audioAssetId=take.id;
 await assert.rejects(assertProjectManualRoleBindings(p,next,p.assets,false),status(409));await assertProjectManualRoleBindings(p,next,p.assets,true);
 await assert.rejects(assertProjectManualRoleBindings(p,[{...next[0],id:'other'}],p.assets,true),status(409));
 const shifted=structuredClone(next);shifted[0].speechTurns!.unshift({speakerId:'narrator',text:'Einleitung.'});await assert.rejects(assertProjectManualRoleBindings(p,shifted,p.assets,true),status(409));
 const changed=Buffer.from(wave);changed.writeInt16LE(200,44);await assert.rejects(assertProjectManualRoleBindings(p,next,[{...take,url:asset(changed).url},p.assets[1]],true),status(409));
 await assert.rejects(assertDurableRoleTake(take,turn,undefined),/Szenenrolle/);
 const tampered={...take,studioDelivery:{...take.studioDelivery!,manualScope:{...manual.manualScope!,previousAssetId:'other'}}};await assert.rejects(assertDurableRoleTake(tampered,turn,{projectId:p.id,sceneId:'s',turnIndex:0}),/Nachweis/);
 const identity=await import('../src/zero/memory/roleTakeIdentity.ts');assert.equal(identity.findUniqueQwenRoleTake([take],turn,'Vivian'),undefined);assert.equal(identity.findUniqueQwenRoleTake(p.assets,turn,'Vivian')?.id,'asset-old');
});
test('linked manual bytes reach the existing role mixer and isolated actor timeline, not a replacement synthesis',async t=>{
 const f=await manualReceived(),take=await archiveManual(f),p=f.state.projects[0];const turns=[{...turn,audioAssetId:take.id},{speakerId:'narrator',text:'Es ist Nacht.'}];
 const {renderFilmCast}=await import('../lib/filmCastAudio.ts');const {verifyCastTimeline}=await import('../lib/castTimeline.mjs');const {actorReferenceRanges,writeActorReferenceTrack}=await import('../lib/actorReferenceTrack.ts');
 const previous=Object.getOwnPropertyDescriptor(globalThis,'FileReader');Object.defineProperty(globalThis,'FileReader',{configurable:true,value:class{result='';onload?:()=>void;readAsDataURL(blob:Blob){void blob.arrayBuffer().then(b=>{this.result='data:audio/wav;base64,'+Buffer.from(b).toString('base64');this.onload?.();});}}});t.after(()=>{if(previous)Object.defineProperty(globalThis,'FileReader',previous);else Reflect.deleteProperty(globalThis,'FileReader');});
 const rate=24000;let mixed:Float32Array|undefined;const wrap=(samples:Float32Array)=>({numberOfChannels:1,sampleRate:rate,length:samples.length,duration:samples.length/rate,getChannelData:()=>samples}) as unknown as AudioBuffer;
 const ctx={sampleRate:rate,createBuffer:(_n:number,length:number)=>{mixed=new Float32Array(length);return wrap(mixed);}};
 const decode=async(url:string)=>{if(url==='clip:narrator')return wrap(Float32Array.from({length:2400},(_,i)=>Math.sin(i*.15)*.15));assert.equal(url,take.url);return wrap(Float32Array.from({length:(wave.length-44)/2},(_,i)=>wave.readInt16LE(44+2*i)/32768));};
 const narrate=async(_text:string,_signal:AbortSignal|undefined,speaker:string)=>{assert.equal(speaker,'narrator');return 'clip:narrator';};
 await assert.rejects(renderFilmCast(turns,p.assets,ctx,async()=>assert.fail('wrong slot must fail before decoding'),async()=>assert.fail('no inference'),id=>id,undefined,undefined,false,undefined,false,false,{projectId:p.id,sceneId:'wrong'}),/Szenenrolle/);
 const output=await renderFilmCast(turns,p.assets,ctx,decode,narrate,id=>id,undefined,undefined,false,undefined,false,false,{projectId:p.id,sceneId:'s'});
 assert.ok(output.castTimeline);const verified=await verifyCastTimeline(output.castTimeline,turns,output.audioDataUrl,wrap(mixed!));assert.ok(verified);assert.deepEqual(verified.spans.map((span:{speakerId:string})=>span.speakerId),['mara','narrator']);
 const ranges=actorReferenceRanges('mara',verified.spans,mixed!,rate,0,mixed!.length),isolated=new Float32Array(mixed!.length);writeActorReferenceTrack(mixed!,isolated,0,ranges,1);assert.ok(isolated.subarray(0,ranges[0].end).some(v=>v!==0));assert.ok(isolated.subarray(ranges[0].end).every(v=>v===0));
});

test('automatic series copies retain verified original bytes without becoming a new project provider claim',async()=>{
 const f=await received(),state=await f.ports.load(),take=asset();await completeDirectorRoleAsset(state,'owner',scope,take,now);
 state.projects[0].assets.unshift(take);await f.ports.save(state);
 const continuation:StudioProject={...structuredClone(project),id:'episode-two',assets:[take],scenes:[{...structuredClone(scene),id:'second-scene',speechTurns:[{...turn,audioAssetId:take.id}]}]};
 // The copied asset is local historical media, even after the original project is removed.
 const copiedState={projects:[continuation],automationRuns:[]};assert.deepEqual((await listDirectorRoleRuns(copiedState,'owner',continuation.id)).jobs,[]);
 await assertDurableRoleTake(take,turn,{projectId:continuation.id,sceneId:'second-scene',turnIndex:0});
 const prepared=await prepareQwenCast(continuation,()=>assert.fail('pinned voice'),{synthesize:async()=>assert.fail('no provider call'),save:async()=>assert.fail('no duplicate asset'),validateArchivedTake:async()=>true},undefined,0,false,true);assert.equal(prepared.scenes[0].speechTurns![0].audioAssetId,take.id);
 const altered=Buffer.from(wave);altered.writeInt16LE(500,44);continuation.assets=[{...take,url:asset(altered).url}];
 await assert.rejects(listDirectorRoleRuns(copiedState,'owner',continuation.id),status(409));await assert.rejects(prepareQwenCast(continuation,()=>assert.fail(),{synthesize:async()=>assert.fail(),save:async()=>assert.fail()}),/Archivbytes/);
});
test('manual receipt cannot be silently transferred to another episode or converted to an automatic receipt',async()=>{
 const f=await manualReceived(),take=await archiveManual(f),continuation={...structuredClone(project),id:'episode-two',assets:[take]};
 await assert.rejects(listDirectorRoleRuns({projects:[continuation],automationRuns:[]},'owner',continuation.id),status(409));
 const {manualScope:_removed,...receipt}=take.studioDelivery!;await assert.rejects(assertDurableRoleTake({...take,studioDelivery:receipt},turn,undefined),/Nachweis/);
});

test('manual role receipt cannot be bypassed by a second ID for the identical WAV',async()=>{
 const f=await manualReceived(),take=await archiveManual(f),p=f.state.projects[0];
 const {studioDelivery:_receipt,...legacy}=take;
 const alias={...legacy,id:'alias'};
 const assets=[alias,take];
 const next=structuredClone(p.scenes);next[0].speechTurns![0].audioAssetId=alias.id;
 const {resolveLinkedRoleTake,findUniqueQwenRoleTake}=await import('../src/zero/memory/roleTakeIdentity.ts');
 assert.equal(resolveLinkedRoleTake(assets,next[0].speechTurns![0]),undefined);
 assert.throws(()=>findUniqueQwenRoleTake(assets,turn,'Vivian'),/Widersprüchliche/);
 await assert.rejects(assertProjectManualRoleBindings(p,next,assets,true),status(409));
 const {renderFilmCast}=await import('../lib/filmCastAudio.ts');
 await assert.rejects(renderFilmCast(next[0].speechTurns!,assets,{sampleRate:24000,createBuffer:()=>assert.fail('no mix')},async()=>assert.fail('no decode'),async()=>assert.fail('no synthesis'),id=>id,undefined,undefined,false,undefined,false,false,{projectId:p.id,sceneId:'wrong'}),/passt nicht zur Rolle/);
 // The original, exact manual link remains usable even with a legacy alias.
 const original={...turn,audioAssetId:take.id};assert.equal(resolveLinkedRoleTake(assets,original),take);
 await assertDurableRoleTake(take,original,{projectId:p.id,sceneId:'s',turnIndex:0});
});

test('durable Qwen asset acknowledgement without its receipt cannot finish the journal or dispatch the next role',async t=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage()});t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else Reflect.deleteProperty(globalThis,'localStorage');});
 const p={...structuredClone(project),scenes:[structuredClone(scene),{...structuredClone(scene),id:'s2',index:1,speechTurns:[{...turn,text:'Ein anderer Satz.'}]}]};
 let saved=p;const requested:string[]=[];
 await assert.rejects(prepareQwenCast(p,()=> 'Vivian',{
  synthesize:async(t,_voice,_signal,journal)=>{requested.push(t.text);journal!.begin(true);journal!.accepted('accepted');await journal!.confirmBytes(new Blob([wave],{type:'audio/wav'}));return asset().url;},
  save:async input=>{const a={...input,id:'asset-'+requested.length,createdAt:now};saved={...saved,assets:[...saved.assets,a]};return {asset:a,project:saved};},
 },undefined,12,false,true),/Rollen-Nachweis/);
 assert.deepEqual(requested,[turn.text]);const journal=await createRoleJobJournal(p.id,turn.speakerId,turn.text,'Vivian',undefined,undefined,turn.performance);
 assert.equal(journal.read()?.eventId,'accepted');assert.equal(journal.read()?.archived,undefined);
 // The next page load must not accept the same incomplete archive and spend
 // another role's quota while the durable receipt remains missing.
 await assert.rejects(prepareQwenCast(saved,()=> 'Vivian',{
  synthesize:async()=>assert.fail('no additional synthesis on resume'),save:async()=>assert.fail('no additional save'),
 },undefined,12,false,true),/Rollen-Nachweis/);
 assert.equal(journal.read()?.eventId,'accepted');
});

test('a confirmed durable role is reused across reloads even if an older identical alias precedes it',async t=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage()});t.after(()=>{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else Reflect.deleteProperty(globalThis,'localStorage');});
 const f=await received(),jobs=(await listDirectorRoleRuns(f.state,'owner','p')).jobs;
 const prepared=await prepareQwenCast(f.state.projects[0],()=> 'Vivian',{
  restoreJournal:async j=>j.restore(jobs[0]),
  synthesize:async(_t,_v,_s,j)=>{assert.equal(j?.read()?.eventId,'accepted');return asset().url;},
  save:async input=>{const state=await f.ports.load(),a={...input,id:'asset-a',createdAt:now};await completeDirectorRoleAsset(state,'owner',scope,a,now);state.projects[0].assets.unshift(a);await f.ports.save(state);return {asset:a,project:state.projects[0]};},
 },undefined,0,false,true);
 assert.equal(prepared.scenes[0].speechTurns![0].audioAssetId,'asset-a');
 const take=prepared.assets[0],{studioDelivery:_receipt,...legacy}=take;
 const {resolveLinkedRoleTake}=await import('../src/zero/memory/roleTakeIdentity.ts');
 const malformed={...take,id:'bad-scope',studioDelivery:{...take.studioDelivery,manualScope:null}};
 assert.equal(resolveLinkedRoleTake([take,malformed],{...turn,audioAssetId:take.id}),undefined);
 const reloaded={...f.state.projects[0],assets:[{...legacy,id:'alias'},take]};
 const resumed=await prepareQwenCast(reloaded,()=>assert.fail('pinned voice'),{synthesize:async()=>assert.fail('no new synthesis'),save:async()=>assert.fail('no duplicate asset')},undefined,0,false,true);
 assert.equal(resumed.scenes[0].speechTurns![0].audioAssetId,take.id);
 const journal=await createRoleJobJournal(project.id,turn.speakerId,turn.text,'Vivian',undefined,undefined,turn.performance);
 assert.equal(journal.read()?.assetId,take.id);assert.equal(journal.read()?.archived,true);
 assert.equal(f.calls,1);
});
