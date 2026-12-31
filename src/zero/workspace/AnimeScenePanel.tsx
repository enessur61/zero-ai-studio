import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight,Film,Pause,Play} from 'lucide-react';
import {triggerBrowserDownload} from '../../../lib/videoExport.ts';
import {fps} from '../studio/celAnimation.ts';
import {
  animeSounds,cameras,coats,correctMouth,expressions,frameCount,hairColours,initialAnime,moonAnime,lights,lips,
  mouthNames,readSettings,shots,type AnimeSettings,
} from '../studio/paperPerformance.ts';
import {buildTake,painter,voiceGuide,type Guide,type ReadyScene,type Progress} from '../studio/paperScene.ts';
import {localRecording,readTake,writeTake,type Take} from '../studio/paperTake.ts';
import type {AnimeClip} from './CelCutPanel.tsx';

const button='min-h-11 rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-xs font-medium text-slate-100 disabled:opacity-40';
const primary='min-h-12 w-full rounded-lg bg-[#ffc2a6] px-3 py-2 text-sm font-semibold text-[#241627] disabled:opacity-40';
const text='text-xs leading-5 text-slate-300';
const output=(v:number)=>v.toLocaleString('de-DE',{maximumFractionDigits:2});
const issue=(e:unknown)=>e instanceof Error?e.message:'Die Szene konnte nicht verarbeitet werden.';
type Finished=Awaited<ReturnType<typeof buildTake>>;
type Stage=Awaited<ReturnType<typeof painter>>;
type Props={disabled:boolean;onBusy:(busy:boolean)=>void;canTransfer:boolean;
  onTransfer:(ready:ReadyScene)=>void;onCut:(clip?:AnimeClip)=>void;showResult:(movie:Finished)=>ReactNode};

function Choice<K extends string>({name,items,value,change,disabled=false}:{
  name:string;items:Record<K,string>;value:K;change:(k:K)=>void;disabled?:boolean;
}){
  return <label className="block min-w-0 text-xs text-slate-300">{name}
    <select aria-label={name} disabled={disabled} className="mt-1 min-h-11 w-full min-w-0 max-w-full truncate rounded-lg bg-slate-800 px-2 text-base text-white disabled:opacity-50"
      value={value} onChange={e=>change(e.currentTarget.value as K)}>
      {Object.keys(items).map(k=><option key={k} value={k}>{items[k as K]}</option>)}
    </select>
  </label>;
}
function Import({name,voice=false,pick}:{name:string;voice?:boolean;pick:(file:File)=>void}){
  return <label className={button+' relative flex items-center justify-center text-center focus-within:ring-2 focus-within:ring-white'}>
    {name}
    <input type="file" aria-label={name} className="absolute inset-0 w-full cursor-pointer opacity-0"
      accept={voice?'audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,.m4a,.wav':'.json,application/json'}
      onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)pick(file);}}/>
  </label>;
}

function Preview({take,frame,guide,seek,disabled}:{take:Take;frame:number;guide?:Guide;seek:(n:number)=>void;disabled:boolean}){
  const area=useRef<HTMLCanvasElement>(null);
  const audio=useRef<HTMLAudioElement>(null);
  const [stage,setStage]=useState<Stage&{settings:AnimeSettings}>();
  const [error,warn]=useState('');
  const [playing,play]=useState<number>();
  const [speaking,speak]=useState(false);
  const {settings:s,voice}=take;
  const count=frameCount(s);
  // A correction must redraw the displayed frame before it is shown.
  // Keep the expensive harbor painting while stepping or correcting lips.
  const layout=useMemo(()=>({...s,tweaks:[],hd:false,sound:false}),[
    s.camera,s.expression,s.light,s.coat,s.hair,s.paper,s.wind,s.seconds,s.shot,
  ]);
  function stop(){
    audio.current?.pause();play(undefined);speak(false);
  }
  useEffect(()=>{
    if(!area.current)return;
    const controller=new AbortController();
    let view:Stage|undefined;
    warn('');setStage(undefined);
    void painter(area.current,layout,controller.signal).then(p=>{
      if(controller.signal.aborted){p.dispose();return;}
      view=p;setStage({...p,settings:layout});
    }).catch(e=>{if(!controller.signal.aborted)warn(issue(e));});
    return ()=>{controller.abort();view?.dispose();};
  },[layout]);
  useLayoutEffect(()=>{
    if(!stage||layout!==stage.settings)return;
    try{stage.draw(frame,lips(s,frame,guide));}
    catch(e){warn(issue(e));}
  },[stage,frame,s,guide,layout]);
  useEffect(()=>{
    const node=audio.current;
    if(!node||!voice)return;
    const url=URL.createObjectURL(voice);
    node.src=url;
    return ()=>{node.pause();node.removeAttribute('src');node.load();URL.revokeObjectURL(url);};
  },[voice]);
  useEffect(()=>{stop();},[take,disabled]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden)stop();};
    document.addEventListener('visibilitychange',hide);
    return ()=>document.removeEventListener('visibilitychange',hide);
  },[]);
  useEffect(()=>{
    if(disabled||!stage||playing===undefined&&!speaking)return;
    const start=performance.now();
    let id:number;
    function next(now:number){
      const seconds=speaking&&audio.current?audio.current.currentTime:Math.max(0,now-start)/1000+(playing??0)/fps;
      const n=Math.floor(seconds*fps);
      seek(Math.min(n,count-1));
      if(n>=count){stop();return;}
      id=requestAnimationFrame(next);
    }
    id=requestAnimationFrame(next);
    return ()=>cancelAnimationFrame(id);
  },[stage,playing,speaking,count,disabled,seek]);
  const jump=(n:number)=>{stop();seek(n);};
  const moving=playing!==undefined||speaking;
  return <div className="space-y-2">
    <canvas ref={area} width={640} height={360} className="mx-auto block aspect-video w-full max-w-2xl rounded-xl bg-[#201b37] object-contain"
      aria-label="Vorschau der Anime-Szene"/>
    {error?<p role="alert" className="text-sm text-red-200">{error}</p>:!stage&&<p role="status">Kulisse wird gezeichnet …</p>}
    <div className="flex flex-wrap justify-between gap-1 text-xs tabular-nums text-slate-300">
      <span>Bild {frame+1} von {count}</span><span>{output(frame/fps)} s / {output(count/fps)} s</span>
    </div>
    <input aria-label="Bild der Anime-Szene" type="range" min={1} max={count} value={frame+1} disabled={disabled}
      className="h-9 w-full accent-[#ffc2a6]" onChange={e=>jump(+e.currentTarget.value-1)}/>
    <div className="grid grid-cols-[44px_1fr_44px] gap-1.5">
      <button type="button" className={button+' grid place-items-center'} disabled={disabled||frame===0} aria-label="Ein Anime-Bild zurück" onClick={()=>jump(frame-1)}><ArrowLeft size={17}/></button>
      <button type="button" className={button+' flex items-center justify-center gap-1.5'} disabled={!stage||disabled} onClick={()=>{
        if(moving){stop();return;}
        const n=frame===count-1?0:frame;
        seek(n);play(n);
      }}>{moving?<Pause size={15}/>:<Play size={15}/>}{moving?'Pause':'Bewegung ansehen'}</button>
      <button type="button" className={button+' grid place-items-center'} disabled={disabled||frame===count-1} aria-label="Ein Anime-Bild weiter" onClick={()=>jump(frame+1)}><ArrowRight size={17}/></button>
    </div>
    <button type="button" className={button+' w-full'} disabled={disabled||!stage||moving} onClick={()=>{
      seek(0);play(0);
    }}>Von vorn abspielen</button>
    {voice&&<>
      <p className={text}>Aufnahme mit Mundbewegung abspielen</p>
      <audio ref={audio} aria-label="Stimme der Anime-Szene" controls={!disabled} preload="metadata" className="w-full max-w-full"
        onPlay={()=>{if(disabled){stop();return;}play(undefined);speak(true);}}
        onPause={()=>speak(false)} onEnded={()=>speak(false)}
        onSeeked={e=>seek(Math.min(count-1,Math.floor(e.currentTarget.currentTime*fps)))}/>
    </>}
  </div>;
}

export function AnimeScenePanel({disabled,onBusy,canTransfer,onTransfer,onCut,showResult}:Props){
  const [open,toggle]=useState(false);
  const panel=useRef<HTMLDetailsElement>(null);
  const parked=useRef<Partial<Record<AnimeSettings['shot'],{take:Take;frame:number;guide?:Guide}>>>({});
  useEffect(()=>{
    const reveal=()=>{
      if(!['#anime-regie','#mondnacht'].includes(window.location.hash)||!panel.current)return;
      panel.current.open=true;
      panel.current.scrollIntoView({block:'start'});
    };
    reveal();
    window.addEventListener('hashchange',reveal);
    return ()=>window.removeEventListener('hashchange',reveal);
  },[]);
  // A link chooses an example only when creating a fresh panel. Changes
  // to the current URL must never replace a take or its local recording.
  const [take,setTake]=useState<Take>(()=>({
    settings:typeof window!=='undefined'&&window.location.hash==='#mondnacht'?moonAnime:initialAnime,
  }));
  const [guide,setGuide]=useState<Guide>();
  const [frame,seek]=useState(35);
  const [error,warn]=useState('');
  const [notice,report]=useState('');
  const [saved,save]=useState<Awaited<ReturnType<typeof writeTake>>>();
  const [ready,keep]=useState<ReadyScene>();
  const [result,finish]=useState<Finished>();
  const [activity,show]=useState<{value:number;label:string}>();
  const active=useRef<AbortController|null>(null);
  const {settings:s,voice}=take;
  const count=frameCount(s),face=s.shot==='face';
  const locked=Boolean(activity)||disabled;
  const fixed=Boolean(voice||s.tweaks.length);
  const chosen=s.tweaks.find(t=>t.frame===frame)?.pose??'auto';
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);

  function apply(next:Take,n:number,motion?:Guide,retain=false){
    setTake(next);seek(n);setGuide(motion);
    warn('');report('');save(undefined);finish(undefined);onCut(undefined);
    if(!retain)keep(undefined);
  }
  function change(patch:Partial<AnimeSettings>){
    if(locked)return;
    try{
      if(patch.shot&&patch.shot!==s.shot){
        const shot=patch.shot;
        // A new angle inherits the wardrobe and lighting. Returning to a
        // previous angle restores its own pose, recording and cursor.
        const cached=parked.current[shot];
        const settings=readSettings({...s,shot,tweaks:[]});
        parked.current[s.shot]={take,frame,guide};
        delete parked.current[shot];
        if(cached)apply(cached.take,cached.frame,cached.guide);
        else apply({settings},shot==='leap'?27:shot==='run'?43:Math.floor(frameCount(settings)*.41));
        return;
      }
      const settings=readSettings({...s,...patch});
      apply({settings,voice},Math.min(frame,frameCount(settings)-1),guide,Object.keys(patch).length===1&&'sound' in patch);
    }catch(e){warn(issue(e));}
  }
  async function run(work:(signal:AbortSignal,progress:Progress)=>Promise<void>){
    if(disabled||active.current)return;
    const controller=new AbortController();
    active.current=controller;onBusy(true);warn('');report('');
    const progress:Progress=(value,label)=>{if(!controller.signal.aborted)show({value,label});};
    progress(0,'Vorbereiten');
    try{await work(controller.signal,progress);}
    catch(e){
      if(active.current===controller){
        if(controller.signal.aborted)report('Abgebrochen. Der Entwurf bleibt hier.');
        else warn(issue(e));
      }
    }finally{
      if(active.current===controller){active.current=null;onBusy(false);show(undefined);}
    }
  }
  function openFile(file:File,recording=false){
    void run(async(signal,progress)=>{
      progress(5,recording?'Aufnahme lesen':'Anime-Entwurf prüfen');
      const next=recording?{settings:s,voice:await localRecording(file,signal)}:await readTake(file,signal);
      progress(40,'Mundbewegung vorbereiten');
      const motion=await voiceGuide(next,signal);
      signal.throwIfAborted();
      if(next.settings.shot!==s.shot)parked.current[s.shot]={take,frame,guide};
      delete parked.current[next.settings.shot];
      apply(next,recording?0:Math.floor(frameCount(next.settings)*.4),motion);
      report(recording?'Aufnahme hinzugefügt. Überprüfe die Lippen beim Abspielen.':'Entwurf mit '+frameCount(next.settings)+' Bildern geöffnet.');
    });
  }
  function prepare(){
    void run(async(signal,progress)=>{
      progress(12,'Entwurf sichern');
      const file=await writeTake(take,signal);
      signal.throwIfAborted();save(file);
    });
  }
  function create(){
    void run(async(signal,progress)=>{
      const movie=await buildTake(take,guide,signal,progress,keep,ready);
      signal.throwIfAborted();finish(movie);
    });
  }
  return <details id="anime-regie" ref={panel} onToggle={e=>toggle(e.currentTarget.open)}
    className="min-w-0 scroll-mt-20 rounded-2xl border border-white/10 bg-[#151925] px-4 text-sm text-slate-200 [overflow-wrap:anywhere]">
    <summary className="flex min-h-16 cursor-pointer items-center gap-3 py-3">
      <Film size={22} className="shrink-0 text-[#ffc2a6]" aria-hidden="true"/>
      <span className="grow">
        <strong className="block text-white">Eigene Anime-Szene gestalten</strong>
        <span className="text-xs text-slate-400">{activity?activity.label:'Nao · Mimik, Bewegung und Stimme'}</span>
      </span>
      <span aria-hidden="true" className="text-lg text-slate-400">⌄</span>
    </summary>
    {open&&<div className="space-y-3 border-t border-white/10 pb-4 pt-3">
      <p className={text}>Führe Regie bei einer Szene am Kanal. Nao und ihre drei Bewegungsabläufe sind vorgezeichnet. ZERO zeichnet jede Variante neu auf diesem Gerät.</p>
      <fieldset className="grid min-w-0 grid-cols-2 gap-2" disabled={locked}>
        <Choice name="Szene" items={shots} value={s.shot} change={shot=>change({shot})}/>
        <Choice name="Licht" items={lights} value={s.light} change={light=>change({light})}/>
      </fieldset>
      <Preview take={take} guide={guide} frame={frame} seek={seek} disabled={locked}/>
      <fieldset className="min-w-0 space-y-3" disabled={locked}>
        {face&&<div className="rounded-xl bg-black/20 p-3">
          <Choice name="Mund in diesem Bild" items={{auto:voice?'Aus Aufnahme':'Aus Mimik',...mouthNames}} value={chosen}
            change={pose=>change(correctMouth(s,frame,pose))}/>
          <p className={text+' mt-2'}>Die Mundform gilt nur für Bild {frame+1}. {s.tweaks.length} von {count} Bildern manuell geändert.</p>
          {s.tweaks.length>0&&<div className="mt-2 flex flex-wrap gap-2">
            {s.tweaks.map(t=><button key={t.frame} type="button" className={button} onClick={()=>seek(t.frame)}>
              {t.frame+1} · {mouthNames[t.pose]}
            </button>)}
          </div>}
        </div>}
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <Choice name="Jacke" items={coats} value={s.coat} change={coat=>change({coat})}/>
          <Choice name="Haare" items={hairColours} value={s.hair} change={hair=>change({hair})}/>
          {face&&<>
            <Choice name="Ausdruck" items={expressions} value={s.expression} change={expression=>change({expression})}/>
            <Choice name="Kamera" items={cameras} value={s.camera} change={camera=>change({camera})}/>
            <Choice name="Wind" items={{'.35':'Leicht','1':'Frisch','1.55':'Stark'}} value={s.wind===.35?'.35':s.wind===1?'1':'1.55'}
              change={wind=>change({wind:+wind})}/>
            <Choice name="Dauer" items={Object.fromEntries([1,2,3,4,5,6].map(n=>[n,n+' s']))}
              value={String(s.seconds)} change={seconds=>change({seconds:+seconds})} disabled={fixed}/>
          </>}
        </div>
        {face&&<>
          <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" className="size-4" checked={s.paper}
            onChange={e=>change({paper:e.target.checked})}/>Kranich und erlöschende Fenster</label>
          <div className="space-y-2 border-t border-white/10 pt-3">
            <strong className="text-white">Deine Stimme für Nao</strong>
            <p className={text}>WAV oder M4A bis {s.seconds} s, unter 8 MB. ZERO schätzt die Lippenbewegung. Die Aufnahme bleibt im Browser und wird beim Sichern im Entwurf mitgespeichert.</p>
            <Import name={voice?'Aufnahme wechseln':'Aufnahme wählen'} voice pick={file=>openFile(file,true)}/>
            {voice&&<button type="button" className={button+' w-full'} onClick={()=>apply({settings:s},frame)}>Aufnahme entfernen</button>}
            {fixed&&<p className={text}>Für eine andere Dauer entferne zuerst die Aufnahme und stelle geänderte Mundformen wieder auf die erste Option. Beim Szenenwechsel bleiben sie erhalten.</p>}
          </div>
        </>}
        <div className="border-t border-white/10 pt-3">
          <Choice name="Anime-Auflösung" items={{hd:'1080p · Full HD',small:'720p · HD'}} value={s.hd?'hd':'small'} change={k=>change({hd:k==='hd'})}/>
          <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" className="size-4" checked={s.sound}
            onChange={e=>change({sound:e.target.checked})}/>Geräusche für Szene und Bewegung</label>
          <p className={text}>24 Bilder/s · {animeSounds(s).length} Geräusche{voice?' und deine Aufnahme':''} im Export. Die MP4 bleibt unter 20 MB oder ZERO meldet dir, was nicht passt.</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {!saved?<button type="button" className={button} onClick={prepare}>Entwurf vorbereiten</button>:
            <button type="button" className={button} onClick={()=>{
              try{const state=triggerBrowserDownload(saved.blob,saved.name);report(state==='opened'?'Entwurf im neuen Tab geöffnet.':'Download angefordert.');}
              catch{warn('Bitte den Entwurf erneut laden.');}
            }}>Entwurf laden</button>}
          <Import name="Entwurf öffnen" pick={file=>openFile(file)}/>
        </div>
        <p className={text}>Du kannst zwischen drei Szenen wechseln. Eine Entwurfsdatei enthält nur die gewählte Szene. Sichere jede Szene vor dem Neuladen oder Öffnen eines anderen Entwurfs.</p>
        {!result&&<button type="button" className={primary} onClick={create}>Anime-Szene als MP4 erstellen</button>}
      </fieldset>
      {activity&&<div role="status" className={text}>
        {activity.label}<progress className="my-2 block h-2 w-full" value={activity.value} max="100"/>
        <button type="button" className={button+' w-full'} onClick={()=>active.current?.abort()}>Abbrechen</button>
      </div>}
      {error&&<p role="alert" className="text-red-200">{error}</p>}
      {notice&&<p role="status" className={text}>{notice}</p>}
      {result&&showResult(result)}
      {ready&&result&&<>
        <button type="button" className={button+' w-full'} disabled={locked} onClick={()=>onCut({
          movie:ready.silent.movie,sounds:animeSounds(s),voice,
        })}>Zum Schnitt mit dieser Szene</button>
        <p className={text}>Tippe im Schnitt auf „Anime-Szene anhängen“. So bleiben die Geräusche einzeln bearbeitbar. Pro Folge ist eine Sprachaufnahme möglich.</p>
      </>}
      {ready&&<button type="button" className={button+' w-full'} disabled={locked||!canTransfer}
        onClick={()=>onTransfer(ready)}>Einzelzeichnungen bearbeiten</button>}
      {ready&&!canTransfer&&<p className={text}>Im Zeichenstudio ist bereits ein Projekt geöffnet. Es bleibt erhalten.</p>}
    </div>}
  </details>;
}
