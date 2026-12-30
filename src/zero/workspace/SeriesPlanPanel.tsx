import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, ChevronRight } from 'lucide-react';
import { apiRequest } from '../../../lib/api.ts';
import { triggerBrowserDownload } from '../../../lib/videoExport.ts';
import { readSeriesPlanFile,seriesPlanFile,type PortableSeriesPlan } from '../memory/seriesPlan.ts';
import type { ContinuitySeries } from '../../types/continuity.ts';
import type { StudioProject } from '../../types/zero.ts';
import { type DraftReply } from '../memory/directorDrafts.ts';
import { ARC_PHASES,isSeriesPlan,plannedEpisodeIdea,sameSeriesPlan,seriesSchedule,type SeriesPlan,type StoryArc } from '../memory/seriesPlan.ts';
import { harborSeries } from '../studio/harborSeries.ts';

const button='min-h-[44px] rounded-xl px-3 py-2 text-sm font-medium disabled:opacity-45';
const secondary=button+' border border-white/15 bg-white/5 text-slate-100';
const primary=button+' bg-blue-600 text-white';
const numberLabel=(beat:{season:number;episode:number})=>'S'+beat.season+' · F'+beat.episode;
const statusLabel={planned:'Geplant',started:'Begonnen',occupied:'Projekt vorhanden',ambiguous:'Mehrfach belegt'};
const hints=['Was setzt die Geschichte in Gang?','Was zwingt die Figuren, umzudenken?','Wie löst sich der Konflikt auf?'];

interface Props {
  series:ContinuitySeries;
  projects:readonly StudioProject[];
  disabled:boolean;
  preview:boolean;
  onSave(plan:SeriesPlan):void;
  onOpen(idea:string,revision:number):boolean;
  onProject(id:string):void;
}

export function SeriesPlanPanel({series,projects,disabled,preview,onSave,onOpen,onProject}:Props) {
  const [edit,setEdit]=useState<{index:number;arc:StoryArc;revision:number}|null>(null);
  const [confirm,setConfirm]=useState<string>();
  const [incoming,setIncoming]=useState<PortableSeriesPlan>();
  const picker=useRef<HTMLInputElement>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const schedule=useMemo(()=>{
    try {return seriesSchedule(series,projects);}
    catch (e) {return e instanceof Error ? e : Error('Planung nicht verfügbar.');}
  },[series,projects]);
  if(schedule instanceof Error) return <p role="alert" className="text-sm text-amber-200">{schedule.message}</p>;
  const {rows,first,latest}=schedule;
  const {revision,arcs}=series.plan??{revision:0,arcs:[]};
  const blocked=busy||disabled;
  const empty=!series.projectIds.length && revision===0 && !arcs.length;
  const fixed=(arc:number,phase:number)=>rows.some(row=>row.status!=='planned' &&
    row.beats.some(beat=>beat.arc===arc&&beat.phase===phase));
  function begin(arc:StoryArc,index=arcs.length) {
    setEdit({index,arc,revision});setMessage('');setError('');setConfirm(undefined);
  }
  function change(index:number,field:'season'|'episode'|'text',value:string){
    if (!edit) return;
    const updated=edit.arc.beats.map((beat,i)=>i===index ?
      {...beat,[field]:field==='text'?value:/^\d+$/u.test(value)?Number(value):0}:beat);
    setEdit({...edit,arc:{...edit.arc,beats:updated}});
  }
  async function send(work:(signal:AbortSignal)=>Promise<void>) {
    if (pending.current || disabled) return;
    const controller=new AbortController();
    pending.current=controller;setBusy(true);setError('');setMessage('');
    try {await work(controller.signal);}
    catch (e) {if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Aktion nicht bestätigt. Bitte neu laden.');}
    finally {if(!controller.signal.aborted){pending.current=null;setBusy(false);}}
  }
  function save() {
    if (!edit || blocked) return;
    if (revision!==edit.revision) {setError('Die Fassung hat sich geändert. Bitte neu laden.');return;}
    const entries=[...arcs];
    entries[edit.index]={title:edit.arc.title.trim(),beats:edit.arc.beats.map(beat=>({...beat,text:beat.text.trim()}))};
    store(entries);
  }
  function store(entries:StoryArc[]) {
    if(blocked)return;
    const request={revision,arcs:entries};
    if (!isSeriesPlan(request)) {
      setError('Gib jedem Bogen einen eigenen Titel. Fülle alle drei Texte aus und ordne die Folgen zeitlich. Staffel und Folge stehen nur in den Zahlenfeldern.');
      return;
    }
    void send(async signal=>{
      const response=await apiRequest<{seriesId:string;plan:SeriesPlan}>('/api/continuity/series/'+encodeURIComponent(series.id)+'/plan',
        {method:'PUT',body:JSON.stringify(request),signal});
      if (signal.aborted) return;
      if(response.seriesId!==series.id || !isSeriesPlan(response.plan) ||
        !sameSeriesPlan(response.plan,{revision:revision+1,arcs:entries})) throw Error('Gespeicherte Fassung nicht bestätigt. Bitte neu laden.');
      setEdit(null);setIncoming(undefined);setMessage('Folgenplan gespeichert.');onSave(response.plan);
    });
  }
  function download() {
    if(blocked || edit || incoming)return;
    setError('');setMessage('');
    try {
      triggerBrowserDownload(seriesPlanFile(series),'ZERO-Folgenplan-'+new Date().toISOString().slice(0,10)+'.json');
      setMessage('Download angefordert. Bitte prüfe die Datei in deinen Downloads.');
    } catch {setError('Die Plandatei konnte nicht erstellt werden. Dein Folgenplan bleibt gespeichert.');}
  }
  function choose(file?:File) {
    if(!file || !empty || edit || incoming || blocked)return;
    void send(async signal=>{
      const parsed=await readSeriesPlanFile(file);
      if(!signal.aborted)setIncoming(parsed);
    });
  }
  function prepare() {
    setError('');setMessage('');
    try {
      const idea=plannedEpisodeIdea(series,projects);
      if (confirm!==idea) {setConfirm(idea);return;}
      if (!onOpen(idea,revision)) throw Error('Die Regie ist gerade belegt. Bitte zuerst die laufende Arbeit abschließen.');
      setConfirm(undefined);setMessage('Die nächste Folge steht jetzt als lokale Filmidee bereit.');
    } catch(e){setError(e instanceof Error?e.message:'Folge konnte nicht vorbereitet werden.');}
  }
  return <section aria-label="Folgenplan" className="min-w-0 space-y-3 rounded-xl border border-sky-400/25 bg-sky-400/[0.04] p-3 text-sm text-slate-200">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-semibold text-sky-100"><CalendarRange size={17} aria-hidden/>Folgenplan</h3>
      {revision>0&&<span className="text-xs text-slate-300">{rows.length} Folgen · Fassung {revision}</span>}
    </div>
    {incoming && <div className="space-y-2 break-words rounded-lg bg-black/20 p-3">
      <h4 className="font-semibold">Vorlage „{incoming.title}“</h4>
      <p className="text-xs">Prüfe die Texte für „{series.title}“. Du übernimmst nur den Plan. Die Serie behält ihren Namen und es startet kein Film.</p>
      <div className="max-h-64 space-y-3 overflow-y-auto" aria-label="Inhalt der Vorlage">
        {incoming.arcs.map(arc=><div key={arc.title} className="space-y-1">
          <strong>{arc.title}</strong>
          {arc.beats.map((beat,i)=><div key={i} className="text-xs">
            <p className="text-sky-200">{numberLabel(beat)} · {ARC_PHASES[i]}</p>
            <p className="whitespace-pre-wrap">{beat.text}</p>
          </div>)}
        </div>)}
      </div>
      {!empty&&<p role="alert">Diese Serie ist inzwischen belegt. Bitte lade sie neu.</p>}
      <button type="button" className={primary+' w-full'} disabled={blocked||!empty}
        onClick={()=>{if(empty)store(incoming.arcs);}}>Als neuen Folgenplan speichern</button>
      <button type="button" className={secondary+' w-full'} disabled={blocked}
        onClick={()=>{setIncoming(undefined);setError('');}}>Vorlage schließen</button>
    </div>}
    {!edit && !incoming && <>
      {!arcs.length&&<p className="text-xs leading-relaxed">Verteile Auslöser, Wendepunkt und Auflösung auf drei Folgen. Die Regie übernimmt nur den Text der nächsten Folge.</p>}
      {rows.length>0&&<ol className="max-h-72 space-y-1 overflow-y-auto" aria-label="Geplante Folgen">
        {rows.map(row=><li key={numberLabel(row)} className={'rounded-lg p-2 text-xs '+(row===first?'bg-sky-400/15':'bg-black/20')}>
          <div className="flex flex-wrap justify-between gap-1">
            <strong className="text-sky-200">{numberLabel(row)}</strong>
            <span>{row===first&&row.status==='planned'?'Als Nächstes':statusLabel[row.status]}</span>
          </div>
          {row.beats.map(b=><div key={b.arc} className="mt-1 break-words">
            <span>{arcs[b.arc].title} · {ARC_PHASES[b.phase]}</span>
            <p className="line-clamp-2 text-slate-400">{b.text}</p>
          </div>)}
          {row.projectId && row.status==='occupied' && !confirm && <details key={row.projectId}>
            <summary aria-label={'Projekt '+numberLabel(row)} className="min-h-[44px] cursor-pointer py-3 text-sky-200">Gespeichertes Projekt</summary>
            <p className="mb-2 leading-relaxed">Beim Öffnen ersetzt du die aktuelle Eingabe. Gespeicherte Medien bleiben erhalten. Es startet keine Produktion.</p>
            <button type="button" className={secondary+' w-full'} disabled={blocked}
              onClick={()=>{setMessage('');setError('');onProject(row.projectId!);}}>
              {numberLabel(row)} öffnen
            </button>
          </details>}
        </li>)}
      </ol>}
      {first?.status==='planned' && (confirm?<div className="space-y-2 rounded-lg bg-black/20 p-2">
        <p className="text-xs">Die aktuelle Filmidee im Formular wird ersetzt. Gespeicherte Projekte bleiben erhalten. Die Produktion startet erst auf deinen Wunsch.</p>
        <p className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words text-sm">{confirm}</p>
        <button type="button" className={primary+' w-full'} disabled={blocked} onClick={prepare}>Als Filmidee übernehmen</button>
        <button type="button" className={secondary+' w-full'} disabled={blocked} onClick={()=>setConfirm(undefined)}>Zurück zum Plan</button>
      </div>:<button type="button" className={primary+' w-full'} disabled={blocked} onClick={prepare}>Nächste Folge vorbereiten</button>)}
      {first?.status==='started' && first.projectId && <button type="button" disabled={blocked} className={primary+' w-full'}
        onClick={()=>onProject(first.projectId!)}>Begonnene Folge öffnen</button>}
      {first?.status==='ambiguous'&&<p role="alert">Diese Nummer ist mehrfach belegt. Bitte zuerst die zugehörigen Projekte prüfen.</p>}
      {!first && rows.length>0 && <p className="text-xs">Alle geplanten Folgennummern sind belegt. Du kannst einen weiteren Bogen planen.</p>}
      {!confirm&&<div className="space-y-2">
        {arcs.map((arc,i)=><button type="button" key={i} disabled={blocked} onClick={()=>begin(arc,i)}
          className={secondary+' flex w-full items-center justify-between gap-1 text-left'}>
          <span className="min-w-0 break-words">{arc.title} bearbeiten</span><ChevronRight size={16} aria-hidden/>
        </button>)}
        {arcs.length<24?<button type="button" className={secondary+' w-full'} disabled={blocked} onClick={()=>begin({
          title:'',beats:ARC_PHASES.map((_,i)=>({season:latest?.season??1,episode:(latest?.episode??0)+1+i,text:''})),
        })}>Handlungsbogen planen</button>:<p>24 Handlungsbögen gespeichert.</p>}
        {preview&&!arcs.length&&!series.projectIds.length&&<button type="button" className={secondary+' w-full'} disabled={blocked}
          onClick={()=>void send(async signal=>{
            const reply=await apiRequest<DraftReply>('/api/film/drafts',{signal});
            if(!signal.aborted)begin(harborSeries(reply));
          })}>Funkhaus-Beispiel laden</button>}
        {empty&&<>
          <input ref={picker} type="file" hidden accept="application/json,.json" aria-label="ZERO-Folgenplandatei"
            onChange={event=>{const file=event.target.files?.[0];event.target.value='';choose(file);}}/>
          <button type="button" className={secondary+' w-full'} disabled={blocked}
            onClick={()=>picker.current?.click()}>Folgenplan aus Datei laden</button>
        </>}
        {arcs.length>0&&<>
          <button type="button" className={secondary+' w-full'} disabled={blocked}
            onClick={download}>Folgenplan als Datei sichern</button>
          <p className="text-xs text-slate-400">Die Datei enthält die Handlung und die Folgennummern. Projekte und Medien bleiben im Studio.</p>
        </>}
      </div>}
    </>}
    {edit&&<div className="space-y-3" onKeyDown={event=>{
      if(event.key==='Enter'&&(event.target as HTMLElement).tagName==='INPUT')event.preventDefault();
    }}>
      <label className="block text-xs">Name des Handlungsbogens
        <input value={edit.arc.title} maxLength={120} disabled={blocked} className="zero-field mt-1 w-full px-2 text-base"
          onChange={event=>setEdit({...edit,arc:{...edit.arc,title:event.target.value}})}/>
      </label>
      {edit.arc.beats.map((beat,i)=><fieldset key={i} disabled={blocked||fixed(edit.index,i)} className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold text-sky-200">{i+1} · {ARC_PHASES[i]}</legend>
        {fixed(edit.index,i)&&<p className="text-xs">Die Nummer ist belegt. Dieser Teil bleibt erhalten.</p>}
        <div className="grid grid-cols-2 gap-2">{(['season','episode'] as const).map(field=>{
          const name=field==='season'?'Staffel':'Folge';
          return <label className="min-w-0 text-xs" key={field}>{name}
            <input inputMode="numeric" maxLength={16} value={beat[field]||''} aria-label={ARC_PHASES[i]+' · '+name}
              onChange={event=>change(i,field,event.target.value)} className="zero-field mt-1 w-full min-w-0 px-2 text-base"/>
          </label>;
        })}</div>
        <textarea value={beat.text} maxLength={6000} rows={3} className="zero-field w-full p-2 text-base"
          aria-label={ARC_PHASES[i]+' · Handlung'} placeholder={hints[i]} onChange={event=>change(i,'text',event.target.value)}/>
      </fieldset>)}
      <p className="text-xs text-slate-300">Pro Bogen drei aufsteigende Folgen. Mehrere Bögen können in derselben Folge zusammenlaufen. Dialoge sind optional.</p>
      <button type="button" className={primary+' w-full'} disabled={blocked} onClick={save}>Folgenplan speichern</button>
      <button type="button" className={secondary+' w-full'} disabled={blocked} onClick={()=>{setEdit(null);setError('');}}>Bearbeitung verwerfen</button>
    </div>}
    {busy&&<p role="status" className="text-xs">Bitte warten …</p>}
    {message&&<p role="status" className="text-xs text-sky-100">{message}</p>}
    {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
  </section>;
}
