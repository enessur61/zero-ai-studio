import {useEffect,useRef,useState,type RefObject} from 'react';
import {fps} from '../studio/celAnimation.ts';
import {rate} from '../studio/celCutAudio.ts';
import {sounds,maxCues,renderSound,type SoundCue,type SoundKind} from '../studio/celFoley.ts';
import type {CutClip} from '../studio/celCut.ts';

const button='min-h-11 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-xs font-medium text-slate-100 disabled:opacity-40';
const idle:SoundCue={kind:'step',frame:0,level:60,pan:0};
const time=(n:number)=>(n/fps).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:3})+' s';
type Props={player:RefObject<HTMLVideoElement|null>;clip:CutClip;start:number;locked:boolean;change:(cues:SoundCue[])=>boolean};

export function CelSoundPanel({player,clip,start,locked,change}:Props){
  const [draft,set]=useState<SoundCue>(idle);
  const [edit,select]=useState(-1);
  const [playing,play]=useState(false);
  const [message,warn]=useState('');
  const context=useRef<AudioContext|null>(null);
  const details=useRef<HTMLDetailsElement>(null);
  const n=clip.frames;
  const list=clip.sounds??[];
  const stop=()=>{
    const active=context.current;
    context.current=null;
    if(active)void active.close().catch(()=>{});
    play(false);
  };
  useEffect(()=>{
    const parent=details.current?.parentElement?.closest('details');
    const toggle=()=>{if(!parent?.open)stop();};
    const hide=()=>{if(document.hidden)stop();};
    parent?.addEventListener('toggle',toggle);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      document.removeEventListener('visibilitychange',hide);
      parent?.removeEventListener('toggle',toggle);
      const old=context.current;context.current=null;
      if(old)void old.close().catch(()=>{});
    };
  },[]);
  useEffect(()=>{set(idle);select(-1);warn('');stop();},[clip.file,start]);
  useEffect(()=>{if(locked)stop();},[locked]);

  function update(patch:Partial<SoundCue>){
    stop();warn('');set(old=>({...old,...patch}));
  }
  function jump(frame:number,entry?:SoundCue){
    update({...entry,frame});
    const v=player.current;
    if(!v||v.readyState<1){warn('Der Bildregler ist gesetzt. Wenn die Vorschau geladen ist, kannst du das Bild ansehen.');return;}
    v.pause();
    // Seek inside the desired presentation interval to avoid keyframe
    // rounding at a boundary. The audio onset itself is on its first sample.
    try{v.currentTime=(frame+.25)/fps;}catch{warn('Der Player konnte das Bild nicht ansteuern.');}
  }
  function takeFrame(){
    const v=player.current;
    if(!v||v.readyState<1||v.seeking||!Number.isFinite(v.currentTime)){
      warn('Bitte warte, bis der Player das Bild geladen hat.');return;
    }
    v.pause();
    jump(Math.max(0,Math.min(n-1,Math.floor(v.currentTime*fps+.0001))));
  }
  async function audition(){
    if(playing){stop();return;}
    warn('');
    let ctx:AudioContext|undefined;
    try{
      ctx=new AudioContext();
      context.current=ctx;
      play(true);
      await ctx.resume();
      if(context.current!==ctx)return;
      const {samples,left,right}=renderSound(draft,n);
      const buffer=ctx.createBuffer(2,samples.length,rate);
      const a=buffer.getChannelData(0),b=buffer.getChannelData(1);
      for(let i=0;i<samples.length;i++){a[i]=samples[i]*left;b[i]=samples[i]*right;}
      const source=ctx.createBufferSource();
      source.buffer=buffer;
      source.connect(ctx.destination);
      source.onended=()=>{if(context.current===ctx)stop();};
      source.start();
    }catch{
      if(!ctx||context.current===ctx){
        stop();warn('Das Geräusch lässt sich hier gerade nicht vorhören.');
      }
    }
  }
  function save(remove=false){
    if(locked)return;
    const updated=list.slice();
    if(remove){
      if(!list[edit])return;
      updated.splice(edit,1);
    }else if(edit<0)updated.push(draft);
    else updated[edit]=draft;
    updated.sort((a,b)=>a.frame-b.frame);
    stop();
    if(change(updated)){
      select(-1);
      warn(remove?'Geräusch entfernt.':sounds[draft.kind]+' auf Bild '+(draft.frame+1)+' gesetzt.');
    }else warn('');
  }
  return <details ref={details} onToggle={e=>{if(!e.currentTarget.open)stop();}}
    className="min-w-0 rounded-xl border border-white/10 bg-black/10 px-3 text-xs leading-5 text-slate-300">
    <summary className="min-h-12 cursor-pointer py-3.5 text-sm font-medium text-white">Geräusche zum Bild{list.length?' · '+list.length:''}</summary>
    <div className="space-y-2 pb-3">
      <p>Wähle oben den Moment oder stelle hier das Bild ein. Jedes Geräusch folgt seinem Clip und endet spätestens mit ihm.</p>
      <button type="button" className={button+' w-full'} disabled={locked} onClick={takeFrame}>Bild aus dem Player übernehmen</button>
      <div className="flex flex-wrap justify-between gap-1 tabular-nums text-[#ffcead]">
        <span>Bild {draft.frame+1} / {n}</span><span>Im Film bei {time(start+draft.frame)}</span>
      </div>
      <div className="grid min-w-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2">
        <button type="button" aria-label="Geräusch ein Bild früher" className={button} disabled={locked||draft.frame===0} onClick={()=>jump(draft.frame-1)}>−1</button>
        <input aria-label="Bild für das Geräusch" type="range" min={1} max={n} value={draft.frame+1} disabled={locked||n===1}
          onChange={e=>jump(+e.target.value-1)} className="h-10 min-w-0 w-full accent-[#ffc2a6]"/>
        <button type="button" aria-label="Geräusch ein Bild später" className={button} disabled={locked||draft.frame===n-1} onClick={()=>jump(draft.frame+1)}>+1</button>
      </div>
      <label className="block">Geräusch
        <select aria-label="Geräusch auswählen" className="block min-h-11 min-w-0 w-full max-w-full truncate rounded-lg bg-slate-800 px-2 text-base text-white"
          disabled={locked} value={draft.kind} onChange={e=>update({kind:e.target.value as SoundKind})}>
          {Object.entries(sounds).map(([key,title])=><option key={key} value={key}>{title}</option>)}
        </select>
      </label>
      <label className="block">Lautstärke · {draft.level} %
        <input type="range" aria-label="Lautstärke des Geräuschs" min={1} max={100} disabled={locked} value={draft.level} className="block h-9 w-full accent-[#ffc2a6]" onChange={e=>update({level:+e.target.value})}/>
      </label>
      <label className="block">Richtung · {draft.pan?Math.abs(draft.pan)+' % '+(draft.pan>0?'rechts':'links'):'Mitte'}
        <input type="range" aria-label="Richtung des Geräuschs" min={-100} max={100} disabled={locked} value={draft.pan} className="block h-9 w-full accent-[#ffc2a6]" onChange={e=>update({pan:+e.target.value})}/>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={button} disabled={locked} onClick={()=>void audition()}>{playing?'Ton stoppen':'Vorhören'}</button>
        <button type="button" className={button+' text-[#ffc2a6]'} disabled={locked||edit<0&&list.length>=maxCues} onClick={()=>save()}>{edit>=0?'Änderung übernehmen':'Geräusch einfügen'}</button>
        {edit>=0&&<>
          <button type="button" className={button} disabled={locked} onClick={()=>{select(-1);update(idle);}}>Abbrechen</button>
          <button type="button" className={button} disabled={locked} onClick={()=>save(true)}>Geräusch löschen</button>
        </>}
      </div>
      {message&&<p role="status">{message}</p>}
      <p className="text-slate-400">Lokal erzeugte Geräusche. Während einer Sprachaufnahme wird der Hintergrund bei lauten Silben leiser. Bis zu {maxCues} Geräusche je Clip.</p>
      {list.length>0&&<div className="max-h-44 space-y-1 overflow-y-auto" role="group" aria-label="Geräusche dieser Einstellung">
        {list.map((c,i)=><button type="button" key={c.frame+'-'+c.kind} className={button+' flex w-full flex-wrap items-center justify-between gap-1 text-left aria-pressed:border-[#ffc2a6]'}
          aria-pressed={i===edit} disabled={locked} onClick={()=>{select(i);jump(c.frame,c);}}>
          <span>{sounds[c.kind]}</span><span>Bild {c.frame+1} · {c.level} %</span>
        </button>)}
      </div>}
    </div>
  </details>;
}
