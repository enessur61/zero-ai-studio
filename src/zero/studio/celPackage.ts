import {awaitVideoRead} from '../../../lib/videoValidation.ts';
import {sha256Blob} from './localArtifactShelf.ts';

// A single native project. Read only the bounded manifest as text, even
// when the file contains hundreds of MiB of unchanged media. The digest
// binds every name, setting, length and media digest in the manifest.
const magic='ZERO1\n';
const prefixSize=magic.length+64+4;
const invalid='Die ZERO-Projektdatei ist unvollständig oder beschädigt.';
export type CelPackage={id:string;name:string;blob:Blob};

export async function makePackage(label:'Schnitt'|'Zeichnungen'|'Dialog'|'Serie',manifest:object,media:readonly Blob[],
  maxHeader:number,signal:AbortSignal):Promise<CelPackage>{
  signal.throwIfAborted();
  const header=new Blob([JSON.stringify(manifest)]);
  if(header.size>maxHeader)throw Error(invalid);
  const id=await awaitVideoRead(()=>sha256Blob(header),signal);
  const length=new Uint8Array(4);
  new DataView(length.buffer).setUint32(0,header.size);
  const blob=new Blob([magic,id,length,header,...media],{type:'application/octet-stream'});
  return {id,blob,name:'ZERO-'+label+'-'+id.slice(0,10)+'.zero'};
}

// Missing magic is an older JSON project. A damaged native package must
// never fall through to a full-file JSON read or an unverified download.
export async function openPackage(files:readonly File[],maxHeader:number,maxMedia:number,signal:AbortSignal,allowEmptyMedia=false){
  signal.throwIfAborted();
  if(files.length!==1)return;
  const file=files[0];
  const prefix=await awaitVideoRead(()=>file.slice(0,prefixSize).arrayBuffer(),signal);
  const text=new TextDecoder().decode(prefix.slice(0,prefixSize-4));
  if(!text.startsWith(magic))return;
  const id=text.slice(magic.length);
  if(prefix.byteLength!==prefixSize||!/^[a-f0-9]{64}$/.test(id))throw Error(invalid);
  const size=new DataView(prefix).getUint32(prefixSize-4);
  const end=prefixSize+size;
  if(!size||size>maxHeader||end>file.size||(!allowEmptyMedia&&end===file.size)||file.size-end>maxMedia)throw Error(invalid);
  const header=file.slice(prefixSize,end);
  if(await awaitVideoRead(()=>sha256Blob(header),signal)!==id)throw Error(invalid);
  const raw=await awaitVideoRead(()=>header.text(),signal);
  let manifest;
  try{manifest=JSON.parse(raw);}catch{throw Error(invalid);}
  return {id,manifest,raw,media:file.slice(end)};
}
