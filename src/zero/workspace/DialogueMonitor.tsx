import {useEffect,useRef,useState} from 'react';
import {Play,Square} from 'lucide-react';
import {fps} from '../studio/celAnimation.ts';
import {freshCutMix} from '../studio/celCutAudio.ts';
import {clipVoices} from '../studio/celLines.ts';
import {overlaySounds} from '../studio/celFoley.ts';
import {dialogueStage} from '../studio/paper/conversation.mjs';
import {adjustTrack,framings,type directScript,type Script,type Track} from '../studio/paperDialogue.ts';
import {mouthNames,type Tweak} from '../studio/paperPerformance.ts';

type Plan=ReturnType<typeof directScript>;
type Props={book:Script;plan:Plan;index:number;disabled:boolean;onPlay:(playing:boolean)=>void;onTrack:(track:Track)=>void};
type Playback={abort:AbortController;context?:AudioContext;source?:AudioBufferSourceNode;raf?:number};
const button='min-h-11 flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2 text-xs font-semibold text-slate-100 disabled:opacity-40';
function release(t:Playback){
  t.abort.abort();
  if(t.raf!==undefined)cancelAnimationFrame(t.raf);
  try{t.source?.stop();}catch{/* stopped before the first sample */}
  t.source?.disconnect();
  void t.context?.close().catch(()=>{});
}

/** One live stage at a time. Use the same decoded voices and sample clock
 * as the exported mix. Skip preview frames on slow devices, never audio. */
export function DialogueMonitor({book,plan,index,disabled,onPlay,onTrack}:Props){
  const area=useRef<HTMLCanvasElement>(null);
  const player=useRef<Playback|undefined>(undefined);
  const [issue,warn]=useState('');
  const [mode,setMode]=useState<'ready'|'loading'|'playing'>('ready');
  const [position,setPosition]=useState({index,frame:0});
  const busy=mode!=='ready';
  const shot=plan.shots[position.index]??plan.shots[index];
  const draw=useRef<ReturnType<typeof dialogueStage>|undefined>(undefined);
  const frame=Math.min(position.frame,shot.frames-1);
  const voice=book.lines[index].track;
  const relative=frame-shot.line.offset;
  const editable=voice&&relative>=0&&relative<voice.mouth.length;
  const correction=voice?.tweaks?.find(t=>t.frame===relative);
  const setVoiceFrame=(n:number)=>setPosition({index,frame:n+shot.line.offset});
  function stop(){
    if(player.current){release(player.current);player.current=undefined;}
    onPlay(false);setMode('ready');
  }
  useEffect(()=>{
    const visibility=()=>{if(document.hidden&&player.current)stop();};
    document.addEventListener('visibilitychange',visibility);
    return ()=>{
      document.removeEventListener('visibilitychange',visibility);
      if(player.current){release(player.current);player.current=undefined;onPlay(false);}
    };
  },[onPlay]);
  useEffect(()=>{
    if(disabled&&player.current)stop();
  },[disabled]);
  useEffect(()=>{
    if(!area.current)return;
    warn('');
    try{draw.current=dialogueStage(area.current,book,shot);}
    catch{stop();warn('Die Vorschau braucht mehr freien Grafikspeicher.');}
    return ()=>{draw.current?.dispose();draw.current=undefined;};
  },[book,shot]);
  useEffect(()=>{
    try{draw.current?.draw(frame);}
    catch{stop();warn('Das Vorschaubild konnte nicht gezeichnet werden.');}
  },[book,shot,frame]);
  async function play(all:boolean){
    if(disabled||player.current)return;
    const token:Playback={abort:new AbortController()};
    player.current=token;
    const signal=token.abort.signal;
    onPlay(true);warn('');setMode('loading');
    const shots=all?plan.shots:[plan.shots[index]];
    const count=all?plan.frames:shots[0].frames;
    setPosition({index:shots[0].index,frame:0});
    try{
      const voices=shots.some(s=>s.line.file),sound=shots.some(s=>s.sounds.length);
      let clock=()=>performance.now()/1000;
      if(voices||sound){
        const context=token.context=new AudioContext();
        await context.resume();
        signal.throwIfAborted();
        const mix=voices?await clipVoices(shots,signal):await freshCutMix(count,signal);
        if(!mix)throw Error('Die Vorschau konnte den Dialog nicht mischen.');
        if(sound)await overlaySounds(mix,shots,voices,signal);
        signal.throwIfAborted();
        const source=token.source=context.createBufferSource();
        source.buffer=mix;
        source.connect(context.destination);
        clock=()=>context.currentTime;
      }
      signal.throwIfAborted();
      setMode('playing');
      const start=clock()+.075;
      token.source?.start(start);
      let i=0,previous=-1;
      const paint=()=>{
        if(signal.aborted)return;
        const f=Math.max(0,Math.floor((clock()-start)*fps));
        if(f>=count){stop();setPosition({index,frame:0});return;}
        if(f!==previous){
          while(i+1<shots.length&&f>=shots[i+1].start-shots[0].start)i++;
          setPosition({index:shots[i].index,frame:f+shots[0].start-shots[i].start});
          previous=f;
        }
        token.raf=requestAnimationFrame(paint);
      };
      paint();
    }catch(error){
      if(!signal.aborted){stop();setPosition({index,frame:0});warn(error instanceof Error?error.message:'Bitte die Vorschau erneut starten.');}
    }
  }
  return <section aria-label="Dialogvorschau" className="space-y-2">
    <canvas ref={area} width={640} height={360} className="block aspect-video w-full rounded-lg bg-black" aria-label="Livebild der Dialogszene"/>
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="truncate font-semibold text-[#ffc2a6]">{shot.index+1} · {shot.line.role} · {framings[shot.camera]}</span>
      <span className="shrink-0 tabular-nums text-slate-300">{frame+1} / {shot.frames}</span>
    </div>
    <input className="block h-8 w-full accent-[#ffc2a6]" type="range" min={0} max={shot.frames-1} value={frame} disabled={disabled||busy}
      aria-label="Dialogbild" aria-valuetext={'Bild '+(frame+1)} onChange={e=>setPosition({index,frame:+e.target.value})}/>
    <div className="flex gap-2">
      {busy?<button type="button" className={button} onClick={()=>{stop();setPosition({index,frame:0});}}>
        <Square size={15}/>{mode==='loading'?'Vorbereitung abbrechen':'Vorschau stoppen'}</button>:<>
        <button type="button" className={button} disabled={disabled} onClick={()=>void play(true)}><Play size={15}/>Dialog abspielen</button>
        <button type="button" className={button} disabled={disabled} onClick={()=>void play(false)}>Nur Zeile {index+1}</button>
      </>}
    </div>
    {voice&&!busy&&shot.index===index&&['pair','reverse','close'].includes(shot.camera)&&
      <details className="rounded-xl border border-white/10 px-3 text-xs leading-5 text-slate-300">
        <summary className="cursor-pointer py-3 font-semibold text-slate-100">
          Lippen bearbeiten · {voice.clock?'Lautzeiten':'Tonanalyse'}
        </summary>
        <div className="space-y-2 pb-3">
          <p>{voice.clock?'Die Aufnahme liefert die Lautzeiten.':'ZERO schätzt die Lippenform aus dem Ton.'} Korrekturen gelten für ein Bild dieser Aufnahme.</p>
          <div className="flex items-center gap-2">
            <button type="button" className={button} disabled={disabled||!editable||relative===0}
              onClick={()=>setVoiceFrame(relative-1)}>−1 Bild</button>
            <button type="button" className={button} disabled={disabled}
              onClick={()=>setVoiceFrame(Math.max(0,voice.mouth.findIndex(p=>p.opening>.06)))}>Zum Wort</button>
            <button type="button" className={button} disabled={disabled||!editable||relative>=voice.mouth.length-1}
              onClick={()=>setVoiceFrame(relative+1)}>+1 Bild</button>
          </div>
          {editable?<label className="block">
            Mundstellung · Bild {frame+1}
            <select className="mt-1 block min-h-11 w-full rounded-lg border border-white/15 bg-[#1a1e2b] px-2 text-sm text-white"
              aria-label="Mundstellung im Dialogbild" disabled={disabled} value={correction?.pose??'auto'}
              onChange={e=>onTrack(adjustTrack(voice,relative,e.target.value as Tweak['pose']|'auto'))}>
              <option value="auto">Automatisch</option>
              {Object.entries(mouthNames).map(([v,name])=><option key={v} value={v}>{name}</option>)}
            </select>
          </label>:<p>Die Aufnahme läuft von Bild {shot.line.offset+1} bis {shot.line.offset+voice.mouth.length}.</p>}
          {Boolean(voice.tweaks?.length)&&<label className="block">Zu einer Korrektur springen
            <select className="mt-1 block min-h-11 w-full rounded-lg border border-white/15 bg-[#1a1e2b] px-2 text-sm text-white"
              aria-label="Korrigiertes Bild" disabled={disabled} value={correction?.frame??''}
              onChange={e=>{if(e.target.value!=='')setVoiceFrame(Number(e.target.value));}}>
              <option value="" disabled>Bild wählen</option>
              {voice.tweaks?.map(t=><option key={t.frame} value={t.frame}>{t.frame+shot.line.offset+1} · {mouthNames[t.pose]}</option>)}
            </select>
          </label>}
        </div>
      </details>}
    {issue&&<p role="alert" className="text-xs text-amber-100">{issue}</p>}
  </section>;
}
