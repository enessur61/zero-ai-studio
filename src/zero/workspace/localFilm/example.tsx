import {useEffect,useRef,useState} from 'react';
import {Play} from 'lucide-react';
import {triggerBrowserDownload} from '../../../../lib/videoExport.ts';
import {CelVideoPlayer} from '../CelVideoPlayer.tsx';
import type {CutExample} from '../CelCutPanel.tsx';
import {readExample,type ExampleFile} from './files.ts';

declare const __ZERO_FILM_EXAMPLE__:{film:ExampleFile;project:ExampleFile}|null;
const bundled=__ZERO_FILM_EXAMPLE__;
const action='flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-2 text-sm text-slate-100 disabled:opacity-50';

function ExampleCard({open,locked}:{open:()=>void;locked:boolean}){
  const [movie,setMovie]=useState<File>();
  const [loading,setLoading]=useState(false);
  const [issue,warn]=useState('');
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);

  async function view(){
    if(!bundled||active.current||locked)return;
    const token=new AbortController();
    active.current=token;
    setLoading(true);warn('');
    try{
      const file=await readExample(bundled.film,token.signal);
      if(!token.signal.aborted)setMovie(file);
    }catch(error){
      if(!token.signal.aborted)warn(error instanceof Error?error.message:'Bitte erneut versuchen.');
    }finally{
      if(active.current===token){active.current=null;setLoading(false);}
    }
  }
  return <section aria-label="Abend und Nacht" className="overflow-hidden rounded-xl border border-white/10 bg-[#211f32]">
    {movie?<CelVideoPlayer file={movie} name="Nao · Abend und Nacht" muted={false}/>:<button type="button" disabled={locked||loading}
      aria-label="Film laden" onClick={()=>void view()} className="relative block aspect-video w-full bg-black">
      <img src="./sample/Nacht.jpg" className="h-full w-full object-cover" alt=""/>
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="flex items-center gap-2 rounded-full bg-black/70 px-4 py-3 text-xs font-medium text-white">
          {!loading&&<Play size={16} fill="currentColor" aria-hidden="true"/>}
          {loading?'Film wird geprüft …':'Film laden · 26,70 MB'}
        </span>
      </span>
    </button>}
    <div className="space-y-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="font-semibold text-white">Abend und Nacht</h2>
        <span className="text-xs tabular-nums text-[#ffc2a6]">25 s · Full HD</span>
      </div>
      {loading&&<button type="button" className={action} onClick={()=>active.current?.abort()}>Laden abbrechen</button>}
      {movie&&<button type="button" className={action} onClick={()=>{
        try{triggerBrowserDownload(movie,movie.name);}
        catch{warn('Bitte das Speichern erneut versuchen.');}
      }}>Original-MP4 sichern</button>}
      {issue&&<p role="alert" className="text-xs text-amber-100">{issue}</p>}
      <button type="button" className="min-h-12 w-full rounded-lg bg-[#ffc2a6] px-2 font-semibold text-[#241627] disabled:opacity-50"
        disabled={locked||loading} onClick={open}>9 Einstellungen öffnen</button>
    </div>
  </section>;
}
export const example:CutExample|undefined=bundled?{
  Card:ExampleCard,
  read:signal=>readExample(bundled.project,signal),
}:undefined;
