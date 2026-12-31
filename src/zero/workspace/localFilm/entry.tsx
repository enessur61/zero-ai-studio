import {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Check,CloudOff,Download} from 'lucide-react';
import {CelAnimationPanel} from '../CelAnimationPanel.tsx';
import {example} from './example.tsx';
import './film.css';

type State='available'|'installing'|'ready'|'blocked'|'failed'|'waiting';
const scope=new URL('./',location.href).href;
const worker=new URL('offline.js',scope).href;

function status(active:ServiceWorker,repair=false):Promise<boolean>{
  return new Promise(resolve=>{
    const {port1,port2}=new MessageChannel();
    const timeout=setTimeout(()=>done(false),repair?180_000:6000);
    function done(ready:boolean){
      clearTimeout(timeout);
      port1.close();
      resolve(ready);
    }
    port1.onmessage=event=>done(event.data?.ready===true);
    active.postMessage({type:'ZERO_FILM_STATUS',entry:import.meta.url,repair},[port2]);
  });
}

function installed(reg:ServiceWorkerRegistration,task:ServiceWorker){
  return new Promise<void>((resolve,reject)=>{
    const timeout=setTimeout(()=>finish(false),180_000);
    const finish=(ok:boolean)=>{
      clearTimeout(timeout);
      task.removeEventListener('statechange',changed);
      if(ok)resolve();else reject(Error('Installation'));
    };
    function changed(){
      if(task.state==='activated'||(task.state==='installed'&&reg.active))finish(true);
      else if(task.state==='redundant')finish(false);
    }
    task.addEventListener('statechange',changed);
    changed();
  });
}

function Offline(){
  const [state,set]=useState<State>('available');
  const [network,setNetwork]=useState(navigator.onLine);
  useEffect(()=>{
    let cancelled=false;
    const update=()=>setNetwork(navigator.onLine);
    async function check(){
      if(!window.isSecureContext||!('serviceWorker' in navigator)||!('caches' in window)){
        set('blocked');return;
      }
      try{
        const reg=await navigator.serviceWorker.getRegistration(scope);
        if(!reg||cancelled)return;
        if(reg.scope!==scope||reg.active?.scriptURL!==worker){
          if(!cancelled)set('blocked');
          return;
        }
        const ready=await status(reg.active);
        if(!cancelled)set(reg.waiting?'waiting':ready?'ready':'failed');
      }catch{if(!cancelled)set('blocked');}
    }
    void check();
    window.addEventListener('offline',update);
    window.addEventListener('online',update);
    return ()=>{
      cancelled=true;
      window.removeEventListener('offline',update);
      window.removeEventListener('online',update);
    };
  },[]);

  async function save(){
    if(state==='installing')return;
    set('installing');
    try{
      const existing=await navigator.serviceWorker.getRegistration(scope);
      if(existing&&(existing.scope!==scope||[existing.active,existing.installing,existing.waiting].some(
        task=>task&&task.scriptURL!==worker))){set('blocked');return;}
      const reg=await navigator.serviceWorker.register(worker,{scope,updateViaCache:'none'});
      if(reg.installing)await installed(reg,reg.installing);
      if(reg.waiting){set('waiting');return;}
      if(reg.active&&reg.active.scriptURL===worker&&await status(reg.active,true)){set('ready');return;}
      set('failed');
    }catch{set('failed');}
  }

  return <section aria-label="Offline-Nutzung" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-[1.65rem] font-semibold tracking-tight text-white">Filmstudio</h1>
      {state==='ready'?<span role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-200">
        {network?<Check size={16}/>:<CloudOff size={16}/>}{network?'Offline bereit':'Ohne Netz'}
      </span>:state!=='blocked'&&state!=='waiting'&&<button type="button" onClick={()=>void save()} disabled={state==='installing'}
        className="flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-[#ffceba] disabled:opacity-70">
        <Download size={15} aria-hidden="true"/>{state==='installing'?'Wird gespeichert …':state==='failed'?'Erneut versuchen':'Offline einrichten'}
      </button>}
    </div>
    {state==='available'&&<p className="text-xs text-slate-400">{example?'Offline mit Beispielfilm und Schnittprojekt · ca. 56 MB':'Offline ohne Beispielfilm · ca. 2,3 MB'}</p>}
    {state==='failed'&&<p role="alert" className="text-sm text-amber-100">Offline-Kopie unvollständig. Prüfe Verbindung und freien Speicher. Sichere offene Projekte in „Dateien“.</p>}
    {state==='waiting'&&<p role="status" className="text-sm text-amber-100">Neue Version geladen. Sichere deine Arbeit und schließe alle Filmstudio-Fenster, bevor du es wieder öffnest.</p>}
    {state==='blocked'&&<p role="status" className="text-sm text-amber-100">Hier ist keine Offline-Installation möglich. Öffne den geschützten Link in Safari.</p>}
    <p className="max-w-prose text-sm leading-5 text-slate-300">Deine Filme bleiben auf diesem Gerät. Sichere Projekte vor dem Schließen in „Dateien“.</p>
    <details className="text-xs leading-5 text-slate-300">
      <summary className="flex min-h-11 cursor-pointer items-center text-[#ffceba] underline underline-offset-4">Auf dem iPhone offline arbeiten</summary>
      <ol className="mb-3 list-decimal space-y-2 pl-4">
        <li>Öffne diese Seite in Safari. Tippe auf „Teilen“ und „Zum Home-Bildschirm“.</li>
        <li>Öffne das neue Symbol mit Internetzugang. Tippe dort auf „Offline einrichten“ und warte auf „Offline bereit“.
          {example?' Der Download enthält den Beispielfilm und sein Projekt mit zusammen rund 53 MB.':''}</li>
        <li>Teste den Start im Flugmodus. Öffne dein Projekt aus „Auf meinem iPhone“.</li>
      </ol>
      <p className="mb-3">iOS kann Websitedaten entfernen. Bewahre die .zero-Datei und die MP4 separat auf. Die Offline-Kopie enthält die Werkzeuge, keine eigenen Projekte oder Cloud-Konten.</p>
    </details>
  </section>;
}

function Studio(){
  return <main className="mx-auto max-w-xl px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]">
    <header className="mb-3 flex items-center gap-2">
      <img src="./zero-icon.svg" alt="" width="34" height="34"/>
      <span className="text-sm font-bold tracking-[0.18em]">ZERO</span>
      <span className="ml-auto text-xs text-slate-400">Auf diesem Gerät</span>
    </header>
    <Offline/>
    <div className="space-y-3">
      <CelAnimationPanel disabled={false} example={example}/>
    </div>
    <footer className="mt-4 text-xs text-slate-400">
      <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="./licenses.txt" target="_blank" rel="noopener noreferrer">Lizenzen</a>
    </footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Studio/>);
