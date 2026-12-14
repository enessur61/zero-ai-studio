import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AutomationRun, StudioProject } from '../src/types/zero.ts';
import { executeDirectorClipSubmission, executeDirectorClipEvent, executeDirectorClipFile, assertDirectorClipArchiveBytes, listDirectorClipRuns, confirmDirectorClipArchive, DirectorClipConflict } from '../server/directorClipExecution.ts';
import { ZeroGpuProxyError, type ZeroGpuProxyInput } from '../server/zeroGpuQuota.ts';
import { appendAutomationRun, advanceProjectReview, listStudioWorkspaceTasks, verifiedStudioDelivery } from '../src/zero/kernel/projectReviewScheduler.ts';
import { readStudioWorkspaceTasks } from '../src/zero/studio/localArtifactShelf.ts';
import { presentModelJob } from '../src/zero/kernel/projectModelJob.ts';
import { createDirectorClipJournal, restoreDurableDirectorClips, assertNoUnresolvedClipReservations } from '../lib/directorClipJobs.ts';
import { generateZeroGpuVideo, resumeDirectorZeroGpuVideo } from '../lib/zeroGpuVideo.ts';
import { readZeroGpuResult } from '../lib/zeroGpuResult.ts';
import { productionArchiveId } from '../lib/productionSignature.ts';

const now = '2026-12-12T12:00:00Z';
const scene: StudioProject['scenes'][number] = { id:'s', index:0, title:'Mara', location:'', timeOfDay:'', durationSec:3, cameraMovement:'Statisch', characterIds:[], imagePrompt:'', videoPrompt:'', subtitleText:'', soundCue:'', narrationText:'', dialogueText:'', status:'Entwurf' };
const project:StudioProject = { id:'p', ownerId:'owner', title:'Nachtzug', logline:'', genre:'Thriller', version:3, updatedAt:now, createdAt:now, targetDurationSec:3, concept:'', story:'', screenplay:'', characterIds:[], scenes:[scene], assets:[], snapshots:[], status:'In Produktion', directorMode:'ltx-full' };
const scope={projectId:'p',sceneId:'s',projectVersion:3,projectUpdatedAt:now,signature:'a'.repeat(64)};
const origin='https://lightricks-ltx-2-3.hf.space';
const call=origin+'/gradio_api/call/generate_video';
const path='/gradio_api/file=/tmp/clip.mp4';
const input:ZeroGpuProxyInput={model:'ltx23',method:'POST',target:call,contentType:'application/json',bodyBase64:Buffer.from(JSON.stringify({data:[null,'Move',3,false,42,false,768,512]})).toString('base64')};
const eventInput:ZeroGpuProxyInput={model:'ltx23',method:'GET',target:call+'/accepted',contentType:null,bodyBase64:null};
const fileInput:ZeroGpuProxyInput={...eventInput,target:origin+path};
const active=()=>new AbortController().signal;
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const mp4=Buffer.alloc(1024);mp4.write('ftyp',4);
const makeSse=(url=origin+path)=>`event: heartbeat\r\ndata: null\r\n\r\nevent: complete\ndata: ${JSON.stringify([{video:{url}}])}\n\n`;
class Conflict extends Error {}
type State={projects:StudioProject[];automationRuns:AutomationRun[];memories:[]};
function fixture(){
  let persisted:State={projects:[structuredClone(project)],automationRuns:[],memories:[]};let revision=0;let calls=0;
  const versions=new WeakMap<State,number>();
  const ports={load:async()=>{const copy=structuredClone(persisted);versions.set(copy,revision);return copy;},save:async(state:State)=>{if(versions.get(state)!==revision)throw new Conflict();persisted=structuredClone(state);revision++;},isConflict:(e:unknown)=>e instanceof Conflict,now:()=>now,archiveExists:async(_id:string,_projectId:string)=>false,invoke:async()=>{calls++;assert.equal(persisted.automationRuns[0].status,'läuft');return Response.json({event_id:'accepted'});}};
  return {ports,get state(){return structuredClone(persisted);},get calls(){return calls;},mutate:(fn:(state:State)=>void)=>{fn(persisted);revision++;}};
}
function storage(){const data=new Map<string,string>();return {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};}
const status=(n:number)=>(e:unknown)=>e instanceof DirectorClipConflict&&e.status===n;

async function archived(){return {id:await productionArchiveId('p','s',scope.signature),projectId:'p',sceneId:'s',jobId:null,contentType:'video/mp4' as const,sizeBytes:mp4.length,sha256:digest(mp4),createdAt:now,payload:Buffer.from(mp4)};}

test('CAS claim prevents cross-device and concurrent submission, including ACK save conflict',async()=>{
  const f=fixture();let conflict=true;
  const ports={...f.ports,save:async(state:State)=>{if(conflict&&state.automationRuns[0]?.execution?.directorClip?.eventId){conflict=false;f.mutate(()=>{});throw new Conflict();}await f.ports.save(state);}};
  const results=await Promise.allSettled([executeDirectorClipSubmission('owner',scope,input,ports,active()),executeDirectorClipSubmission('owner',scope,input,ports,active())]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.calls,1);
  assert.equal(f.state.automationRuns.length,1);
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].eventId,'accepted');
  const rejected=results.find(r=>r.status==='rejected');assert.ok(rejected&&rejected.status==='rejected'&&status(409)(rejected.reason));
  await assert.rejects(executeDirectorClipSubmission('owner',{...scope,signature:'b'.repeat(64)},input,ports,active()),status(409));assert.equal(f.calls,1);
});
test('foreign, stale, malformed, mismatched and already archived requests do not reserve or invoke',async()=>{
  const f=fixture();
  await assert.rejects(executeDirectorClipSubmission('foreign',scope,input,f.ports,active()),status(404));
  await assert.rejects(executeDirectorClipSubmission('owner',{...scope,projectVersion:2},input,f.ports,active()),status(409));
  await assert.rejects(executeDirectorClipSubmission('owner',scope,{...input,bodyBase64:'bad'},f.ports,active()),status(400));
  await assert.rejects(executeDirectorClipSubmission('owner',scope,{...input,target:call+'/fake'},f.ports,active()),status(400));
  await assert.rejects(executeDirectorClipSubmission('owner',scope,input,{...f.ports,archiveExists:async()=>true},active()),status(409));
  assert.equal(f.calls,0);assert.equal(f.state.automationRuns.length,0);
});
test('ambiguous outcome survives reload, retention, revision changes and cannot be scheduled again',async()=>{
  const f=fixture();let dispatches=0;
  await assert.rejects(executeDirectorClipSubmission('owner',scope,input,{...f.ports,invoke:async()=>{dispatches++;throw new Error('lost response');}},active()),/lost response/);
  f.mutate(state=>{for(let i=0;i<30;i++)state.automationRuns=appendAutomationRun(state.automationRuns,{id:`old-${i}`,goal:'old',status:'abgeschlossen',steps:[],createdAt:now});state.projects[0].version=4;});
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].eventId,undefined);
  await assert.rejects(executeDirectorClipSubmission('owner',{...scope,projectVersion:4},input,f.ports,active()),status(409));
  const s=storage();restoreDurableDirectorClips('p',project.scenes,listDirectorClipRuns(f.state,'owner','p').jobs,s);
  await assert.rejects(assertNoUnresolvedClipReservations('p',project.scenes,[],undefined,s),/Status des vorherigen Videoauftrags unbekannt/);
  assert.equal(await advanceProjectReview(f.state,now),undefined);assert.equal(dispatches,1);assert.equal(f.calls,0);
});
test('only the proven local pre-submission rejection releases the durable claim',async()=>{
  const f=fixture();
  await assert.rejects(executeDirectorClipSubmission('owner',scope,input,{...f.ports,invoke:async()=>{throw new ZeroGpuProxyError(403,'quota','quota');}},active()),ZeroGpuProxyError);
  assert.equal(f.state.automationRuns[0].status,'fehler');assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs.length,0);
  await executeDirectorClipSubmission('owner',scope,input,f.ports,active());assert.equal(f.calls,1);
  const g=fixture();const result=await executeDirectorClipSubmission('owner',scope,input,{...g.ports,invoke:async()=>new Response('',{status:429})},active());assert.equal(result.status,429);assert.equal(g.state.automationRuns[0].status,'läuft');
});
test('exact event stream forwards original heartbeats and persists path before completion; wrong events never read provider',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());let reads=0;
  const ports={...f.ports,invoke:async()=>{reads++;return new Response(makeSse(),{headers:{'content-type':'text/event-stream'}});}};
  await assert.rejects(executeDirectorClipEvent('owner',scope,{...eventInput,target:call+'/other'},ports,active()),status(409));
  await assert.rejects(executeDirectorClipEvent('foreign',scope,eventInput,ports,active()),status(404));
  const response=await executeDirectorClipEvent('owner',scope,eventInput,ports,active());
  assert.equal(await response.text(),makeSse());assert.equal(reads,1);
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,path);
  const s=storage();restoreDurableDirectorClips('p',project.scenes,listDirectorClipRuns(f.state,'owner','p').jobs,s);
  const local=createDirectorClipJournal('p','s',s).read()!;assert.equal(local.eventId,'accepted');assert.equal(local.resultPath,path);assert.equal(local.serverBacked,true);
  assert.throws(()=>restoreDurableDirectorClips('p',project.scenes,[{...listDirectorClipRuns(f.state,'owner','p').jobs[0],resultPath:'/gradio_api/file=/tmp/other.mp4'}],s),/widersprechen/);
});
test('path conflict, malicious origin and failed persistence cannot release a terminal stream',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  const invalid=await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(makeSse('https://outside.test'+path))},active());
  await assert.rejects(readZeroGpuResult(invalid,active()));assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,undefined);
  const blocked=await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,save:async()=>{throw new Error('save failed');},invoke:async()=>new Response(makeSse())},active());
  await assert.rejects(readZeroGpuResult(blocked,active()));assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,undefined);
});
test('incomplete streams and signed URLs do not publish reusable file paths; conflicting replay is rejected',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  const fetchEvent=(body:string)=>executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(body)},active());
  await assert.rejects(readZeroGpuResult(await fetchEvent('event: heartbeat\ndata: null\n\n'),active()));
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,undefined);
  await readZeroGpuResult(await fetchEvent(makeSse(origin+path+'?token=private')),active());
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,undefined);
  assert.equal(JSON.stringify(f.state).includes('token=private'),false);
  await assert.rejects(readZeroGpuResult(await fetchEvent(makeSse()),active()));
  await assert.rejects(readZeroGpuResult(await fetchEvent(makeSse(origin+'/gradio_api/file=/tmp/other.mp4')),active()));
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,undefined);
  assert.ok(f.state.automationRuns[0].execution!.directorClip!.resultUrlDigest);
  const signedInput={...fileInput,target:origin+path+'?token=private'};
  await assert.rejects(executeDirectorClipFile('owner',scope,fileInput,{...f.ports,invoke:async()=>assert.fail('wrong signed URL')},active()),status(409));
  const response=await executeDirectorClipFile('owner',scope,signedInput,{...f.ports,invoke:async()=>new Response(mp4)},active());
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),mp4);
  assert.equal(JSON.stringify(f.state).includes('token=private'),false);
});
test('classified terminal provider rejection releases only an unresolved event, never an unknown or conflicting result',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  const event=(message:string)=>executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response('event: error\ndata: '+JSON.stringify(message)+'\n\n')},active());
  await assert.rejects(readZeroGpuResult(await event('unknown server failure'),active()));
  assert.equal(f.state.automationRuns[0].status,'läuft');
  await assert.rejects(readZeroGpuResult(await event('ZeroGPU quota exceeded'),active()));
  assert.equal(f.state.automationRuns[0].status,'fehler');
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs.length,0);
  await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  await readZeroGpuResult(await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(makeSse())},active()),active());
  await assert.rejects(readZeroGpuResult(await event('queue is full'),active()));
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,path);
  assert.equal(f.calls,2);
});
test('archive completion requires exact owned SHA-256 bytes, never exposes generic model artifact',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());const archive=await archived();
  await assert.rejects(confirmDirectorClipArchive('foreign',scope,{...f.ports,readArchive:async()=>archive}),status(404));
  await assert.rejects(confirmDirectorClipArchive('owner',{...scope,signature:'b'.repeat(64)},{...f.ports,readArchive:async()=>archive}),status(409));
  for(const a of [null,{...archive,sceneId:'other'},{...archive,payload:Buffer.alloc(1024)},{...archive,sha256:'b'.repeat(64)}])await assert.rejects(confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>a}),status(409));
  assert.equal(f.state.automationRuns[0].status,'läuft');
  await assert.rejects(confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>archive}),status(409));
  await readZeroGpuResult(await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(makeSse())},active()),active());
  const bytes=await executeDirectorClipFile('owner',scope,fileInput,{...f.ports,invoke:async()=>new Response(mp4)},active());
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),mp4);
  const result=await confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>archive});assert.deepEqual(result,{confirmed:true,reused:false});
  const run=f.state.automationRuns[0];assert.equal(run.status,'abgeschlossen');assert.equal(run.execution!.directorClip!.archive!.sha256,archive.sha256);
  assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs.length,0);
  await assert.rejects(confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>null}),status(409));
  assert.deepEqual(await confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>archive}),{confirmed:true,reused:true});
  assert.equal(verifiedStudioDelivery(run,project,'owner'),undefined);
  assert.equal(presentModelJob(run,project).execution?.directorClip,undefined);
  const [task]=readStudioWorkspaceTasks(listStudioWorkspaceTasks(f.state,'owner'));assert.equal(task.directorClip,true);assert.equal(task.completedSteps,2);
});
test('actual video adapter traverses durable proxy ports and resumes on fresh browser using only confirmed file GET',async()=>{
  const f=fixture();const trace:string[]=[];const s=storage();const journal=createDirectorClipJournal('p','s',s);
  const fetcher:typeof fetch=async(url,init)=>{
    if(String(url).startsWith('/api/zero-gpu/quota?'))return Response.json({status:'available',model:'ltx23',requiredGpuSeconds:75,remainingGpuSeconds:300,accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'});
    assert.equal(String(url),'/api/zero-gpu/provider');
    const request=JSON.parse(String(init?.body)) as ZeroGpuProxyInput&{directorClip?:typeof scope};trace.push(request.method+' '+request.target);
    if(request.target.endsWith('/runtime'))return new Response(JSON.stringify({stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}}),{headers:{'x-ratelimit-remaining':'10'}});
    if(request.target.endsWith('/info'))return Response.json({named_endpoints:{'/generate_video':{parameters:['input_image','prompt','duration','enhance_prompt','seed','randomize_seed','height','width'].map(parameter_name=>({parameter_name}))}}});
    if(request.target===call){assert.deepEqual(request.directorClip,scope);return executeDirectorClipSubmission('owner',request.directorClip,request,f.ports,init?.signal??active());}
    if(request.target===eventInput.target){assert.deepEqual(request.directorClip,scope);return executeDirectorClipEvent('owner',request.directorClip,request,{...f.ports,invoke:async()=>new Response(makeSse())},init?.signal??active());}
    assert.equal(request.target,origin+path);assert.deepEqual(request.directorClip,scope);return executeDirectorClipFile('owner',scope,request,{...f.ports,invoke:async()=>new Response(mp4)},init?.signal??active());
  };
  const clip=await generateZeroGpuVideo({model:'ltx23',prompt:'Move the actor'},undefined,fetcher,{
    begin:endpoint=>journal.begin(scope.signature,'ltx23',endpoint),accepted:eventId=>{assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].eventId,eventId);journal.accepted(scope.signature,eventId);},
    result:resultPath=>{assert.equal(listDirectorClipRuns(f.state,'owner','p').jobs[0].resultPath,resultPath);journal.result(scope.signature,resultPath);},rejected:()=>journal.clear(scope.signature),
  },scope);
  assert.equal(clip.size,mp4.length);assert.equal(f.calls,1);
  const fresh=storage();restoreDurableDirectorClips('p',project.scenes,listDirectorClipRuns(f.state,'owner','p').jobs,fresh);
  trace.length=0;const resumed=await resumeDirectorZeroGpuVideo(createDirectorClipJournal('p','s',fresh).read()!,undefined,fetcher,undefined,scope);
  assert.equal(digest(Buffer.from(await resumed.arrayBuffer())),digest(mp4));assert.deepEqual(trace,['GET '+origin+path]);assert.equal(f.calls,1);
});

test('audio-driven LTX adapter preserves exact reference uploads and resumes an accepted event without reupload or inference',async()=>{
  const f=fixture(),trace:string[]=[];const s=storage(),journal=createDirectorClipJournal('p','s',s);
  const audioOrigin='https://naicoi-ltx25-image-audio-to-video.hf.space';
  const endpoint='/ltx25_image_audio_to_video_generate',submit=audioOrigin+'/gradio_api/call'+endpoint;
  const names=['prompt','image','audio','aspect_ratio','resolution','seed','loras'];
  const wav=Buffer.alloc(44+16000);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(i%4===0?1024:-1024,i);
  let interrupt=true,uploads=0;
  const fetcher:typeof fetch=async(url,init)=>{
    if(String(url).startsWith('/api/zero-gpu/quota?'))return Response.json({status:'available',model:'ltx25audio',requiredGpuSeconds:92,remainingGpuSeconds:300,accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'});
    assert.equal(String(url),'/api/zero-gpu/provider');
    const request=JSON.parse(String(init?.body)) as ZeroGpuProxyInput&{directorClip?:typeof scope};trace.push(request.method+' '+request.target);
    if(request.target.endsWith('/runtime'))return Response.json({stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}});
    if(request.target.endsWith('/info'))return Response.json({named_endpoints:{[endpoint]:{parameters:names.map(parameter_name=>({parameter_name}))}}});
    if(request.target.endsWith('/upload')){assert.equal(request.directorClip,undefined);return Response.json([++uploads===1?'/tmp/reference.jpg':'/tmp/speech.wav']);}
    if(request.target===submit){
      assert.deepEqual(request.directorClip,scope);
      const args=JSON.parse(Buffer.from(request.bodyBase64!,'base64').toString('utf8')).data;
      assert.equal(args[0],'Speak softly');assert.equal(args[1].path,'/tmp/reference.jpg');assert.equal(args[2].path,'/tmp/speech.wav');
      return executeDirectorClipSubmission('owner',scope,request,f.ports,init?.signal??active());
    }
    if(request.target===submit+'/accepted'){
      assert.deepEqual(request.directorClip,scope);
      if(interrupt)throw new TypeError('connection interrupted');
      return executeDirectorClipEvent('owner',scope,request,{...f.ports,invoke:async()=>new Response(makeSse(audioOrigin+path))},init?.signal??active());
    }
    assert.equal(request.target,audioOrigin+path);assert.deepEqual(request.directorClip,scope);return executeDirectorClipFile('owner',scope,request,{...f.ports,invoke:async()=>new Response(mp4)},init?.signal??active());
  };
  await assert.rejects(generateZeroGpuVideo({model:'ltx25audio',prompt:'Speak softly',image:new Blob(['fixture image'],{type:'image/jpeg'}),audio:new Blob([new Uint8Array(wav)],{type:'audio/wav'})},undefined,fetcher,{
    begin:e=>journal.begin(scope.signature,'ltx25audio',e),accepted:e=>journal.accepted(scope.signature,e),result:p=>journal.result(scope.signature,p),rejected:()=>journal.clear(scope.signature),
  },scope));
  assert.equal(uploads,2);assert.equal(f.calls,1);const fresh=storage();
  restoreDurableDirectorClips('p',project.scenes,listDirectorClipRuns(f.state,'owner','p').jobs,fresh);
  const job=createDirectorClipJournal('p','s',fresh).read()!;assert.equal(job.endpoint,endpoint);assert.equal(job.eventId,'accepted');assert.equal(job.model,'ltx25audio');
  interrupt=false;trace.length=0;const resumed=await resumeDirectorZeroGpuVideo(job,undefined,fetcher,undefined,scope);
  assert.deepEqual(trace,['GET '+submit+'/accepted','GET '+audioOrigin+path]);assert.equal(digest(Buffer.from(await resumed.arrayBuffer())),digest(mp4));assert.equal(uploads,2);assert.equal(f.calls,1);
});


test('provider bytes persist before delivery, and later changed bytes cannot replace the receipt or enter the archive',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  const altered=Buffer.from(mp4);altered[100]=17;
  let reads=0;
  const ports={...f.ports,invoke:async()=>{reads++;return new Response(mp4,{headers:{'content-type':'video/mp4','content-length':String(mp4.length)}});}};
  await assert.rejects(executeDirectorClipFile('owner',scope,fileInput,ports,active()),status(409));
  await readZeroGpuResult(await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(makeSse())},active()),active());
  await assert.rejects(executeDirectorClipFile('foreign',scope,fileInput,ports,active()),status(404));
  await assert.rejects(executeDirectorClipFile('owner',scope,{...fileInput,target:origin+path+'?wrong=1'},ports,active()),status(409));
  assert.throws(()=>assertDirectorClipArchiveBytes(f.state,'owner','p','s',scope.signature,mp4,'video/mp4'),status(409));
  await assert.rejects(executeDirectorClipFile('owner',scope,fileInput,{...ports,save:async()=>{throw new Error('receipt storage failed');}},active()),/receipt storage failed/);
  assert.equal(f.state.automationRuns[0].execution!.directorClip!.providerBytes,undefined);
  const response=await executeDirectorClipFile('owner',scope,fileInput,ports,active());
  assert.deepEqual(f.state.automationRuns[0].execution!.directorClip!.providerBytes,{sha256:digest(mp4),sizeBytes:mp4.length,contentType:'video/mp4'});
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),mp4);
  await assert.rejects(executeDirectorClipFile('owner',scope,fileInput,{...ports,invoke:async()=>new Response(altered)},active()),status(409));
  assert.throws(()=>assertDirectorClipArchiveBytes(f.state,'owner','p','s',scope.signature,altered,'video/mp4'),status(409));
  assert.doesNotThrow(()=>assertDirectorClipArchiveBytes(f.state,'owner','p','s',scope.signature,mp4,'video/mp4'));
  const archive=await archived();
  await assert.rejects(confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>({...archive,sha256:digest(altered),payload:altered})}),status(409));
  await confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>archive});
  await assert.rejects(confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>({...archive,sha256:digest(altered),payload:altered})}),status(409));
  assert.equal(reads,2);assert.equal(f.calls,1);
});
test('partial, malformed and length-mismatched provider downloads cannot establish provenance',async()=>{
  const f=fixture();await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  await readZeroGpuResult(await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(makeSse())},active()),active());
  for(const make of [()=>new Response(mp4,{status:206,headers:{'content-range':'bytes 0-1023/2048'}}),()=>new Response(mp4,{headers:{'content-length':'2048'}}),()=>new Response(mp4,{headers:{'content-type':'text/html'}}),()=>new Response(Buffer.alloc(1024)),()=>new Response(mp4,{headers:{'content-length':String(21*1024*1024)}})]){
    await assert.rejects(executeDirectorClipFile('owner',scope,fileInput,{...f.ports,invoke:async()=>make()},active()),status(409));
    assert.equal(f.state.automationRuns[0].execution!.directorClip!.providerBytes,undefined);
  }
});
test('an older open archive can gain evidence from one exact file GET, while unbound historical archives remain readable',async()=>{
  const f=fixture();const archive=await archived();
  assert.deepEqual(await confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>archive}),{confirmed:true,reused:true});
  await executeDirectorClipSubmission('owner',scope,input,f.ports,active());
  await readZeroGpuResult(await executeDirectorClipEvent('owner',scope,eventInput,{...f.ports,invoke:async()=>new Response(makeSse())},active()),active());
  let reads=0;
  const ports={...f.ports,readArchive:async()=>archive,signal:active(),recoverProviderFile:async(request:ZeroGpuProxyInput)=>{reads++;assert.deepEqual(request,fileInput);return new Response(mp4);}};
  assert.deepEqual(await confirmDirectorClipArchive('owner',scope,ports),{confirmed:true,reused:false});
  assert.deepEqual(await confirmDirectorClipArchive('owner',scope,ports),{confirmed:true,reused:true});
  assert.equal(reads,1);assert.equal(f.calls,1);
});

test('standalone LTX and SadTalker share the same scene claim, receipt and archive gate but not Director scope',async()=>{
  const studioScope={...scope,surface:'video-studio' as const};
  for(const [model,base,endpoint] of [['ltx25','https://lightricks-ltx-2-5.hf.space','/run'],['sadtalker','https://henrybit-sadtalker-demo.hf.space','/generate']] as const){
    const f=fixture(),submit={...input,model,target:base+'/gradio_api/call'+endpoint};
    await assert.rejects(executeDirectorClipSubmission('owner',scope,submit,f.ports,active()),status(400));
    await executeDirectorClipSubmission('owner',studioScope,submit,f.ports,active());
    await assert.rejects(executeDirectorClipSubmission('owner',scope,input,f.ports,active()),status(409));
    const event={...eventInput,model,target:submit.target+'/accepted'},file={...fileInput,model,target:base+path};
    const eventPorts={...f.ports,invoke:async()=>new Response(makeSse(base+path))};
    await assert.rejects(executeDirectorClipEvent('owner',scope,event,eventPorts,active()),status(409));
    await readZeroGpuResult(await executeDirectorClipEvent('owner',studioScope,event,eventPorts,active()),active());
    const filePorts={...f.ports,invoke:async()=>new Response(mp4)};
    await assert.rejects(executeDirectorClipFile('owner',scope,file,filePorts,active()),status(409));
    const response=await executeDirectorClipFile('owner',studioScope,file,filePorts,active());assert.deepEqual(Buffer.from(await response.arrayBuffer()),mp4);
    const fresh=storage();restoreDurableDirectorClips('p',project.scenes,listDirectorClipRuns(f.state,'owner','p').jobs,fresh);
    assert.equal(createDirectorClipJournal('p','s',fresh).read()!.surface,'video-studio');
    const archive=await archived();await assert.rejects(confirmDirectorClipArchive('owner',scope,{...f.ports,readArchive:async()=>archive}),status(409));
    await confirmDirectorClipArchive('owner',studioScope,{...f.ports,readArchive:async()=>archive});assert.equal(f.calls,1);
  }
});

test('Video Studio resumes SadTalker after a lost connection, archives exact bytes, and then reuses them without another provider call',async()=>{
  const {executeStudioSceneVideo,prepareStudioSceneClipHandoff}=await import('../lib/studioVideoJob.ts');
  const f=fixture(),base='https://henrybit-sadtalker-demo.hf.space',submit=base+'/gradio_api/call/generate';
  const audio=Buffer.alloc(44+16000);audio.write('RIFF',0);audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(16000,40);for(let i=44;i<audio.length;i+=2)audio.writeInt16LE(i%4===0?1024:-1024,i);
  const modelInput={model:'sadtalker' as const,prompt:'',image:new Blob(['portrait'],{type:'image/jpeg'}),audio:new Blob([new Uint8Array(audio)],{type:'audio/wav'}),seed:42};
  const trace:string[]=[];let uploads=0,interrupted=true,referenceReviews=0,archive:Awaited<ReturnType<typeof archived>>|undefined;
  const revision={id:project.id,ownerId:project.ownerId,version:project.version,updatedAt:project.updatedAt};
  const fetcher:typeof fetch=async(url,init)=>{
    if(String(url).startsWith('/api/zero-gpu/quota?'))return Response.json({status:'available',model:'sadtalker',requiredGpuSeconds:115,remainingGpuSeconds:300,accountType:'free',overquotaUsed:0,resetAt:null,reason:'available'});
    const request=JSON.parse(String(init?.body)) as ZeroGpuProxyInput&{directorClip?:typeof scope&{surface?:'video-studio'}};trace.push(request.method+' '+request.target);
    const signal=init?.signal??active();
    if(request.target.endsWith('/runtime'))return Response.json({stage:'RUNNING',hardware:{current:'zero-a10g',requested:'zero-a10g'}});
    if(request.target.endsWith('/info'))return Response.json({named_endpoints:{'/generate':{parameters:['source_image','driven_audio','preprocess','still_mode','pose_style','expression_scale'].map(parameter_name=>({parameter_name}))}}});
    if(request.target.endsWith('/upload'))return Response.json([`/tmp/reference-${++uploads}`]);
    assert.equal(request.directorClip?.surface,'video-studio');
    if(request.target===submit)return executeDirectorClipSubmission('owner',request.directorClip,request,f.ports,signal);
    if(request.target===submit+'/accepted'){
      if(interrupted)throw new Error('lost connection');
      return executeDirectorClipEvent('owner',request.directorClip,request,{...f.ports,invoke:async()=>new Response(makeSse(base+path))},signal);
    }
    assert.equal(request.target,base+path);return executeDirectorClipFile('owner',request.directorClip,request,{...f.ports,invoke:async()=>new Response(mp4)},signal);
  };
  const ports={fetcher,reviewReference:async(ref:{image?:Blob;allowFeatureless?:boolean})=>{referenceReviews++;assert.equal(ref.image,modelInput.image);assert.equal(ref.allowFeatureless,false);},readState:async()=>({jobs:listDirectorClipRuns(f.state,'owner','p').jobs,assets:archive?[archive]:[],projectRevision:revision,archiveRevision:revision}),readArchive:async()=>new Blob([new Uint8Array(archive!.payload)],{type:'video/mp4'}),review:async(blob:Blob)=>{assert.equal(digest(Buffer.from(await blob.arrayBuffer())),digest(mp4));return {short:true};},archive:async(blob:Blob,signature:string)=>{
    const payload=Buffer.from(await blob.arrayBuffer());assertDirectorClipArchiveBytes(f.state,'owner','p','s',signature,payload,'video/mp4');archive={...await archived(),id:await productionArchiveId('p','s',signature),payload};return archive;
  },confirm:async(s:unknown)=>{await confirmDirectorClipArchive('owner',s,{...f.ports,readArchive:async()=>archive??null});}};
  await assert.rejects(executeStudioSceneVideo(project,'s',modelInput,{...ports,reviewReference:async()=>{throw new Error('blank reference');}},undefined,storage()),/blank reference/);
  assert.equal(uploads,0); assert.equal(f.calls,0); assert.equal(trace.length,0);
  let inventories=0;
  await assert.rejects(executeStudioSceneVideo(project,'s',modelInput,{...ports,reviewReference:async()=>{},readState:async()=>({...await ports.readState(),...(++inventories===2&&{projectRevision:{...revision,version:revision.version+1}})})},undefined,storage()),/veraendert/);
  assert.equal(f.calls,0); assert.equal(trace.length,0);
  await assert.rejects(executeStudioSceneVideo(project,'s',modelInput,ports,undefined,storage()));
  assert.equal(referenceReviews,1); assert.equal(uploads,2);assert.equal(f.calls,1);interrupted=false;trace.length=0;
  await assert.rejects(executeStudioSceneVideo(project,'s',{...modelInput,image:new Blob(['changed'],{type:'image/jpeg'})},ports,undefined,storage()),/anderer Szenenauftrag/);
  assert.equal(trace.length,0);
  const recovered=await prepareStudioSceneClipHandoff('p','s',{kind:'model',execute:()=>executeStudioSceneVideo(project,'s',modelInput,ports,undefined,storage())},()=>{});assert.equal(recovered.reused,false);assert.equal(recovered.review.short,true);assert.equal(recovered.videoUrl,`/api/projects/p/videos/${archive!.id}`);
  assert.deepEqual(trace,['GET '+submit+'/accepted','GET '+base+path]);assert.equal(uploads,2);assert.equal(f.calls,1);
  trace.length=0;
  assert.equal((await executeStudioSceneVideo(project,'s',modelInput,{...ports,missingOnly:true},undefined,storage())).reused,true);assert.equal(trace.length,0);
  await assert.rejects(executeStudioSceneVideo(project,'s',modelInput,{...ports,readArchive:async()=>new Blob([new Uint8Array(1024)],{type:'video/mp4'})},undefined,storage()),/archivbytes verändert/);
  assert.equal(f.calls,1); assert.equal(referenceReviews,1);
});

test('director cannot reserve a mismatching archived scene; explicit Video Studio can still make a distinct take',async()=>{
  const f=fixture();
  const oldId=await productionArchiveId('p','s','b'.repeat(64));
  const archiveExists=async(id:string,projectId:string,sceneId?:string)=>projectId==='p'&&(id===oldId||sceneId==='s');
  await assert.rejects(executeDirectorClipSubmission('owner',scope,input,{...f.ports,archiveExists},active()),status(409));
  assert.equal(f.calls,0);assert.equal(f.state.automationRuns.length,0);
  await executeDirectorClipSubmission('owner',{...scope,surface:'video-studio'},input,{...f.ports,archiveExists},active());
  assert.equal(f.calls,1);
});


test('automatic batch preserves a different existing take without invoking a provider',async()=>{
  const {executeStudioSceneVideo}=await import('../lib/studioVideoJob.ts');
  const asset=await archived(),revision={id:project.id,ownerId:project.ownerId,version:project.version,updatedAt:project.updatedAt};
  const forbidden=async():Promise<never>=>assert.fail('automatic new take or archive mutation');
  await assert.rejects(executeStudioSceneVideo(project,'s',{model:'ltx23',prompt:'New take',seed:42},{missingOnly:true,readState:async()=>({jobs:[],assets:[asset],projectRevision:revision,archiveRevision:revision}),readArchive:forbidden,review:forbidden,archive:forbidden,confirm:forbidden,fetcher:forbidden},active(),storage()),/bereits einen Archivclip/);
});

test('manual handoff archives once and stale or foreign results cannot be attached',async()=>{
  const {prepareStudioSceneClipHandoff}=await import('../lib/studioVideoJob.ts');
  const asset=await archived(),file=new Blob([new Uint8Array(mp4)],{type:'video/mp4'});
  let current=true, reviews=0,uploads=0;
  const check=()=>{if(!current)throw new DOMException('Stale cut','AbortError');};
  const source={kind:'file' as const,file,review:async()=>{reviews++;return {short:false};},archive:async()=>{uploads++;return asset;}};
  const result=await prepareStudioSceneClipHandoff('p','s',source,check);
  assert.equal(result.videoUrl,`/api/projects/p/videos/${asset.id}`);assert.equal(reviews,1);assert.equal(uploads,1);
  await assert.rejects(prepareStudioSceneClipHandoff('p','s',{...source,review:async()=>{current=false;return {short:false};}},check),{name:'AbortError'});assert.equal(uploads,1);
  current=true;
  await assert.rejects(prepareStudioSceneClipHandoff('p','s',{kind:'model',execute:async()=>{current=false;return {asset,review:{short:false},reused:false};}},check),{name:'AbortError'});
  current=true;
  await assert.rejects(prepareStudioSceneClipHandoff('p','s',{kind:'model',execute:async()=>({asset:{...asset,projectId:'foreign'},review:{short:false},reused:true})},check),/Cliparchiv stimmt nicht/);
});

test('cut inventory protects archived, pending and local clips; invalid or stale inventory fails closed',async()=>{
  const {readEditorCutProtection}=await import('../lib/studioVideoJob.ts');
  const p={...project,scenes:[scene,{...scene,id:'pending'},{...scene,id:'local'},{...scene,id:'empty'}]};
  const revision={id:p.id,ownerId:p.ownerId,version:p.version,updatedAt:p.updatedAt};
  const state={jobs:[{sceneId:'pending',signature:scope.signature,model:'ltx23',endpoint:'/generate_video'}],assets:[await archived()],projectRevision:revision,archiveRevision:revision};
  const local:string[]=[];
  const ports={readState:async()=>state,hasLocal:async(_projectId:string,id:string)=>{local.push(id);return id==='local';}};
  assert.deepEqual([...await readEditorCutProtection(p,ports)],['s','pending','local']);assert.deepEqual(local,['local','empty']);
  await assert.rejects(readEditorCutProtection(p,{...ports,readState:async()=>({...state,archiveRevision:{...revision,version:1}})}));
  await assert.rejects(readEditorCutProtection(p,{...ports,readState:async()=>({...state,assets:[{...state.assets[0],projectId:'foreign'}]})}));
  await assert.rejects(readEditorCutProtection(p,{...ports,hasLocal:async()=>{throw new Error('unavailable');}}),/unavailable/);
});


test('automatic batch requires an empty confirmed local inventory before new inference',async()=>{
  const {executeStudioSceneVideo}=await import('../lib/studioVideoJob.ts');
  const revision={id:project.id,ownerId:project.ownerId,version:project.version,updatedAt:project.updatedAt};
  const forbidden=async():Promise<never>=>assert.fail('automatic new take or archive mutation');
  const ports={missingOnly:true,readState:async()=>({jobs:[],assets:[],projectRevision:revision,archiveRevision:revision}),readArchive:forbidden,review:forbidden,archive:forbidden,confirm:forbidden,fetcher:forbidden};
  const input={model:'ltx23' as const,prompt:'New take',seed:42};
  await assert.rejects(executeStudioSceneVideo(project,'s',input,ports,active(),storage()),/Lokaler Archivstatus nicht bestätigt/);
  await assert.rejects(executeStudioSceneVideo(project,'s',input,{...ports,hasLocal:async()=>true},active(),storage()),/lokalen Archivclip/);
  await assert.rejects(executeStudioSceneVideo(project,'s',input,{...ports,hasLocal:async()=>{throw new Error('Local archive unavailable');}},active(),storage()),/Local archive unavailable/);
});


test('saved scoped Director rejects forbidden audio or missing required lip-sync before durable reservation', async()=>{
  const audioInput:ZeroGpuProxyInput={...input,model:'ltx25audio',target:'https://naicoi-ltx25-image-audio-to-video.hf.space/gradio_api/call/generate'};
  const scoped=(idea:string)=>{
    const f=fixture();
    f.mutate(state=>{state.projects[0].directorInput={idea,characterId:'a',offlineOnly:false,generateImages:false,roleDialogue:true,mixProjectMusic:false,sendClipReferences:true,sendAudioReferences:true,lipSyncScopeVersion:1};state.projects[0].scenes[0]={...scene,characterIds:['a'],speechTurns:[{speakerId:'a',text:'Hallo.'}],dialogueText:'Hallo.'};});
    return f;
  };
  for(const [idea,request] of [['Szene 1: keine Lippenanimation.',audioInput],['Szene 1: mit Lip-Sync.',input]] as const){
    const f=scoped(idea);await assert.rejects(executeDirectorClipSubmission('owner',scope,request,f.ports,active()),status(409));assert.equal(f.calls,0);assert.equal(f.state.automationRuns.length,0);
  }
  const f=scoped('Szene 1: keine Lippenanimation.');await executeDirectorClipSubmission('owner',scope,input,f.ports,active());assert.equal(f.calls,1);
  const g=scoped('Szene 1: mit Lip-Sync.');await executeDirectorClipSubmission('owner',scope,audioInput,g.ports,active());assert.equal(g.calls,1);
});
