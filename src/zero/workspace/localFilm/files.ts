import {sha256Blob} from '../../studio/localArtifactShelf.ts';

export type Part={file:string;bytes:number;sha:string};
export type ExampleFile={name:string;type:'video/mp4'|'application/octet-stream';bytes:number;sha:string;parts:Part[]};

const unavailable='Das Filmbeispiel ist unvollständig. Prüfe deine Verbindung oder öffne eine gesicherte .zero-Datei.';
const maximum=8*1024*1024;

// This reader only takes the bundled, build-time sample manifest. A project
// selected in Files goes directly to readCutFiles, with no network path.
async function partOf(part:Part,signal:AbortSignal){
  if(!/^sample\/(film|project|episode)-[0-9]+\.bin$/.test(part.file)||
    !Number.isSafeInteger(part.bytes)||part.bytes<=0||part.bytes>maximum)throw Error(unavailable);
  const response=await fetch('./'+part.file,{
    mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',signal,
  });
  const length=response.headers.get('content-length');
  if(response.status!==200||response.redirected||response.headers.get('content-type')?.split(';')[0]!=='application/octet-stream'||
    !response.body||(length!==null&&Number(length)!==part.bytes)){
    await response.body?.cancel().catch(()=>{});
    throw Error(unavailable);
  }
  const bytes=new Uint8Array(part.bytes);
  const reader=response.body.getReader();
  let at=0,complete=false;
  try{
    while(true){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done){complete=true;break;}
      if(value.length>bytes.length-at)throw Error(unavailable);
      bytes.set(value,at);
      at+=value.length;
    }
  }finally{
    if(!complete)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  if(at!==part.bytes)throw Error(unavailable);
  const blob=new Blob([bytes]);
  if(await sha256Blob(blob)!==part.sha)throw Error(unavailable);
  return blob;
}

export async function readExample(source:ExampleFile,signal:AbortSignal){
  signal.throwIfAborted();
  try{
    const blobs:Blob[]=[];
    for(const part of source.parts){
      signal.throwIfAborted();
      blobs.push(await partOf(part,signal));
    }
    const file=new File(blobs,source.name,{type:source.type});
    if(file.size!==source.bytes||await sha256Blob(file)!==source.sha)throw Error(unavailable);
    signal.throwIfAborted();
    return file;
  }catch{
    signal.throwIfAborted();
    throw Error(unavailable);
  }
}
