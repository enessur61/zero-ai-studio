import {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Check,CloudOff,Download} from 'lucide-react';
import {CelAnimationPanel} from '../CelAnimationPanel.tsx';
import {example} from './example.tsx';
import {prepareSpeech,setup,issues,issueOf,type Mode,type Saved} from './setup.ts';
import './film.css';

function Offline(){
  const [saved,setSaved]=useState<Saved>({ready:false,example:false});
  const [warning,warn]=useState<{mode:Mode;issue:keyof typeof issues}>();
  const [pending,busy]=useState('');
  const [network,setNetwork]=useState(navigator.onLine);
  const attempt=useRef(0);

  async function run(mode:Mode){
    const id=++attempt.current;
    const update=(label:string)=>{if(attempt.current===id)busy(label);};
    warn(undefined);
    update(mode==='inspect'?'':mode==='sample'?'Beispiel laden …':'Einrichten …');
    try{
      const result=await setup(mode,update);
      if(id===attempt.current)setSaved(result);
    }catch(error){
      if(id===attempt.current){
        const issue=issueOf(error);
        const invalid=mode==='sample'&&['control','version','check','unsupported'].includes(issue);
        if(invalid)setSaved({ready:false,example:false});
        warn({mode:invalid?'inspect':mode,issue});
      }
    }finally{update('');}
  }

  useEffect(()=>{
    const update=()=>setNetwork(navigator.onLine);
    void run('inspect');
    window.addEventListener('offline',update);
    window.addEventListener('online',update);
    return ()=>{
      attempt.current++;
      window.removeEventListener('offline',update);
      window.removeEventListener('online',update);
    };
  },[]);

  const exampleIssue=warning?.mode==='sample';
  const canRetry=warning?.issue!=='unsupported'&&warning?.issue!=='version';
  return <section aria-label="Offline-Nutzung" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-[1.65rem] font-semibold tracking-tight text-white">Filmstudio</h1>
      {saved.ready?<span role="status" className="flex items-center gap-1.5 text-xs font-medium text-emerald-200">
        {network?<Check size={16}/>:<CloudOff size={16}/>}{network?'Offline bereit':'Ohne Netz'}
      </span>:canRetry&&<button type="button" onClick={()=>void run('install')} disabled={Boolean(pending)}
        className="flex min-h-11 items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-[#ffceba] disabled:opacity-70">
        <Download size={15} aria-hidden="true"/>{pending||(warning?'Erneut versuchen':'Offline einrichten')}
      </button>}
    </div>
    {!saved.ready&&<div className="rounded-xl border border-emerald-300/15 bg-emerald-300/5 px-3 py-2 text-sm leading-5">
      <p className="font-semibold text-emerald-200">Im offenen Fenster bereit</p>
      <p className="mt-1 text-slate-200">Du kannst jetzt ohne Netz arbeiten. Lass dieses Fenster offen und sichere deine Projekte in „Dateien“.</p>
    </div>}
    {!saved.ready&&!warning&&<p className="text-xs leading-5 text-slate-300">„Offline einrichten“ speichert die Werkzeuge für den nächsten Start.</p>}
    {saved.ready&&<p className="text-sm leading-5 text-slate-300">„Fassung sichern“ speichert deine Arbeit in diesem Browser. Lege wichtige Kopien auch in „Dateien“ ab.</p>}
    {saved.ready&&example&&(saved.example?
      <p className="text-xs text-emerald-200">„Abend und Nacht“ ist offline verfügbar.</p>:
      <details className="text-xs text-slate-300">
      <summary className="flex min-h-11 cursor-pointer items-center text-[#ffceba]">Beispiel für unterwegs</summary>
      <button type="button" disabled={Boolean(pending)||!network} onClick={()=>void run('sample')}
        className="min-h-11 w-full rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-[#ffceba] disabled:text-slate-300">
        {pending||(!network?'Für das Beispiel kurz online gehen':exampleIssue?'Beispiel weiterladen':'Beispiel offline sichern · 53 MB')}
      </button>
      </details>)}
    {warning&&<div role="alert" className="rounded-xl border border-amber-300/20 bg-amber-200/5 px-3 py-2 text-sm leading-5 text-amber-100">
      <p className="font-semibold">{exampleIssue?'Nur das Beispiel ist noch unvollständig':'Neustart ohne Netz noch nicht bestätigt'}</p>
      <p className="mt-1">{issues[warning.issue]}</p>
      {exampleIssue&&<p className="mt-1">Das Studio bleibt offline verfügbar. Beim nächsten Versuch geht es mit den fehlenden Teilen weiter.</p>}
    </div>}
    <details className="text-xs leading-5 text-slate-300">
      <summary className="flex min-h-11 cursor-pointer items-center text-[#ffceba] underline underline-offset-4">Auf dem iPhone offline arbeiten</summary>
      <ol className="mb-3 list-decimal space-y-2 pl-4">
        <li>Öffne diese Seite in Safari. Tippe auf „Teilen“ und „Zum Home-Bildschirm“.</li>
        <li>Öffne das neue Symbol mit Internetzugang. Tippe auf „Offline einrichten“ und warte auf „Offline bereit“.</li>
        {example&&<li>Optional kannst du unter „Beispiel für unterwegs“ auch das Schnittbeispiel offline sichern.</li>}
        <li>Öffne eine Fassung über „Meine Projekte“ oder importiere die Projektdatei aus „Dateien“.</li>
      </ol>
      <p className="mb-3">iOS kann ein Fenster schließen oder Websitedaten entfernen. Bewahre die .zero-Datei und die MP4 separat auf. Deine Fassungen bleiben im aktuellen Browserprofil. ZERO lädt sie hier nicht in eine Cloud hoch.</p>
    </details>
  </section>;
}

function Studio(){
  return <main className="mx-auto max-w-xl px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]">
    <header className="mb-3 flex items-center gap-2">
      <img src="./zero-icon.svg" alt="" width="34" height="34"/>
      <span className="text-sm font-bold tracking-[0.18em]">ZERO</span>
      <span className="ml-auto text-xs text-slate-400">Version 42 · Auf diesem Gerät</span>
    </header>
    <Offline/>
    <div className="space-y-3">
      <CelAnimationPanel deviceResume disabled={false} example={example} prepareSpeech={prepareSpeech}/>
    </div>
    <footer className="mt-4 text-xs text-slate-400">
      <a className="inline-flex min-h-11 items-center underline underline-offset-4" href="./licenses.txt" target="_blank" rel="noopener noreferrer">Lizenzen</a>
    </footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Studio/>);
