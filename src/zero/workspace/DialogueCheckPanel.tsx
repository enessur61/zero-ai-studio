import {useEffect,useMemo,useRef,useState} from 'react';
import {contrastSummary,openFindings} from './dialogueFindings.ts';
import { watchStudioBackground } from '../kernel/studioOperationLease.ts';
import { canInspectDialogue,incompatible,inspectDialogueMovie,type DialogueResult } from '../studio/inspectDialogueMovie.ts';
import { unavailable } from '../studio/dialogueInspection.ts';
import type { CharacterProfile, StudioProject } from '../../types/zero.ts';
import type { VideoRenderResult } from '../../../lib/localVideoCompositor.ts';
import type { VideoShareOperationGate } from '../../../lib/videoShareLifecycle.ts';
import {VIDEO_EXPORT_FPS as fps} from '../../../lib/videoFramePlan.ts';
import {mountDialogueFrames} from './dialogueFrameViewer.ts';

type Props={
  video:VideoRenderResult;
  project:StudioProject;
  characters:readonly Pick<CharacterProfile,'id'|'name'>[];
  gate:VideoShareOperationGate<VideoRenderResult>;
  disabled:boolean;
  onBusy:(value:boolean)=>void;
  onStart:()=>void;
  onReview?:(seconds:number)=>void;
};
const button='min-h-[44px] w-full rounded-lg border border-sky-300/30 px-3 text-sm font-semibold text-sky-100 disabled:opacity-50';

function CastChecks({data,project,characters}:{data:DialogueResult}&Pick<Props,'project'|'characters'>){
  const rows=data.appearances;
  if(!rows.length)return <p className="text-xs text-slate-300">Keine gemeinsamen 3D-Dialoge mit prüfbaren Nahaufnahmen.</p>;
  const matched=rows.filter(r=>r.result?.verdict==='expected').length;
  const swaps=rows.filter(r=>r.result?.verdict==='partner');
  const unknown=rows.length-matched-swaps.length;
  const grouped=rows.filter(r=>r.result?.paired).length;
  return <details className="rounded-lg border border-sky-300/15 p-2 text-sm leading-relaxed">
    <summary className="cursor-pointer py-1 text-sky-100">Figuren im Film · {matched} von {rows.length} Bildern passen zur Rolle</summary>
    <p className="my-2 text-xs text-slate-300">Je ein Bild aus {rows.length} von {data.castTargets} längeren Dialogzeilen. ZERO vergleicht Kopf und Kleidung der 3D-Figur mit beiden Rollen in derselben Einstellung.</p>
    {!!grouped && <p className="mb-2 text-xs text-slate-300">In {grouped} Bildern mit beiden Figuren prüft ZERO die Besetzung auf beiden Seiten. Wer gerade spricht, lässt sich daraus allein nicht ablesen.</p>}
    {(unknown>0 || swaps.length>0) && <p className="mb-2 text-xs text-amber-100">{unknown} unklar, {swaps.length} mögliche Verwechslungen. Auch eine Totale oder ein Lichtwechsel kann den Vergleich erschweren.</p>}
    <div className="grid grid-cols-2 gap-2">
      {rows.filter(r=>r.image).map(row=>{
        const id=project.scenes[row.scene-1].characterIds[row.side];
        const name=characters.find(c=>c.id===id)?.name ?? 'Figur '+(row.side+1);
        const check=row.result?.verdict;
        return <figure key={row.frame} className="min-w-0">
          <img src={row.image} width="216" height="228" alt={'Filmbild '+(row.frame+1)} className="w-full rounded-md" />
          <figcaption className="break-words pt-1 text-xs">{name} · {(row.frame/fps).toLocaleString('de-DE',{maximumFractionDigits:2})} s<br/>
            {check==='expected'?'Beide Merkmale passen':check==='partner'?'Andere Rolle im Bild?':'Unklar'}
          </figcaption>
        </figure>;
      })}
    </div>
    {swaps.map(row=><p key={row.frame} className="pt-2 text-xs text-amber-100">Szene {row.scene}, Zeile {row.line} auf vertauschte Rollen prüfen.</p>)}
  </details>;
}

function Evidence({data,project,characters,disabled,onReview}:{data:DialogueResult}&Pick<Props,'project'|'characters'|'disabled'|'onReview'>){
  const failed=data.lines.filter(row=>!row.matched);
  const pictures=data.measurements;
  const unclear=pictures.filter(r=>!r.measurement || r.measurement.shape==='unclear');
  const mismatches=pictures.filter(r=>!r.matched && r.measurement && r.measurement.shape!=='unclear');
  const sealed=pictures.filter(r=>!r.vowel);
  const vowels=pictures.filter(r=>r.vowel);
  const summary=(rows:typeof pictures)=>rows.filter(r=>r.matched).length+' von '+rows.length;
  const max=Math.max(...data.lines.map(r=>Math.abs(r.lagMs)));
  const examples=pictures.filter(r=>r.image && r.matched);
  const review=useMemo(()=>openFindings(data),[data]);
  const extra=pictures.filter(r=>r.measurement?.basis==='luma').length;
  const [chosen,setChosen]=useState(0);
  const active=review[chosen];
  const turn=active && project.scenes[active.scene-1]?.speechTurns?.[active.line-1];
  const speaker=turn && characters.find(c=>c.id===turn.speakerId)?.name;
  const viewer=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(active && viewer.current && !disabled)return mountDialogueFrames(viewer.current,active.frame,data.readFrames);
  },[active,data,disabled]);
  return <div className="space-y-2 text-sm leading-relaxed">
    <p className={failed.length?'text-amber-100':'text-emerald-200'}>
      {data.lines.length-failed.length} von {data.lines.length} Sprechzeilen im Filmton bestätigt.
      {!failed.length && ' Größter gemessener Versatz zur Aufnahme '+max.toLocaleString('de-DE',{maximumFractionDigits:2})+' ms.'}
    </p>
    {!!failed.length && <p>Höre in Szene {failed[0].scene} bei Zeile {failed[0].line} noch einmal hin. Die Tonspur weicht ab oder ist nicht eindeutig messbar.</p>}
    {!!pictures.length ? <>
      <p>{summary(pictures)} Mundstellungen passen zur erwarteten Lautgruppe. {unclear.length} unklar, {mismatches.length} abweichend.</p>
      {extra>0 && <p className="text-xs text-slate-300">Zusätzliche Messung der Helligkeit zwischen den Lippen in {extra} {extra===1?'Bild':'Bildern'}.</p>}
      <ul className="text-xs text-slate-300">
        {!!sealed.length && <li>Lippenschluss bei M, B oder P · {summary(sealed)}</li>}
        {!!vowels.length && <li>Offene Vokale wie A oder Ä · {summary(vowels)}</li>}
      </ul>
      {(!sealed.length || !vowels.length) && <p className="text-xs text-amber-100">Es war nur eine Lautgruppe prüfbar.</p>}
      <div className="grid grid-cols-2 gap-2">
        {examples.map(row=><figure key={row.frame} className="min-w-0">
          <img src={row.image} width="216" height="156" alt={'Filmbild '+(row.frame+1)} className="w-full rounded-lg" />
          <figcaption className="pt-1 text-[11px] leading-relaxed text-slate-200">
            {(row.frame/fps).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})} s · {row.vowel?'offen':'geschlossen'}
          </figcaption>
        </figure>)}
      </div>
      {!!mismatches.length && <p className="text-xs text-amber-100">Prüfe Szene {mismatches[0].scene}, Zeile {mismatches[0].line}. Auch Licht und Kamerawinkel können die Messung beeinflussen.</p>}
      <p className="text-xs text-slate-300">Stichprobe an {pictures.length} von {data.targets} geeigneten Zeitpunkten. Verglichen werden Thorstens Lautzeiten und sichtbare Mundöffnungen in 3D-Nahaufnahmen. Stimme und Ausdruck bitte selbst beurteilen.</p>
    </> : <p className="text-xs text-amber-100">Keine passenden Mundstellungen für die Lautprüfung. Die Tonprüfung allein bestätigt die Lippenbewegung nicht.</p>}
    {contrastSummary(data).map(line=><p key={line} className="text-xs leading-relaxed text-slate-200">{line}</p>)}
    {active && <div className="min-w-0 space-y-2 rounded-lg border border-amber-200/20 p-2">
        <label className="block text-xs text-amber-100">Diese Stellen noch ansehen
          <select className="mt-1 block min-h-[44px] w-full min-w-0 max-w-full rounded-lg bg-slate-900 px-2 text-sm text-white"
            value={chosen} onChange={event=>setChosen(Number(event.currentTarget.value))}>
            {review.map((r,i)=><option value={i} key={r.frame}>
              {(r.frame/fps).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})} s · {r.reason}
            </option>)}
          </select>
        </label>
        {turn && <p className="break-words text-sm text-slate-100">{speaker && <strong>{speaker} · </strong>}„{turn.text}“</p>}
        {active.review && <img src={active.review} width="360" height="244" className="w-full rounded-lg" alt={'Ausschnitt aus Filmbild '+(active.frame+1)}/>}
        <p className="text-xs text-slate-200">Szene {active.scene}, Zeile {active.line} · Bild {active.frame+1} · {active.expected}</p>
        <div ref={viewer} />
        {onReview && <button type="button" className={button} disabled={disabled}
          onClick={()=>onReview(Math.max(0,active.frame/fps-.75))}>Stelle im Film abspielen</button>}
      </div>}
    <CastChecks data={data} project={project} characters={characters}/>
  </div>;
}

export function DialogueCheckPanel({video,project,characters,gate,disabled,onBusy,onStart,onReview}:Props){
  const running=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  const [progress,setProgress]=useState<number|null>(null);
  const [notice,setNotice]=useState('');
  const [result,setResult]=useState<DialogueResult>();
  useEffect(()=>{
    mounted.current=true;
    setResult(undefined);setProgress(null);setNotice('');
    return ()=>{mounted.current=false;running.current?.abort();};
  },[video,project.id,project.version]);
  if(!canInspectDialogue(video,project))return null;
  async function check() {
    if(disabled || running.current)return;
    const op=gate.begin(video,project.id,project.id);
    if(!op)return;
    const current=()=>mounted.current && gate.isCurrent(op);
    const ac=new AbortController();
    running.current=ac;
    onBusy(true);setProgress(0);setNotice('');setResult(undefined);
    const stop=watchStudioBackground(()=>ac.abort());
    try {
      onStart();
      const data=await inspectDialogueMovie(video,project,ac.signal,v=>{if(current())setProgress(v);});
      ac.signal.throwIfAborted();
      if(current())setResult(data);
    } catch (e) {
      if(current())setNotice(ac.signal.aborted?'Prüfung abgebrochen. Die MP4 bleibt unverändert.'
        : e instanceof Error && (e.message===incompatible || e.message===unavailable)
        ? e.message : 'Ton und Bilder ließen sich auf diesem Gerät nicht zuverlässig prüfen. Du kannst die MP4 weiterhin speichern.');
    } finally {
      stop();
      if(running.current===ac)running.current=null;
      if(current())setProgress(null);
      if(gate.finish(op) && gate.isMounted)onBusy(false);
    }
  }
  return <section aria-label="Ton und Lippenbewegung" className="space-y-2 rounded-xl border border-sky-300/20 bg-slate-950/50 p-3">
    <h3 className="text-sm font-semibold text-white">Ton und Lippenbewegung</h3>
    {!result && <p className="text-xs leading-relaxed text-slate-300">Vergleiche die Tonspur und Einzelbilder der MP4 mit den gespeicherten Aufnahmen. Alles bleibt auf deinem Gerät. Lass den Tab geöffnet.</p>}
    {progress!==null ? <>
      <p role="status" className="text-xs text-slate-200">{progress<35?'Ton prüfen':'Nahaufnahmen prüfen'} · {progress} %</p>
      <button type="button" className={button} onClick={()=>running.current?.abort()}>Prüfung abbrechen</button>
    </> : result ? <div role="status"><Evidence data={result} project={project} characters={characters} disabled={disabled} onReview={onReview}/></div> :
      <button type="button" className={button} disabled={disabled} onClick={check}>Ton und Lippen prüfen</button>}
    {notice && <p role="status" className="text-xs text-amber-100">{notice}</p>}
  </section>;
}
