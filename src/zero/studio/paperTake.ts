import {awaitVideoRead} from '../../../lib/videoValidation.ts';
import {encodeCelBytes} from './celProject.ts';
import {sha256Blob} from './localArtifactShelf.ts';
import {exactKeys,invalidTake,readSettings,type AnimeSettings} from './paperPerformance.ts';

const version='ZERO-Anime-1';
const recordingLimit=8_000_000;
const textLimit=11_000_000;
const unsupported='Bitte eine eigene WAV- oder M4A-Aufnahme unter 8 MB wählen.';
type Track={kind:'wav'|'m4a';size:number;data:string};
export type Take={settings:AnimeSettings;voice?:File};

// Never take an external URL, filename or MIME type from a draft. The
// bytes must also pass the full audio decoder before entering the panel.
function audioKind(b:Uint8Array):Track['kind']{
  const tag=(i:number)=>String.fromCharCode(...b.subarray(i,i+4));
  if(b.length>=44&&b.length<recordingLimit){
    if(tag(0)==='RIFF'&&tag(8)==='WAVE')return 'wav';
    if(tag(4)==='ftyp')return 'm4a';
  }
  throw Error(unsupported);
}
function localFile(b:Uint8Array<ArrayBuffer>,kind:Track['kind']){
  return new File([b],'Aufnahme.'+kind,{type:kind==='wav'?'audio/wav':'audio/mp4'});
}
async function bytesOf(file:File,signal:AbortSignal){
  if(file.size<44||file.size>=recordingLimit)throw Error(unsupported);
  return new Uint8Array(await awaitVideoRead(()=>file.arrayBuffer(),signal));
}
export async function localRecording(file:File,signal:AbortSignal){
  const b=await bytesOf(file,signal);
  return localFile(b,audioKind(b));
}
async function checksum(settings:AnimeSettings,track:Track|null,signal:AbortSignal){
  const data=new Blob([JSON.stringify({version,settings,track})]);
  return awaitVideoRead(()=>sha256Blob(data),signal);
}
export async function writeTake({settings:input,voice}:Take,signal:AbortSignal){
  signal.throwIfAborted();
  const settings=readSettings(input);
  let track:Track|null=null;
  if(voice){
    if(settings.shot!=='face')throw Error(invalidTake);
    const bytes=await bytesOf(voice,signal);
    track={kind:audioKind(bytes),size:bytes.length,data:encodeCelBytes(bytes)};
  }
  const id=await checksum(settings,track,signal);
  signal.throwIfAborted();
  const blob=new Blob([JSON.stringify({version,id,settings,track})],{type:'application/json'});
  if(blob.size>=textLimit)throw Error(invalidTake);
  return {blob,name:'ZERO-Anime-'+id.slice(0,10)+'.json'};
}
export async function readTake(file:File,signal:AbortSignal):Promise<Take>{
  signal.throwIfAborted();
  if(!file.size||file.size>=textLimit)throw Error(invalidTake);
  const raw=await awaitVideoRead(()=>file.text(),signal);
  let doc;
  try{doc=JSON.parse(raw);}catch{throw Error(invalidTake);}
  if(!exactKeys(doc,['version','id','settings','track'])||doc.version!==version||
     typeof doc.id!=='string'||!/^[a-f0-9]{64}$/.test(doc.id))throw Error(invalidTake);
  const settings=readSettings(doc.settings);
  const track:Track|null=doc.track;
  if(track!==null){
    if(settings.shot!=='face'||!exactKeys(track,['kind','size','data'])||!['wav','m4a'].includes(track.kind)||
      !Number.isSafeInteger(track.size)||track.size<44||track.size>=recordingLimit||
      typeof track.data!=='string'||track.data.length!==4*Math.ceil(track.size/3))throw Error(invalidTake);
  }
  if(await checksum(settings,track,signal)!==doc.id)throw Error(invalidTake);
  signal.throwIfAborted();
  if(track===null)return {settings};
  let str;
  try{str=atob(track.data);}catch{throw Error(invalidTake);}
  if(str.length!==track.size||btoa(str)!==track.data)throw Error(invalidTake);
  const bytes=new Uint8Array(str.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=str.charCodeAt(i);
  if(audioKind(bytes)!==track.kind)throw Error(invalidTake);
  return {settings,voice:localFile(bytes,track.kind)};
}
