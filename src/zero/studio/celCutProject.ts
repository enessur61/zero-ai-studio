import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {awaitVideoRead} from '../../../lib/videoValidation.ts';
import {sha256Blob} from './localArtifactShelf.ts';
import {encodeCelBytes} from './celProject.ts';
import {cutList,cutLimit,inspectCutClip,type CutClip,type CutVoice} from './celCut.ts';
import {voiceForCut} from './celCutAudio.ts';
import {readSounds,type SoundCue} from './celFoley.ts';
import {frameLimit} from './celAnimation.ts';

const original='ZERO-Cut-1',withEffects='ZERO-Cut-2',partSize=12_000_000;
const invalid='Das Schnittprojekt ist unvollständig, beschädigt oder gehört zu einer anderen Fassung.';
type SavedFile={name:string;size:number;digest:string};
type SavedClip=SavedFile&{sounds?:SoundCue[]};
type Manifest={version:string;clips:SavedClip[];take:SavedFile&{at:number}|null};
export type CutFiles={id:string;payload:Blob;count:number;version:string};

function validName(name:string){
  return typeof name==='string'&&name.length>0&&name.length<=512&&!/[\0\r\n]/u.test(name);
}
function row(entry:SavedFile){
  if(!entry||!validName(entry.name)||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>=cutLimit||
     typeof entry.digest!=='string'||!/^[a-f0-9]{64}$/.test(entry.digest))throw Error(invalid);
  return {name:entry.name,size:entry.size,digest:entry.digest};
}

/** The ID binds the ordered clip list, shot-local sounds and voice entry.
 * Unchanged legacy projects keep their exact ZERO-Cut-1 bytes and IDs.
 * Repeated clips share one stored source, but remain distinct edits. */
export async function planCutFiles(clips:readonly CutClip[],voice:CutVoice|undefined,signal:AbortSignal):Promise<CutFiles>{
  const version=cutList(clips).effects?withEffects:original;
  const known=new Map<File,SavedFile>();
  const entries=new Map<string,File>();
  async function save(file:File){
    signal.throwIfAborted();
    const old=known.get(file);
    if(old)return old;
    const entry=row({name:file.name,size:file.size,digest:await sha256Blob(file)});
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
  const header=new Blob([JSON.stringify(manifest)]);
  if(header.size>512_000)throw Error(invalid);
  const id=await sha256Blob(header);
  const prefix=new Uint8Array(4);
  new DataView(prefix.buffer).setUint32(0,header.size);
  const payload=new Blob([prefix,header,...entries.values()]);
  signal.throwIfAborted();
  return {id,payload,count:Math.ceil(payload.size/partSize),version};
}

export async function cutFilePart(plan:CutFiles,index:number,signal:AbortSignal){
  const {id,payload,count,version}=plan;
  if(!Number.isSafeInteger(index)||index<0||index>=count)throw Error(invalid);
  const part=payload.slice(index*partSize,(index+1)*partSize);
  const bytes=new Uint8Array(await awaitVideoRead(()=>part.arrayBuffer(),signal));
  const data=encodeCelBytes(bytes);
  const blob=new Blob([JSON.stringify({version,id,index,count,data})],{type:'application/json'});
  if(blob.size>=cutLimit)throw Error(invalid);
  return {blob,name:'ZERO-Schnitt-'+id.slice(0,10)+'-'+String(index+1).padStart(2,'0')+'-von-'+count+'.json'};
}

async function unpack(files:readonly File[],signal:AbortSignal){
  if(!files.length||files.length>4)throw Error(invalid);
  const parts:Blob[]=new Array(files.length);
  let id='',version='';
  for(const file of files){
    if(!file.size||file.size>=cutLimit)throw Error(invalid);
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
  if(payload.size<5||payload.size>2*cutLimit+512_004)throw Error(invalid);
  const end=4+new DataView(await payload.slice(0,4).arrayBuffer()).getUint32(0);
  const header=payload.slice(4,end);
  if(end>512_004||end>=payload.size||await sha256Blob(header)!==id)throw Error(invalid);
  const raw=await header.text();
  let parsed;
  try{parsed=JSON.parse(raw);}catch{throw Error(invalid);}
  if(parsed?.version!==version||!Array.isArray(parsed.clips)||!parsed.clips.length||parsed.clips.length>MAX_VIDEO_SCENES)throw Error(invalid);
  const clips:SavedClip[]=parsed.clips.map((clip:SavedClip)=>{
    const saved=row(clip);
    if(clip.sounds===undefined)return saved;
    const sounds=readSounds(clip.sounds,frameLimit);
    if(!sounds.length||version!==withEffects)throw Error(invalid);
    return {...saved,sounds};
  });
  if(version===withEffects&&!clips.some(clip=>clip.sounds))throw Error(invalid);
  const manifest:Manifest={version,clips,take:parsed.take?{...row(parsed.take),at:parsed.take.at}:null};
  if(JSON.stringify(manifest)!==raw||manifest.clips.reduce((n,c)=>n+c.size,0)>=cutLimit||
    (manifest.take&&(!Number.isInteger(manifest.take.at)||!manifest.clips[manifest.take.at])))throw Error(invalid);
  return {payload,manifest,end};
}

export async function readCutFiles(files:readonly File[],signal:AbortSignal){
  const {manifest,payload,end}=await unpack(files,signal);
  let pos=end;
  const known=new Map<string,Blob>();
  async function obtain(entry:SavedFile){
    signal.throwIfAborted();
    let part=known.get(entry.digest);
    if(!part){
      part=payload.slice(pos,pos+entry.size);
      if(await sha256Blob(part)!==entry.digest)throw Error(invalid);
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
