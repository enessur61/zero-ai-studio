import { useEffect, useRef, useState } from 'react';
import { clipVisualReviewWarning, inspectGeneratedClip, type ClipQualityReport } from '../../../lib/clipQuality.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';

type Picture={url:string;time:number};
type Review={pictures:Picture[];metrics:ClipQualityReport};
const number=(n:number)=>n.toLocaleString('de-DE',{maximumFractionDigits:2});

/** Inspect a user-selected scene in memory using the same decoded frames as
 * the clip review. Never add it to the form, media library, draft or server. */
export function LocalClipReview({seconds,wide}:{seconds?:number;wide:boolean}){
  const current=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false);
  const [issue,setIssue]=useState('');
  const [report,setReport]=useState<Review>();
  const [focus,setFocus]=useState(0);
  useEffect(()=>()=>{current.current?.abort();current.current=null;},[]);
  const reset=()=>{
    current.current?.abort();
    current.current=null;
    setBusy(false);setReport(undefined);setFocus(0);setIssue('');
  };
  const limit=seconds??10;
  async function review(file:File){
    reset();
    if(file.size<16||file.size>MAX_VIDEO_EXPORT_BYTES||!(/\.(?:mp4|mov|webm|m4v)$/iu.test(file.name)||/^video\/(?:mp4|quicktime|webm)$/iu.test(file.type))){
      setIssue('Bitte ein Video als MP4, MOV oder WebM mit höchstens '+MAX_VIDEO_EXPORT_BYTES/1048576+' MiB wählen.');
      return;
    }
    const token=new AbortController();
    current.current=token;
    setBusy(true);
    const canvas=document.createElement('canvas');
    const pictures:Picture[]=[];
    try{
      const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
      token.signal.throwIfAborted();
      if(!(String.fromCharCode(...head.slice(4,8))==='ftyp'||(head[0]===26&&head[1]===69&&head[2]===223&&head[3]===163)))throw Error('format');
      const metrics=await inspectGeneratedClip(file,token.signal,undefined,undefined,limit,video=>{
        const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight));
        canvas.width=Math.max(1,Math.round(scale*video.videoWidth));
        canvas.height=Math.max(1,Math.round(scale*video.videoHeight));
        const ctx=canvas.getContext('2d');
        if(!ctx)throw Error('canvas');
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        const url=canvas.toDataURL('image/jpeg',.91);
        if(!url.startsWith('data:image/'))throw Error('image');
        pictures.push({url,time:video.currentTime});
      });
      if(current.current===token&&pictures.length===3)setReport({pictures,metrics});
    }catch{
      if(current.current===token)setIssue('Das Video konnte hier nicht gelesen werden. Versuche ein MP4 mit H.264. Es wurde nichts hochgeladen.');
    }finally{
      canvas.width=canvas.height=0;
      if(current.current===token){current.current=null;setBusy(false);}
    }
  }
  const metrics=report?.metrics;
  const message=metrics?clipVisualReviewWarning(metrics):undefined;
  const titles=['Anfang','Mitte','Ende'];
  return <details onToggle={e=>{if(!e.currentTarget.open)reset();}} className="border-t border-white/10 text-xs leading-5 text-slate-300">
    <summary className="min-h-12 cursor-pointer py-3.5 text-sm font-medium text-slate-100">Eigene Szene prüfen</summary>
    <p>Wähle einen einzelnen Clip. ZERO vergleicht drei Bilder aus den ersten {limit} Sekunden direkt auf deinem Gerät. Beim Schließen werden die Proben verworfen.</p>
    <label className="relative my-3 flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-white/20 font-medium text-white focus-within:ring-2 focus-within:ring-white">
      {report?'Anderen Clip wählen':'Clip auswählen'}
      <input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v" disabled={busy} className="absolute inset-0 w-full cursor-pointer opacity-0"
        onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void review(file);}}/>
    </label>
    {busy&&<p role="status">Die drei Bilder werden gelesen …</p>}
    {issue&&<p role="alert" className="text-amber-100">{issue}</p>}
    {report&&metrics&&<div className="space-y-2.5">
      <p className="font-medium">{metrics.width} × {metrics.height} Pixel · {number(metrics.duration)} s · geprüft bis {number(Math.min(metrics.duration,limit))} s</p>
      <img className="max-h-72 w-full rounded-md bg-black object-contain" src={report.pictures[focus].url} alt={titles[focus]+' der Stichprobe'}/>
      <div className="grid grid-cols-3 gap-1">
        {report.pictures.map((p,i)=><button key={i} type="button" onClick={()=>setFocus(i)} aria-pressed={i===focus}
          className={'min-h-12 rounded-md px-1 '+(i===focus?'bg-[#ffc2a6] text-slate-950':'bg-black/25 text-white')}>{titles[i]}<br/>{number(p.time)} s</button>)}
      </div>
      <div role="status" className="space-y-2">
        {seconds!==undefined&&metrics.duration<seconds-.15&&<p className="text-amber-100">Der Clip ist kürzer als die geplante Einstellung.</p>}
        {(wide?metrics.width<=metrics.height:metrics.height<=metrics.width)&&<p className="text-amber-100">Die Ausrichtung weicht vom geplanten Bildformat ab. Prüfe den Bildausschnitt.</p>}
        <p className={message?'text-amber-100':''}>{message??'Die Bilder zeigen Veränderungen. Aus drei Proben lässt sich die Qualität der Figurenbewegung nicht sicher beurteilen.'}</p>
      </div>
    </div>}
    {(busy||report||issue)&&<button type="button" onClick={reset} className="min-h-11 underline underline-offset-4">{busy?'Prüfung abbrechen':'Auswahl entfernen'}</button>}
  </details>;
}
