import { useEffect,useRef,useState } from 'react';
import { savedRoleSamples,type SavedCast,type SavedRole } from '../memory/seriesRoles.ts';
import { drawNarrativeScene3d } from '../../../lib/narrativeScene3d.ts';

type Props={cast:SavedCast;disabled:boolean;selected:string;available:string[];onConfirm:(role:string)=>void};
type Samples=NonNullable<Awaited<ReturnType<typeof savedRoleSamples>>>;

function Portrait({id,name}:{id:string;name:string}) {
  const view=useRef<HTMLCanvasElement>(null);
  const [unavailable,setUnavailable]=useState(false);
  useEffect(()=>{
    try {
      const blank=document.createElement('canvas');
      blank.width=360;blank.height=640;
      const frame=blank.getContext('2d'),target=view.current?.getContext('2d');
      const other=id==='partner'?'second':'partner';
      if(!frame || !target || !drawNarrativeScene3d(frame,360,640,.52,'Sie spricht. Renderstil: Raum 3D. Ensemble: dialog.',20,
          'Funkraum','',0,undefined,[id,other],{speakerId:id,amplitude:0,turnProgress:.4,shot:{actorId:id,progress:.45}},'Nacht')) {
        setUnavailable(true);return;
      }
      target.drawImage(blank,20,115,256,320,0,0,192,240);
    } catch {setUnavailable(true);}
  },[id]);
  if(unavailable)return null;
  return <canvas aria-label={'3D-Referenz für '+name} role="img" width={192} height={240}
    className="w-24 rounded-md border border-white/10" ref={view}/>;
}

function Comparison({role}:{role:SavedRole}){
  const [samples,setSamples]=useState<Samples|null>();
  const [playing,setPlaying]=useState(0);
  useEffect(()=>{
    const ac=new AbortController();
    setSamples(undefined);setPlaying(0);
    savedRoleSamples(role,ac.signal).then(result=>{
      if(!ac.signal.aborted)setSamples(result??null);
    },()=>{if(!ac.signal.aborted)setSamples(null);});
    return ()=>ac.abort();
  },[role]);
  const active=samples?.samples[playing];
  return <div className="space-y-2">
    <div className="flex items-start gap-3">
      <Portrait key={role.speakerId} id={role.speakerId} name={role.name}/>
      <div className="min-w-0 break-words">
        <p className="text-sm font-bold text-white">{role.name}</p>
        <p className="text-xs text-sky-200">{role.voice==='thorsten'?'Piper · Thorsten':'eSpeak · '+role.voice.toUpperCase()}</p>
        <p className="mt-1 text-xs text-slate-300">{role.films.length===1?'In einer Folge besetzt':'In '+role.films.length+' Folgen gleich besetzt'}</p>
        <p className="text-[11px] leading-relaxed text-slate-400">3D-Referenz aus der Figuren-ID</p>
      </div>
    </div>
    {samples===null && <p className="text-xs text-amber-100">Keine eindeutig zugeordnete, geprüfte Aufnahme verfügbar.</p>}
    {samples && active && <>
      {samples.samples.length===2 && <div className="flex flex-wrap gap-2">
        {['Erste Folge','Jüngste Folge'].map((title,i)=><button type="button" key={title} aria-pressed={i===playing}
          className="min-h-[44px] rounded-lg border border-sky-300/30 px-2 text-xs aria-pressed:bg-sky-200 aria-pressed:text-slate-950"
          onClick={()=>setPlaying(i)}>{title}</button>)}
      </div>}
      <p className="break-words text-xs text-slate-300">{active.title}</p>
      <p className="break-words text-sm text-slate-100">„{active.text}“</p>
      <audio key={playing} controls preload="metadata" className="w-full min-w-0" aria-label={'Gespeicherte Aufnahme von '+role.name} src={active.url}/>
      {samples.samples.length===2 && <p className="text-xs text-sky-200">{samples.repeated
        ? 'Derselbe Satz und dieselbe Audiodatei in beiden Folgen.'
        : 'Zwei getrennte Aufnahmen. Vergleiche die Stimmen beim Anhören.'}</p>}
    </>}
  </div>;
}

export function SeriesCastPanel({cast,disabled,selected,available,onConfirm}:Props){
  const [open,setOpen]=useState(false);
  const [id,setId]=useState('');
  useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
  if(cast.issue)return <p className="text-sm text-amber-100">{cast.issue}</p>;
  const neural=cast.roles.find(r=>r.voice==='thorsten');
  const current=cast.roles.find(r=>r.speakerId===id)??neural??cast.roles[0];
  if(!current)return null;
  const choice=neural && available[0];
  return <section aria-label="Gespeicherte Serienbesetzung" className="space-y-2 rounded-xl border border-sky-200/20 bg-slate-950/60 p-3 text-slate-200">
    {neural && <p className="text-xs leading-relaxed text-slate-300">
      In dieser Serie gehört Thorsten zu {neural.name}. {choice
        ? selected===choice?'Die Rolle ist für die neue Folge bestätigt.':'Bestätige die Stimme vor der Produktion einer neuen Folge.'
        : 'Ohne eigenen Dialog bleibt die Stimme für diese Figur reserviert.'}
    </p>}
    {choice && selected!==choice && <button type="button" disabled={disabled}
      onClick={()=>onConfirm(choice)} className="min-h-[44px] w-full rounded-lg bg-sky-200 px-2 text-sm font-semibold text-slate-950 disabled:opacity-50">
      Thorsten für {choice} bestätigen
    </button>}
    <button type="button" aria-expanded={open} disabled={disabled}
      onClick={()=>setOpen(!open)} className="min-h-[44px] w-full text-sm font-semibold text-sky-200 underline disabled:opacity-50">
      {open?'Vergleich schließen':'Figuren und Stimmen vergleichen'}
    </button>
    {open && !disabled && <>
      <label className="block space-y-1 text-xs">
        <span>Gespeicherte Figur</span>
        <select className="zero-field w-full min-w-0 px-3" value={current.speakerId} onChange={event=>setId(event.target.value)}>
          {cast.roles.map(r=><option key={r.speakerId} value={r.speakerId}>{r.name}</option>)}
        </select>
      </label>
      <Comparison key={current.speakerId} role={current}/>
    </>}
  </section>;
}
