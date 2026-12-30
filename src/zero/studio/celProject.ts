import { sha256Blob } from './localArtifactShelf.ts';
import { checkLayers, drawingHeader, exposurePlan, type Drawing, type Sheet } from './celAnimation.ts';
import { awaitVideoRead, MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';

const version='ZERO-Cel-1';
const limit=20_000_000;
const invalid='Das Zeichenprojekt ist unvollständig, beschädigt oder gehört zu einer anderen Fassung.';
type Entry={file:File;frames:number;digest:string};
type Meta=Omit<Sheet,'drawings'|'background'>;
export type CelArchive={id:string;meta:Meta;parts:Entry[][]};
function description(entry:Entry){
  const {name,type,size}=entry.file;
  if(!name||name.length>512||/[\0\r\n]/u.test(name))throw Error('Bitte einen kürzeren Dateinamen ohne Zeilenumbruch verwenden.');
  return {name,type,size,frames:entry.frames,digest:entry.digest};
}
function divide(entries:Entry[]){
  const parts:Entry[][]=[[]];
  let total=1024;
  for(const entry of entries){
    const bytes=4*Math.ceil(entry.file.size/3)+new Blob([JSON.stringify(description(entry))]).size+64;
    if(total+bytes>=limit){parts.push([]);total=1024;}
    parts.at(-1)!.push(entry);total+=bytes;
  }
  return parts;
}
async function identify(meta:Meta,parts:Entry[][]){
  return sha256Blob(new Blob([JSON.stringify({version,meta,parts:parts.map(group=>group.map(description))})]));
}
function validate(sheet:Sheet){
  checkLayers(sheet.drawings.map(d=>d.file),sheet.background);
  if(typeof sheet.wide!=='boolean'||typeof sheet.hd!=='boolean')throw Error(invalid);
  exposurePlan(sheet.drawings.map(d=>d.frames),sheet.repetitions);
}
/** A portable set is a user download, never an implicit project upload.
 * One ordered manifest covers exact bytes, file order, holds and framing. */
export async function planCelArchive(sheet:Sheet,signal:AbortSignal):Promise<CelArchive>{
  validate(sheet);
  const {wide,hd,repetitions}=sheet,meta={wide,hd,repetitions};
  const source=sheet.background?[{file:sheet.background,frames:0},...sheet.drawings]:sheet.drawings;
  const entries:Entry[]=[];
  for(const {file,frames} of source){
    signal.throwIfAborted();
    entries.push({file,frames,digest:await sha256Blob(file)});
  }
  const parts=divide(entries);
  const id=await identify(meta,parts);
  signal.throwIfAborted();
  return {id,meta,parts};
}
export function encodeCelBytes(bytes:Uint8Array){
  let encoded='';
  // Blocks are multiples of three. Only the final block has padding.
  for(let i=0;i<bytes.length;i+=12288)encoded+=btoa(String.fromCharCode(...bytes.subarray(i,i+12288)));
  return encoded;
}
export async function celArchivePart(archive:CelArchive,index:number,signal:AbortSignal){
  const {id,meta,parts}=archive;
  if(!Number.isInteger(index)||!parts[index])throw Error(invalid);
  const entries=[];
  for(const entry of parts[index]){
    const bytes=await awaitVideoRead(()=>entry.file.arrayBuffer(),signal);
    if(await sha256Blob(new Blob([bytes]))!==entry.digest)throw Error(invalid);
    signal.throwIfAborted();
    entries.push({...description(entry),data:encodeCelBytes(new Uint8Array(bytes))});
  }
  const blob=new Blob([JSON.stringify({version,id,index,count:parts.length,meta,entries})],{type:'application/json'});
  if(blob.size>=limit)throw Error('Diese Projektdatei erreicht 20 MB.');
  return {blob,name:'ZERO-Zeichnungen-'+id.slice(0,10)+'-'+String(index+1).padStart(2,'0')+'-von-'+parts.length+'.json'};
}

export async function readCelArchive(files:readonly File[],signal:AbortSignal):Promise<Sheet>{
  if(!files.length||files.length>40||files.some(f=>!f.size||f.size>=limit)||files.reduce((sum,f)=>sum+f.size,0)>320_000_000)throw Error(invalid);
  const parts:Entry[][]=Array.from({length:files.length},()=>[]);
  let meta:Meta|undefined,id='',total=0,images=0;
  for(const file of files){
    const raw=await awaitVideoRead(()=>file.text(),signal);
    let obj;
    try{obj=JSON.parse(raw);}catch{throw Error(invalid);}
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
         entry.size>8*1024*1024||(total+=entry.size)>MAX_VIDEO_EXPORT_BYTES||typeof entry.data!=='string'||
         entry.data.length!==4*Math.ceil(entry.size/3)||typeof entry.digest!=='string'||!/^[0-9a-f]{64}$/.test(entry.digest))throw Error(invalid);
      let decoded;
      try{decoded=atob(entry.data);}catch{throw Error(invalid);}
      if(decoded.length!==entry.size)throw Error(invalid);
      const bytes=new Uint8Array(decoded.length);
      for(let i=0;i<decoded.length;i++)bytes[i]=decoded.charCodeAt(i);
      drawingHeader(bytes,entry.type);
      const layer=new File([bytes],entry.name,{type:entry.type});
      const digest=await sha256Blob(layer);
      if(digest!==entry.digest)throw Error(invalid);
      parts[index].push({file:layer,frames:entry.frames,digest});
    }
  }
  if(!meta||await identify(meta,parts)!==id)throw Error(invalid);
  signal.throwIfAborted();
  const all=parts.flat();
  const background=all[0].frames===0?all.shift()!.file:undefined;
  const drawings:Drawing[]=all.map(({file,frames})=>({file,frames}));
  const sheet={...meta,drawings,background};
  validate(sheet);
  return sheet;
}
