import { createDirectorClipJournal, restoreDurableDirectorClips, withDirectorClipJobLock } from './directorClipJobs.ts';
import { readDurableDirectorClips, type DirectorClipScope } from './directorClipScope.ts';
import { assertClipArchiveRevision, signedArchiveIdentity } from './fullSceneClips.ts';
import { productionArchiveId, productionMediaDigest, productionSignature } from './productionSignature.ts';
import { requireClipByteIdentity, sameClipByteIdentity } from './projectVideoDecodeSource.ts';
import { generateZeroGpuVideo, resumeDirectorZeroGpuVideo, type ZeroGpuVideoInput } from './zeroGpuVideo.ts';
import type { ImportedSceneClip } from './sceneClipImport.ts';
import type { StudioProject } from '../src/types/zero.ts';

type ProjectRevision = Pick<StudioProject,'id'|'ownerId'|'version'|'updatedAt'|'scenes'>;
type Archive = ImportedSceneClip & {productionSignature?:string};
type StoragePort = Pick<Storage,'getItem'|'setItem'|'removeItem'>;

/** The editor and Director share a single scene journal and server claim. The
 * editor's separate production signature prevents accidentally using a short
 * portrait as a Director full-scene cut. All providers retain existing gates. */
export async function executeStudioSceneVideo<R>(project:ProjectRevision,sceneId:string,input:ZeroGpuVideoInput,ports:{
  readState:()=>Promise<{jobs:unknown;assets:Archive[];projectRevision:unknown;archiveRevision:unknown}>;
  readArchive:(asset:Archive)=>Promise<Blob>;
  review:(blob:Blob)=>Promise<R>;
  archive:(blob:Blob,signature:string)=>Promise<Archive>;
  confirm:(scope:DirectorClipScope)=>Promise<void>;
  fetcher?:typeof fetch;
},signal?:AbortSignal,storage?:StoragePort):Promise<{asset:Archive;review:R;reused:boolean}> {
  const scene=project.scenes.filter(s=>s.id===sceneId);
  if(!project.ownerId||scene.length!==1||!input.model||!Number.isFinite(scene[0].durationSec)||scene[0].durationSec<=0||
    (input.image&&input.image.size>5*1024*1024)||(input.audio&&input.audio.size>8*1024*1024))throw new Error('Video-Studio-Auftragsdaten ungültig.');
  const model=input.model;
  // Only actual reference bytes enter the identity; no data URLs or provider
  // upload paths are saved in the signature or the browser journal.
  const signature=await productionSignature({kind:'video-studio-v1',sceneId,model,prompt:input.prompt.trim(),seed:input.seed??42,
    cut:scene[0].durationSec,request:input.durationSec??null,image:await productionMediaDigest(input.image,signal),imageType:input.image?.type??null,
    audio:await productionMediaDigest(input.audio,signal),audioType:input.audio?.type??null},signal);
  const scope:DirectorClipScope={projectId:project.id,sceneId,projectVersion:project.version,projectUpdatedAt:project.updatedAt,signature,surface:'video-studio'};
  const journal=createDirectorClipJournal(project.id,sceneId,storage);
  return withDirectorClipJobLock(journal.key,async()=>{
    const state=await ports.readState();signal?.throwIfAborted();
    assertClipArchiveRevision(project,state.projectRevision);assertClipArchiveRevision(project,state.archiveRevision);
    if(!Array.isArray(state.assets))throw new Error('Videoarchiv nicht bestätigt.');
    const jobs=readDurableDirectorClips(state.jobs).filter(job=>job.sceneId===sceneId);
    restoreDurableDirectorClips(project.id,project.scenes,jobs,storage);
    const pending=journal.read();
    if(pending&&(pending.surface!=='video-studio'||pending.signature!==signature||pending.model!==model))throw new Error('Ein anderer Szenenauftrag ist noch offen. Ursprüngliches Studio und Eingaben verwenden.');
    const id=await productionArchiveId(project.id,sceneId,signature);
    const matches=state.assets.filter(asset=>asset.id===id);
    if(matches.length>1||signedArchiveIdentity(state.assets,id,project.id,sceneId,signature)==='conflict')throw new Error('Mehrdeutige Videoarchividentität. Keine Neuerzeugung.');
    if(matches.length===1){
      const asset=matches[0];requireClipByteIdentity(asset);
      const blob=await ports.readArchive(asset);signal?.throwIfAborted();
      const proof=requireClipByteIdentity(asset);
      if(blob.size!==proof.sizeBytes||blob.type!==proof.contentType||await productionMediaDigest(blob,signal)!==proof.sha256)throw new Error('Videoarchivbytes verändert. Keine Neuerzeugung.');
      const review=await ports.review(blob);signal?.throwIfAborted();
      await ports.confirm(scope);signal?.throwIfAborted();journal.clear(signature);
      return {asset,review,reused:true};
    }
    if(pending&&(!pending.serverBacked||jobs.length!==1||!pending.eventId))throw new Error('Vorheriger Videoauftrag nicht eindeutig bestätigt. Keine Neuerzeugung.');
    const checkpoint={begin:(endpoint:string)=>journal.begin(signature,model,endpoint,'video-studio'),accepted:(eventId:string)=>journal.accepted(signature,eventId),result:(path:string)=>journal.result(signature,path),rejected:()=>journal.clear(signature)};
    const blob=pending?await resumeDirectorZeroGpuVideo(pending,signal,ports.fetcher,checkpoint,scope):await generateZeroGpuVideo(input,signal,ports.fetcher,checkpoint,scope);
    signal?.throwIfAborted();
    const review=await ports.review(blob);signal?.throwIfAborted();
    const asset=await ports.archive(blob,signature);signal?.throwIfAborted();
    const expected=requireClipByteIdentity({sha256:await productionMediaDigest(blob,signal),sizeBytes:blob.size,contentType:blob.type});
    if(asset.id!==id||asset.projectId!==project.id||asset.sceneId!==sceneId||asset.jobId!==null||!sameClipByteIdentity(requireClipByteIdentity(asset),expected))throw new Error('Archivbestätigung passt nicht zum Providerclip.');
    await ports.confirm(scope);signal?.throwIfAborted();journal.clear(signature);
    return {asset,review,reused:false};
  },signal);
}
