import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Archive,BookOpen,ChevronLeft,Download,FolderOpen,Import,Plus,Trash2} from 'lucide-react';
import {filmBooks,type Catalog,type Edition} from '../memory/filmBooks.ts';
import {locations} from '../studio/paperDialogue.ts';
import {lights} from '../studio/paperPerformance.ts';
import {importEditions,newProduction,openEdition,projectStorageIssue,readProjectFile,rememberEdition,verifiedEdition,
  type Opening,type TransferReport} from '../studio/paperProjects.ts';
import type {Collection} from '../studio/paperSeries.ts';

export type ProjectPage='new'|'saved'|'edit';
type Work=(s:AbortSignal,progress:(value:number,label:string)=>void)=>Promise<void>;
type Props={page:ProjectPage;change:(view:ProjectPage)=>void;collection:Collection;current:boolean;
  disabled:boolean;run:(label:string,work:Work)=>Promise<void>;choose:(next:Collection)=>void;
  download:(blob:Blob,name:string)=>void;example?:()=>void;children?:ReactNode};
const text='text-xs leading-5 text-slate-300';
const input='mt-1 block w-full min-w-0 max-w-full rounded-lg border border-white/10 bg-slate-800 px-3 text-base text-white';
const button='inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-xs font-medium text-slate-100 disabled:opacity-40';
const primary='inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#ffc2a6] px-3 py-2 text-sm font-semibold text-[#241627] disabled:opacity-40';
const initial:Opening={title:'',series:'',raw:'',light:'dawn',setting:'quay'};
const stamp=(time:number)=>new Date(time).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'medium'});
const size=(n:number)=>n<1000000?Math.ceil(n/1000)+' kB':(n/1000000).toLocaleString('de-DE',{maximumFractionDigits:2})+' MB';

const unavailable='Speichern in diesem Browser ist gerade nicht möglich. Nutze auf dem iPhone das Home-Symbol oder ein normales Safari-Fenster.';
function reason(error:unknown){
  const issue=projectStorageIssue(error);
  if(issue==='quota')return 'Auf diesem Gerät ist zu wenig Speicher frei. Sichere dein Projekt in „Dateien“.';
  if(issue)return unavailable+' Sichere dein Projekt in „Dateien“.';
  if(error instanceof Error&&error.name==='Error')return error.message;
  return 'Der Gerätespeicher ist gerade nicht verfügbar. Sichere dein Projekt in „Dateien“.';
}

export function FilmProjects({page,change,collection,current,disabled,run,choose,download,example,children}:Props){
  const shelf=useMemo(()=>filmBooks(),[]);
  const [catalog,show]=useState<Catalog>();
  const [transfer,receipt]=useState<TransferReport>();
  const [deleting,confirm]=useState<Edition>();
  const [draft,setDraft]=useState<Opening>(initial);
  const [error,warn]=useState('');
  const alert=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    if(!error)return;
    const frame=requestAnimationFrame(()=>alert.current?.scrollIntoView({block:'nearest'}));
    return ()=>cancelAnimationFrame(frame);
  },[error]);
  const [saved,note]=useState<{book:Collection['book'];message:string}>();
  const [copy,prepare]=useState<Pick<Edition,'stamp'>&{blob:Blob;name:string}>();
  const proposed=useRef<Collection['book']|null>(null);
  const script=useRef<HTMLTextAreaElement>(null);
  const names=useMemo(()=>{
    const roles=new Map<string,string>();
    for(const row of draft.raw.split(/\r\n?|\n/)){
      const i=row.indexOf(':'),name=i>0?row.slice(0,i).trim():'';
      const key=name.normalize('NFC').toLocaleLowerCase('de');
      if(name&&Array.from(name).length<=36&&!roles.has(key))roles.set(key,name);
      if(roles.size===2)break;
    }
    return [...roles.values()];
  },[draft.raw]);
  useEffect(()=>{confirm(undefined);warn('');prepare(undefined);receipt(undefined);},[page,collection.book]);
  useEffect(()=>{
    // A cancelled replacement keeps the pending text available under New.
    if(proposed.current===collection.book){proposed.current=null;setDraft(initial);}
  },[collection.book]);
  function edit(value:Partial<Opening>){setDraft(old=>({...old,...value}));warn('');}
  function line(name:string){
    const value=(draft.raw.trimEnd()?draft.raw.trimEnd()+'\n':'')+name+': ';
    if(value.length>24000){warn('Der Dialog ist zu lang. Beginne einen neuen Abschnitt.');return;}
    edit({raw:value});
    script.current?.focus();
    requestAnimationFrame(()=>{
      const el=script.current;
      if(el){el.setSelectionRange(value.length,value.length);el.scrollTop=el.scrollHeight;}
    });
  }
  function work(label:string,task:Work){
    warn('');
    void run(label,async(signal,progress)=>{
      try{await task(signal,progress);}
      catch(e){if(signal.aborted)throw e;warn(reason(e));}
    });
  }
  function start(){
    try{
      const book=newProduction(draft);
      proposed.current=book;
      choose({book,others:[]});
    }
    catch(e){warn(reason(e));}
  }
  function list(){
    show(undefined);confirm(undefined);prepare(undefined);receipt(undefined);change('saved');
    work('Projektliste öffnen',async signal=>{
      const next=await shelf.list();
      signal.throwIfAborted();show(next);
    });
  }
  function bring(files:File[]){
    if(!files.length)return;
    receipt(undefined);confirm(undefined);prepare(undefined);
    work('Fassungen importieren',async(signal,progress)=>{
      let result:TransferReport|undefined;
      try{
        result=await importEditions(shelf,files,signal,progress);
        signal.throwIfAborted();receipt(result);
      }finally{
        // Even when stopped, earlier atomic imports may have completed.
        try{show(await shelf.list());}
        catch(error){show(undefined);if(!result?.stopped)throw error;}
      }
    });
  }
  function read(entry:Edition){
    work('Fassung prüfen',async(signal,progress)=>{
      const result=await openEdition(shelf,entry,signal,progress);
      signal.throwIfAborted();choose(result);
    });
  }
  function backup(entry:Edition){
    prepare(undefined);confirm(undefined);
    work('Kopie für „Dateien“ prüfen',async(signal,progress)=>{
      const {blob,name}=await verifiedEdition(shelf,entry,signal,progress);
      signal.throwIfAborted();prepare({stamp:entry.stamp,blob,name});
    });
  }
  function remove(entry:Edition){
    work('Fassung entfernen',async signal=>{
      signal.throwIfAborted();
      await shelf.remove(entry);
      confirm(undefined);note(undefined);prepare(undefined);receipt(undefined);
      show(await shelf.list());
    });
  }
  function save(){
    note(undefined);
    work('Projekt auf dem Gerät sichern',async(signal,progress)=>{
      const {entry,created}=await rememberEdition(shelf,collection,signal,progress);
      signal.throwIfAborted();
      note({book:collection.book,message:(created?'Fassung gesichert und geprüft':'Diese Fassung ist bereits gesichert')+' · '+stamp(entry.time)});
    });
  }
  const editing=page==='edit';
  return <section aria-label="Projektverwaltung" className="min-w-0 space-y-3 border-t border-white/10 py-3">
    {editing?<div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="break-words text-base text-white">{collection.book.credits?.title??'Dialogbuch'}</strong>
      <button type="button" className={button} disabled={disabled} onClick={()=>change('new')}>
        <Plus size={16}/>Neues Projekt
      </button>
    </div>:current&&<button type="button" className={button} disabled={disabled} onClick={()=>change('edit')}>
      <ChevronLeft size={16}/>Zurück zur Bearbeitung
    </button>}
    {editing?<div className="grid min-w-0 grid-cols-2 gap-2">
      <button type="button" disabled={disabled} className={button+' text-[#ffc2a6]'} onClick={save}><Archive size={16}/>Fassung sichern</button>
      <button type="button" disabled={disabled} className={button} onClick={list}><FolderOpen size={16}/>Meine Projekte</button>
    </div>:<div className="grid min-w-0 grid-cols-2 gap-2">
      {(['new','saved'] as const).map(view=><button type="button" key={view} aria-pressed={page===view} disabled={disabled}
        onClick={()=>view==='new'?change('new'):list()} className={page===view?primary:button}>
        {view==='new'?<><Plus size={16}/>Neues Projekt</>:<><FolderOpen size={16}/>Meine Projekte</>}
      </button>)}
    </div>}
    {error&&<p role="alert" ref={alert} className="rounded-lg bg-amber-900/20 p-3 text-xs leading-5 text-amber-100">{error}</p>}
    {editing&&saved?.book===collection.book&&<p role="status" className="text-xs leading-5 text-emerald-200">{saved.message}</p>}
    {editing&&<p className={text}>„Fassung sichern“ speichert Text, Regie und alle Aufnahmen dieser {collection.others.length?'Serie':'Folge'} nur in diesem Browser. Frühere Fassungen bleiben erhalten.</p>}
    {page==='new'&&<div className="min-w-0 space-y-3">
      <label className="block text-xs font-medium text-slate-200">Projekttitel
        <input aria-label="Projekttitel" type="text" autoComplete="off" disabled={disabled} className={input+' min-h-11'}
          value={draft.title} maxLength={48} onChange={e=>edit({title:e.target.value})} placeholder="Film- oder Folgentitel"/>
      </label>
      <label className="block text-xs font-medium text-slate-200">Dein Drehbuch
        <textarea aria-label="Dein Drehbuch" disabled={disabled} value={draft.raw} rows={4} maxLength={24000} ref={script}
          className={input+' py-2'} onChange={e=>edit({raw:e.target.value})} placeholder="Rollenname: Gesprochener Satz"/>
      </label>
      {names.length>0&&<div className="flex min-w-0 flex-wrap gap-2">{names.map(name=><button type="button" key={name}
        className={button+' max-w-full text-[#ffc2a6]'} disabled={disabled} onClick={()=>line(name)}>
        <Plus size={14} className="shrink-0"/><span className="truncate">{name}</span>
      </button>)}</div>}
      <p className={text}>Bis zu zwei Rollen und 132 Zeichen pro Satz. Tippe auf einen Namen für die nächste Zeile.</p>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <label className={text+' min-w-0'}>Schauplatz
          <select aria-label="Schauplatz" disabled={disabled} className={input+' min-h-11 truncate'} value={draft.setting}
            onChange={e=>edit({setting:e.target.value as Opening['setting']})}>
            {Object.entries(locations).map(([v,name])=><option key={v} value={v}>{name}</option>)}
          </select>
        </label>
        <label className={text+' min-w-0'}>Licht
          <select aria-label="Licht" disabled={disabled} className={input+' min-h-11 truncate'} value={draft.light}
            onChange={e=>edit({light:e.target.value as Opening['light']})}>
            {Object.entries(lights).map(([v,name])=><option key={v} value={v}>{name}</option>)}
          </select>
        </label>
      </div>
      <label className={'block '+text}>Serie · optional
        <input aria-label="Neue Serie" type="text" autoComplete="off" disabled={disabled} value={draft.series} maxLength={36}
          className={input+' min-h-11'} onChange={e=>edit({series:e.target.value})} placeholder="Leer für einen Einzelfilm"/>
      </label>
      <button type="button" className={primary} onClick={start} disabled={disabled}>
        <BookOpen size={18}/>{draft.series.trim()?'Erste Folge anlegen':'Projekt anlegen'}
      </button>
    </div>}
    {page==='saved'&&<>
      <label className={button+' relative w-full text-center focus-within:ring-2 focus-within:ring-white'}>
        <Import size={16}/>Fassungen importieren
        <input aria-label="Fassungen importieren" type="file" multiple disabled={disabled}
          className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';bring(files);}}/>
      </label>
      <p className={text}>Wähle deine .zero-Kopien aus „Dateien“. Dialogbücher und Serienmappen bis 500 MiB je Datei werden hier zusätzlich gespeichert. Dein offenes Projekt bleibt erhalten.</p>
      {children}
      {transfer&&<div role="status" className={'space-y-1 rounded-lg bg-black/20 p-3 '+text}>
        <p className="text-emerald-200">{transfer.added} neu · {transfer.existing} bereits vorhanden</p>
        {transfer.stopped&&<p className="text-amber-100">
          {transfer.stopped==='quota'?'Speicher voll.':unavailable} {transfer.remaining} noch ausstehend. Behalte die Originale in „Dateien“. Du kannst sie später erneut auswählen.
        </p>}
        {transfer.failed.length>0&&<div className="text-amber-100">
          <p>{transfer.failed.length} nicht bestätigt. Bewahre die Originale auf.</p>
          <ul className="max-h-24 list-inside list-disc overflow-y-auto">{transfer.failed.map((name,i)=>
            <li className="break-words" key={i}><bdi>{name}</bdi></li>)}</ul>
        </div>}
      </div>}
      {catalog?.items.length===0&&<p className={text}>Hier ist noch keine Fassung gespeichert. Öffne eine Datei oder lege ein Projekt an und wähle „Fassung sichern“.</p>}
      {Boolean(catalog?.invalid)&&<p className="text-xs text-amber-100">Ein Eintrag ist unlesbar. Die übrigen Fassungen lassen sich weiter öffnen.</p>}
      <div className="max-h-96 space-y-2 overflow-y-auto">{catalog?.items.map(entry=>
        <article className="min-w-0 space-y-2 rounded-xl border border-white/10 bg-black/20 p-3" key={entry.stamp}>
          {entry.series&&<p className="text-xs text-[#ffc2a6]">{entry.series} · {entry.episodes} {entry.episodes===1?'Folge':'Folgen'}</p>}
          <h3 className="break-words font-semibold text-white">{entry.title}</h3>
          <p className={text}>{locations[entry.setting]} · {lights[entry.light]}<br/>
            {entry.lines} {entry.lines===1?'Zeile':'Zeilen'} · {entry.voices} mit Stimme · {size(entry.size)}<br/>
            {stamp(entry.time)} · {entry.id.slice(0,6).toUpperCase()}</p>
          {deleting?.stamp===entry.stamp?<div className="space-y-2">
            <p className="text-xs text-amber-100">Nur diese Fassung aus diesem Browser löschen? Kopien in „Dateien“ bleiben erhalten.</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={button} disabled={disabled} onClick={()=>confirm(undefined)}>Behalten</button>
              <button type="button" className={button+' text-red-200'} disabled={disabled} onClick={()=>remove(entry)}>Fassung löschen</button>
            </div>
          </div>:<div className="flex flex-wrap gap-2">
            <button type="button" className={button+' grow'} disabled={disabled} onClick={()=>read(entry)}>Fassung öffnen</button>
            <button type="button" className={button+' min-w-11'} aria-label={'Entfernen · '+entry.title} disabled={disabled} onClick={()=>{prepare(undefined);confirm(entry);}}>
              <Trash2 size={16}/>
            </button>
            {copy?.stamp===entry.stamp?<button type="button" className={primary} disabled={disabled}
              onClick={()=>download(copy.blob,copy.name)}><Download size={15}/>Kopie laden · {size(copy.blob.size)}</button>:
              <button type="button" className={button+' w-full'} disabled={disabled} onClick={()=>backup(entry)}>
                <Download size={15}/>Kopie für „Dateien“
              </button>}
          </div>}
        </article>)}</div>
      <p className={text}>Nur in diesem Browser. Andere Personen mit Zugriff auf dasselbe Profil können die Projekte öffnen. Sichere wichtige Fassungen zusätzlich in „Dateien“.</p>
    </>}
    {!editing&&<>
      <label className={button+' relative w-full text-center focus-within:ring-2 focus-within:ring-white'}>
        <FolderOpen size={16}/>Aus „Dateien“ öffnen
        <input aria-label="Projektdatei öffnen" type="file" disabled={disabled} className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)work('Projektdatei prüfen',async(s,p)=>choose(await readProjectFile(file,s,p)));}}/>
      </label>
      {example&&!current&&<button type="button" className="min-h-11 w-full text-xs font-medium text-[#ffc2a6]" disabled={disabled} onClick={example}>Beispiele ansehen</button>}
      {page==='new'&&children}
    </>}
  </section>;
}
