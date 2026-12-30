import {localPreviewVersion} from '../../../lib/studioSession.ts';
import {sha256Blob} from '../studio/localArtifactShelf.ts';

export const craneFolder='/assets/zero-kranich-301226/';
const samples={
  wing:{file:'ZERO-Kranich-Zeichnungen.json',bytes:13866047,sha:'058bbb120f6efac8eb2de6cfeba3731b2d1f2063b134c220419b8426cbe5c859'},
  look:{file:'ZERO-Nao-Zeichnungen.json',bytes:16284115,sha:'3b199d466ddd5c2900878cd32478af0403edf24eace6eab4b5449461839a6cee'},
  cut:{file:'Kranich-und-Nao.json',bytes:13962266,sha:'43e29f4bfd2a1c1b4c7709b6772757ec1e906e671cef9d652ab68d51a53f90ee'},
} as const;

export function hasCraneSample(){
  return Boolean(localPreviewVersion()&&document.querySelector('meta[name="zero-crane-sample"]')?.getAttribute('content')==='cut-01');
}

/** Fixed, first-party examples only, requested by the editor. Do not fetch
 * private user media or treat an availability marker as proof of the bytes. */
export async function readCraneSample(kind:keyof typeof samples,signal:AbortSignal){
  const sample=samples[kind];
  const failed='Das Beispiel konnte nicht geprüft werden. Deine Auswahl bleibt erhalten.';
  signal.throwIfAborted();
  if(!hasCraneSample()||!Object.hasOwn(samples,kind))throw Error(failed);
  const response=await fetch(craneFolder+sample.file,{signal,mode:'same-origin',redirect:'error',cache:'no-store'});
  const length=response.headers.get('content-length');
  if(response.status!==200||response.redirected||response.headers.get('content-type')?.split(';')[0]!=='application/json'||
     !response.body||length!==null&&Number(length)!==sample.bytes){
    await response.body?.cancel().catch(()=>{});
    throw Error(failed);
  }
  const reader=response.body.getReader();
  const data=new Uint8Array(sample.bytes);
  let index=0;
  try{
    while(true){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      if(value.length>sample.bytes-index)throw Error(failed);
      data.set(value,index);
      index+=value.length;
    }
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  signal.throwIfAborted();
  const file=new File([data],sample.file,{type:'application/json'});
  if(index!==sample.bytes||await sha256Blob(file)!==sample.sha)throw Error(failed);
  signal.throwIfAborted();
  return file;
}
