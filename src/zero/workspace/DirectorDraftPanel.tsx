import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Cloud, FileText, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest, ApiRequestError } from '../../../lib/api.ts';
import { triggerBrowserDownload } from '../../../lib/videoExport.ts';
import {
  isDirectorDraftBook, isDirectorDraftInput, isExampleContinuation, MAX_DIRECTOR_DRAFTS, sameDirectorDraft,
  directorDraftFile, readDirectorDraftFile,
  type DirectorDraftInput, type DraftReply, type DraftOperation, type DirectorDraft,
} from '../memory/directorDrafts.ts';

const endpoint = '/api/film/drafts';
const actionStyle = 'min-h-[44px] rounded-xl px-3 text-sm font-medium disabled:opacity-45';
const locationNames = {neon:'Neon · Testbereich',studio:'Studio-Datenbank',test:'Privates Teststudio'};
const dateFormat = new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});

function confirmedReply(value:DraftReply):boolean {
  return !!value && typeof value.location === 'string' && Object.hasOwn(locationNames,value.location) &&
    isDirectorDraftBook(value.book) && (value.neonExample === undefined || isDirectorDraftInput(value.neonExample)) &&
    (value.exampleVideoBytes === undefined || (Number.isSafeInteger(value.exampleVideoBytes) &&
      value.exampleVideoBytes > 0 && value.exampleVideoBytes < 20_000_000 && !!value.neonExample)) &&
    (value.continuation===undefined || (value.location==='test' && !!value.exampleVideoBytes && isExampleContinuation(value.continuation)));
}

function ExampleVideo({size,second}:{size:number;second:boolean}) {
  const [watch,setWatch] = useState(false);
  const src = second ? '/studio/der-zweite-ruf.mp4' : '/studio/example-spoken.mp4';
  const mb = (size / 1_000_000).toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
  return <div className="space-y-2 border-t border-sky-300/10 pt-2">
    <p className="text-xs leading-relaxed text-slate-300">Fertiges 3D-Storyboard mit synthetischen Stimmen und Untertiteln.</p>
    <button type="button" aria-expanded={watch} className={actionStyle+' w-full bg-slate-700 text-white'}
      onClick={()=>setWatch(!watch)}>{watch?'Film schließen':'Film ansehen · '+mb+' MB'}</button>
    {watch && <>
      <video src={src} controls playsInline preload="metadata"
        aria-label={second ? 'Der zweite Ruf' : 'Gesprochener Beispielfilm'} className="mx-auto max-h-[50svh] w-full rounded-xl bg-black"/>
      <a href={src} download={second ? 'ZERO-Der-zweite-Ruf.mp4' : 'ZERO-Im-alten-Funkhaus.mp4'}
        className="flex min-h-[44px] items-center justify-center text-sm font-medium text-sky-200">MP4 laden · {mb} MB</a>
    </>}
  </div>;
}

// No polling or implicit writes. The user must see the actual storage location
// before saving. An unfinished request never replaces form text.
export function DirectorDraftPanel({current,disabled,invalidDuration,onOpen}:{
  current:DirectorDraftInput;
  disabled:boolean;
  invalidDuration:boolean;
  onOpen:(draft:DirectorDraftInput)=>boolean;
}) {
  const [expanded,setExpanded] = useState(false);
  const [reply,setReply] = useState<DraftReply|null>(null);
  const [part,setPart] = useState<1|2>(1);
  const sequel = part===2 ? reply?.continuation : undefined;
  const example = sequel?.draft ?? reply?.neonExample;
  const videoBytes = sequel?.videoBytes ?? reply?.exampleVideoBytes;
  const [busy,setBusy] = useState<'read'|'save'|'remove'|'file'|null>(null);
  const [problem,setProblem] = useState('');
  const [message,setMessage] = useState('');
  const [confirm,setConfirm] = useState<{entry:DirectorDraft;action:'open'|'remove'}|{action:'example'}|{action:'file';draft:DirectorDraftInput}|null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [fileMessage,setFileMessage] = useState('');
  const pending = useRef<AbortController|null>(null);
  const valid = isDirectorDraftInput(current) && !invalidDuration;
  const stored = valid && reply?.book.entries.some(entry=>sameDirectorDraft(entry.draft,current));
  const blocked = Boolean(busy) || disabled;
  const full = Boolean(reply && reply.book.entries.length >= MAX_DIRECTOR_DRAFTS);

  useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);

  async function request(operation?:DraftOperation) {
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(operation?.action ?? 'read');
    setConfirm(null);
    setFileMessage('');
    setProblem('');
    setMessage('');
    const timeout = setTimeout(()=>controller.abort(), 20000);
    try {
      const response = await apiRequest<DraftReply>(endpoint,{
        method:operation ? 'PUT' : 'GET', cache:'no-store', signal:controller.signal,
        headers:operation && reply ? {'X-Zero-Drafts':reply.location} : undefined,
        body:operation ? JSON.stringify(operation) : undefined,
      });
      if (pending.current !== controller) return;
      if (controller.signal.aborted || !confirmedReply(response) ||
          (operation && response.location !== reply?.location) ||
          (operation?.action === 'save' && !response.book.entries.some(e=>sameDirectorDraft(e.draft,operation.draft))) ||
          (operation?.action === 'remove' && response.book.entries.some(e=>e.id===operation.id))) throw Error('unconfirmed');
      setReply(response);
      if (!response.continuation) setPart(1);
      if (operation?.action==='save') setMessage('Entwurf gespeichert.');
      if (operation?.action==='remove') setMessage('Entwurf entfernt. Deine Projekte bleiben erhalten.');
    } catch (error) {
      if (pending.current !== controller) return;
      setReply(null);
      setProblem(error instanceof ApiRequestError && error.status===409
        ? 'Die Liste hat sich in einem anderen Tab geändert. Aktualisiere sie vor dem nächsten Speichern.'
        : error instanceof ApiRequestError && error.status===401 ? 'Melde dich erneut im Studio an.'
        : 'Der Speicher ist gerade nicht bestätigt. Deine Eingabe bleibt hier. Aktualisiere die Liste.');
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) { pending.current=null; setBusy(null); }
    }
  }

  function downloadFile() {
    if (disabled || !valid) return;
    try {
      triggerBrowserDownload(directorDraftFile(current),'ZERO-Entwurf-'+new Date().toISOString().slice(0,10)+'.json');
      setFileMessage('Download angefordert. Prüfe die Datei in deinen Downloads.');
    } catch { setFileMessage('Die Datei konnte nicht erstellt werden. Deine Eingabe bleibt erhalten.'); }
  }

  async function pickFile(file?:File) {
    if (!file || pending.current || disabled || confirm) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy('file');
    setFileMessage('');
    setMessage('');
    try {
      const draft = await readDirectorDraftFile(file);
      if (pending.current === controller) setConfirm({action:'file',draft});
    } catch {
      if (pending.current === controller) setFileMessage('Bitte wähle eine gültige ZERO-Entwurfsdatei. Deine Eingabe bleibt erhalten.');
    } finally {
      if (pending.current === controller) { pending.current=null; setBusy(null); }
    }
  }

  function toggle() {
    if (blocked) return;
    setExpanded(!expanded);
    setConfirm(null);
    if (!expanded) { setReply(null); setPart(1); void request(); }
  }

  function open(draft:DirectorDraftInput) {
    if (blocked) return;
    if (onOpen(draft)) {
      setConfirm(null);
      setExpanded(false);
      setProblem('');
      setMessage('');
    }
  }

  return <section className="min-w-0 rounded-xl border border-sky-300/20 bg-sky-400/[0.045]" aria-label="Filmentwürfe">
    <button type="button" className="flex min-h-[48px] w-full items-center gap-2 px-3 text-left text-sm font-medium text-sky-100 disabled:opacity-60"
      onClick={toggle} disabled={blocked} aria-expanded={expanded}>
      <FileText size={17} aria-hidden="true"/> Meine Filmentwürfe
      <ChevronDown size={16} aria-hidden="true" className={'ml-auto '+(expanded?'rotate-180':'')}/>
    </button>
    {expanded && <div className="space-y-2 border-t border-sky-300/10 px-3 pb-3">
      <div className="flex items-center justify-between gap-2">
        {reply ? <span className="flex min-w-0 items-center gap-1.5 text-xs text-sky-200">
          <Cloud size={15} aria-hidden="true"/>{locationNames[reply.location]} · {reply.book.entries.length}/{MAX_DIRECTOR_DRAFTS}
        </span> : <span className="text-sm text-slate-300">{busy ? 'Speicher wird geprüft …' : 'Speicher prüfen'}</span>}
        <button type="button" disabled={blocked} className="flex min-h-[44px] items-center gap-1 text-xs text-sky-200 disabled:opacity-45"
          onClick={()=>void request()}><RefreshCw size={13} aria-hidden="true"/>Aktualisieren</button>
      </div>
      {problem && <p role="alert" className="text-sm text-amber-100">{problem}</p>}
      <details className="rounded-lg border border-sky-300/15 px-2"
        onToggle={event=>{if(!event.currentTarget.open && confirm?.action==='file')setConfirm(null);}}>
        <summary className="min-h-[44px] cursor-pointer py-3 text-xs font-medium text-sky-100">Entwurf als Datei</summary>
        <p className="pb-2 text-xs leading-relaxed text-slate-300">Sichere deine aktuelle Eingabe als unverschlüsselte JSON-Datei. Medien und KI-Freigaben bleiben außerhalb der Datei.</p>
        {confirm?.action==='file' ? <div className="pb-2">
          <p className="text-sm text-slate-100 [overflow-wrap:anywhere]">{confirm.draft.idea.slice(0,120)}{confirm.draft.idea.length>120?'…':''} · {confirm.draft.durationSec} s</p>
          <p className="py-2 text-xs text-amber-100">Aktuelle Eingabe ersetzen? Die Liste bleibt unverändert. Externe Freigaben werden zurückgesetzt.</p>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={actionStyle+' bg-slate-700 text-white'} disabled={blocked}
              onClick={()=>open(confirm.draft)}>Eingabe ersetzen</button>
            <button type="button" className={actionStyle+' text-slate-200'} onClick={()=>setConfirm(null)}>Abbrechen</button>
          </div>
        </div> : <div className="flex flex-wrap gap-1 pb-1">
          <button type="button" className={actionStyle+' bg-slate-700 text-white'} disabled={!valid || disabled || !!confirm}
            onClick={downloadFile}>Datei sichern</button>
          <button type="button" className={actionStyle+' text-sky-200'} disabled={blocked || !!confirm}
            onClick={()=>picker.current?.click()}>{busy==='file'?'Liest …':'Datei öffnen'}</button>
          <input ref={picker} hidden type="file" accept=".json,application/json" aria-label="ZERO-Entwurfsdatei"
            onChange={event=>{
              const file=event.target.files?.[0];
              event.target.value='';
              void pickFile(file);
            }}/>
        </div>}
        {fileMessage && <p className="pb-2 text-xs text-sky-100" role="status">{fileMessage}</p>}
      </details>
      {reply && <>
        <p className="text-xs leading-relaxed text-slate-300">
          {reply.location==='test' && 'Eigene Entwürfe bleiben im privaten Teststudio. Sie werden noch nicht mit Neon synchronisiert. '}
          Gespeichert werden Idee, Genre, Dauer, Figur, Serie und die lokale Stimmauswahl. Keine Freigaben für externe KI.
        </p>
        <button type="button" className={actionStyle+' w-full bg-sky-300 text-slate-950'}
          disabled={blocked || !valid || stored || full || !!confirm}
          onClick={()=>void request({action:'save',revision:reply.book.revision,draft:current})}>
          {busy==='save'?'Speichert …':stored?'Aktueller Entwurf gesichert':'Entwurf speichern'}
        </button>
        {!valid && <p className="text-xs text-amber-100">Prüfe die Idee, das Genre und die Dauer. Erlaubt sind bis zu 30.000 Zeichen für die Idee und 240 für das Genre.</p>}
        {full && !stored && <p className="text-xs text-amber-100">Alle Plätze sind belegt. Entferne zuerst einen alten Entwurf.</p>}
        {message && <p role="status" className="text-xs text-sky-100">{message}{!stored && message==='Entwurf gespeichert.' ? ' Deine Eingabe hat sich seitdem geändert.' : ''}</p>}
        {reply.book.entries.length===0 ? <p className="py-2 text-sm text-slate-400">Hier sind noch keine Entwürfe gespeichert.</p> :
          <ul className="max-h-[50svh] divide-y divide-white/10 overflow-y-auto" aria-label="Gespeicherte Filmentwürfe">
            {reply.book.entries.map(entry=>{
              const title=entry.draft.idea.trim().split('\n')[0].slice(0,90);
              return <li className="min-w-0 py-2" key={entry.id}>
                <p className="line-clamp-2 text-sm text-slate-100 [overflow-wrap:anywhere]">{title}</p>
                <p className="truncate pt-1 text-xs text-slate-400">{dateFormat.format(new Date(entry.savedAt))} · {entry.draft.durationSec} s{entry.draft.genre && ' · '+entry.draft.genre}</p>
                {confirm && 'entry' in confirm && confirm.entry.id===entry.id ? <div className="space-y-1 pt-2">
                  <p className="text-xs text-amber-100">{confirm.action==='remove'
                    ? 'Diesen Entwurf dauerhaft entfernen? Die fertigen Projekte bleiben erhalten.'
                    : 'Aktuelle Eingabe durch den Entwurf ersetzen? Externe Freigaben werden zurückgesetzt.'}</p>
                  <div className="flex flex-wrap gap-1">
                    <button type="button" disabled={blocked} className={actionStyle+' bg-slate-700 text-white'}
                      onClick={()=>confirm.action==='open' ? open(entry.draft) :
                        void request({action:'remove',revision:reply.book.revision,id:entry.id})}>
                      {confirm.action==='remove'?'Entfernen bestätigen':'Eingabe ersetzen'}
                    </button>
                    <button type="button" className={actionStyle+' text-slate-200'} onClick={()=>setConfirm(null)}>Abbrechen</button>
                  </div>
                </div> : <div className="flex items-center justify-between">
                  <button type="button" disabled={blocked} className="min-h-[44px] text-sm font-medium text-sky-200 disabled:opacity-45"
                    onClick={()=>{setMessage('');setConfirm({entry,action:'open'});}}>Entwurf öffnen</button>
                  <button type="button" disabled={blocked} className="grid min-h-[44px] min-w-[44px] place-items-center text-slate-300"
                    aria-label={'Entwurf entfernen · '+title} onClick={()=>{setMessage('');setConfirm({entry,action:'remove'});}}>
                    <Trash2 size={16} aria-hidden="true"/>
                  </button>
                </div>}
              </li>;
            })}
          </ul>}
        {example && <div className="border-t border-sky-300/10 pt-2">
          {reply.continuation && <>
            <p className="pb-2 text-sm font-medium text-white">Das Licht am Kai</p>
            <div role="group" aria-label="Beispielfolge" className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-950/60 p-1">
              {([1,2] as const).map(n=><button type="button" key={n} disabled={blocked||!!confirm}
                aria-pressed={part===n} onClick={()=>setPart(n)}
                className={actionStyle+(part===n?' bg-sky-200 text-slate-950':' text-slate-200')}>Folge {n}</button>)}
            </div>
            <p className="pb-1 font-medium text-white">{sequel?'Der zweite Ruf':'Im alten Funkhaus'}</p>
          </>}
          <p className="text-xs font-medium text-sky-200">{sequel?'Fortsetzung · Lokale Vorlage':'Beispiel · Kopie aus Neon'} · {example.durationSec} s</p>
          <p className="pt-1 text-sm leading-snug text-slate-200 [overflow-wrap:anywhere]">{example.idea.split('\n')[0].slice(0,120)}</p>
          {sequel && <p className="mt-2 text-xs leading-relaxed text-slate-300">Für eine eigene Fortsetzung kannst du unter „Serien &amp; Kontinuität“ einen fertigen Film als Pilotfilm wählen.</p>}
          {confirm?.action==='example' ? <>
            <p className="mt-2 text-xs text-amber-100">Eingabe durch das Beispiel ersetzen? Externe Freigaben werden zurückgesetzt. {sequel && current.seriesId ? 'Du kannst die aktive Serie behalten.' : 'Die Serienauswahl wird geleert.'}</p>
            <div className="flex flex-wrap gap-1">
              <button type="button" className={actionStyle+' bg-slate-700 text-white'} disabled={blocked}
                onClick={()=>open(example)}>{sequel && current.seriesId ? 'Ersetzen und Serie abwählen' : 'Eingabe ersetzen'}</button>
              {sequel && current.seriesId && <button type="button" className={actionStyle+' bg-sky-900 text-white'} disabled={blocked}
                onClick={()=>open({...example,seriesId:current.seriesId})}>Ersetzen und aktive Serie behalten</button>}
              <button type="button" className={actionStyle+' text-slate-200'} onClick={()=>setConfirm(null)}>Abbrechen</button>
            </div>
          </> : <button type="button" disabled={blocked} className="min-h-[44px] text-sm font-medium text-sky-200 disabled:opacity-45"
            onClick={()=>{setMessage('');setConfirm({action:'example'});}}>Beispiel öffnen</button>}
          {videoBytes && !disabled && !confirm && <ExampleVideo key={part} size={videoBytes} second={!!sequel}/>}
        </div>}
      </>}
    </div>}
  </section>;
}
