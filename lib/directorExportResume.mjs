// An optional, backward-compatible intent tag for the existing private MP4
// checkpoint. No inference or render authority is granted by this metadata.
const voices=new Set(['device','local','piper','gemini','qwen','none']);
const flags=['mixProjectMusic','sendClipReferences','sendAudioReferences','allowOwnServerCpuMp4'];
const fullClipIntent='director-full-clip-v1';
const storyboardIntent='director-storyboard-v1';
export function directorResumeIntent(project,settings){
  const mode=project?.directorMode==='ltx-full'?fullClipIntent:project?.directorMode==='storyboard'?storyboardIntent:undefined;
  if(!project?.ownerId||!project.id||!mode||!voices.has(project.directorVoice)||
    !['Schnittbereit','Exportiert'].includes(project.status)||!project.directorInput||
    settings?.strictClipRun!==(mode===fullClipIntent)||settings.localFinish||settings.switchVoice||
    settings.voice!==project.directorVoice||Boolean(settings.localRoleFallback)!==Boolean(project.directorLocalRoleFallback))return undefined;
  if(flags.some(key=>typeof settings[key]!=='boolean'||settings[key]!==Boolean(project.directorInput[key])))return undefined;
  if(settings.sendAudioReferences&&!settings.sendClipReferences)return undefined;
  return JSON.stringify([mode,settings.voice,Boolean(settings.localRoleFallback),...flags.map(key=>settings[key])]);
}
export function readDirectorResumeMetadata(value,fullSceneClipsUsed){
  if(!value||typeof value.intent!=='string'||value.intent.length>200||!Array.isArray(value.warnings)||value.warnings.length>480||
    value.warnings.some(w=>typeof w!=='string'||w.length>1500)||
    value.warnings.reduce((sum,w)=>sum+w.length,0)>64000)return undefined;
  let key;
  try{key=JSON.parse(value.intent)}catch{return undefined}
  if(!Array.isArray(key)||key.length!==7||![fullClipIntent,storyboardIntent].includes(key[0])||!voices.has(key[1])||
    (fullSceneClipsUsed!==undefined&&fullSceneClipsUsed!==(key[0]===fullClipIntent))||
    !key.slice(2).every(v=>typeof v==='boolean')||(key[5]&&!key[4])||JSON.stringify(key)!==value.intent)return undefined;
  return {intent:value.intent,warnings:[...value.warnings]};
}
export function sameDirectorExportProject(a,b){
  return Boolean(typeof a?.ownerId==='string'&&a.ownerId&&typeof a.id==='string'&&a.id&&
    Number.isSafeInteger(a.version)&&typeof a.updatedAt==='string'&&a.updatedAt&&b&&a.version>=0&&a.id===b.id&&a.ownerId===b.ownerId&&a.version===b.version&&a.updatedAt===b.updatedAt);
}
export function matchesDirectorResume(manifest,project,intent,durationSec,requireVoice){
  if(typeof manifest?.fullSceneClipsUsed!=='boolean'||typeof manifest.hasAudioTrack!=='boolean')return false;
  const metadata=readDirectorResumeMetadata(manifest.directorResume,manifest.fullSceneClipsUsed);
  return Boolean(intent&&metadata?.intent===intent&&sameDirectorExportProject(project,manifest.project)&&
    (!requireVoice||manifest.hasAudioTrack===true)&&
    Number.isFinite(durationSec)&&durationSec>0&&durationSec<=1200&&Number.isFinite(manifest.durationSec)&&Math.abs(manifest.durationSec-durationSec)<=1e-6);
}
/** Only the existing hashed checkpoint and actual decoder may return a video.
 * Failed media recovery can fall back to the normal resume path; cancellation
 * or a changed project must stop, and every unpublished Blob URL is released. */
export async function recoverDirectorExport(project,intent,durationSec,requireVoice,io,signal){
  signal?.throwIfAborted();
  if(!intent)return undefined;
  const identity={id:project?.id,ownerId:project?.ownerId,version:project?.version,updatedAt:project?.updatedAt};
  const assertCurrent=latest=>{
    if(!sameDirectorExportProject(identity,project)||!sameDirectorExportProject(identity,latest))
      throw Error('Filmprojekt wurde während der MP4-Wiederherstellung verändert. Episode neu öffnen.');
  };
  if(!sameDirectorExportProject(identity,project))return undefined;
  const stored=await io.read(project,signal);
  signal?.throwIfAborted();
  assertCurrent(project);
  if(!matchesDirectorResume(stored?.manifest,identity,intent,durationSec,requireVoice))return undefined;
  const metadata=readDirectorResumeMetadata(stored.manifest.directorResume);
  const fullSceneClipsUsed=stored.manifest.fullSceneClipsUsed;
  const hasAudioTrack=stored.manifest.hasAudioTrack;
  let video;
  try{
    try{video=await io.restore(stored,signal)}
    catch(error){
      signal?.throwIfAborted();
      if(error?.name==='AbortError')throw error;
      assertCurrent(project);
      // A codec failure is not authority to generate against a project that
      // was edited or whose access was revoked during the local decode.
      const latest=await io.confirm(signal);
      signal?.throwIfAborted();
      assertCurrent(latest);
      io.onDecodeFailure?.();
      return undefined;
    }
    signal?.throwIfAborted();
    if(!video||video.fullSceneClipsUsed!==fullSceneClipsUsed||video.videoDecodeVerified!==true||video.audioTrackMetadataVerified!==true||
      video.hasAudioTrack!==hasAudioTrack||video.mimeType!=='video/mp4'||!Number.isFinite(video.durationSec)||
      Math.abs(video.durationSec-durationSec)>1e-6||typeof video.videoUrl!=='string'||!video.videoUrl.startsWith('blob:'))
      throw Error('Lokale MP4-Sicherung entspricht nicht dem vollständigen Filmschnitt.');
    const latest=await io.confirm(signal);
    signal?.throwIfAborted();
    assertCurrent(latest);
    const result={video,project:latest,warnings:metadata.warnings};
    video=undefined;
    return result;
  }finally{if(typeof video?.videoUrl==='string'&&video.videoUrl.startsWith('blob:'))io.release(video.videoUrl)}
}
