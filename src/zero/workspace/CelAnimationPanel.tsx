import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Layers3, X } from 'lucide-react';
import { shareOrDownloadVideo, triggerBrowserDownload } from '../../../lib/videoExport.ts';
import { checkLayers, distributeExposures, exposurePlan, fps, frameLimit, openDrawing, paintLayer, type Sheet } from '../studio/celAnimation.ts';
import { makeCelMovie } from '../studio/celMovie.ts';
import { planCelArchive,readCelArchive } from '../studio/celProject.ts';
import { AnimeDialoguePanel } from './AnimeDialoguePanel.tsx';
import type { CutClip } from '../studio/celCut.ts';
import { AnimeScenePanel } from './AnimeScenePanel.tsx';
import { CelCutPanel, type AnimeClip, type CutExample } from './CelCutPanel.tsx';
import { CelVideoPlayer } from './CelVideoPlayer.tsx';
import { PencilTest } from './PencilTest.tsx';
import { drawingSamples,hasCraneSample,readCraneSample,type DrawingSample } from './craneSample.ts';

type Movie=Awaited<ReturnType<typeof makeCelMovie>>;
const control='min-h-11 rounded-lg border border-white/15 bg-white/[.04] px-2 py-2 text-xs font-medium text-slate-100 disabled:opacity-40';
const primary='min-h-12 rounded-lg bg-[#ffc2a6] px-4 py-2 text-sm font-semibold text-[#241627] disabled:opacity-40';
const number=(n:number)=>n.toLocaleString('de-DE',{maximumFractionDigits:3});
const filenameOrder=new Intl.Collator('de',{numeric:true});
const describe=(e:unknown)=>e instanceof Error?e.message:'Die Zeichnung konnte nicht gelesen werden.';

function FileChoice({text,disabled,multiple,onFiles}:{text:string;disabled:boolean;multiple:boolean;onFiles:(files:File[])=>void}){
  return <label className={control+' relative flex items-center justify-center text-center focus-within:ring-2 focus-within:ring-white '+(disabled?'opacity-40':'')}>
    {text}
    <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" accept="image/png,image/jpeg" multiple={multiple} disabled={disabled}
      onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';if(files.length)onFiles(files);}}/>
  </label>;
}

function Result({result,cut=false,anime=false}:{result:Movie&{audio?:boolean};cut?:boolean;anime?:boolean}){
  const [feedback,setFeedback]=useState('');
  const [sharing,setSharing]=useState(false);
  async function save(onlyDownload:boolean){
    if(sharing)return;
    try{
      setSharing(true);
      const status=await shareOrDownloadVideo({blob:result.movie,fileName:anime?'ZERO-Anime.mp4':cut?'ZERO-Folge.mp4':'ZERO-Zeichenfolge.mp4',mimeType:'video/mp4',
        videoDecodeVerified:true,containerVerified:true,skipNativeShare:onlyDownload});
      setFeedback(status==='shared'?'An das Teilen-Menü übergeben.':status==='share-unavailable'?'Bitte „MP4 laden“ verwenden.':
        status==='opened'?'Im neuen Tab geöffnet.':'Der Download wurde angefordert.');
    }catch{setFeedback('Der Film bleibt hier verfügbar. Du kannst erneut speichern.');}
    finally{setSharing(false);}
  }
  return <div className="space-y-3">
    <CelVideoPlayer file={result.movie} name={anime?'Fertige Anime-Szene':cut?'Fertige Folge':'Fertige Zeichenfolge'} muted={!result.audio}/>
    <p className="text-xs leading-5 text-emerald-100">{result.count} Einzelbilder gelesen · {result.width} × {result.height} · {number(result.movie.size/1e6)} MB · {result.audio?'AAC-Stereoton':'ohne Ton'}</p>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" className={primary} onClick={()=>void save(false)} disabled={sharing}>Teilen</button>
      <button type="button" className={control} onClick={()=>void save(true)} disabled={sharing}>MP4 laden</button>
    </div>
    {feedback&&<p role="status">{feedback}</p>}
  </div>;
}

function DrawingView({sheet,index,onion}:{sheet:Sheet;index:number;onion:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [issue,setIssue]=useState('');
  const {drawings,background,wide}=sheet;
  const file=drawings[index]?.file,previous=onion?drawings[index-1]?.file:undefined;
  useEffect(()=>{
    const board=canvas.current;
    const ctx=board?.getContext('2d');
    if(!board||!ctx)return;
    const abort=new AbortController();
    const render=async()=>{
      setIssue('');
      ctx.globalAlpha=1;
      ctx.fillStyle='white';ctx.fillRect(0,0,board.width,board.height);
      for(const [layer,source] of [background,file,previous].entries()){
        if(!source)continue;
        const bitmap=await openDrawing(source,abort.signal);
        try{
          abort.signal.throwIfAborted();
          ctx.globalAlpha=layer===2 ? .32 : 1;
          paintLayer(ctx,bitmap);
        }finally{bitmap.close();ctx.globalAlpha=1;}
      }
    };
    void render().catch(e=>{if(!abort.signal.aborted)setIssue(describe(e));});
    return ()=>abort.abort();
  },[background,file,previous,wide]);
  return <div>
    <canvas ref={canvas} width={wide?640:360} height={wide?360:640} className="mx-auto max-h-72 w-full rounded-md bg-black object-contain" aria-label="Ausgewählte Zeichnung"/>
    {issue&&<p role="alert" className="mt-2 text-amber-100">{issue}</p>}
  </div>;
}

const initial:Sheet={drawings:[],wide:true,hd:false,repetitions:1};
export function CelAnimationPanel({disabled,example,prepareSpeech,deviceResume}:{disabled:boolean;deviceResume?:boolean;example?:CutExample;prepareSpeech?:(progress:(label:string)=>void)=>Promise<void>}){
  const [sheet,setSheet]=useState<Sheet>(initial);
  const [index,setIndex]=useState(0);
  const [onion,setOnion]=useState(false);
  const [issue,setIssue]=useState('');
  const [activity,setActivity]=useState<{value:number;label:string}>();
  const [movie,setMovie]=useState<Movie>();
  const [talkBusy,setTalkBusy]=useState(false);
  const [dialogue,setDialogue]=useState<CutClip[]>();
  const [cutBusy,setCutBusy]=useState(false);
  const [animeBusy,setAnimeBusy]=useState(false);
  const [anime,setAnime]=useState<AnimeClip>();
  const editor=useRef<HTMLDetailsElement>(null);
  const cutTarget=useRef<HTMLDetailsElement>(null);
  function reveal(target:HTMLDetailsElement|null){
    if(!target)return;
    target.open=true;
    target.scrollIntoView({block:'start'});
  }
  useEffect(()=>{
    if(!deviceResume&&example&&cutTarget.current&&!window.location.hash&&window.location.search!=='?dialog=40')cutTarget.current.open=true;
    const open=()=>{if(window.location.hash==='#abend-und-nacht')reveal(cutTarget.current);};
    open();
    window.addEventListener('hashchange',open);
    return ()=>window.removeEventListener('hashchange',open);
  },[example,deviceResume]);
  const [backup,setBackup]=useState<Awaited<ReturnType<typeof planCelArchive>>>();
  const [notice,setNotice]=useState('');
  const [clear,setClear]=useState(false);
  const active=useRef<AbortController|null>(null);
  const {drawings,background,wide,hd,repetitions}=sheet;
  const n=drawings.length,current=drawings[index];
  const frames=drawings.reduce((total,d)=>total+d.frames,0);
  const span=frames*repetitions;
  const locked=Boolean(activity)||disabled||cutBusy||animeBusy||talkBusy;
  const lo=drawings.slice(0,index).reduce((total,d)=>total+d.frames,0);
  const maxLoops=frames?Math.floor(frameLimit/frames):1;
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  const update=(patch:Partial<Sheet>,position=index)=>{
    if(active.current||disabled)return;
    try{
      const changed={...sheet,...patch};
      checkLayers(changed.drawings.map(d=>d.file),changed.background);
      if(changed.drawings.length>1)exposurePlan(changed.drawings.map(d=>d.frames),changed.repetitions);
      else changed.repetitions=1;
      setSheet(changed);setIndex(Math.max(0,Math.min(position,changed.drawings.length-1)));
      setClear(false);setIssue('');setMovie(undefined);setBackup(undefined);setNotice('');
    }catch(e){setIssue(describe(e));}
  };
  async function add(files:File[],back=false){
    if(active.current||disabled)return;
    const token=new AbortController();
    active.current=token;
    setIssue('');
    try{
      const sorted=files.slice().sort((a,b)=>filenameOrder.compare(a.name,b.name));
      const hold=(frames+files.length*2)*repetitions<=frameLimit?2:1;
      const next=back?drawings:[...drawings,...sorted.map(file=>({file,frames:hold}))];
      if(next.length>=2)exposurePlan(next.map(d=>d.frames),repetitions);
      checkLayers(next.map(d=>d.file),back?files[0]:background);
      for(const [i,file] of sorted.entries()){
        token.signal.throwIfAborted();
        setActivity({label:'Lese Zeichnung '+(i+1)+' von '+sorted.length,value:Math.round(100*i/sorted.length)});
        const bitmap=await openDrawing(file,token.signal);
        bitmap.close();
      }
      token.signal.throwIfAborted();
      active.current=null;
      if(back)setSheet(old=>({...old,background:files[0]}));
      else{setSheet(old=>({...old,drawings:next}));setIndex(n);}
      setClear(false);setMovie(undefined);setBackup(undefined);setNotice('');
    }catch(e){if(!token.signal.aborted)setIssue(describe(e));}
    finally{if(active.current===token)active.current=null;setActivity(undefined);}
  }
  async function project(files?:File[]|DrawingSample){
    if(active.current||disabled||cutBusy)return;
    const token=new AbortController();
    active.current=token;
    setIssue('');setNotice('');
    setActivity({label:typeof files==='string'?'Zeichnungen laden':files?'Zeichenprojekt prüfen':'Projektdatei vorbereiten',value:0});
    try{
      if(files){
        if(n||background)throw Error('Bitte die aktuelle Auswahl zuerst sichern und leeren.');
        const parts=typeof files==='string'?[await readCraneSample(files,token.signal)]:files;
        const restored=await readCelArchive(parts,token.signal);
        const layers=[...restored.drawings.map(d=>d.file),...(restored.background?[restored.background]:[])];
        for(const [i,file] of layers.entries()){
          token.signal.throwIfAborted();
          setActivity({label:'Prüfe Zeichnung '+(i+1)+' von '+layers.length,value:Math.round(100*i/layers.length)});
          const bitmap=await openDrawing(file,token.signal);
          bitmap.close();
        }
        token.signal.throwIfAborted();
        setSheet(restored);setIndex(0);setOnion(false);setClear(false);
        setNotice('Zeichenprojekt mit '+restored.drawings.length+' Zeichnungen geöffnet.');
      }else{
        const project=await planCelArchive(sheet,token.signal);
        token.signal.throwIfAborted();
        setBackup(project);
      }
    }catch(e){if(!token.signal.aborted)setIssue(describe(e));}
    finally{if(active.current===token){active.current=null;setActivity(undefined);}}
  }
  function changeFrames(list:number[]){
    update({drawings:drawings.map((d,i)=>({...d,frames:list[i]}))});
  }
  function move(step:1|-1){
    const changed=[...drawings];
    [changed[index],changed[index+step]]=[changed[index+step],changed[index]];
    update({drawings:changed},index+step);
  }
  async function create(){
    if(active.current||disabled)return;
    setIssue('');setClear(false);
    const token=new AbortController();
    active.current=token;
    try{
      const finished=await makeCelMovie(sheet,token.signal,(value,label)=>{
        if(active.current===token)setActivity({value,label});
      });
      if(active.current===token)setMovie(finished);
    }catch(e){if(!token.signal.aborted)setIssue(describe(e));}
    finally{if(active.current===token){active.current=null;setActivity(undefined);}}
  }
  return <>
  <AnimeDialoguePanel deviceResume={deviceResume} prepareSpeech={prepareSpeech} disabled={disabled||Boolean(activity)||cutBusy||animeBusy} onBusy={setTalkBusy}
    onCut={clips=>{
      setDialogue(clips);
      if(clips)reveal(cutTarget.current);
    }} showResult={result=><Result result={result} cut/>}/>
  <AnimeScenePanel disabled={disabled||Boolean(activity)||cutBusy||talkBusy} onBusy={setAnimeBusy}
    canTransfer={!n&&!background} onTransfer={({sheet:drawn,silent})=>{
      if(locked||n||background)return;
      setSheet(drawn);setMovie(silent);setIndex(0);setOnion(false);setClear(false);
      setBackup(undefined);setIssue('');setNotice('Alle Zeichnungen übernommen. Die Tonspur bleibt in der Anime-Szene.');
      reveal(editor.current);
    }} onCut={clip=>{
      setAnime(clip);
      if(clip)reveal(cutTarget.current);
    }} showResult={result=><Result result={result} anime/>}/>
  <details ref={editor} className="min-w-0 rounded-2xl border border-white/10 bg-[#151925] px-4 text-sm text-slate-200 [overflow-wrap:anywhere]">
    <summary className="flex min-h-16 cursor-pointer items-center gap-3 py-3">
      <Layers3 size={22} className="shrink-0 text-[#ffc2a6]" aria-hidden="true"/>
      <span className="grow">
        <strong className="block text-white">Eigene Zeichnungen animieren</strong>
        <span className="text-xs text-slate-400">24 Bilder/s · bis 10 Sekunden · MP4</span>
      </span>
      <span aria-hidden="true" className="text-lg text-slate-400">⌄</span>
    </summary>
    <div className="space-y-3 border-t border-white/10 pb-4 pt-3">
      <p className="text-xs leading-5 text-slate-300">Wähle mindestens zwei eigene Zeichnungen. Sie erscheinen in der Reihenfolge ihrer Dateinamen. Du bestimmst, wie lange jede Pose zu sehen ist.</p>
      <p className="text-xs leading-5 text-slate-400">PNG oder JPEG bis 8 MiB je Bild. Die Auswahl bleibt nur auf diesem Gerät. Sichere das Zeichenprojekt vor dem Neuladen und die MP4 vor weiteren Änderungen.</p>
      {hasCraneSample()&&!n&&!background&&<div className="space-y-2 pb-2">
        <p className="text-sm font-semibold">Zeichnungen aus der Filmprobe öffnen</p>
        <div className="grid grid-cols-2 gap-2">
          {drawingSamples().map(({key,title,frames:count,size,poster})=>
            <button type="button" className="min-w-0 overflow-hidden rounded-xl border border-white/15 bg-white/5 text-left disabled:opacity-40"
              key={key} disabled={locked} onClick={()=>void project(key)} aria-label={title+' als Zeichenprojekt öffnen'}>
              <img src={poster} alt="" loading="lazy" className="aspect-video w-full object-cover"/>
              <span className="block p-2 text-xs">
                <strong className="mb-1 block text-sm text-[#ffc2a6]">{title}</strong>
                {count} Zeichnungen<br/>{size}
              </span>
            </button>)}
        </div>
      </div>}
      <div className="grid grid-cols-2 gap-2">
        <FileChoice text={n?'Weitere Zeichnungen':'Zeichnungen wählen'} multiple disabled={locked||span===frameLimit} onFiles={files=>void add(files)}/>
        <FileChoice text={background?'Hintergrund wechseln':'Hintergrund wählen'} multiple={false} disabled={locked} onFiles={files=>void add(files,true)}/>
      </div>
      {!n&&!background&&<label className={control+' relative flex items-center justify-center focus-within:ring-2 focus-within:ring-white'}>
        Zeichenprojekt öffnen
        <input type="file" multiple disabled={locked} className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';if(files.length)void project(files);}}/>
      </label>}
      {background&&<div className="flex min-w-0 items-center justify-between gap-2 text-xs">
        <p>Hintergrund · {background.name}<br/>Für die Vordergrundebene transparente PNGs verwenden.</p>
        <button type="button" disabled={locked} className={control+' shrink-0'} aria-label="Hintergrund entfernen" onClick={()=>update({background:undefined})}><X size={15}/></button>
      </div>}
      {current&&<>
        {n>=2&&!locked&&<PencilTest sheet={sheet} select={setIndex}/>}
        <DrawingView sheet={sheet} index={index} onion={onion}/>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <button type="button" disabled={!index||locked} aria-label="Vorige Zeichnung" className={control+' grid size-11 shrink-0 place-items-center'} onClick={()=>setIndex(index-1)}><ArrowLeft size={17}/></button>
          <div className="min-w-0 text-center text-xs">
            <p className="font-semibold text-[#ffc2a6]">Zeichnung {index+1} von {n}</p>
            <p className="truncate">{current.file.name}</p>
          </div>
          <button type="button" disabled={index+1>=n||locked} aria-label="Nächste Zeichnung" className={control+' grid size-11 shrink-0 place-items-center'} onClick={()=>setIndex(index+1)}><ArrowRight size={17}/></button>
        </div>
        <div className="flex h-3 overflow-hidden rounded bg-white/10" aria-hidden="true">
          {drawings.map((d,i)=><span key={i} style={{width:100*d.frames/frames+'%'}} className={i===index?'bg-[#ffc2a6]':i%2?'bg-[#718ab0]':'bg-[#536483]'}/>)}
        </div>
        <input aria-label="Zeichnung auswählen" type="range" min={1} max={Math.max(n,1)} disabled={locked||n<2} value={index+1} onChange={e=>setIndex(+e.target.value-1)} className="h-9 w-full accent-[#ffc2a6]"/>
        <div className="grid grid-cols-3 gap-1">
          <button type="button" className={control} disabled={!index||locked} onClick={()=>move(-1)}>Nach vorn</button>
          <button type="button" className={control} disabled={index+1>=n||locked} onClick={()=>move(1)}>Nach hinten</button>
          <button type="button" className={control} disabled={locked} onClick={()=>update({drawings:drawings.filter((_,i)=>i!==index)})}>Entfernen</button>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" className="size-4" checked={onion&&index>0} disabled={!index||locked} onChange={e=>setOnion(e.target.checked)}/>Vorige Pose zum Vergleich einblenden</label>
        <div className="space-y-2 rounded-xl bg-black/20 p-3 text-xs">
          <p>Bild {lo+1}{current.frames>1?' – '+(lo+current.frames):''} · {number(current.frames/fps)} s</p>
          <label className="block">Diese Pose · {current.frames} {current.frames===1?'Bild':'Bilder'}
            <input aria-label="Haltedauer in Bildern" type="range" min="1" max={Math.floor(frameLimit/repetitions)-frames+current.frames} step="1" value={current.frames} disabled={locked}
              onChange={e=>changeFrames(drawings.map((d,i)=>i===index?+e.target.value:d.frames))} className="block h-10 w-full accent-[#ffc2a6]"/>
          </label>
          <div className="grid grid-cols-2 gap-1">{[-1,1].map(delta=><button type="button" className={control} key={delta}
            disabled={locked||(delta>0?span+repetitions>frameLimit:current.frames<=1)}
            onClick={()=>changeFrames(drawings.map((d,i)=>i===index?d.frames+delta:d.frames))}>{delta>0?'Ein Bild länger':'Ein Bild kürzer'}</button>)}</div>
          <div className="grid grid-cols-3 gap-1">{[1,2,3].map(hold=><button type="button" key={hold} className={control} disabled={locked||hold*n*repetitions>frameLimit}
            onClick={()=>changeFrames(drawings.map(()=>hold))}>Alle × {hold}</button>)}</div>
          <p className="text-[11px] leading-4 text-slate-400">„Alle × 2“ zeigt jede Zeichnung für zwei Bilder. Das ergibt zwölf Zeichnungen pro Sekunde.</p>
          <label className="flex min-h-11 items-center justify-between gap-2">Durchläufe
            <select className="min-h-11 rounded-lg bg-slate-800 px-3 text-base" disabled={locked||n<2} value={repetitions} onChange={e=>update({repetitions:+e.target.value})}>
              {Array.from({length:maxLoops},(_,i)=><option value={i+1} key={i}>{i+1}</option>)}
            </select>
          </label>
          <button type="button" className={control+' w-full'} disabled={locked||n<2}
            onClick={()=>update({repetitions:1,drawings:distributeExposures(n,frameLimit).map((count,i)=>({...drawings[i],frames:count}))})}>Gleichmäßig auf 10 s verteilen</button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Zeichenformat" value={wide?'16:9':'9:16'} disabled={locked} className="min-h-11 min-w-0 rounded-lg bg-slate-800 px-2 text-base" onChange={e=>update({wide:e.target.value==='16:9'})}><option>16:9</option><option>9:16</option></select>
          <select aria-label="Zeichenauflösung" value={hd?'1080p':'720p'} disabled={locked} className="min-h-11 min-w-0 rounded-lg bg-slate-800 px-2 text-base" onChange={e=>update({hd:e.target.value==='1080p'})}><option>720p</option><option>1080p</option></select>
        </div>
        <p className="text-xs leading-5">{span} Bilder · {number(span/fps)} s · ohne Ton. Die Zeichnungen werden vollständig eingepasst. Freie Flächen bleiben weiß.</p>
        {n>=2&&!activity&&!movie&&<button type="button" className={primary+' w-full'} disabled={locked} onClick={()=>void create()}>Zeichenfolge als MP4 erstellen</button>}
        {n===1&&<p className="text-xs text-[#ffc2a6]">Wähle eine weitere Zeichnung für die Animation.</p>}
      </>}
      {activity&&<div role="status" className="text-xs">
        {activity.label}<progress className="my-2 block h-2 w-full" value={activity.value} max="100"/>
        <button type="button" className={control} onClick={()=>active.current?.abort()}>Vorgang abbrechen</button>
      </div>}
      {issue&&<p role="alert" className="text-xs text-amber-100">{issue}</p>}
      {movie&&<Result result={movie}/>}
      {n>=2&&!activity&&<div className="space-y-2 border-t border-white/10 pt-3">
        <p className="text-xs leading-5 text-slate-300">Sichere die Originalbilder und das Timing als eine .zero-Datei. Ältere JSON-Projekte öffnest du wie bisher mit allen Teilen zusammen.</p>
        {!backup?<button type="button" disabled={locked} className={control+' w-full'} onClick={()=>void project()}>Zeichenprojekt vorbereiten</button>:<>
          <button type="button" className={control+' w-full'} disabled={locked} onClick={()=>{
            try{
              const status=triggerBrowserDownload(backup.blob,backup.name);
              setNotice(status==='opened'?'Zeichenprojekt im neuen Tab geöffnet.':'Download des Zeichenprojekts angefordert.');
            }catch{setIssue('Bitte den Download erneut versuchen.');}
          }}>Zeichenprojekt laden · {number(backup.blob.size/1e6)} MB</button>
        </>}
      </div>}
      {notice&&<p role="status" className="text-xs text-slate-300">{notice}</p>}
      {!!(n||background)&&<button type="button" className={control} disabled={locked} onClick={()=>{if(clear){update(initial);setOnion(false);}else setClear(true);}}>
        {clear?'Auswahl wirklich leeren':'Auswahl leeren'}
      </button>}
      {clear&&<button type="button" className={control+' ml-2'} disabled={locked} onClick={()=>setClear(false)}>Behalten</button>}
    </div>
  </details>
  <CelCutPanel example={example} anime={anime} dialogue={dialogue} target={cutTarget} disabled={disabled||Boolean(activity)||animeBusy||talkBusy} onBusy={setCutBusy} latest={movie?.movie}
    showResult={result=><Result result={result} cut/>}/>
  </>;
}
