import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {MessagesSquare,ChevronDown,Mic,Check} from 'lucide-react';
import {triggerBrowserDownload} from '../../../lib/videoExport.ts';
import {fps} from '../studio/celAnimation.ts';
import type {CutClip} from '../studio/celCut.ts';
import {dialogueSrt} from '../studio/celLines.ts';
import {coats,hairColours,lights} from '../studio/paperPerformance.ts';
import {attachDialogueTrack,breaks,directScript,drafts,rehearsalVoice,lengths,locations,exampleText,framings,
  lineRecordingLimit,lineRecordings,lineText,moods,portraits,scriptFromText,type Actor,type Line,type Script,type Track} from '../studio/paperDialogue.ts';
import {dialogueRecording,hasDialogueExample,loadDialogue,openDialogueExample,saveDialogue} from '../studio/paperDialogueProject.ts';
import {renderDialogue,trimDialogueCache,type DialogueCache} from '../studio/paperDialogueMovie.ts';
import {hasRehearsalVoice,rehearse} from '../studio/paperDialogueVoice.ts';
import {readExample,type ExampleFile} from './localFilm/files.ts';
import {useDialogueShoot} from './useDialogueShoot.tsx';
import {memoLines,pauses,planMemo,type MemoPart,type Selection,type Separation} from '../studio/paperDialogueMemo.ts';
import {rate} from '../studio/celCutAudio.ts';
import {VoicePreview} from './VoicePreview.tsx';
import {DialogueMonitor} from './DialogueMonitor.tsx';
import {FilmProjects,type ProjectPage} from './FilmProjects.tsx';
import {DialogueSeries} from './DialogueSeries.tsx';
import {loadSeries,orderedEpisodes,saveSeries,type Collection} from '../studio/paperSeries.ts';

declare const __ZERO_DIALOGUE_EPISODE__:ExampleFile|null;
const episode=typeof __ZERO_DIALOGUE_EPISODE__==='undefined'?null:__ZERO_DIALOGUE_EPISODE__;
declare const __ZERO_DIALOGUE_SEQUEL__:ExampleFile|null;
const sequel=typeof __ZERO_DIALOGUE_SEQUEL__==='undefined'?null:__ZERO_DIALOGUE_SEQUEL__;
type Film=Awaited<ReturnType<typeof renderDialogue>>;
type Props={disabled:boolean;deviceResume?:boolean;prepareSpeech?:(progress:(label:string)=>void)=>Promise<void>;onBusy:(busy:boolean)=>void;onCut:(clips?:CutClip[])=>void;showResult:(movie:Film['result'])=>ReactNode};
const text='text-xs leading-5 text-slate-300';
const button='min-h-11 rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-xs font-medium text-slate-100 disabled:opacity-40';
const primary='min-h-12 w-full rounded-lg bg-[#ffc2a6] px-3 py-2 text-sm font-semibold text-[#241627] disabled:opacity-40';
const select='mt-1 block min-h-11 w-full min-w-0 max-w-full truncate rounded-lg bg-slate-800 px-2 text-base text-white disabled:opacity-50';
const amount=(n:number)=>n.toLocaleString('de-DE',{maximumFractionDigits:2});
const message=(e:unknown)=>e instanceof Error?e.message:'Der Dialog konnte nicht vorbereitet werden.';
const seconds=(frames:number)=>amount(frames/fps)+' s';
const pad=(n:number)=>String(n+1).padStart(2,'0');
function FileButton({label,disabled,audio,choose}:{label:string;disabled:boolean;audio?:boolean;choose:(file:File)=>void}){
  return <label className={button+' relative flex items-center justify-center gap-1 text-center focus-within:ring-2 focus-within:ring-white '+(disabled?'opacity-40':'')}>
    {audio&&<Mic size={15} aria-hidden="true"/>}{label}
    <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" disabled={disabled}
      accept={audio?'audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,.m4a,.wav':undefined}
      onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)choose(file);}}/>
  </label>;
}
function Select<T extends string>({label,options,value,choose,disabled}:{label:string;options:Record<T,string>;value:T;choose:(v:T)=>void;disabled:boolean}){
  return <label className={'block min-w-0 '+text}>{label}
    <select aria-label={label} className={select} disabled={disabled} value={value} onChange={e=>choose(e.target.value as T)}>
      {(Object.keys(options) as T[]).map(k=><option key={k} value={k}>{options[k]}</option>)}
    </select>
  </label>;
}

function DialogueRecordings({book,index,disabled,add,activate,remove}:{
  book:Script;index:number;disabled:boolean;add:(file:File)=>void;activate:(track?:Track)=>void;remove:(track:Track)=>void;
}){
  const [audition,choose]=useState<string>();
  const line=book.lines[index];
  const takes=lineRecordings(line);
  const selected=takes.find(take=>take.digest===audition)??takes[0];
  const active=selected!==undefined&&selected===line.track;
  const check=useMemo(()=>{
    if(!selected||active)return;
    try{
      const lines=book.lines.slice();
      lines[index]=attachDialogueTrack(lines[index],selected,true);
      const plan=directScript({...book,lines});
      return {duration:'Einstellung '+seconds(plan.shots[index].frames)+' · Dialog '+seconds(plan.frames)};
    }catch(error){return {error:message(error)};}
  },[book,index,selected,active]);
  return <section aria-label="Sprachaufnahmen vergleichen" className="space-y-2 border-t border-white/10 pt-3">
    {selected&&<>
      <label className={'block '+text}>Aufnahme anhören
        <select className={select} disabled={disabled} value={selected.digest} onChange={event=>choose(event.target.value)}>
          {takes.map((take,position)=><option key={take.digest} value={take.digest}>
            {take===line.track?'Im Schnitt':'Alternative '+(position+Number(!line.track))}
            {take.draft?' · Sprechprobe':' · Eigene Stimme'} · {amount(take.samples/rate)} s
          </option>)}
        </select>
      </label>
      {!disabled&&<VoicePreview key={selected.digest} file={selected.file} label={active?'Aufnahme im Schnitt':'Alternative Sprachaufnahme'}/>}
      {check&&<p role="status" className={text+(check.error?' text-amber-100':'')}>{check.error??check.duration}</p>}
      {active?<button type="button" className={button+' w-full'} disabled={disabled} onClick={()=>activate()}>
        Zeile stumm schalten
      </button>:<div className="grid grid-cols-2 gap-2">
        <button type="button" className={button+' text-[#ffc2a6]'} disabled={disabled||Boolean(check?.error)} onClick={()=>activate(selected)}>Im Schnitt verwenden</button>
        <button type="button" className={button} disabled={disabled} onClick={()=>remove(selected)}>Alternative entfernen</button>
      </div>}
    </>}
    <FileButton label={takes.length?'Weitere Aufnahme hinzufügen':'Stimme für diese Zeile wählen'} disabled={disabled||takes.length>=lineRecordingLimit} audio choose={add}/>
    <p className={text}>{takes.length>=lineRecordingLimit
      ? 'Drei Aufnahmen gespeichert. Für einen weiteren Versuch kannst du eine Alternative entfernen.'
      : 'WAV oder M4A unter 8 MB. Nur die aktive Aufnahme steuert Stimme und Mundbewegungen im Schnitt.'}</p>
  </section>;
}

function MemoInput({book,disabled,read}:{book:Script;disabled:boolean;read:(f:File,s:Selection,p:Separation)=>void}){
  const [selection,choose]=useState<Selection>('both');
  const [gap,separate]=useState<Separation>(700);
  if(book.lines.length<2)return null;
  const order=memoLines(book,selection);
  return <details className="space-y-2 rounded-xl border border-white/10 px-3 text-xs leading-5 text-slate-300">
    <summary className="cursor-pointer py-3 font-semibold text-slate-100">Mehrere Sätze aus einer Sprachmemo</summary>
    <p>Sprich die Zeilen der Reihe nach mit je einer Sekunde Stille dazwischen. Wähle eine M4A- oder WAV-Datei bis 120 Sekunden. ZERO erkennt Sprechpausen und ordnet die Abschnitte in dieser Reihenfolge zu. Hör dir die Zuordnung vor dem Übernehmen an.</p>
    <Select label="Zeilen der Sprachmemo" value={selection} choose={choose} disabled={disabled}
      options={{both:'Alle Zeilen',first:'Nur '+book.cast[0].name,second:'Nur '+book.cast[1].name}}/>
    <label className="block">Mindestpause
      <select aria-label="Mindestpause" className={select} disabled={disabled} value={gap} onChange={e=>separate(+e.target.value as Separation)}>
        {Object.entries(pauses).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
    </label>
    {order.length>=2?<div className="space-y-2 pb-3">
      <details>
        <summary className="cursor-pointer py-3 font-semibold">{order.length} Zeilen zum Einsprechen</summary>
        <ol className="space-y-2 pb-2 text-base">{order.map(i=><li key={i}>
          <strong className="text-[#ffc2a6]">{i+1} · {book.cast[book.lines[i].actor].name}</strong> {book.lines[i].text}
        </li>)}</ol>
      </details>
      <FileButton label="Sprachmemo aufteilen" audio disabled={disabled} choose={file=>read(file,selection,gap)}/>
    </div>:<p className="pb-3">Für eine einzelne Zeile nutze die Aufnahme unter „Regie je Zeile“.</p>}
  </details>;
}
function MemoReview({book,parts}:{book:Script;parts:MemoPart[]}){
  const [i,choose]=useState(0);
  const piece=parts[i],line=book.lines[piece.index];
  return <div className="space-y-2">
    <label className={'block '+text}>Zuordnung anhören
      <select aria-label="Zuordnung anhören" className={select} value={i} onChange={e=>choose(+e.target.value)}>
        {parts.map(({index},n)=><option key={index} value={n}>{index+1} · {book.cast[book.lines[index].actor].name}</option>)}
      </select>
    </label>
    <p className={text}>{amount(piece.start/rate)} bis {amount(piece.end/rate)} Sekunden · {line.text}</p>
    <VoicePreview key={i} file={line.track!.file}/>
    <p className={text}>Die Abschnitte bleiben als WAV im Dialogbuch. Bewahre die Originalaufnahme in „Dateien“ auf.</p>
  </div>;
}

function EpisodeTitle({book,disabled,change}:{book:Script;disabled:boolean;change:(next:Script)=>boolean}){
  const [title,name]=useState(book.credits?.title??'');
  const [series,group]=useState(book.credits?.series??'');
  const [episode,number]=useState(String(book.credits?.episode??1));
  const [season,chooseSeason]=useState(String(book.credits?.season??1));
  const field='mt-1 block min-h-11 w-full rounded-lg bg-slate-800 px-3 text-base text-white';
  return <details className="rounded-xl border border-white/10 px-3">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold text-white">{book.credits?book.credits.title:'Titel und Serie'}</summary>
    <div className="space-y-2 pb-3">
      <label className={'block '+text}>Filmtitel
        <input type="text" disabled={disabled} className={field} maxLength={48} value={title} onChange={e=>name(e.target.value)}/>
      </label>
      <label className={'block '+text}>Serie (optional)
        <input type="text" disabled={disabled} className={field} maxLength={36} value={series} onChange={e=>group(e.target.value)}/>
      </label>
      {series.trim()&&<div className="grid min-w-0 grid-cols-2 gap-2">
        <label className={'block '+text}>Staffelnummer
          <input type="number" disabled={disabled} className={field} inputMode="numeric" min={1} max={9999} value={season} onChange={e=>chooseSeason(e.target.value)}/>
        </label>
        <label className={'block '+text}>Folgennummer
        <input type="number" disabled={disabled} className={field} inputMode="numeric" min={1} max={9999} value={episode} onChange={e=>number(e.target.value)}/>
        </label>
      </div>}
      <p className={text}>Der Titel erscheint am Anfang. Die letzte Einstellung blendet nach dem Satz aus.</p>
      <button type="button" className={button+' w-full'} disabled={disabled||!title.trim()} onClick={()=>change({...book,
        credits:{title:title.trim(),series:series.trim(),episode:series.trim()?Number(episode):1,
          ...(series.trim()&&(Number(season)!==1||book.credits?.season)?{season:Number(season)}:{})}})}>Titel übernehmen</button>
      {book.credits&&<button type="button" className={button+' w-full'} disabled={disabled} onClick={()=>change({...book,credits:undefined})}>Titel entfernen</button>}
    </div>
  </details>;
}

export function AnimeDialoguePanel({disabled,onBusy,onCut,showResult,prepareSpeech,deviceResume=false}:Props){
  const [legacy]=useState(()=>!deviceResume||typeof window==='undefined'||['?dialog=40','?dialog=41'].includes(window.location.search));
  const [page,setPage]=useState<ProjectPage>(legacy?'edit':'new');
  const [current,opened]=useState(legacy);
  const [showcase,examples]=useState(legacy);
  const [book,setBook]=useState(()=>scriptFromText(exampleText));
  const [others,setOthers]=useState<Script[]>([]);
  const [collectionFile,setCollectionFile]=useState<Awaited<ReturnType<typeof saveSeries>>>();
  const [raw,setRaw]=useState(exampleText);
  const [index,selectLine]=useState(0);
  const [open,expand]=useState(false);
  const [notice,info]=useState('');
  const [issue,warn]=useState('');
  const [progress,report]=useState<{value:number;label:string}>();
  const [playing,play]=useState(false);
  const [backup,setBackup]=useState<Awaited<ReturnType<typeof saveDialogue>>>();
  const [film,setFilm]=useState<Film>();
  const [pending,setPending]=useState<{book:Script;question:string;parts?:MemoPart[];others?:Script[]}>();
  const [ready,setReady]=useState(0);
  const [pristine,setPristine]=useState(true);
  const cache=useRef<DialogueCache>(new Map());
  const actor=useRef<AbortController|null>(null);
  const panel=useRef<HTMLDetailsElement>(null);
  const review=useRef<HTMLDivElement>(null),problem=useRef<HTMLParagraphElement>(null);
  const exportStatus=useRef<HTMLDivElement>(null),rendered=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!pending)return;
    const frame=requestAnimationFrame(()=>review.current?.scrollIntoView({block:'center'}));
    return ()=>cancelAnimationFrame(frame);
  },[pending]);
  useEffect(()=>{if(issue)problem.current?.scrollIntoView({block:'nearest'});},[issue]);
  useEffect(()=>{if(film)rendered.current?.scrollIntoView({block:'nearest'});},[film]);
  const demoLoaded=useRef(false);
  const plan=useMemo(()=>directScript(book),[book]);
  const line=book.lines[index],shot=plan.shots[index];
  const dirty=raw!==lineText(book);
  const active=Boolean(progress);
  const locked=disabled||active||playing;
  const editing=locked||dirty||Boolean(pending);
  useEffect(()=>{
    const reveal=()=>{
      if((window.location.hash==='#anime-dialog'||!window.location.hash&&['?dialog=40','?dialog=41','?dialog=42','?dialog=43'].includes(window.location.search))&&panel.current){
        panel.current.open=true;
        panel.current.scrollIntoView({block:'start'});
      }
    };
    if(deviceResume&&!window.location.hash&&!window.location.search&&panel.current)panel.current.open=true;
    reveal();
    window.addEventListener('hashchange',reveal);
    return ()=>{window.removeEventListener('hashchange',reveal);actor.current?.abort();actor.current=null;};
  },[]);
  useEffect(()=>{onBusy(playing||active);},[playing,active,onBusy]);
  useEffect(()=>{
    if(!legacy||!open||disabled||demoLoaded.current||!pristine||dirty)return;
    demoLoaded.current=true;
    if(hasDialogueExample)load();
  },[legacy,open,disabled,pristine,dirty]);
  function changePage(next:ProjectPage){
    warn('');info('');setPage(next);
    requestAnimationFrame(()=>panel.current?.scrollIntoView({block:'start'}));
  }
  function update(next:Script,i=index,original=false,rest=others,preserveFilm=false){
    try{
      if(rest.length)orderedEpisodes({book:next,others:rest});
      const checked=trimDialogueCache(next,cache.current);
      if(page!=='edit')changePage('edit');
      opened(true);setOthers(rest);setCollectionFile(undefined);
      setReady(checked.ready);
      setBook(next);setRaw(lineText(next));selectLine(i);setPristine(original);
      setPending(undefined);setBackup(undefined);info('');warn('');
      if(!preserveFilm){setFilm(undefined);onCut(undefined);}
      return true;
    }catch(e){warn(message(e));return false;}
  }
  function editLine(patch:Partial<Line>){
    return replaceLine({...line,...patch});
  }
  function replaceLine(next:Line,preserveFilm=false){
    const lines=book.lines.slice();
    lines[index]=next;
    return update({...book,lines},index,false,others,preserveFilm);
  }
  function changeActor(slot:number,patch:Partial<Actor>){
    const cast:Script['cast']=[...book.cast];cast[slot]={...cast[slot],...patch};
    update({...book,cast});
  }
  function applyText(){
    if(locked)return;
    try{
      const next=scriptFromText(raw,book);
      const count=(current:Script)=>current.lines.reduce((sum,line)=>sum+lineRecordings(line).length,0);
      const lost=count(book)-count(next);
      warn('');info('');
      if(!pristine&&lost>0){
        setPending({book:next,question:'Durch die Textänderung entfallen '+lost+' bisherige Sprachaufnahmen. Unveränderte Zeilen behalten ihre Aufnahme.'});
      }else update(next,0);
    }catch(e){warn(message(e));}
  }
  async function run(label:string,work:(signal:AbortSignal,progress:(value:number,label:string)=>void)=>Promise<void>){
    if(locked||actor.current)return;
    const token=new AbortController();
    actor.current=token;info('');warn('');report({value:0,label});
    try{
      await work(token.signal,(value,label)=>{
        if(actor.current===token&&!token.signal.aborted)report({value,label});
      });
    }catch(e){
      if(actor.current===token){
        if(token.signal.aborted)info(label==='Dialog starten'?'Angehalten. Geprüfte Bildspuren bleiben im offenen Fenster verfügbar.':'Vorgang angehalten. Die bisherige Bearbeitung bleibt offen.');
        else warn(message(e));
      }
    }finally{
      if(actor.current===token){
        actor.current=null;report(undefined);
      }
    }
  }
  function load(file?:File|'episode'){
    void run(file?'Dialogbuch wird geprüft':'Beispielstimmen vorbereiten',async signal=>{
      const source=file==='episode'?await readExample(episode!,signal):file;
      const next=source?await loadDialogue(source,signal):await openDialogueExample(signal);
      signal.throwIfAborted();
      openCollection({book:next,others:[]},!file);
    });
  }
  function openCollection(next:Collection,example=false){
    if(!pristine||dirty||others.length){
      if(page!=='edit')changePage('edit');
      const what=others.length?'Die offene Mappe mit '+(others.length+1)+' Folgen':'Das geöffnete Dialogbuch';
      setPending({...next,question:what+' durch '+(next.book.credits?.title?'„'+next.book.credits.title+'“':'das gewählte Projekt')+' ersetzen? Bei Abbruch bleibt die bisherige Bearbeitung offen.'});
    }else update(next.book,0,example,next.others);
  }
  function loadBoth(){
    if(!episode||!sequel)return;
    const first=episode,second=sequel;
    void run('Beide Folgen werden geprüft',async(signal,progress)=>{
      const previous=await loadDialogue(await readExample(first,signal),signal);
      progress(50,'Zweite Folge prüfen');
      const current=await loadDialogue(await readExample(second,signal),signal);
      signal.throwIfAborted();
      openCollection({book:current,others:[previous]});
    });
  }
  function saveCollection(){
    void run('Serienmappe vorbereiten',async(signal,progress)=>{
      const result=await saveSeries({book,others},signal,progress);
      signal.throwIfAborted();setCollectionFile(result);
    });
  }
  function readCollection(file:File){
    void run('Serienmappe öffnen',async(signal,progress)=>{
      const next=await loadSeries(file,signal,progress);
      signal.throwIfAborted();openCollection(next);
    });
  }
  function switchEpisode(next:Collection){
    const changed=update(next.book,0,false,next.others);
    if(changed)requestAnimationFrame(()=>panel.current?.scrollIntoView({block:'start'}));
    return changed;
  }
  function memo(file:File,selection:Selection,separation:Separation){
    void run('Sprachmemo prüfen',async(signal,progress)=>{
      const result=await planMemo(book,file,selection,separation,signal,progress);
      signal.throwIfAborted();
      const replaced=result.replaced===1?'Die frühere Aufnahme bleibt als Alternative verfügbar.':
        result.replaced?result.replaced+' bisherige Aufnahmen bleiben als Alternativen verfügbar.':'';
      setPending({...result,question:result.parts.length+' Abschnitte den gewählten Zeilen zuordnen? '+replaced});
    });
  }
  function voice(file:File){
    void run('Aufnahme und Mundbewegungen prüfen',async signal=>{
      const track=await dialogueRecording(file,signal);
      signal.throwIfAborted();
      const first=lineRecordings(line).length===0;
      if(replaceLine(attachDialogueTrack(line,track,first),!first)){
        info(first?'Aufnahme im Schnitt aktiv.':'Alternative gespeichert. Du kannst sie anhören und im Schnitt verwenden.');
      }
    });
  }
  function useRecording(track?:Track){
    if(editing)return;
    try{
      if(replaceLine(attachDialogueTrack(line,track,true))){
        info(track?'Aufnahme im Schnitt aktiv.':'Zeile stumm. Die Aufnahme bleibt als Alternative verfügbar.');
      }
    }catch(error){warn(message(error));}
  }
  function removeRecording(track:Track){
    if(editing)return;
    const next={...line};
    const remaining=line.alternatives?.filter(take=>take.digest!==track.digest);
    if(remaining?.length)next.alternatives=remaining;
    else delete next.alternatives;
    if(replaceLine(next,true))info('Alternative aus der offenen Fassung entfernt.');
  }
  function speak(only?:number){
    void run('Deutsche Sprechprobe vorbereiten',async(signal,progress)=>{
      if(prepareSpeech)await prepareSpeech(label=>progress(6,label));
      signal.throwIfAborted();
      const next=await rehearse(book,only,signal,progress);
      signal.throwIfAborted();
      if(update(next))info('Sprechprobe abgeschlossen. Die synthetischen Stimmen sind im Dialogbuch enthalten.');
    });
  }
  function save(){
    void run('Dialogbuch mit Originalaufnahmen sichern',async signal=>{
      const file=await saveDialogue(book,signal);
      signal.throwIfAborted();
      setBackup(file);
    });
  }
  function download(blob:Blob,name:string){
    try{
      const done=triggerBrowserDownload(blob,name);
      info(done==='opened'?'Im neuen Tab geöffnet.':'Download angefordert.');warn('');
    }catch{warn('Bitte den Download erneut versuchen.');}
  }
  const shoot=useDialogueShoot({enabled:deviceResume,open,book,disabled:editing,pristine,run,
    accept:({book:next,cache:restored})=>{
      if(others.length)orderedEpisodes({book:next,others});
      const checked=trimDialogueCache(next,restored);
      const first=checked.keys.findIndex(key=>!restored.has(key));
      cache.current=restored;
      update(next,Math.max(0,first));
      info('Drehstand geöffnet. '+checked.ready+' von '+checked.shots.length+' Einstellungen sind fertig.');
    }});
  function render(){
    requestAnimationFrame(()=>exportStatus.current?.scrollIntoView({block:'nearest'}));
    void run('Dialog starten',async(signal,progress)=>{
      try{
        const checkpoint=await shoot.prepare(signal);
        const next=await renderDialogue(book,signal,progress,cache.current,checkpoint);
        signal.throwIfAborted();
        setFilm(next);
      }finally{
        if(actor.current?.signal===signal)setReady(trimDialogueCache(book,cache.current).ready);
      }
    });
  }
  return <details ref={panel} id="anime-dialog" onToggle={e=>expand(e.currentTarget.open)}
    className="min-w-0 scroll-mt-4 rounded-2xl border border-[#ffc2a6]/30 bg-[#151925] px-4 text-sm text-slate-200 [overflow-wrap:anywhere]">
    <summary className="flex min-h-16 cursor-pointer items-center gap-3 py-3">
      <MessagesSquare size={22} className="shrink-0 text-[#ffc2a6]" aria-hidden="true"/>
      <span className="grow">
        <strong className="block text-white">Anime-Dialog drehen</strong>
        <span className="text-xs text-slate-300">Zwei Rollen · Eigene Texte · Kamera und Ton</span>
      </span>
      <ChevronDown size={18} aria-hidden="true" className={'shrink-0 text-slate-400 '+(open?'rotate-180':'')}/>
    </summary>
    {deviceResume&&<FilmProjects page={page} change={changePage} collection={{book,others}} current={current}
      disabled={editing} run={run} download={download} choose={next=>{examples(false);openCollection(next);}}
      example={hasDialogueExample?()=>{examples(true);load();}:undefined}>
      {progress&&<div role="status" className={text}>{progress.label}<progress value={progress.value} max="100" className="block w-full"/></div>}
      {issue&&<p role="alert" className="text-xs text-amber-100">{issue}</p>}
      {notice&&<p role="status" className={text}>{notice}</p>}
      {progress&&<button type="button" className={button+' w-full'} onClick={()=>actor.current?.abort()}>Dialogvorgang abbrechen</button>}
      {!current&&shoot.notice}
    </FilmProjects>}
    {open&&page==='edit'&&<div className="space-y-4 border-t border-white/10 pb-4 pt-3">
      <div className="flex flex-wrap justify-between gap-1 text-xs tabular-nums">
        <span className="font-semibold text-white">{plan.shots.length} {plan.shots.length===1?'Zeile':'Zeilen'} · {seconds(plan.frames)}</span>
        <span className={plan.recordings===plan.shots.length?'text-emerald-200':'text-[#ffc2a6]'}>{plan.recordings} von {plan.shots.length} mit Stimme</span>
      </div>
      {shoot.notice}
      {shoot.attached&&!film&&!active&&ready>0&&<button type="button" className={primary} disabled={editing} onClick={render}>
        {ready===plan.shots.length?'Film aus Bildspuren erstellen':'Dreh fortsetzen · '+ready+' von '+plan.shots.length+' fertig'}
      </button>}
      {!active&&<DialogueMonitor key={index} book={book} plan={plan} index={index} disabled={disabled||dirty||Boolean(pending)} onPlay={play} onTrack={track=>editLine({track})}/>}
      {pristine&&plan.recordings>0&&!dirty&&<p className={text}>„Die zweite Seite“ · Drei archivierte deutsche Sprachaufnahmen mit Jaro und Ida.</p>}
      {showcase&&episode&&!others.length&&!dirty&&!pending&&book.credits?.title!=='Das dritte Licht'&&<button type="button" className={button+' w-full text-left'} disabled={editing} onClick={()=>load('episode')}>
        <span className="block font-semibold text-[#ffc2a6]">Nachtpost · Das dritte Licht</span>
        <span className="mt-1 block leading-5 text-slate-300">80 s · 22 Einstellungen · Dialogbuch öffnen · 2,33 MB</span>
      </button>}
      {showcase&&episode&&sequel&&!others.length&&!dirty&&!pending&&<button type="button" className={button+' w-full text-left'} disabled={editing} onClick={loadBoth}>
        <span className="block font-semibold text-[#ffc2a6]">Nachtpost · Post für zwei</span>
        <span className="mt-1 block leading-5 text-slate-300">Folge 2 im Küstenzug · Beide Folgen öffnen · 4,74 MB</span>
      </button>}
      <div className="space-y-2">
        <label className="block font-semibold text-white">Dein Dialog
          <textarea aria-label="Dein Dialog" value={raw} disabled={locked} rows={4} maxLength={24000} spellCheck={false}
            className="mt-2 block w-full min-w-0 resize-y rounded-xl border border-white/15 bg-black/20 p-3 text-base font-normal leading-6 text-slate-100"
            onChange={e=>{setRaw(e.target.value);setPending(undefined);warn('');info('');}}/>
        </label>
        <p className={text}>Eine Zeile pro Satz. Schreibe den Namen, einen Doppelpunkt und bis zu 132 Zeichen. Für eigene Stimmen füge pro Zeile eine Aufnahme hinzu.</p>
        {dirty&&!pending&&<div className="grid grid-cols-2 gap-2">
          <button type="button" className={button+' text-[#ffc2a6]'} disabled={locked} onClick={applyText}>Dialog übernehmen</button>
          <button type="button" className={button} disabled={locked} onClick={()=>{setRaw(lineText(book));warn('');}}>Zurücksetzen</button>
        </div>}
      </div>
      {pending&&<div ref={review} className="space-y-2 rounded-lg bg-amber-900/20 p-3">
        <p className="text-xs leading-5 text-amber-100">{pending.question}</p>
        {pending.parts&&<MemoReview book={pending.book} parts={pending.parts}/>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={button} disabled={locked} onClick={()=>setPending(undefined)}>Abbrechen</button>
          <button type="button" className={button} disabled={locked} onClick={()=>update(pending.book,pending.parts?.[0]?.index??0,false,pending.others??others)}>Übernehmen</button>
        </div>
      </div>}
      {issue&&<p ref={problem} role="alert" className="rounded-lg bg-amber-900/20 p-3 text-xs leading-5 text-amber-100">{issue}</p>}
      {notice&&<p role="status" className={text}>{notice}</p>}
      <DialogueSeries key={book.credits?.series??''} collection={{book,others}} disabled={editing} switchTo={switchEpisode} files={<>
        {book.credits?.series&&(collectionFile?<button type="button" className={button} disabled={editing}
          onClick={()=>download(collectionFile.blob,collectionFile.name)}>Mappe laden · {amount(collectionFile.blob.size/1e6)} MB</button>:
          <button type="button" className={button} disabled={editing} onClick={saveCollection}>Serie sichern</button>)}
        <FileButton label="Serienmappe öffnen" disabled={editing} choose={readCollection}/>
      </>}>
        <EpisodeTitle key={JSON.stringify(book.credits)} book={book} disabled={editing} change={update}/>
      </DialogueSeries>
      {!dirty&&!pending&&<>
        <MemoInput book={book} disabled={editing} read={memo}/>
        {hasRehearsalVoice&&plan.recordings<book.lines.length&&<div className="space-y-2 rounded-xl border border-sky-300/20 bg-sky-400/5 p-3">
          <h3 className="font-semibold text-sky-100">Deutsche Sprechprobe</h3>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {book.cast.map((person,i)=><Select key={i} label={person.name+' · Stimme'} options={drafts}
              value={rehearsalVoice(person,i)} choose={voice=>changeActor(i,{voice})} disabled={editing}/>)}
          </div>
          <p className={text}>Synthetische eSpeak-Stimmen für fehlende Zeilen. Eigene Aufnahmen bleiben erhalten. Beim ersten Mal lädt ZERO rund 19 MB. Der Text bleibt auf dem Gerät.</p>
          <button type="button" className={button+' w-full text-sky-100'} disabled={editing} onClick={()=>speak()}>Fehlende Zeilen sprechen</button>
        </div>}
        <section aria-label="Regie je Zeile" className="space-y-3 rounded-xl bg-black/20 p-3">
          <label className={'block '+text}>Regie je Zeile
            <select className={select} disabled={editing} value={index} aria-label="Dialogzeile" onChange={e=>{selectLine(+e.target.value);warn('');info('');}}>
              {plan.shots.map(s=><option key={s.index} value={s.index}>{pad(s.index)} · {s.line.role} · {s.line.text}</option>)}
            </select>
          </label>
          <p className="leading-5 text-white"><strong className={shot.actor?'text-[#ffcd94]':'text-[#9ae8fa]'}>{shot.line.role}</strong> · {line.text}</p>
          <div className={'flex flex-wrap gap-x-2 '+text}>
            <span>{seconds(shot.start)} – {seconds(shot.start+shot.frames)}</span>
            <span>· {moods[shot.mood]}</span>
            {line.track&&<span className="flex items-center gap-1 text-emerald-200"><Check size={14}/>{amount(line.track.samples/48000)} s Sprache</span>}
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Select label="Dialogkamera" options={framings} value={line.camera} choose={camera=>editLine({camera})} disabled={editing}/>
            <Select label="Ausdruck" options={moods} value={line.mood} choose={mood=>editLine({mood})} disabled={editing}/>
            <label className={'block min-w-0 '+text}>Pause danach
              <select aria-label="Pause danach" className={select} value={line.pause} disabled={editing}
                onChange={e=>editLine({pause:+e.target.value as Line['pause']})}>
                {Object.entries(breaks).map(([v,name])=><option key={v} value={v}>{name} · {seconds(+v)}</option>)}
              </select>
            </label>
            <Select label="Dialoglicht" options={lights} value={book.light} choose={light=>update({...book,light})} disabled={editing}/>
          </div>
          <Select label="Schauplatz der Folge" options={locations} value={book.setting??'quay'}
            choose={setting=>update({...book,setting:setting==='quay'?undefined:setting})} disabled={editing}/>
          {line.track?.draft&&<p className={text}>Synthetische Probe · eSpeak NG {drafts[line.track.draft.voice]} · {moods[line.track.draft.mood]}</p>}
          {hasRehearsalVoice&&line.track?.draft&&<button type="button" className={button+' w-full'} disabled={editing} onClick={()=>speak(index)}>Zeile neu sprechen</button>}
          {['paper','harbour','lamp','letter','reply','tear','run','leap','offer','fold','note','crossing'].includes(shot.camera)&&<p className={text}>
            {shot.camera==='offer'||shot.camera==='fold'?book.cast[shot.actor].name+' überreicht den Brief an '+book.cast[1-shot.actor].name+'.':
              shot.camera==='note'?'Der Dialogtext erscheint auf dem aufgeklappten Papier.':
              shot.camera==='crossing'?'Außenansicht des Küstenzugs. Die Stimme kommt aus dem Off.':
              shot.camera==='tear'?'Die Kamera folgt dem Blick. Beim Blinzeln löst sich eine Träne.':
              shot.camera==='reply'?'Die Kamera zeigt die zuhörende Figur.':shot.camera==='leap'||shot.camera==='run'?'Die Figur mit Kapuze übernimmt die Bewegung.':'Die Stimme kommt aus dem Off.'}
          </p>}
          <DialogueRecordings key={JSON.stringify([index,line.actor,line.text])} book={book} index={index} disabled={editing}
            add={voice} activate={useRecording} remove={removeRecording}/>
        </section>
        <details className="rounded-xl border border-white/10 px-3">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-white">Figuren gestalten</summary>
          {book.cast.map((person,i)=><div className="space-y-2 border-t border-white/10 py-3" key={i}>
            <p className={i?'text-[#ffcd94]':'text-[#9ae8fa]'}>{person.name} · {i?'rechts':'links'}</p>
            {hasRehearsalVoice&&plan.recordings===book.lines.length&&<Select label={person.name+' · Stimme'} options={drafts} value={rehearsalVoice(person,i)}
              choose={voice=>changeActor(i,{voice})} disabled={editing}/>}
            <Select label={'Figur '+(i+1)} options={portraits} value={person.look} choose={look=>changeActor(i,{look})} disabled={editing}/>
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <Select label={'Haare '+(i+1)} options={hairColours} value={person.hair} choose={hair=>changeActor(i,{hair})} disabled={editing}/>
              <Select label={'Kleidung '+(i+1)} options={coats} value={person.coat} choose={coat=>changeActor(i,{coat})} disabled={editing}/>
            </div>
          </div>)}
        </details>
        <div className="space-y-1">
          <label className={'block '+text}>Laufzeit des Dialogs
            <select className={select} aria-label="Laufzeit des Dialogs" value={book.target??0} disabled={editing}
              onChange={e=>update({...book,target:+e.target.value as Script['target']})}>
              {Object.entries(lengths).map(([v,name])=><option key={v} value={v}>{name}</option>)}
            </select>
          </label>
          <p className={text}>Die Einstellungen brauchen mindestens {seconds(plan.minimum)}. Mehr Zeit verteilt ZERO auf die Pausen. Anlauf und Sprung bleiben im Originaltempo.</p>
          <Select label="Dialogauflösung" options={{hd:'1080p · Full HD',small:'720p · HD'}} value={book.hd?'hd':'small'}
            choose={v=>update({...book,hd:v==='hd'})} disabled={editing}/>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-[#ffc2a6]" checked={book.captions} disabled={editing}
              onChange={e=>update({...book,captions:e.target.checked})}/>Untertitel im Bild
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-[#ffc2a6]" checked={book.sound} disabled={editing}
              onChange={e=>update({...book,sound:e.target.checked})}/>Wind, Wasser und Geräusche
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-[#ffc2a6]" checked={book.rain??false} disabled={editing}
              onChange={e=>update({...book,rain:e.target.checked})}/>Regen im Bild und in der Geräuschspur
          </label>
          {!book.captions&&plan.recordings<plan.shots.length&&<p className="text-xs text-amber-100">Zeilen ohne Aufnahme werden ohne Text und Stimme exportiert.</p>}
        </div>
        {!film&&!active&&<>
          {shoot.option}
          {ready>0&&<p className={text}>{ready} von {plan.shots.length} Bildspuren können wiederverwendet werden.</p>}
          <button type="button" disabled={editing} className={primary} onClick={render}>
            {ready===plan.shots.length?'Dialog neu mischen':ready?'Dialog weiterdrehen':'Dialog als MP4 erstellen'}
          </button>
        </>}
        {film&&!active&&<div ref={rendered} className="space-y-3">
          {showResult(film.result)}
          <button type="button" disabled={editing} className={button+' w-full'} onClick={()=>onCut(film.clips)}>Im Schnitt bearbeiten</button>
        </div>}
      </>}
      {progress&&<div ref={exportStatus} className="space-y-2">
        <p role="status" className={text}>{progress.label}</p>
        <progress value={progress.value} max="100" className="w-full"/>
        <button type="button" className={button+' w-full'} onClick={()=>actor.current?.abort()}>Dialogvorgang abbrechen</button>
      </div>}
      <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
        {backup?<button type="button" className={button} disabled={editing} onClick={()=>download(backup.blob,backup.name)}>Dialogbuch laden · {amount(backup.blob.size/1e6)} MB</button>:
          <button type="button" className={button} disabled={editing} onClick={save}>Dialog sichern</button>}
        <FileButton label="Dialogbuch öffnen" disabled={editing} choose={load}/>
        <button type="button" className={button} disabled={editing}
          onClick={()=>download(new Blob([dialogueSrt(plan.shots)],{type:'text/plain;charset=utf-8'}),'ZERO-Dialog.srt')}>Untertitel · SRT</button>
        {hasDialogueExample&&<button type="button" className={button} disabled={editing} onClick={()=>load()}>Beispiel mit Stimmen</button>}
      </div>
      <p className={text}>Im Dialogbuch bleiben Text, Regie, Figuren und Originalaufnahmen bearbeitbar. Speichere die .zero-Datei vor dem Schließen.</p>
      {hasRehearsalVoice&&<a href="./speech/LICENSE.txt" className="inline-flex min-h-11 items-center text-xs text-[#ffc2a6] underline" target="_blank" rel="noopener noreferrer">eSpeak NG · Lizenz und Herkunft</a>}
    </div>}
  </details>;
}
