import { makePackage, openPackage } from './celPackage.ts';
import { sha256Blob } from './localArtifactShelf.ts';
import { checkLayers, drawingHeader, exposurePlan, type Drawing, type Sheet } from './celAnimation.ts';
import { awaitVideoRead, MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';

const version='ZERO-Cel-1';
const maxHeader=1024*1024;
const legacyJsonBudget=32*1024*1024;
const invalid='Das Zeichenprojekt ist unvollständig, beschädigt oder gehört zu einer anderen Fassung.';
type Entry={file:File;frames:number;digest:string};
type Meta=Omit<Sheet,'drawings'|'background'>;
function description(entry:Entry){
  const {name,type,size}=entry.file;
  if(!name||name.length>512||/[\0\r\n]/u.test(name))throw Error('Bitte einen kürzeren Dateinamen ohne Zeilenumbruch verwenden.');
  return {name,type,size,frames:entry.frames,digest:entry.digest};
}
function manifest(meta:Meta,parts:Entry[][]){
  return {version,meta,parts:parts.map(group=>group.map(description))};
}
function validate(sheet:Sheet){
  checkLayers(sheet.drawings.map(d=>d.file),sheet.background);
  if(typeof sheet.wide!=='boolean'||typeof sheet.hd!=='boolean')throw Error(invalid);
  exposurePlan(sheet.drawings.map(d=>d.frames),sheet.repetitions);
}
/** A portable set is a user download, never an implicit project upload.
 * One ordered manifest covers exact bytes, file order, holds and framing. */
export async function planCelArchive(sheet:Sheet,signal:AbortSignal){
  validate(sheet);
  const {wide,hd,repetitions}=sheet,meta={wide,hd,repetitions};
  const source=sheet.background?[{file:sheet.background,frames:0},...sheet.drawings]:sheet.drawings;
  const entries:Entry[]=[];
  for(const {file,frames} of source){
    signal.throwIfAborted();
    entries.push({file,frames,digest:await awaitVideoRead(()=>sha256Blob(file),signal)});
  }
  return makePackage('Zeichnungen',manifest(meta,[entries]),entries.map(e=>e.file),maxHeader,signal);
}
export function encodeCelBytes(bytes:Uint8Array){
  let encoded='';
  // Blocks are multiples of three. Only the final block has padding.
  for(let i=0;i<bytes.length;i+=12288)encoded+=btoa(String.fromCharCode(...bytes.subarray(i,i+12288)));
  return encoded;
}

function legacyBytes(data:unknown,size:number){
  if(typeof data!=='string'||data.length!==4*Math.ceil(size/3))throw Error(invalid);
  let decoded;
  try{decoded=atob(data);}catch{throw Error(invalid);}
  if(decoded.length!==size||btoa(decoded)!==data)throw Error(invalid);
  const bytes=new Uint8Array(size);
  for(let i=0;i<size;i++)bytes[i]=decoded.charCodeAt(i);
  return bytes;
}

export async function readCelArchive(files:readonly File[],signal:AbortSignal):Promise<Sheet>{
  const native=await openPackage(files,maxHeader,MAX_VIDEO_EXPORT_BYTES,signal);
  if(!native&&(!files.length||files.length>40||files.some(f=>!f.size||f.size>legacyJsonBudget)||
     files.reduce((sum,f)=>sum+f.size,0)>320_000_000))throw Error(invalid);
  const parts:Entry[][]=Array.from({length:files.length},()=>[]);
  let meta:Meta|undefined,id='',total=0,images=0;
  for(const file of files){
    let obj;
    if(native){
      const value=native.manifest;
      if(!Array.isArray(value?.parts)||value.parts.length!==1)throw Error(invalid);
      obj={version:value.version,id:native.id,count:1,index:0,meta:value.meta,entries:value.parts[0]};
    }else{
      const raw=await awaitVideoRead(()=>file.text(),signal);
      try{obj=JSON.parse(raw);}catch{throw Error(invalid);}
    }
    const index=obj?.index;
    if(obj?.version!==version||typeof obj.id!=='string'||!/^[0-9a-f]{64}$/.test(obj.id)||
       obj.count!==files.length||!Number.isInteger(index)||!parts[index]||parts[index].length||
       !Array.isArray(obj.entries)||!obj.entries.length||(images+=obj.entries.length)>241||!obj.meta)throw Error(invalid);
    const {wide,hd,repetitions}=obj.meta;
    if(typeof wide!=='boolean'||typeof hd!=='boolean'||!Number.isInteger(repetitions)||repetitions<1||repetitions>120||
       meta&&(id!==obj.id||meta.wide!==wide||meta.hd!==hd||meta.repetitions!==repetitions))throw Error(invalid);
    meta={wide,hd,repetitions};id=obj.id;
    for(const entry of obj.entries){
      signal.throwIfAborted();
      if(!entry||typeof entry.name!=='string'||!entry.name||entry.name.length>512||!['image/png','image/jpeg'].includes(entry.type)||
         !Number.isInteger(entry.frames)||entry.frames<0||entry.frames>240||!Number.isInteger(entry.size)||entry.size<24||
         entry.size>8*1024*1024||total+entry.size>MAX_VIDEO_EXPORT_BYTES||
         typeof entry.digest!=='string'||!/^[a-f0-9]{64}$/.test(entry.digest))throw Error(invalid);
      const bytes=native
        ?new Uint8Array(await awaitVideoRead(()=>native.media.slice(total,total+entry.size).arrayBuffer(),signal))
        :legacyBytes(entry.data,entry.size);
      if(bytes.length!==entry.size)throw Error(invalid);
      total+=entry.size;
      drawingHeader(bytes,entry.type);
      const layer=new File([bytes],entry.name,{type:entry.type});
      const digest=await awaitVideoRead(()=>sha256Blob(layer),signal);
      if(digest!==entry.digest)throw Error(invalid);
      parts[index].push({file:layer,frames:entry.frames,digest});
    }
  }
  if(!meta||native&&total!==native.media.size)throw Error(invalid);
  const canonical=JSON.stringify(manifest(meta,parts));
  if(native?canonical!==native.raw:await awaitVideoRead(()=>sha256Blob(new Blob([canonical])),signal)!==id)throw Error(invalid);
  signal.throwIfAborted();
  const all=parts.flat();
  const background=all[0].frames===0?all.shift()!.file:undefined;
  const drawings:Drawing[]=all.map(({file,frames})=>({file,frames}));
  const sheet={...meta,drawings,background};
  validate(sheet);
  return sheet;
}
