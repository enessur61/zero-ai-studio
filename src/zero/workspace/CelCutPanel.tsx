import {useEffect,useRef,useState,type ComponentType,type ReactNode,type Ref} from 'react';
import {Clapperboard} from 'lucide-react';
import {VoicePreview} from './VoicePreview.tsx';
import {CelVideoPlayer} from './CelVideoPlayer.tsx';
import {CelSoundPanel} from './CelSoundPanel.tsx';
import type {SoundCue} from '../studio/celFoley.ts';
import {hasCraneSample,hasFlightSample,hasNightCut,nightFilm,nightFile,nightFolder,readCraneSample} from './craneSample.ts';
import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {MAX_SPOKEN_FRAME_SECONDS} from '../evolution/exportReadiness.ts';
import {MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';
import {cutTooLarge,cutList,inspectCutClip,makeCelCut,type CutClip} from '../studio/celCut.ts';
import {fps} from '../studio/celAnimation.ts';
import {planCutFiles,readCutFiles} from '../studio/celCutProject.ts';
import {voiceForCut,decodeCutVoice} from '../studio/celCutAudio.ts';
import {checkLines,clipVoices,dialogueSrt,readableLine,type ClipLine} from '../studio/celLines.ts';
import {triggerBrowserDownload} from '../../../lib/videoExport.ts';

type Movie=Awaited<ReturnType<typeof makeCelCut>>;
type Voice={file:File;start:CutClip};
export type AnimeClip={movie:Blob;sounds:SoundCue[];voice?:File};
/** A bundled local example enters the same validation path as a user-selected file. */
export type CutExample={
  Card:ComponentType<{open:()=>void;locked:boolean}>;
  read:(signal:AbortSignal)=>Promise<File>;
};
type Props={example?:CutExample;disabled:boolean;latest?:Blob;anime?:AnimeClip;dialogue?:readonly CutClip[];target?:Ref<HTMLDetailsElement>;onBusy:(busy:boolean)=>void;showResult:(movie:Movie)=>ReactNode};
const control='min-h-11 rounded-lg border border-white/15 bg-white/[.04] px-2 py-2 text-xs font-medium text-slate-100 disabled:opacity-40';
const primary='min-h-12 w-full rounded-lg bg-[#ffc2a6] px-3 py-2 text-sm font-semibold text-[#241627] disabled:opacity-40';
const dropdown='mt-1 min-h-11 w-full min-w-0 max-w-full truncate rounded-lg bg-slate-800 px-2 text-base text-white';
const number=(n:number)=>n.toLocaleString('de-DE',{maximumFractionDigits:3});
const filenameOrder=new Intl.Collator('de',{numeric:true});
const label=(i:number)=>String(i+1).padStart(2,'0');
const message=(e:unknown)=>e instanceof Error?e.message:'Die Datei kann nicht verarbeitet werden.';

function Pick({text,locked,voice,onFiles}:{text:string;locked:boolean;voice?:boolean;onFiles:(files:File[])=>void}){
  return <label className={control+' relative flex items-center justify-center text-center focus-within:ring-2 focus-within:ring-white '+(locked?'opacity-40':'')}>
    {text}
    <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" disabled={locked}
      accept={voice?'audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,.m4a,.wav':'video/mp4,.mp4'} multiple={!voice}
      onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';if(files.length)onFiles(files);}}/>
  </label>;
}


export function CelCutPanel({example,disabled,latest,anime,dialogue,target,onBusy,showResult}:Props){
  const [clips,setClips]=useState<CutClip[]>([]);
  const [index,setIndex]=useState(0);
  const [voice,setVoice]=useState<Voice>();
  const [result,setResult]=useState<Movie>();
  const [backup,setBackup]=useState<Awaited<ReturnType<typeof planCutFiles>>>();
  const [issue,setIssue]=useState('');
  const [notice,setNotice]=useState('');
  const [activity,setActivity]=useState<{value:number;label:string}>();
  const active=useRef<AbortController|null>(null);
  const player=useRef<HTMLVideoElement>(null);
  const [cutRevision,renew]=useState(0);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  const n=clips.length,current=clips[index];
  const timing=n?cutList(clips):undefined;
  const recordings=checkLines(clips,Boolean(voice));
  const [name,setName]=useState('');
  useEffect(()=>{setName('');},[index,current?.file]);
  const locked=Boolean(activity)||disabled;
  const max=n>=MAX_VIDEO_SCENES;
  function change(next:CutClip[],pos:number,take:Voice|undefined){
    if(next.length)cutList(next);
    checkLines(next,Boolean(take));
    if(take&&!next.includes(take.start))throw Error('Wähle für den Ton erst einen anderen Start oder entferne die Aufnahme.');
    setClips(next);setIndex(pos);setVoice(take);setIssue('');setNotice('');setResult(undefined);setBackup(undefined);
  }
  function edit(action:number|'remove'|'copy'){
    if(locked||!current)return;
    const next=clips.slice();
    try{
      if(action==='remove'){
        next.splice(index,1);
        change(next,Math.max(0,Math.min(index,next.length-1)),voice);
        renew(n=>n+1);
      }else if(action==='copy'){
        next.splice(index+1,0,{...current});
        change(next,index+1,voice);
      }else if(next[index+action]){
        [next[index],next[index+action]]=[next[index+action],current];
        change(next,index+action,voice);
      }
    }catch(e){setIssue(message(e));}
  }
  async function run(work:(signal:AbortSignal,progress:(value:number,label:string)=>void)=>Promise<void>){
    if(disabled||active.current)return;
    const controller=new AbortController();
    active.current=controller;onBusy(true);setIssue('');setNotice('');
    setActivity({value:0,label:'Vorbereiten'});
    try{
      await work(controller.signal,(value,label)=>{
        if(active.current===controller&&!controller.signal.aborted)setActivity({value,label});
      });
    }catch(e){
      if(active.current===controller){
        if(controller.signal.aborted)setNotice('Abgebrochen. Die Auswahl ist erhalten.');
        else setIssue(message(e));
      }
    }finally{
      if(active.current===controller){active.current=null;setActivity(undefined);onBusy(false);}
    }
  }
  function add(files:File[]){
    void run(async(signal,progress)=>{
      if(files.length+n>MAX_VIDEO_SCENES)throw Error('Höchstens '+MAX_VIDEO_SCENES+' Einstellungen je Folge.');
      if(files.reduce((sum,f)=>sum+f.size,timing?.bytes??0)>MAX_VIDEO_EXPORT_BYTES)throw Error(cutTooLarge);
      const next=clips.slice();
      for(const [i,file] of files.slice().sort((a,b)=>filenameOrder.compare(a.name,b.name)).entries()){
        progress(Math.floor(100*i/files.length),'Clip '+(i+1)+' von '+files.length+' prüfen');
        try{next.push(await inspectCutClip(file,signal));cutList(next);}
        catch(e){throw Error(file.name+' · '+message(e));}
      }
      signal.throwIfAborted();
      change(next,n,voice);
      setNotice(files.length===1?'Eine Einstellung hinzugefügt.':files.length+' Einstellungen hinzugefügt.');
    });
  }
  function appendAnime(){
    if(!anime||locked||max)return;
    void run(async(signal,progress)=>{
      if(voice&&anime.voice)throw Error('Entferne zuerst die durchgehende Aufnahme oder hänge die Szene ohne Sprachaufnahme an.');
      progress(20,'Anime-Szene prüfen');
      const file=new File([anime.movie],'Nao-'+label(n)+'.mp4',{type:'video/mp4'});
      const clip:CutClip={...await inspectCutClip(file,signal),sounds:anime.sounds.slice()};
      if(anime.voice){
        await decodeCutVoice(anime.voice,signal,clip.frames);
        clip.line={role:'Nao',text:'',offset:0,file:anime.voice};
      }
      signal.throwIfAborted();
      change([...clips,clip],n,voice);
      setNotice('Anime-Szene angehängt. Die Geräusche lassen sich hier einzeln bearbeiten.');
    });
  }
  function appendDialogue(){
    if(!dialogue?.length||locked)return;
    try{
      const next=[...clips,...dialogue.map(c=>({...c}))];
      change(next,n,voice);
      setNotice('Dialog angehängt. Beim Verschieben und Duplizieren bleiben Sprache, Text und Geräusche beim Bild.');
    }catch(e){setIssue(message(e));}
  }
  function changeLine(line?:ClipLine){
    const next=clips.slice();
    next[index]={...current,line};
    change(next,index,voice?.start===current?{...voice,start:next[index]}:voice);
  }
  function putVoice(file:File){
    if(locked||!current||voice)return;
    void run(async(signal,progress)=>{
      const role=current.line?.role||name.trim()||'Stimme';
      if(!readableLine(role,36)||role.includes(':'))throw Error('Gib der Stimme einen Namen ohne Doppelpunkt.');
      const offset=current.line?.offset??0;
      progress(15,'Länge und Ton prüfen');
      await decodeCutVoice(file,signal,current.frames-offset);
      signal.throwIfAborted();
      changeLine({role,text:current.line?.text??'',offset,file});
      setNotice('Die Aufnahme bleibt bei Einstellung '+label(index)+'.');
    });
  }
  function dropVoice(){
    if(locked||!current?.line?.file)return;
    try{
      const {role,text}=current.line;
      changeLine(text?{role,text,offset:0}:undefined);
    }catch(e){setIssue(message(e));}
  }
  function subtitles(){
    try{
      triggerBrowserDownload(new Blob([dialogueSrt(clips)],{type:'text/plain;charset=utf-8'}),'ZERO-Folge.srt');
      setIssue('');setNotice('Untertitel aus der aktuellen Reihenfolge angefordert.');
    }catch(e){setIssue(message(e));}
  }
  function changeSounds(cues:SoundCue[]){
    if(locked||!current)return false;
    try{
      const changed={...current,sounds:cues.length?cues:undefined};
      const next=clips.slice();next[index]=changed;
      change(next,index,voice?.start===current?{...voice,start:changed}:voice);
      return true;
    }catch(e){setIssue(message(e));return false;}
  }
  function record(file:File){
    if(!current||locked||recordings)return;
    if(file.size<44||file.size>MAX_VIDEO_EXPORT_BYTES){setIssue('Bitte eine lesbare WAV- oder M4A-Aufnahme bis '+MAX_VIDEO_EXPORT_BYTES/1048576+' MiB wählen.');return;}
    change(clips,index,{file,start:current});
  }
  function finish(){
    void run(async(signal,progress)=>{
      const take=voice?{file:voice.file,at:clips.indexOf(voice.start)}:undefined;
      const ready=await makeCelCut(clips,take,signal,progress);
      signal.throwIfAborted();
      setResult(ready);
    });
  }
  function prepare(){
    void run(async(signal,progress)=>{
      const take=voice?{file:voice.file,at:clips.indexOf(voice.start)}:undefined;
      // The exporter already verified an unchanged recording. An unfinished
      // cut needs the same placement and decode check as a reopened project.
      if(take&&!result){
        progress(5,'Aufnahme im Schnitt prüfen');
        const list=cutList(clips);
        await voiceForCut(take.file,list.frames,list.starts[take.at],signal);
        signal.throwIfAborted();
      }
      if(recordings&&!result){
        progress(5,'Stimmen und Einsätze prüfen');
        await clipVoices(clips,signal,true);
      }
      progress(10,'Schnittliste sichern');
      const project=await planCutFiles(clips,take,signal);
      signal.throwIfAborted();
      setBackup(project);
    });
  }
  function restore(files:File[]|'cut'|'flight'|'night'|'example'){
    if(n||!files.length)return;
    void run(async(signal,progress)=>{
      let parts:File[];
      if(files==='example'){
        if(!example)return;
        progress(1,'Filmbeispiel prüfen');
        parts=[await example.read(signal)];
      }else if(files==='night'){
        progress(1,'Abend und Nacht laden');
        parts=[await readCraneSample('night',signal)];
      }else if(files==='flight'){
        progress(1,'Schnitt mit Ton laden · Teil 1 von 2');
        const first=await readCraneSample('part1',signal);
        progress(6,'Schnitt mit Ton laden · Teil 2 von 2');
        parts=[first,await readCraneSample('part2',signal)];
      }else if(files==='cut'){
        progress(1,'Stummen Schnitt laden');
        parts=[await readCraneSample('cut',signal)];
      }else parts=files;
      progress(10,'Schnittprojekt und Ton prüfen');
      const loaded=await readCutFiles(parts,signal);
      signal.throwIfAborted();
      const take=loaded.voice;
      change(loaded.clips,0,take?{file:take.file,start:loaded.clips[take.at]}:undefined);
      setNotice('Schnittprojekt mit '+loaded.clips.length+' Einstellungen geöffnet.');
    });
  }
  return <details ref={target} className="min-w-0 scroll-mt-20 rounded-2xl border border-white/10 bg-[#151925] px-4 text-sm text-slate-200 [overflow-wrap:anywhere]">
    <summary className="flex min-h-16 cursor-pointer items-center gap-3 py-3">
      <Clapperboard size={22} className="shrink-0 text-[#ffc2a6]" aria-hidden="true"/>
      <span className="grow">
        <strong className="block text-white">Einstellungen zur Folge verbinden</strong>
        <span className="text-xs text-slate-400">Originalbilder · Stimme und Geräusche · MP4</span>
      </span>
      <span aria-hidden="true" className="text-lg text-slate-400">⌄</span>
    </summary>
    <div className="space-y-3 border-t border-white/10 pb-4 pt-3">
      {dialogue?.length?<button type="button" className={primary} disabled={locked||max} onClick={appendDialogue}>
        Dialog anhängen · {dialogue.length} {dialogue.length===1?'Einstellung':'Einstellungen'}
      </button>:null}
      {!n&&example&&<example.Card locked={locked} open={()=>restore('example')}/>}
      {!n&&hasNightCut()&&<section aria-label="Abend und Nacht" className="overflow-hidden rounded-xl border border-white/10 bg-[#211f32]">
        <video playsInline controls preload="none" poster={nightFolder+'Nacht.jpg'} src={nightFilm}
          aria-label="Nao · Abend und Nacht" className="aspect-video w-full bg-black object-contain"/>
        <div className="space-y-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold leading-5 text-white">Abend und Nacht</h3>
            <span className="shrink-0 text-xs tabular-nums text-[#ffc2a6]">25 s · Full HD</span>
          </div>
          <p className="text-xs leading-5 text-slate-300">Zwei Fassungen von Naos Sprung. Vergleiche die Regie bei Abendlicht und im Mondschein.</p>
          <button type="button" className={primary} disabled={locked} onClick={()=>restore('night')}>9 Einstellungen öffnen</button>
          <div className="flex flex-wrap justify-between gap-x-3 text-xs text-[#ffceba]">
            <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={nightFilm} download>MP4 · 26,70 MB</a>
            <a className="inline-flex min-h-11 items-center underline underline-offset-4" href={nightFolder+nightFile} download>Projekt · 26,29 MB</a>
          </div>
        </div>
      </section>}
      <p className="text-xs leading-5 text-slate-300">Lade deine stummen ZERO-Zeichenfolgen in Dateinamen-Reihenfolge. Acht Clips zu je zehn Sekunden ergeben eine Folge von 80 Sekunden. Die Bilder werden ohne erneutes Kodieren verbunden.</p>
      <p className="text-xs leading-5 text-slate-400">Bis zu {MAX_VIDEO_SCENES} H.264-Clips mit je höchstens 10 Sekunden, 24 Bildern/s und einheitlichem Format in 720p oder 1080p. Schnitt und Export laufen lokal auf deinem Gerät. Sichere die Originale und den fertigen Film vor dem Neuladen.</p>
      {!n&&hasFlightSample()&&<div className="space-y-2 rounded-xl bg-black/20 p-3">
        <p className="font-semibold text-[#ffc2a6]">Der letzte Papierkranich · 16 Sekunden</p>
        <p className="text-xs leading-5 text-slate-300">6 Clips mit 63 Geräuschen. Beide Teile werden nacheinander geladen · 16,00 MB und 6,59 MB.</p>
        <button type="button" className={primary} disabled={locked} onClick={()=>restore('flight')}>Sprung mit Geräuschen öffnen</button>
      </div>}
      {!n&&hasCraneSample()&&<button type="button" className={hasFlightSample()?control+' w-full':primary} disabled={locked} onClick={()=>restore('cut')}>
        Papierkranich im Schnitt öffnen · 13,96 MB
      </button>}
      {anime&&<button type="button" className={primary} disabled={locked||max} onClick={appendAnime}>Anime-Szene anhängen</button>}
      <Pick text={n?'Weitere Clips':'Clips wählen'} locked={locked||max} onFiles={add}/>
      {!n&&<label className={control+' relative flex items-center justify-center focus-within:ring-2 focus-within:ring-white'}>
        Schnittprojekt öffnen
        <input type="file" multiple disabled={locked} className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value='';restore(files);}}/>
      </label>}
      {latest&&<button type="button" className={control+' w-full'} disabled={locked||max} onClick={()=>{
        add([new File([latest],'Zeichenfolge-'+label(n)+'.mp4',{type:'video/mp4'})]);
      }}>Letzte Zeichenfolge übernehmen</button>}
      {timing&&current&&<>
        <div className="rounded-lg bg-black/20 p-3">
          <p className="font-semibold text-[#ffc2a6]">{n} {n===1?'Einstellung':'Einstellungen'} · {number(timing.seconds)} s · {timing.frames} Bilder</p>
          <div className="my-2 flex h-2 gap-px overflow-hidden rounded-sm" aria-hidden="true">{clips.map((c,i)=>
            <span key={i} style={{flex:c.frames}} className={i===index?'bg-[#ffc2a6]':'bg-slate-500'}/>)}</div>
          <p className="text-xs text-slate-300">{timing.width} × {timing.height} · {number(timing.bytes/1e6)} MB vor dem Schnitt</p>
        </div>
        <label className="block text-xs text-slate-300">Einstellung auswählen
          <select aria-label="Einstellung auswählen" className={dropdown} disabled={locked} value={index} onChange={e=>{setIndex(+e.target.value);setNotice('');setIssue('');}}>
            {clips.map((c,i)=><option key={i} value={i}>{label(i)} · {c.line?c.line.role+' · ':''}{c.file.name}</option>)}
          </select>
        </label>
        <p className="text-xs leading-5 text-slate-300">Beginn bei {number(timing.starts[index]/fps)} s · {current.frames} Bilder · {number(current.frames/fps)} s</p>
        {!activity&&<CelVideoPlayer file={current.file} name="Gewählte Einstellung" muted compact playerRef={player}/>}
        {timing.seconds<=MAX_SPOKEN_FRAME_SECONDS&&<CelSoundPanel key={cutRevision+'-'+index} player={player} clip={current}
          start={timing.starts[index]} locked={locked} change={changeSounds}/>}
        {timing.effects>0&&<p className="text-xs text-[#ffc2a6]">{timing.effects} {timing.effects===1?'Geräusch':'Geräusche'} im Film. Beim Duplizieren und Entfernen gehören sie zum Clip.</p>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={locked||index===0} className={control} onClick={()=>edit(-1)}>Früher</button>
          <button type="button" disabled={locked||index===n-1} className={control} onClick={()=>edit(1)}>Später</button>
          <button type="button" disabled={locked||max} className={control} onClick={()=>edit('copy')}>Duplizieren</button>
          <button type="button" disabled={locked} className={control} onClick={()=>edit('remove')}>Clip entfernen</button>
        </div>
        {current.line?.text&&<p className="rounded-lg bg-black/20 p-3 text-sm text-slate-200">
          <strong className="text-[#ffc2a6]">{current.line.role}</strong> · {current.line.text}
        </p>}
        {!voice&&timing.seconds<=MAX_SPOKEN_FRAME_SECONDS&&<div className="space-y-2 border-t border-white/10 pt-3">
          <strong className="block text-white">Stimme für Einstellung {label(index)}</strong>
          {recordings>0&&<p className="text-xs text-[#ffc2a6]">{recordings} von {n} Einstellungen mit eigener Aufnahme</p>}
          {current.line?.file?<div className="space-y-2">
            <p className="text-xs">{current.line.role} · Einsatz bei {number((timing.starts[index]+current.line.offset)/fps)} s</p>
            {!activity&&<VoicePreview file={current.line.file}/>}
            <button type="button" className={control+' w-full'} disabled={locked} onClick={dropVoice}>Clip-Stimme entfernen</button>
          </div>:!current.line&&<label className="block text-xs">Rollenname
            <input className="mt-1 min-h-11 w-full rounded-lg bg-slate-800 px-3 text-base" disabled={locked} value={name}
              placeholder="Stimme" maxLength={36} onChange={e=>setName(e.target.value)}/>
          </label>}
          <Pick text={current.line?.file?'Clip-Stimme wechseln':'Stimme für diesen Clip'} locked={locked} voice onFiles={files=>putVoice(files[0])}/>
          <p className="text-xs leading-5 text-slate-400">WAV oder M4A bis {number((current.frames-(current.line?.offset??0))/fps)} s. Der Schnitt ändert nur den Ton. Für neue Mundbewegungen erst die Dialogzeile neu drehen.</p>
        </div>}
        {clips.some(c=>c.line?.text)&&<button type="button" className={control+' w-full'} disabled={locked} onClick={subtitles}>Untertitel der Folge · SRT</button>}
        {!recordings&&<div className="space-y-2 border-t border-white/10 pt-3">
          <strong className="block text-white">Durchgehende Aufnahme</strong>
          <p className="text-xs leading-5 text-slate-400">Eine WAV- oder M4A-Datei für mehrere Einstellungen. Sie beginnt mit dem gewählten Clip. Mit Ton sind bis zu {MAX_SPOKEN_FRAME_SECONDS} Sekunden möglich.</p>
          <Pick text={voice?'Aufnahme wechseln':'Sprachaufnahme wählen'} locked={locked||timing.seconds>MAX_SPOKEN_FRAME_SECONDS} voice onFiles={files=>record(files[0])}/>
          {voice&&<>
            <p className="text-xs">{voice.file.name}</p>
            {!activity&&<VoicePreview file={voice.file}/>}
            <label className="block text-xs">Stimme einsetzen ab
              <select aria-label="Stimme einsetzen ab" className={dropdown} value={clips.indexOf(voice.start)} disabled={locked}
                onChange={e=>change(clips,index,{...voice,start:clips[+e.target.value]})}>
                {clips.map((_,i)=><option value={i} key={i}>Einstellung {label(i)} · {number(timing.starts[i]/fps)} s</option>)}
              </select>
            </label>
            <button type="button" disabled={locked} className={control+' w-full'} onClick={()=>change(clips,index,undefined)}>Aufnahme entfernen</button>
          </>}
        </div>}
        {!activity&&<button type="button" className={primary} disabled={locked||Boolean(voice&&timing.seconds>MAX_SPOKEN_FRAME_SECONDS)} onClick={finish}>{voice||recordings||timing.effects?'Folge mit Ton erstellen':'Stumme Folge erstellen'}</button>}
        {voice&&timing.seconds>MAX_SPOKEN_FRAME_SECONDS&&<p role="alert">Bitte die Folge kürzen oder die Aufnahme entfernen.</p>}
      </>}
      {activity&&<div className="space-y-2">
        <p role="status">{activity.label}</p>
        <progress value={activity.value} max="100" className="w-full"/>
        <button type="button" className={control+' w-full'} onClick={()=>active.current?.abort()}>Schnitt abbrechen</button>
      </div>}
      {issue&&<p role="alert" className="text-xs leading-5 text-amber-100">{issue}</p>}
      {notice&&<p role="status" className="text-xs text-slate-300">{notice}</p>}
      {result&&!activity&&<div className="space-y-2 border-t border-white/10 pt-3">
        <p className="text-xs text-emerald-100">Alle H.264-Bilddaten stimmen mit den Originalen überein.</p>
        {showResult(result)}
      </div>}
      {n>0&&!activity&&<div className="space-y-2 border-t border-white/10 pt-3">
        <p className="text-xs leading-5 text-slate-300">Sichere deinen Schnitt jederzeit als .zero-Datei. Originalclips, Dialoge, Geräusche und Aufnahmen sind enthalten. Ältere JSON-Projekte öffnest du mit allen Teilen zusammen.</p>
        {!backup?<button type="button" className={control+' w-full'} disabled={locked} onClick={()=>prepare()}>Schnittprojekt vorbereiten</button>:<>
          <button type="button" className={control+' w-full'} disabled={locked} onClick={()=>{
            try{
              const status=triggerBrowserDownload(backup.blob,backup.name);
              setIssue('');setNotice(status==='opened'?'Im neuen Tab geöffnet.':'Download des Schnittprojekts angefordert.');
            }catch{setIssue('Bitte den Download erneut versuchen.');}
          }}>Schnittprojekt laden · {number(backup.blob.size/1e6)} MB</button>
        </>}
      </div>}
    </div>
  </details>;
}
