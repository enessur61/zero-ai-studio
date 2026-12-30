import {useEffect,useRef,useState} from 'react';
import {watchStudioBackground} from '../kernel/studioOperationLease.ts';
import {inspectCaptionCopy,stripWidth,stripHeight,type CaptionReview} from '../studio/compareCaptions.ts';
import type {CaptionKeys} from '../studio/captionChanges.ts';
import type {VideoShareOperationGate} from '../../../lib/videoShareLifecycle.ts';
import type {VideoRenderResult} from '../../../lib/localVideoCompositor.ts';
import {VIDEO_EXPORT_FPS as fps} from '../../../lib/videoFramePlan.ts';

const choice='min-h-[44px] rounded-lg border border-sky-300/30 px-3 text-sm text-sky-100 disabled:opacity-50';
const decisions={match:'Vergleich passt',unclear:'Bitte ansehen',different:'Schriftbild weicht ab',retained:'Text in der Pause'};
const time=(frame:number)=>(frame/fps).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})+' s';

function Band({values,label}:{values:Uint8Array;label:string}){
  const area=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const ctx=area.current?.getContext('2d');
    if(!ctx)return;
    const picture=ctx.createImageData(stripWidth,stripHeight);
    for(let i=0;i<values.length;i++){
      picture.data.fill(values[i],i*4,i*4+3);
      picture.data[i*4+3]=255;
    }
    ctx.putImageData(picture,0,0);
  },[values]);
  return <figure className="min-w-0">
    <figcaption className="pb-1 text-slate-200">{label}</figcaption>
    <canvas className="w-full rounded-md" ref={area} width={stripWidth} height={stripHeight} aria-label={label}/>
  </figure>;
}

export function CaptionResults({data,close}:{data:CaptionReview;close:()=>void}){
  const {images}=data;
  const retained=images.findIndex(p=>p.decision==='retained');
  const first=retained>=0?retained:images.findIndex(p=>p.decision==='different');
  const [index,setIndex]=useState(()=>first>=0?first:Math.max(0,images.findIndex(p=>p.decision==='unclear')));
  const current=images[index];
  const ok=images.filter(p=>p.decision==='match').length;
  const open=images.filter(p=>p.decision==='unclear').length;
  return <div className="min-w-0 space-y-3">
    <p role="status" className={first>=0 || open?'text-amber-100':'text-emerald-200'}>
      {ok} von {images.length} Bildern passen an den Untertitelwechseln. {open} unklar, {images.length-open-ok} auffällig.
    </p>
    <select aria-label="Stelle im Untertitelvergleich" value={index} onChange={e=>setIndex(Number(e.currentTarget.value))}
      className="block min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-sm text-white">
      {images.map((p,i)=><option key={p.frame} value={i}>
        {time(p.frame)} · {p.active?'Text '+p.cue:'Pause'} · {decisions[p.decision]}
      </option>)}
    </select>
    <div className="grid gap-2 sm:grid-cols-2">
      <Band label="Original" values={current.original}/>
      <Band label="Kleine Kopie" values={current.copy}/>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={choice+' flex-1'} disabled={!index} onClick={()=>setIndex(index-1)}>Zurück</button>
      <button type="button" className={choice+' flex-1'} disabled={index>=images.length-1} onClick={()=>setIndex(index+1)}>Weiter</button>
    </div>
    <p className="text-slate-300">ZERO vergleicht die unterste Zeile als Bild und prüft, ob sie in einer Pause stehen bleibt.
      Die Probe beurteilt weder den Wortlaut noch die genaue Sprechzeit einzelner Wörter.</p>
    <button type="button" className={choice+' w-full'} onClick={close}>Bildprobe schließen</button>
  </div>;
}

type Props={
  video:VideoRenderResult;copy:Blob;projectId:string;keys:CaptionKeys;
  gate:VideoShareOperationGate<VideoRenderResult>;disabled:boolean;
  onBusy:(value:boolean)=>void;onStart:()=>void;
};
export function CaptionReviewPanel({video,copy,projectId,keys,gate,disabled,onBusy,onStart}:Props){
  const running=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  const [result,setResult]=useState<CaptionReview>();
  const [notice,setNotice]=useState('');
  const [progress,setProgress]=useState<number|null>(null);
  useEffect(()=>{
    mounted.current=true;
    setProgress(null);setResult(undefined);setNotice('');
    return ()=>{mounted.current=false;running.current?.abort();};
  },[video,copy,projectId]);
  async function check(){
    if(disabled || running.current || !video.blob || !video.subtitleSrt)return;
    const op=gate.begin(video,projectId,projectId);
    if(!op)return;
    const ac=running.current=new AbortController();
    const current=()=>mounted.current && gate.isCurrent(op) && running.current===ac;
    onBusy(true);setProgress(0);setResult(undefined);setNotice('');
    const stop=watchStudioBackground(()=>ac.abort());
    try{
      onStart();
      const data=await inspectCaptionCopy(video.blob,copy,video.subtitleSrt,video.durationSec,ac.signal,
        v=>{if(current())setProgress(v);});
      ac.signal.throwIfAborted();
      if(current())setResult(data);
    }catch{
      if(current())setNotice(ac.signal.aborted?'Bildprobe abgebrochen. Beide Dateien bleiben verfügbar.':
        'Diese Bildprobe war auf dem Gerät nicht möglich. Die Kopie bleibt verfügbar.');
    }finally{
      stop();
      if(current())setProgress(null);
      if(running.current===ac)running.current=null;
      if(gate.finish(op) && gate.isMounted)onBusy(false);
    }
  }
  return <section aria-label="Untertitelvergleich" className="min-w-0 space-y-2 border-t border-white/10 pt-3">
    <p className={keys.verified===keys.expected?'text-slate-200':'text-amber-100'}>
      {keys.verified} von {keys.expected} Untertitelwechseln mit eigenem Schlüsselbild.
    </p>
    {keys.portrait && (progress!==null?<div className="space-y-2">
      <p role="status">Untertitel im Film vergleichen · {progress} %</p>
      <button type="button" className={choice+' w-full'} onClick={()=>running.current?.abort()}>Bildprobe abbrechen</button>
    </div>:result?<CaptionResults data={result} close={()=>setResult(undefined)}/>:
      <button type="button" className={choice+' w-full'} disabled={disabled} onClick={check}>Schriftbild vergleichen</button>)}
    {notice && <p role="status" className="text-amber-100">{notice}</p>}
  </section>;
}
