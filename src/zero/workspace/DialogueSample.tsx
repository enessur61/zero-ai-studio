import { useEffect, useRef, useState } from 'react';
import { isVideoByteCount } from '../../../lib/videoValidation.ts';
import { dialogueEdition, dialogueTitle } from './dialogueDraft.ts';

type Props={
  canRecord:boolean;
  visible:boolean;
  busy:boolean;
  paused:boolean;
  confirmReplacement:boolean;
  onLoad:()=>boolean;
};

function availableMovie(){
  if (typeof document==='undefined')return 0;
  const bytes=Number(document.querySelector('meta[name="zero-dialogue-sample"]')?.getAttribute('content'));
  return isVideoByteCount(bytes) ? bytes : 0;
}

export function DialogueSample({canRecord,visible,busy,paused,confirmReplacement,onLoad}:Props){
  const [size]=useState(availableMovie);
  const [series]=useState(()=>typeof document!=='undefined' &&
    document.querySelector('meta[name="zero-dialogue-series"]')?.getAttribute('content')==='2');
  const [{folder:dialogueFolder,movie:dialogueMovie,updated}]=useState(()=>dialogueEdition(
    typeof document!=='undefined'?document.querySelector('meta[name="zero-dialogue-edition"]')?.getAttribute('content'):null,series));
  const [confirm,setConfirm]=useState(false);
  const [watch,setWatch]=useState(false);
  const player=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    if(!visible || busy){setWatch(false);setConfirm(false);}
  },[visible,busy]);
  useEffect(()=>{ if(paused)setConfirm(false); },[paused]);
  useEffect(()=>{
    if (watch && visible)player.current?.scrollIntoView?.({block:'center'});
  },[watch,visible]);
  if(!canRecord && !size)return null;
  const load=()=>{
    if(busy || paused)return;
    if(confirmReplacement&&!confirm){setConfirm(true);return;}
    if(onLoad()) {setWatch(false);setConfirm(false);}
  };
  return <section aria-label="Dialogprobe" className="rounded-2xl border border-sky-300/20 bg-[#101d2a] p-4 space-y-3">
    <div className="flex items-center gap-4">
      {size>0 && !watch && <img src={dialogueFolder+'Vorschau.jpg'} alt="" width="90" height="160"
        className="w-20 shrink-0 rounded-lg border border-white/10" />}
      <div className="min-w-0">
        <p className="text-[11px] font-semibold tracking-widest uppercase text-sky-200">Dialogprobe · 80 Sekunden{updated?' · Fassung 2':''}</p>
        <h2 className="mt-1 text-xl font-semibold text-white">{dialogueTitle}</h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-200">In Idas letzter Nacht am Hafen findet ein Boot den Weg nach Hause nicht.</p>
      </div>
    </div>
    {size>0 && <button type="button" disabled={busy} aria-expanded={watch}
      onClick={()=>setWatch(!watch)}
      className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-sky-200 px-2 text-sm font-semibold text-slate-950 disabled:opacity-40">
      {watch?'Film schließen':'Film ansehen'}
    </button>}
    {size>0 && visible && watch && <div>
      <video ref={player} src={dialogueMovie} poster={dialogueFolder+'Vorschau.jpg'} controls playsInline preload="metadata"
        aria-label={dialogueTitle} className="mx-auto w-[30svh] max-w-full rounded-xl aspect-[9/16] bg-black"/>
      <a href={dialogueMovie} download={updated?'ZERO-Die-letzte-Schicht-Schnitt.mp4':'ZERO-Die-letzte-Schicht.mp4'}
        className="mt-1 flex min-h-[44px] items-center justify-center text-sm text-sky-200 underline">
        MP4 speichern · {(size/1_000_000).toLocaleString('de-DE',{maximumFractionDigits:2})} MB
      </a>
    </div>}
    {size>0 && series && !busy && <a className="flex min-h-[44px] items-center justify-center rounded-xl border border-sky-300/30 px-2 text-center text-sm font-semibold text-sky-100"
      href={dialogueFolder+'index.html'} target="_blank" rel="noopener noreferrer">
      Beide Folgen und Sicherungen öffnen
    </a>}
    <p className="text-xs leading-relaxed text-slate-300">Jaro spricht mit der KI-Stimme Thorsten. Ida und der Erzähler nutzen eSpeak. Die Figuren sind in 3D animiert. Ein lokales Netz berechnet Himmel und Wasser.</p>
    {canRecord && (paused
      ? <p className="text-sm text-amber-100">Deine Folge ist pausiert. Zum Laden der Probe zuerst die Folge abschließen oder das Projekt wechseln.</p>
      : confirm
      ? <div className="space-y-2" role="group" aria-label="Eingabe wechseln">
          <p className="text-sm text-amber-100">Die Probe ersetzt deine aktuelle Eingabe. Gespeicherte Projekte und Entwürfe bleiben erhalten.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={load} className="min-h-[44px] rounded-lg border border-amber-300/30 px-3 text-sm text-amber-100">Probe übernehmen</button>
            <button type="button" onClick={()=>setConfirm(false)} className="min-h-[44px] rounded-lg px-3 text-sm text-white">Eingabe behalten</button>
          </div>
        </div>
      : <button type="button" disabled={busy} onClick={load}
          className="min-h-[44px] w-full rounded-xl border border-sky-300/30 px-3 text-sm font-semibold text-sky-100 disabled:opacity-40">Dialogprobe laden</button>)}
  </section>;
}
