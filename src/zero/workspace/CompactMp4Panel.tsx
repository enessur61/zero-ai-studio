import { useEffect, useRef, useState } from 'react';
import { CaptionReviewPanel } from './CaptionReview.tsx';
import type { CaptionKeys } from '../studio/captionChanges.ts';
import { watchStudioBackground } from '../kernel/studioOperationLease.ts';
import { canMakeCompactCopy, COMPACT_LIMIT, createCompactMp4 } from '../studio/compactMp4.ts';
import { shareOrDownloadVideo } from '../../../lib/videoExport.ts';
import { isVideoShareAbort, type VideoShareOperationGate } from '../../../lib/videoShareLifecycle.ts';
import type { VideoRenderResult } from '../../../lib/localVideoCompositor.ts';

type Props = {
  video:VideoRenderResult;
  projectId:string;
  title:string;
  gate:VideoShareOperationGate<VideoRenderResult>;
  disabled:boolean;
  onBusy:(value:boolean)=>void;
  onStart:()=>void;
};
const button='min-h-[44px] w-full rounded-lg border border-sky-300/30 px-3 text-sm font-semibold text-sky-100 disabled:opacity-50';
const megabytes=(bytes:number)=>(bytes/1e6).toLocaleString('de-DE',{maximumFractionDigits:2})+' MB';

export function CompactMp4Panel({video,projectId,title,gate,disabled,onBusy,onStart}:Props) {
  const running=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  const [progress,setProgress]=useState<number|null>(null);
  const [message,setMessage]=useState('');
  const [fallback,setFallback]=useState(false);
  const [ready,setReady]=useState<{original:VideoRenderResult;projectId:string;copy:Blob;keys?:CaptionKeys}>();
  const copy=ready?.original===video && ready.projectId===projectId?ready.copy:undefined;

  useEffect(()=>{
    mounted.current=true;
    setProgress(null);setReady(undefined);setMessage('');setFallback(false);
    return ()=>{mounted.current=false;running.current?.abort();};
  },[video,projectId]);
  if(!canMakeCompactCopy(video))return null;

  async function convert() {
    if(disabled || copy || running.current)return;
    const op=gate.begin(video,projectId,projectId);
    if(!op)return;
    const current=()=>mounted.current && gate.isCurrent(op);
    const controller=new AbortController();
    running.current=controller;
    onBusy(true);
    setProgress(0);
    setMessage('');
    setFallback(false);
    const stop=watchStudioBackground(()=>controller.abort());
    try {
      onStart();
      let keys:CaptionKeys|undefined;
      const blob=await createCompactMp4(video,controller.signal,value=>{
        if(current())setProgress(value);
      },verified=>{keys=verified;});
      controller.signal.throwIfAborted();
      if(current() && blob.type==='video/mp4' && blob.size>0 && blob.size<COMPACT_LIMIT){
        setReady({original:video,projectId,copy:blob,keys});
        setMessage('Kopie geprüft. Zum Speichern bitte erneut tippen.');
      }
    } catch(error) {
      if(current())setMessage(controller.signal.aborted
        ? 'Erstellung abgebrochen. Das Original bleibt verfügbar.'
        : error instanceof Error && /^(Für diese Kopie|Der Browser hält|Die Tonspur der Kopie|Die Bildzeiten der Kopie)/u.test(error.message)
          ? error.message+' Das Original bleibt verfügbar.'
          : 'Auf diesem Gerät konnte ZERO keine geprüfte Kopie erstellen. Du kannst das Original speichern.');
    } finally {
      stop();
      if(running.current===controller)running.current=null;
      if(current())setProgress(null);
      if(gate.finish(op) && gate.isMounted)onBusy(false);
    }
  }

  async function share(downloadOnly=false) {
    if(disabled || !copy || copy.size>=COMPACT_LIMIT)return;
    const op=gate.begin(video,projectId,projectId);
    if(!op)return;
    onBusy(true);
    try {
      // Invoke Web Share synchronously inside the second user gesture.
      const result=await shareOrDownloadVideo({blob:copy,mimeType:'video/mp4',fileName:(title||'zero')+'-klein',
        containerVerified:true,videoDecodeVerified:true,skipNativeShare:downloadOnly});
      if(!mounted.current || !gate.isCurrent(op))return;
      setFallback(result==='share-unavailable');
      setMessage(result==='share-unavailable'?'Teilen nicht möglich. Versuche den direkten Download.'
        :result==='shared'?'Kopie ans Teilen-Menü übergeben.'
        :result==='opened'?'Kopie zum Öffnen im Browser übergeben.'
        :'Download angefordert. Bitte die Datei in deinen Downloads prüfen.');
    } catch(error) {
      if(!mounted.current || !gate.isCurrent(op))return;
      const aborted=isVideoShareAbort(error);
      setMessage(aborted?'Teilen abgebrochen. Die Kopie bleibt hier verfügbar.':'Übergabe fehlgeschlagen. Die Kopie bleibt hier verfügbar.');
      setFallback(!aborted);
    } finally {
      if(gate.finish(op) && gate.isMounted)onBusy(false);
    }
  }

  return <section aria-label="Kleine MP4-Kopie" className="space-y-2 rounded-xl border border-sky-400/20 bg-sky-400/[0.05] p-3 text-xs leading-relaxed text-slate-300">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h3 className="text-sm font-semibold text-sky-100">Kopie unter 20 MB für ChatGPT</h3>
      <span className="tabular-nums">{copy?megabytes(copy.size)+' · 720p':megabytes(video.sizeBytes)+' Original'}</span>
    </div>
    {!copy && progress===null && <>
      <p>Nur zum Teilen im Chat. Auf Wunsch erstellt ZERO lokal eine separate Kopie in 720p. {video.hasAudioTrack?'Die Tonspur bleibt unverändert. ':''}Das Original bleibt erhalten.</p>
      <button type="button" className={button} disabled={disabled} onClick={convert}>Kleine Kopie erstellen</button>
    </>}
    {progress!==null && <>
      <div className="flex justify-between gap-2"><span>{progress>=97?'Kopie prüfen':'Kopie erstellen'}</span><span>{progress} %</span></div>
      <progress aria-label="Kopie erstellen" value={progress} max={100} className="h-1.5 w-full accent-sky-400"/>
      <p>Bitte lass das Studio im Vordergrund geöffnet.</p>
      <button type="button" className={button} onClick={()=>running.current?.abort()}>Kopie abbrechen</button>
    </>}
    {message && <p role="status">{message}</p>}
    {copy && <>
      {ready?.keys && <CaptionReviewPanel video={video} copy={copy} projectId={projectId} keys={ready.keys}
        gate={gate} disabled={disabled} onBusy={onBusy} onStart={onStart}/>}
      <button type="button" className={button} disabled={disabled} onClick={()=>share()}>Kopie speichern / teilen</button>
      {fallback && <button type="button" className={button} disabled={disabled} onClick={()=>share(true)}>Kopie direkt herunterladen</button>}
      <button type="button" disabled={disabled} onClick={()=>{setReady(undefined);setFallback(false);setMessage('');}}
        className="min-h-[44px] w-full text-slate-300 disabled:opacity-50">Kopie verwerfen</button>
    </>}
  </section>;
}
