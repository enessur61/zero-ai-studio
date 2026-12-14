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
/** v1 records the exact ordered 24-fps source cuts, not an assertion that
 * the source files still exist or that the film has verified creative quality.
 * It is covered by the existing checkpoint header hash. Legacy files omit it. */
export function readSourceClipProvenance(value,projectId,durationSec){
  if(!value||value.format!==1||typeof projectId!=='string'||!/^[-A-Za-z0-9_]{1,128}$/.test(projectId)||value.projectId!==projectId||
    !Number.isFinite(durationSec)||durationSec<=0||durationSec>1200||!Array.isArray(value.clips)||value.clips.length<1||value.clips.length>120)return undefined;
  const scenes=new Set(),ids=new Set(),clips=[];
  let frames=0;
  for(const clip of value.clips){
    if(!clip||typeof clip.sceneId!=='string'||!clip.sceneId.trim()||clip.sceneId.length>256||/[\x00-\x1f\x7f]/u.test(clip.sceneId)||scenes.has(clip.sceneId)||
      typeof clip.clipId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(clip.clipId)||ids.has(clip.clipId)||
      typeof clip.sha256!=='string'||!/^[a-f0-9]{64}$/.test(clip.sha256)||!Number.isSafeInteger(clip.sizeBytes)||clip.sizeBytes<1024||clip.sizeBytes>20*1024*1024||
      !['video/mp4','video/webm'].includes(clip.contentType)||!Number.isSafeInteger(clip.frameCount)||clip.frameCount<1||clip.frameCount>240)return undefined;
    scenes.add(clip.sceneId);ids.add(clip.clipId);frames+=clip.frameCount;
    clips.push({sceneId:clip.sceneId,clipId:clip.clipId,sha256:clip.sha256,sizeBytes:clip.sizeBytes,contentType:clip.contentType,frameCount:clip.frameCount});
  }
  if(Math.abs(frames/24-durationSec)>1e-6)return undefined;
  return {format:1,projectId,clips};
}
export function readAudioByteIdentity(value){
  if(!value||typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.sha256)||
    !Number.isSafeInteger(value.sizeBytes)||value.sizeBytes<1||value.sizeBytes>32*1024*1024)return undefined;
  return {sha256:value.sha256,sizeBytes:value.sizeBytes};
}
export function readVerifiedMusicSource(value){
  if(!value||value.fullSceneClipsUsed!==false||value.hasAudioTrack!==true||
    value.sourceClipProvenance!==undefined||value.sourceAudioProvenance!==undefined)return undefined;
  return readAudioByteIdentity(value.verifiedMusicSource);
}
/** Optional, canonical compressed-audio identity. Not a claim of audible
 * quality, neural lip sync, or bit-identical AAC output. No URLs or text. */
export function readSourceAudioProvenance(value,projectId){
  if(!value||value.format!==1||typeof projectId!=='string'||!/^[-A-Za-z0-9_]{1,128}$/.test(projectId)||value.projectId!==projectId||
    typeof value.includeVoices!=='boolean'||!Array.isArray(value.voices)||value.voices.length>120||(!value.includeVoices&&value.voices.length))return undefined;
  const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  const bytes=readAudioByteIdentity;
  const ids=new Set(),voices=[];
  for(const entry of value.voices){
    if(!bytes(entry)||typeof entry.sceneId!=='string'||!entry.sceneId.trim()||entry.sceneId.length>256||/[\x00-\x1f\x7f]/u.test(entry.sceneId)||ids.has(entry.sceneId)||!digest(entry.speechSha256))return undefined;
    ids.add(entry.sceneId);voices.push({sha256:entry.sha256,sizeBytes:entry.sizeBytes,sceneId:entry.sceneId,speechSha256:entry.speechSha256});
  }
  if(value.music!==null&&!bytes(value.music))return undefined;
  return {format:1,projectId,includeVoices:value.includeVoices,voices,music:value.music===null?null:{sha256:value.music.sha256,sizeBytes:value.music.sizeBytes}};
}
/** A persisted audio proof must belong to this exact ordered source cut. */
export function matchesSourceAudioCut(audio,clips,hasAudioTrack){
  if(!audio||!clips||audio.projectId!==clips.projectId||((audio.voices.length||audio.music)&&hasAudioTrack!==true))return false;
  let at=0;
  for(const voice of audio.voices){
    while(at<clips.clips.length&&clips.clips[at].sceneId!==voice.sceneId)at++;
    if(at===clips.clips.length)return false;
    at++;
  }
  return true;
}
export function sameDirectorExportProject(a,b){
  return Boolean(typeof a?.ownerId==='string'&&a.ownerId&&typeof a.id==='string'&&a.id&&
    Number.isSafeInteger(a.version)&&typeof a.updatedAt==='string'&&a.updatedAt&&b&&a.version>=0&&a.id===b.id&&a.ownerId===b.ownerId&&a.version===b.version&&a.updatedAt===b.updatedAt);
}
export function matchesDirectorResume(manifest,project,intent,durationSec,requireVoice){
  if(typeof manifest?.fullSceneClipsUsed!=='boolean'||typeof manifest.hasAudioTrack!=='boolean')return false;
  const metadata=readDirectorResumeMetadata(manifest.directorResume,manifest.fullSceneClipsUsed);
  const scoreRequested=project?.directorInput?.localScore!==undefined;
  if(scoreRequested&&(project.directorInput.localScore!==1||!readVerifiedMusicSource(manifest)))return false;
  if(manifest.verifiedMusicSource!==undefined&&(!scoreRequested||!readVerifiedMusicSource(manifest)))return false;
  if(manifest.sourceClipProvenance!==undefined&&(!manifest.fullSceneClipsUsed||!readSourceClipProvenance(manifest.sourceClipProvenance,project?.id,manifest.durationSec)))return false;
  if(manifest.sourceAudioProvenance!==undefined&&!matchesSourceAudioCut(readSourceAudioProvenance(manifest.sourceAudioProvenance,project?.id),readSourceClipProvenance(manifest.sourceClipProvenance,project?.id,manifest.durationSec),manifest.hasAudioTrack))return false;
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
  const localScore=project?.directorInput?.localScore;
  const assertCurrent=latest=>{
    if(!sameDirectorExportProject(identity,project)||!sameDirectorExportProject(identity,latest)||project?.directorInput?.localScore!==localScore||latest?.directorInput?.localScore!==localScore)
      throw Error('Filmprojekt wurde während der MP4-Wiederherstellung verändert. Episode neu öffnen.');
  };
  if(!sameDirectorExportProject(identity,project))return undefined;
  const stored=await io.read(project,signal);
  signal?.throwIfAborted();
  assertCurrent(project);
  // Invalid supplied provenance must not be treated as a missing export and
  // authorize generation. Older checkpoints have no provenance field.
  if(stored?.manifest?.sourceClipProvenance!==undefined&&(!stored.manifest.fullSceneClipsUsed||!readSourceClipProvenance(stored.manifest.sourceClipProvenance,identity.id,stored.manifest.durationSec)))
    throw Error('Gespeicherte Quellclip-Provenienz ist ungültig. Kein automatischer Neuauftrag.');
  if(stored?.manifest?.sourceAudioProvenance!==undefined&&!matchesSourceAudioCut(readSourceAudioProvenance(stored.manifest.sourceAudioProvenance,identity.id),readSourceClipProvenance(stored.manifest.sourceClipProvenance,identity.id,stored.manifest.durationSec),stored.manifest.hasAudioTrack))
    throw Error('Gespeicherte Tonspur-Provenienz ist ungültig. Kein automatischer Neuauftrag.');
  if(stored?.manifest?.verifiedMusicSource!==undefined&&!readVerifiedMusicSource(stored.manifest))
    throw Error('Gespeicherter Musiknachweis ist ungültig. Kein automatischer Neuauftrag.');
  if(!matchesDirectorResume(stored?.manifest,project,intent,durationSec,requireVoice))return undefined;
  const metadata=readDirectorResumeMetadata(stored.manifest.directorResume);
  const fullSceneClipsUsed=stored.manifest.fullSceneClipsUsed;
  const hasAudioTrack=stored.manifest.hasAudioTrack;
  const sourceClipProvenance=readSourceClipProvenance(stored.manifest.sourceClipProvenance,identity.id,durationSec);
  const sourceAudioProvenance=readSourceAudioProvenance(stored.manifest.sourceAudioProvenance,identity.id);
  const verifiedMusicSource=readVerifiedMusicSource(stored.manifest);
  const audioProof=()=>sourceAudioProvenance?{sourceAudioProvenance:readSourceAudioProvenance(sourceAudioProvenance,identity.id)}:{};
  const confirmCurrent=async()=>{
    const latest=await io.confirm(signal);
    signal?.throwIfAborted();
    assertCurrent(latest);
    if(sourceClipProvenance){
      if(!io.confirmSourceClips)throw Error('Quellclip-Prüfung nicht verfügbar. Kein automatischer Neuauftrag.');
      // Pass a separate copy to the I/O adapter, retaining the original proof.
      await io.confirmSourceClips(latest,readSourceClipProvenance(sourceClipProvenance,identity.id,durationSec),signal);
      signal?.throwIfAborted();
      assertCurrent(latest);
    }
    if(sourceAudioProvenance){
      if(!io.confirmSourceAudio)throw Error('Tonspur-Prüfung nicht verfügbar. Kein automatischer Neuauftrag.');
      await io.confirmSourceAudio(latest,readSourceAudioProvenance(sourceAudioProvenance,identity.id),signal);
      signal?.throwIfAborted();assertCurrent(latest);
    }
    if(verifiedMusicSource){
      if(latest.directorInput?.localScore!==1||!io.confirmMusicSource)throw Error('Musikarchiv-Prüfung nicht verfügbar. Kein automatischer Neuauftrag.');
      await io.confirmMusicSource(latest,{...verifiedMusicSource},signal);
      signal?.throwIfAborted();assertCurrent(latest);
    }
    return latest;
  };
  const decodeRecovery=latest=>sourceClipProvenance?{project:latest,sourceClipProvenance,warnings:metadata.warnings,...audioProof()}:verifiedMusicSource?{project:latest,verifiedMusicSource:{...verifiedMusicSource},warnings:metadata.warnings}:undefined;
  if(stored.mediaUnavailable===true){
    if(!sourceClipProvenance&&!verifiedMusicSource)throw Error('Ungültiger Quellnachweis. Kein automatischer Neuauftrag.');
    const latest=await confirmCurrent();
    io.onDecodeFailure?.(decodeRecovery(latest));
    return undefined;
  }
  let video;
  try{
    try{video=await io.restore(stored,signal)}
    catch(error){
      signal?.throwIfAborted();
      if(error?.name==='AbortError')throw error;
      assertCurrent(project);
      // A codec failure is not authority to generate against a project that
      // was edited or whose access was revoked during the local decode.
      const latest=await confirmCurrent();
      io.onDecodeFailure?.(decodeRecovery(latest));
      return undefined;
    }
    signal?.throwIfAborted();
    if(!video||video.fullSceneClipsUsed!==fullSceneClipsUsed||video.videoDecodeVerified!==true||video.audioTrackMetadataVerified!==true||
      video.hasAudioTrack!==hasAudioTrack||video.mimeType!=='video/mp4'||!Number.isFinite(video.durationSec)||
      Math.abs(video.durationSec-durationSec)>1e-6||typeof video.videoUrl!=='string'||!video.videoUrl.startsWith('blob:'))
      throw Error('Lokale MP4-Sicherung entspricht nicht dem vollständigen Filmschnitt.');
    if(verifiedMusicSource&&JSON.stringify(readAudioByteIdentity(video.verifiedMusicSource))!==JSON.stringify(verifiedMusicSource))
      throw Error('Lokale MP4-Sicherung entspricht nicht der bestätigten Musikspur.');
    const latest=await confirmCurrent();
    const result={video,project:latest,warnings:metadata.warnings,...(sourceClipProvenance?{sourceClipProvenance}:{}),...audioProof()};
    video=undefined;
    return result;
  }finally{if(typeof video?.videoUrl==='string'&&video.videoUrl.startsWith('blob:'))io.release(video.videoUrl)}
}
