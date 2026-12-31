import {localPreviewVersion} from '../../../lib/studioSession.ts';
import {sha256Blob} from '../studio/localArtifactShelf.ts';

export const craneFolder='/assets/zero-kranich-301226/';
export const flightFolder='/assets/zero-sprung-311226/';
const original={
  wing:{file:'ZERO-Kranich-Zeichnungen.json',bytes:13866047,sha:'058bbb120f6efac8eb2de6cfeba3731b2d1f2063b134c220419b8426cbe5c859'},
  look:{file:'ZERO-Nao-Zeichnungen.json',bytes:16284115,sha:'3b199d466ddd5c2900878cd32478af0403edf24eace6eab4b5449461839a6cee'},
  cut:{file:'Kranich-und-Nao.json',bytes:13962266,sha:'43e29f4bfd2a1c1b4c7709b6772757ec1e906e671cef9d652ab68d51a53f90ee'},
} as const;

const next={
  steps:{file:'ZERO-Schritte-Zeichnungen.json',bytes:7807523,sha:'6956d17c6c9725ea9b3012502c40a0365adc720f112f59930cd7a8415a7a7ee2'},
  gust:{file:'ZERO-Wind-Zeichnungen.json',bytes:12211083,sha:'2509c8ef622fdca3428304a94d088bb51c25643048f2e3cc04855d76fe931227'},
  jump:{file:'ZERO-Sprung-Zeichnungen.json',bytes:17988087,sha:'db85f089117b205533b4c4cef935da7cc07a20922e82d19b0666677cc0382daf'},
  landing:{file:'ZERO-Landung-Zeichnungen.json',bytes:14187723,sha:'9aa11d01dd08828486caec0f8f936dfc104236e235a6ecda7fc21bc3902a26d1'},
  part1:{file:'Schnitt-1.json',bytes:16000126,sha:'11ce47bb3b483e559697e3e078f9cd4ccb6724c67673dd001f48c36bb6914162'},
  part2:{file:'Schnitt-2.json',bytes:6592114,sha:'850b608452a05429590b8d419461df31217e2e69047605e6bd637170e0d0343a'},
} as const;
export const nightFolder='/assets/zero-vollschnitt-311226/';
export const nightFilm=nightFolder+'Nao-Abend-und-Nacht.mp4';
export const nightFile='Nao-Abend-und-Nacht.zero';
const samples={...original,...next,night:{file:nightFile,bytes:26286754,sha:'c7b9d779f2a178a42943fd6d4df699290ef937907cc4f46dda0382942b0c9691'}};
export type DrawingSample=Exclude<keyof typeof samples,'cut'|'part1'|'part2'|'night'>;

export function hasNightCut(){
  return Boolean(localPreviewVersion()&&document.querySelector('meta[name="zero-night-cut"]')?.getAttribute('content')==='edition-01');
}

export function hasCraneSample(){
  return Boolean(localPreviewVersion()&&document.querySelector('meta[name="zero-crane-sample"]')?.getAttribute('content')==='cut-01');
}

export function hasFlightSample(){
  return hasCraneSample()&&document.querySelector('meta[name="zero-flight-sample"]')?.getAttribute('content')==='mix-01';
}

export function drawingSamples(){
  const list:{key:DrawingSample;title:string;frames:number}[]=[
    {key:'wing',title:'Kranich',frames:52},{key:'look',title:'Nao',frames:60},
  ];
  if(hasFlightSample())list.push(
    {key:'steps',title:'Schritte',frames:24},{key:'gust',title:'Wind',frames:36},
    {key:'jump',title:'Sprung',frames:48},{key:'landing',title:'Landung',frames:36},
  );
  return list.map(row=>({
    ...row,poster:(Object.hasOwn(next,row.key)?flightFolder:craneFolder)+row.title+'.jpg',
    size:(samples[row.key].bytes/1e6).toFixed(2).replace('.',',')+' MB',
  }));
}

/** Fixed, first-party examples only, requested by the editor. Do not fetch
 * private user media or treat an availability marker as proof of the bytes. */
export async function readCraneSample(kind:keyof typeof samples,signal:AbortSignal){
  const sample=samples[kind];
  const failed='Das Beispiel konnte nicht geprüft werden. Deine Auswahl bleibt erhalten.';
  signal.throwIfAborted();
  const flight=Object.hasOwn(next,kind);
  const native=kind==='night';
  if(!Object.hasOwn(samples,kind)||!(native?hasNightCut():flight?hasFlightSample():hasCraneSample()))throw Error(failed);
  const mime=native?'application/octet-stream':'application/json';
  const response=await fetch((native?nightFolder:flight?flightFolder:craneFolder)+sample.file,{signal,mode:'same-origin',redirect:'error',cache:'no-store'});
  const length=response.headers.get('content-length');
  if(response.status!==200||response.redirected||response.headers.get('content-type')?.split(';')[0]!==mime||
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
  const file=new File([data],sample.file,{type:mime});
  if(index!==sample.bytes||await sha256Blob(file)!==sample.sha)throw Error(failed);
  signal.throwIfAborted();
  return file;
}
