import {useEffect,useRef,useState} from 'react';
import {Pause,Play,SkipBack,SkipForward} from 'lucide-react';
import {makePencilTest,previewFrame} from '../studio/pencilTest.ts';
import {fps,type Sheet} from '../studio/celAnimation.ts';

const button='min-h-11 rounded-lg border border-white/15 bg-white/5 px-2 text-xs font-medium text-slate-100 disabled:opacity-40';
type Test=Awaited<ReturnType<typeof makePencilTest>>;

function Playback({test,choose,close}:{test:Test;choose:(drawing:number)=>void;close:()=>void}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [cursor,seek]=useState(0);
  const position=useRef(cursor);
  const [speed,rate]=useState(1);
  const [playing,play]=useState(false);
  const {plan}=test;
  const index=plan.frames[cursor];
  const last=plan.count-1;

  useEffect(()=>{
    canvas.current?.getContext('2d')?.putImageData(test.frames[index],0,0);
  },[test,index]);

  useEffect(()=>{
    if(!playing)return;
    const start=performance.now();
    const from=position.current;
    let id:number;
    function frame(){
      const ms=Math.max(0,performance.now()-start);
      const next=previewFrame(from,ms,speed,plan.count);
      seek(next);
      if(ms*speed*fps/1000>=plan.count-from){play(false);return;}
      id=requestAnimationFrame(frame);
    }
    id=requestAnimationFrame(frame);
    return ()=>cancelAnimationFrame(id);
  },[playing,speed,plan]);

  useEffect(()=>{position.current=cursor;},[cursor]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden)play(false);};
    document.addEventListener('visibilitychange',hide);
    return ()=>document.removeEventListener('visibilitychange',hide);
  },[]);
  const jump=(n:number)=>{play(false);seek(n);};
  return <div className="space-y-2">
    <canvas ref={canvas} width={test.width} height={test.height} aria-label="Bewegung der Zeichnungen"
      className="mx-auto max-h-80 w-full rounded-lg bg-black object-contain"/>
    <div className="flex flex-wrap justify-between gap-1 text-xs tabular-nums text-slate-300">
      <span>Bild {cursor+1} / {plan.count}</span><span>Zeichnung {index+1}</span>
      <span>{(cursor/fps).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})} s</span>
    </div>
    <input type="range" min={1} max={plan.count} value={cursor+1} aria-label="Einzelbild im Bewegungstest"
      onChange={event=>jump(+event.currentTarget.value-1)} className="h-8 w-full accent-[#ffc2a6]"/>
    <div className="grid grid-cols-[44px_1fr_44px] gap-1.5">
      <button type="button" className={button+' grid place-items-center'} disabled={cursor===0} aria-label="Ein Bild zurück" onClick={()=>jump(cursor-1)}><SkipBack size={16}/></button>
      <button type="button" className={button+' flex items-center justify-center gap-1.5'} onClick={()=>{
        if(!playing&&cursor===last){position.current=0;seek(0);}
        play(!playing);
      }}>{playing?<Pause size={16}/>:<Play size={16}/>}{playing?'Pause':cursor===last?'Von vorn':'Abspielen'}</button>
      <button type="button" className={button+' grid place-items-center'} disabled={cursor===last} aria-label="Ein Bild weiter" onClick={()=>jump(cursor+1)}><SkipForward size={16}/></button>
    </div>
    <div className="grid grid-cols-3 gap-1" role="group" aria-label="Geschwindigkeit der Vorschau">
      {([1,.5,.25] as const).map(s=><button type="button" key={s} onClick={()=>rate(s)}
        className={button+' aria-pressed:border-[#ffc2a6] aria-pressed:text-[#ffc2a6]'} aria-pressed={s===speed}>{s===1?'Normal':s===.5?'Halb':'Viertel'}</button>)}
    </div>
    <p className="text-xs leading-5 text-slate-400">Kleine Vorschau mit deiner Bilddauer. Das Abspieltempo ändert den Export nicht.</p>
    <button type="button" className={button+' w-full text-[#ffc2a6]'} onClick={()=>choose(index)}>Zeichnung {index+1} bearbeiten</button>
    <button type="button" className={button+' w-full'} onClick={close}>Bewegungstest schließen</button>
  </div>;
}

export function PencilTest({sheet,select}:{sheet:Sheet;select:(index:number)=>void}){
  const [active,enable]=useState(false);
  const [test,ready]=useState<Test>();
  const [done,progress]=useState(0);
  const [error,warn]=useState('');
  const anchor=useRef<HTMLDivElement>(null);
  const close=()=>{enable(false);ready(undefined);progress(0);};
  useEffect(()=>{close();warn('');},[sheet]);
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    const details=anchor.current?.closest('details');
    const toggle=()=>{if(!details?.open)close();};
    details?.addEventListener('toggle',toggle);
    void makePencilTest(sheet,controller.signal,n=>{
      if(!controller.signal.aborted)progress(n);
    }).then(data=>{
      if(!controller.signal.aborted)ready(data);
    }).catch(()=>{
      if(controller.signal.aborted)return;
      close();warn('Die Testansicht konnte nicht geladen werden. Deine Zeichnungen bleiben erhalten.');
    });
    return ()=>{details?.removeEventListener('toggle',toggle);controller.abort();};
  },[sheet,active]);
  return <div ref={anchor} className="space-y-2">
    {error&&<p role="status" className="text-xs text-amber-100">{error}</p>}
    {!active?<button type="button" className={button+' w-full'} onClick={()=>{warn('');enable(true);}}>Bewegung testen</button>:
      !test?<button type="button" className={button+' w-full'} onClick={close}>Laden abbrechen · {done} / {sheet.drawings.length}</button>:
        <Playback test={test} choose={n=>{select(n);close();}} close={close}/>}
  </div>;
}
