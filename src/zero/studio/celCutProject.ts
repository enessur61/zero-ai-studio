import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {awaitVideoRead,MAX_VIDEO_EXPORT_BYTES,isVideoByteCount} from '../../../lib/videoValidation.ts';
import {sha256Blob} from './localArtifactShelf.ts';
import {makePackage,openPackage} from './celPackage.ts';
import {cutList,inspectCutClip,type CutClip,type CutVoice} from './celCut.ts';
import {voiceForCut} from './celCutAudio.ts';
import {readSounds,type SoundCue} from './celFoley.ts';
import {frameLimit} from './celAnimation.ts';

const original='ZERO-Cut-1',withEffects='ZERO-Cut-2';
// Only legacy JSON parts use fixed 12 MB binary blocks.
const partSize=12_000_000,headerLimit=512_000;
const invalid='Das Schnittprojekt ist unvollständig, beschädigt oder gehört zu einer anderen Fassung.';
type SavedFile={name:string;size:number;digest:string};
type SavedClip=SavedFile&{sounds?:SoundCue[]};
type Manifest={version:string;clips:SavedClip[];take:SavedFile&{at:number}|null};

function validName(name:string){
  return typeof name==='string'&&name.length>0&&name.length<=512&&!/[\0\r\n]/u.test(name);
}
function row(entry:SavedFile){
  if(!entry||!validName(entry.name)||!isVideoByteCount(entry.size)||
     typeof entry.digest!=='string'||!/^[a-f0-9]{64}$/.test(entry.digest))throw Error(invalid);
  return {name:entry.name,size:entry.size,digest:entry.digest};
}

/** The ID binds the ordered clip list, shot-local sounds and voice entry.
 * Unchanged legacy projects keep their exact ZERO-Cut-1 bytes and IDs.
 * Repeated clips share one stored source, but remain distinct edits. */
export async function planCutFiles(clips:readonly CutClip[],voice:CutVoice|undefined,signal:AbortSignal){
  const version=cutList(clips).effects?withEffects:original;
  const known=new Map<File,SavedFile>();
  const entries=new Map<string,File>();
  async function save(file:File){
    signal.throwIfAborted();
    const old=known.get(file);
    if(old)return old;
    if(!isVideoByteCount(file.size))throw Error(invalid);
    const entry=row({name:file.name,size:file.size,digest:await awaitVideoRead(()=>sha256Blob(file),signal)});
    known.set(file,entry);entries.set(entry.digest,file);
    return entry;
  }
  const manifest:Manifest={version,clips:[],take:null};
  for(const clip of clips){
    const saved=await save(clip.file);
    manifest.clips.push(clip.sounds?.length?{...saved,sounds:readSounds(clip.sounds,clip.frames)}:saved);
  }
  if(voice){
    if(!Number.isInteger(voice.at)||!clips[voice.at])throw Error(invalid);
    manifest.take={...await save(voice.file),at:voice.at};
  }
  const project=await makePackage('Schnitt',manifest,[...entries.values()],headerLimit,signal);
  return {...project,version};
}

async function unpackLegacy(files:readonly File[],signal:AbortSignal){
  if(!files.length||files.length>4)throw Error(invalid);
  const parts:Blob[]=new Array(files.length);
  let id='',version='';
  for(const file of files){
    if(!file.size||file.size>4*partSize/3+headerLimit)throw Error(invalid);
    const raw=await awaitVideoRead(()=>file.text(),signal);
    let parsed;
    try{parsed=JSON.parse(raw);}catch{throw Error(invalid);}
    const {index,count,data}=parsed??{};
    if((parsed?.version!==original&&parsed?.version!==withEffects)||version&&parsed.version!==version||
      typeof parsed.id!=='string'||!/^[0-9a-f]{64}$/.test(parsed.id)||
      id&&id!==parsed.id||count!==files.length||!Number.isSafeInteger(index)||index<0||index>=count||parts[index]||
      typeof data!=='string'||!data.length||data.length%4||data.length>4*partSize/3)throw Error(invalid);
    id=parsed.id;version=parsed.version;
    let decoded;
    try{decoded=atob(data);}catch{throw Error(invalid);}
    if((index!==count-1&&decoded.length!==partSize)||decoded.length>partSize||btoa(decoded)!==data)throw Error(invalid);
    const bytes=new Uint8Array(decoded.length);
    for(let i=0;i<bytes.length;i++)bytes[i]=decoded.charCodeAt(i);
    parts[index]=new Blob([bytes]);
  }
  const payload=new Blob(parts);
  if(payload.size<5)throw Error(invalid);
  const end=4+new DataView(await awaitVideoRead(()=>payload.slice(0,4).arrayBuffer(),signal)).getUint32(0);
  const header=payload.slice(4,end);
  if(end>headerLimit+4||end>=payload.size||await awaitVideoRead(()=>sha256Blob(header),signal)!==id)throw Error(invalid);
  const raw=await awaitVideoRead(()=>header.text(),signal);
  let parsed;
  try{parsed=JSON.parse(raw);}catch{throw Error(invalid);}
  if(parsed?.version!==version)throw Error(invalid);
  return {raw,manifest:parsed,media:payload.slice(end)};
}

async function unpack(files:readonly File[],signal:AbortSignal){
  const {raw,manifest:parsed,media}=await openPackage(files,headerLimit,2*MAX_VIDEO_EXPORT_BYTES,signal)
    ??await unpackLegacy(files,signal);
  const version=parsed?.version;
  if((version!==original&&version!==withEffects)||!Array.isArray(parsed.clips)||!parsed.clips.length||parsed.clips.length>MAX_VIDEO_SCENES)throw Error(invalid);
  const clips:SavedClip[]=parsed.clips.map((clip:SavedClip)=>{
    const saved=row(clip);
    if(clip.sounds===undefined)return saved;
    const sounds=readSounds(clip.sounds,frameLimit);
    if(!sounds.length||version!==withEffects)throw Error(invalid);
    return {...saved,sounds};
  });
  if(version===withEffects&&!clips.some(clip=>clip.sounds))throw Error(invalid);
  const manifest:Manifest={version,clips,take:parsed.take?{...row(parsed.take),at:parsed.take.at}:null};
  if(JSON.stringify(manifest)!==raw||manifest.clips.reduce((n,c)=>n+c.size,0)>MAX_VIDEO_EXPORT_BYTES||
    (manifest.take&&(!Number.isInteger(manifest.take.at)||!manifest.clips[manifest.take.at])))throw Error(invalid);
  return {payload:media,manifest};
}

export async function readCutFiles(files:readonly File[],signal:AbortSignal){
  const {manifest,payload}=await unpack(files,signal);
  let pos=0;
  const known=new Map<string,Blob>();
  async function obtain(entry:SavedFile){
    signal.throwIfAborted();
    let part=known.get(entry.digest);
    if(!part){
      part=payload.slice(pos,pos+entry.size);
      const source=part;
      if(part.size!==entry.size||await awaitVideoRead(()=>sha256Blob(source),signal)!==entry.digest)throw Error(invalid);
      known.set(entry.digest,part);pos+=entry.size;
    }
    if(part.size!==entry.size)throw Error(invalid);
    return part;
  }
  const clips:CutClip[]=[];
  const verified=new Map<string,CutClip>();
  for(const saved of manifest.clips){
    const file=new File([await obtain(saved)],saved.name,{type:'video/mp4'});
    const found=verified.get(saved.digest);
    const clip=found?{...found,file}:await inspectCutClip(file,signal);
    verified.set(saved.digest,clip);
    clips.push(saved.sounds?{...clip,sounds:readSounds(saved.sounds,clip.frames)}:clip);
  }
  const list=cutList(clips);
  const take=manifest.take;
  let voice:CutVoice|undefined;
  if(take){
    const blob=await obtain(take);
    const wav=await blob.slice(0,4).text()==='RIFF';
    const file=new File([blob],take.name,{type:wav?'audio/wav':'audio/mp4'});
    await voiceForCut(file,list.frames,list.starts[take.at],signal);
    voice={file,at:take.at};
  }
  if(pos!==payload.size)throw Error(invalid);
  signal.throwIfAborted();
  return {clips,voice};
}
