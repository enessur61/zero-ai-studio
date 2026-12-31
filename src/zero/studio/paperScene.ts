import {awaitVideoRead} from '../../../lib/videoValidation.ts';
import {checkLayers,drawingHeader,type Drawing,type Sheet} from './celAnimation.ts';
import {inspectCutClip,makeCelCut} from './celCut.ts';
import {voiceForCut} from './celCutAudio.ts';
import {makeCelMovie} from './celMovie.ts';
import {animeSounds,frameCount,invalidTake,lips,mouthGuide,readSettings,type AnimeSettings} from './paperPerformance.ts';
import type {Take} from './paperTake.ts';

export type Guide=ReturnType<typeof mouthGuide>;
export type Progress=(value:number,label:string)=>void;
export type SilentScene=Awaited<ReturnType<typeof makeCelMovie>>;
export type ReadyScene={sheet:Sheet;silent:SilentScene;picture:string};
// Only changing sound effects can reuse the previous video. A change to
// a single held lip shape invalidates it even at identical size and length.
export function pictureKey(input:AnimeSettings,guide?:Guide){
  const settings=readSettings(input);
  if(guide&&(guide.length!==frameCount(settings)||settings.shot!=='face'||guide.some(p=>
    !p||!Number.isFinite(p.opening)||p.opening<0||p.opening>1||
    !Number.isFinite(p.width)||p.width<.53||p.width>1.33)))throw Error(invalidTake);
  return JSON.stringify([{...settings,sound:false},guide]);
}
export async function voiceGuide({settings,voice}:Take,signal:AbortSignal){
  signal.throwIfAborted();
  if(!voice)return;
  if(settings.shot!=='face')throw Error(invalidTake);
  const frames=frameCount(settings);
  const pcm=await voiceForCut(voice,frames,0,signal);
  signal.throwIfAborted();
  return mouthGuide(pcm,frames);
}
export async function painter(canvas:HTMLCanvasElement,s:AnimeSettings,signal:AbortSignal){
  signal.throwIfAborted();
  const {makeStage}=await import('./paper/scene.mjs');
  signal.throwIfAborted();
  return makeStage(canvas,s,frameCount(s));
}

const failed='Zeichnung nicht gespeichert. Bitte 720p versuchen.';
function asDrawing(b:ArrayBuffer,frame:number,width:number,height:number){
  const dimensions=drawingHeader(new Uint8Array(b),'image/jpeg');
  if(dimensions.width!==width||dimensions.height!==height)throw Error('Das Zeichenformat wurde nicht beibehalten.');
  return new File([b],'Nao-'+String(frame+1).padStart(3,'0')+'.jpg',{type:'image/jpeg'});
}
async function photograph(canvas:HTMLCanvasElement,frame:number,signal:AbortSignal){
  const jpeg=await awaitVideoRead(()=>new Promise<Blob>((resolve,reject)=>{
    canvas.toBlob(b=>b&&b.type==='image/jpeg'?resolve(b):reject(Error(failed)),'image/jpeg',.92);
  }),signal);
  const b=await awaitVideoRead(()=>jpeg.arrayBuffer(),signal);
  return asDrawing(b,frame,canvas.width,canvas.height);
}

// Main-thread JPEG callbacks can stall for seconds under UI load. Use a
// separate canvas in a local worker where supported. Never mix renderers
// within a take or silently replace a failed export with a lower resolution.
async function expose(s:AnimeSettings,guide:Guide|undefined,signal:AbortSignal,add:(file:File)=>void){
  if(typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined')return false;
  const count=frameCount(s);
  let worker:Worker;
  try{
    // The device build must be able to draw the first new frame even when
    // service workers are unavailable and only this window remains open.
    if(import.meta.env?.MODE==='local-film'){
      const {default:Embedded}=await import('./paper/expose.mjs?worker&inline');
      worker=new Embedded({name:'ZERO-Zeichnungen'});
    }else worker=new Worker(new URL('./paper/expose.mjs',import.meta.url),{type:'module',name:'ZERO-Zeichnungen'});
  }
  catch{return false;}
  let frame=0;
  try{
    while(frame<count){
      signal.throwIfAborted();
      let timer:ReturnType<typeof setTimeout>;
      let b:ArrayBuffer;
      try{
        b=await awaitVideoRead(()=>new Promise<ArrayBuffer>((resolve,reject)=>{
          const fail=()=>reject(Error(failed));
          timer=setTimeout(fail,25000);
          worker.onerror=event=>{event.preventDefault();fail();};
          worker.onmessageerror=fail;
          worker.onmessage=({data})=>{
            if(data?.frame!==frame||!(data.bytes instanceof ArrayBuffer))fail();
            else resolve(data.bytes);
          };
          const viseme=lips(s,frame,guide);
          worker.postMessage(frame===0?{frame,count,settings:s,viseme}:{frame,viseme});
        }),signal);
      }catch(e){
        signal.throwIfAborted();
        if(!frame)return false;
        throw e;
      }finally{clearTimeout(timer!);}
      signal.throwIfAborted();
      add(asDrawing(b,frame,s.hd?1920:1280,s.hd?1080:720));
      frame++;
    }
    return true;
  }finally{worker.terminate();}
}

// One timeline for the scrubber and final frames. Keep compressed drawings,
// never an array of full resolution RGBA buffers on a phone.
export async function drawTake(config:AnimeSettings,guide:Guide|undefined,signal:AbortSignal,progress:Progress):Promise<Sheet>{
  signal.throwIfAborted();
  const s=readSettings(config);
  const count=frameCount(s);
  if(guide&&(guide.length!==count||s.shot!=='face'))throw Error(invalidTake);
  const drawings:Drawing[]=[];
  const add=(file:File)=>{
    drawings.push({file,frames:1});
    checkLayers(drawings.map(d=>d.file));
    progress(Math.round(100*drawings.length/count),'Zeichnung '+drawings.length+' von '+count);
  };
  const sheet={drawings,wide:true,hd:s.hd,repetitions:1};
  if(await expose(s,guide,signal,add)){
    signal.throwIfAborted();
    return sheet;
  }
  signal.throwIfAborted();
  const canvas=document.createElement('canvas');
  canvas.width=s.hd?1920:1280;canvas.height=s.hd?1080:720;
  let stage:Awaited<ReturnType<typeof painter>>|undefined;
  try{
    stage=await painter(canvas,s,signal);
    for(let i=0;i<count;i++){
      signal.throwIfAborted();
      stage.draw(i,lips(s,i,guide));
      add(await photograph(canvas,i,signal));
    }
    signal.throwIfAborted();
    return sheet;
  }finally{stage?.dispose();canvas.width=canvas.height=0;}
}

export async function buildTake(take:Take,guide:Guide|undefined,signal:AbortSignal,progress:Progress,
  keep:(prepared:ReadyScene)=>void,prepared?:ReadyScene){
  signal.throwIfAborted();
  const {settings,voice}=take;
  if(Boolean(guide)!==Boolean(voice)||voice&&settings.shot!=='face')throw Error(invalidTake);
  const effects=animeSounds(settings);
  const audio=Boolean(effects.length||voice);
  const end=audio?78:100;
  const section=(start:number,stop:number):Progress=>(n,label)=>progress(start+Math.round(n*(stop-start)/100),label);
  const picture=pictureKey(settings,guide);
  if(!prepared||picture!==prepared.picture){
    const sheet=await drawTake(settings,guide,signal,section(0,49));
    const silent=await makeCelMovie(sheet,signal,section(49,end));
    signal.throwIfAborted();
    prepared={sheet,silent,picture};
    keep(prepared);
  }
  const {silent}=prepared;
  if(silent.count!==frameCount(settings)||prepared.sheet.hd!==settings.hd)throw Error(invalidTake);
  if(!audio)return {...silent,audio:false};
  const source=new File([silent.movie],'Nao.mp4',{type:'video/mp4'});
  const clip=await inspectCutClip(source,signal);
  return makeCelCut([{...clip,sounds:effects}],voice?{file:voice,at:0}:undefined,signal,section(end,100));
}
