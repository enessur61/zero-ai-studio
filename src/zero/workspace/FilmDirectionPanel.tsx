import { useId, useRef, useState } from 'react';
import { craneFolder,flightFolder,hasCraneSample,hasFlightSample,hasNightCut } from './craneSample.ts';
import { ArrowDown, ArrowLeft, ArrowRight, Download, MoveUpRight } from 'lucide-react';
import { triggerBrowserDownload } from '../../../lib/videoExport.ts';
import { directionDocument, filmStyleNames, planFilmDirection, type FilmDirectionPlan } from '../compiler/cinematicShots.ts';
import type { DirectorDraftInput } from '../memory/directorDrafts.ts';
import { LocalClipReview } from './LocalClipReview.tsx';

export const craneDraft:DirectorDraftInput={
  genre:'Fantastisches Abenteuer',durationSec:80,characterId:'',seriesId:'',narration:'choose',
  idea:`Japanischer Anime im Querformat 16:9, auf Deutsch. Titel „Der letzte Papierkranich“.
Schauplatz: Eine Hafenstadt mit Hochbahn und schmalen Kanälen.
Figur [Nao]: Erwachsene Postbotin mit kurzem schwarzem Haar, gelbem Regenmantel und dunkelblauer Umhängetasche.
Requisite [Kranich]: Roter, handgefalteter Papierkranich mit einer weißen Flügelspitze.
Szene 1 – 10 s: Totale am Abend. Unter der letzten Hochbahn steigt das Wasser zwischen den Häusern. Ein roter Kranich aus Papier treibt auf die Treppe zu.
Szene 2 – 10 s: Nahaufnahme. Nao greift nach dem Kranich. Zwischen ihren Fingern öffnet sich ein Flügel mit der Hausnummer sieben.
Szene 3 – 10 s: Nao blickt über das Geländer. Am anderen Ufer erlischt das Licht in Haus sieben, Stockwerk für Stockwerk.
Szene 4 – 10 s: Nao rennt über die leere Bahnbrücke. Der Kranich reißt sich los und trägt ihre Tasche am Riemen mit sich.
Szene 5 – 10 s: Nao springt auf das flache Dach eines vorbeifahrenden Boots. Beim Landen fängt sie den Riemen mit beiden Händen.
Szene 6 – 10 s: Nao ruft zum dunklen Fenster und sagt: „Dein Brief hat es doch noch geschafft!“
Szene 7 – 10 s: Detail am Fenster. Eine Hand berührt den Kranich an der weißen Flügelspitze. Die Papierfalten lösen sich und werden zu einer leuchtenden Karte.
Szene 8 – 10 s: Totale in der Nacht. Lichter zeichnen den Weg der Karte auf dem Wasser nach. Auf dem Rückweg folgt Nao ihnen mit dem Boot.`,
};

// A static chapter heading. This illustration never enters a scene, character
// reference, generation request or the exported movie.
function Harbor(){
  const id='h'+useId().replace(/[^a-z0-9]/gi,'');
  const paint=(name:string)=>'url(#'+id+name+')';
  return <svg viewBox="0 0 640 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"
    className="block h-[136px] w-full sm:h-[184px]">
    <defs>
      <linearGradient id={id+'sky'} x2="0" y2="1">
        <stop stopColor="#383669"/><stop offset=".36" stopColor="#ae5583"/><stop offset=".62" stopColor="#ff8661"/>
        <stop offset=".8" stopColor="#ffce88"/><stop offset="1" stopColor="#594a7e"/>
      </linearGradient>
      <linearGradient id={id+'bay'} x2="0" y2="1"><stop stopColor="#c26b88"/><stop offset="1" stopColor="#202449"/></linearGradient>
      <radialGradient id={id+'sun'}><stop stopColor="#ffda91" stopOpacity=".9"/><stop offset="1" stopColor="#ff8d68" stopOpacity="0"/></radialGradient>
    </defs>
    <path fill={paint('sky')} d="M0 0H640V220H0z"/>
    <circle cx="368" cy="128" r="115" fill={paint('sun')}/>
    <circle cx="368" cy="128" r="35" fill="#fff3ca"/>
    <path fill="#ed8595" opacity=".8" d="M-5 75l31-5 22-4 40-3 28-5 85 1-42 6 29 1-94 10 151-2-75 3-112 4H0ZM397 48l47-11 60-2 23-5 107-1-52 8 61-1v9l-91 1-65 4 41-7Z"/>
    <path fill="#ffb38b" d="M30 98l92-7 67-1-14 3 98-5-94 10-35-4zm302-24 34-4 20 1 98-7-65 9 73 1-120 4zm41 48 32-2 30-7 58-3 41-2-65 7 11 2zm-314-12 103-2 41-4-31 6z"/>
    <path fill="#915575" d="M0 110l62 16 21-4 36 11 28-6 28 7 34-7 30 10 40-4 35 14 31 2 58-12 27-9 24 6 56-23 45 4 40-15 45 9v74H0Z"/>
    <path fill="#533f68" d="M0 128l88 2 53 24 127-9 38 11 50-2 31 7 85-22 168-18v55H0Z"/>
    <path fill={paint('bay')} d="M0 161H640V220H0z"/>
    {Array.from({length:34},(_,i)=><path key={i} stroke="#ffd28c" strokeOpacity={.85-i/52} strokeWidth={i%4===0?1.5:.6}
      d={'M'+(330+(i*19)%54)+' '+(163+(i*23)%45)+'h'+(2+(i*7)%27)}/>)}
    {Array.from({length:62},(_,i)=>{
      const x=i*10.6-8;if(x>=310&&x<425)return null;
      const h=(i*17)%19+Math.abs(x-370)*.11+5,y=164-h;
      return <g key={i} fill={i%2?'#302951':'#443358'}>
        <path d={'M'+x+' 166v-'+h+'h3v-4h3v4h8V166Z'}/>
        <path stroke={i%3?'#bd777c':'#ffce99'} strokeWidth="1.7" strokeDasharray="2 2"
          d={'M'+(x+2)+' '+(y+6)+'h9m-8 7h8'}/>
      </g>;
    })}
    <g fill="#24203f" stroke="#24203f">
      <path d="M0 132h222l57 10h56v6h-62l-54-9H0ZM220 139h6v27h-6zm55 8h5v19h-5z"/>
      <path d="M95 52l5-3 4 143-9 3zm86 26h3l3 95h-5zM485 59l5 2-2 129-5-4z"/>
      <path strokeWidth="3" d="M76 59l46-6m-43 16 45-6m44 21 28-4m274-13 37 2m-39 6 37 3"/>
      <path fill="none" strokeWidth="1.2" d="M0 27Q50 52 118 54T353 0M81 68q78 30 111 14Q80 82 0 66M470 67Q573 54 640 4M478 76Q598 97 640 68M503 68Q430 61 385 0"/>
      <path d="M0 166l44-9 37 14 38-4 21 17 74 9 40 14 59 13H0ZM640 146l-70 5-93 32-15 14-99 23h277Z"/>
    </g>
    <g transform="translate(308 79) rotate(-8)">
      <path fill="#712444" d="M-61-27l45 11 23 25-27 4z"/>
      <path fill="#ffdec0" d="M-61-27l20 5-10 4z"/>
      <path fill="#ff5144" d="M-51-18l35 2 17 22 17-11-18 25-17-1z"/>
      <path fill="#c61b3d" d="M-42 23l24-12 19-9 6 13-27 4z"/>
      <path fill="#ffe1c1" d="M-42 23L-6 7l-8 7z"/>
      <path fill="#b51d45" d="M0 20L36-6l12 10-13-3L19 20z"/>
      <path fill="#ff795c" d="M-11 6l14-28 55-32L18 11 1 19z"/>
      <path fill="#f43142" d="M0 13l58-67-40 65L1 19z"/>
      <path fill="#fff3d4" d="M37-42l21-12-13 21z"/>
      <path fill="#8d1a42" d="M-18 14L0 19l17 1-15 7z"/>
    </g>
    <g stroke="#191b34" fill="none"><path strokeWidth="5" d="M0 187l259 22M412 218l228-56"/>
      <path strokeWidth="3" d="M49 191v29m58-24v24m57-20v20m54-15v15m239-13v13m52-26v26m56-40v40m55-55v55"/></g>
  </svg>;
}

function CranePlayer({flight}:{flight:boolean}){
  const url=flight?flightFolder+'Der-letzte-Papierkranich-mit-Ton.mp4':craneFolder+'Der-letzte-Papierkranich.mp4';
  const scenes:[string,number][]=[['Kranich',0],['Nao',4]];
  if(flight)scenes.push(['Lauf',10],['Sprung',12.5]);
  const video=useRef<HTMLVideoElement>(null);
  const target=useRef<number|null>(null);
  const [issue,setIssue]=useState(false);
  const [take,setTake]=useState(0);
  function seek(){
    const element=video.current;
    if(element&&element.readyState>=1&&target.current!==null){
      element.currentTime=target.current;
      target.current=null;
    }
  }
  function show(start:number){
    const player=video.current;
    if(!player)return;
    target.current=start;
    seek();
    void player.play().catch(e=>{if(e?.name!=='AbortError'&&video.current===player)setIssue(true);});
  }
  return <>
    <video ref={video} key={take} controls playsInline muted={!flight} preload="none" className="aspect-video w-full bg-black object-contain"
      poster={flight?flightFolder+'Sprung.jpg':craneFolder+'Nao.jpg'}
      aria-label={'Der letzte Papierkranich · Filmprobe '+(flight?'mit Ton':'ohne Ton')}
      src={url} onLoadedMetadata={seek} onError={()=>setIssue(true)} onPlaying={()=>setIssue(false)}/>
    <div className="flex flex-wrap gap-2 px-4 pt-3">
      {issue?<button type="button" className="min-h-11 w-full rounded-lg border border-white/25 text-sm text-amber-100"
        onClick={()=>{target.current=null;setIssue(false);setTake(v=>v+1);}}>Filmprobe erneut laden</button>:
        scenes.map(([label,start])=>
          <button type="button" key={label} onClick={()=>show(start)}
            className="min-h-11 grow rounded-lg bg-white/[.07] px-3 text-xs font-medium text-slate-100">
            {label} · ab {String(start).replace('.',',')} s
          </button>)}
      <a href={url} download={flight?'ZERO-Papierkranich-mit-Ton.mp4':'ZERO-Der-letzte-Papierkranich.mp4'} className="inline-flex min-h-11 items-center gap-1 px-2 text-xs text-[#ffc2a6]">
        <Download size={15}/> {flight?'17,21 MB':'10,47 MB'}
      </a>
    </div>
  </>;
}

export function AnimeBrief({busy,confirm,onLoad,onWrite}:{busy:boolean;confirm:boolean;onLoad:()=>boolean;onWrite:()=>void}){
  const [ask,setAsk]=useState(false);
  const sample=hasCraneSample(),extended=hasFlightSample();
  const [silent,setSilent]=useState(false);
  const flight=extended&&!silent;
  return <section aria-label="Anime-Regie" className="overflow-hidden rounded-2xl border border-white/10 bg-[#151827]">
    {sample?<CranePlayer key={flight?'mix':'silent'} flight={flight}/>:<Harbor/>}
    <div className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[.15em] text-[#ffb19a]">
        <span>Japanischer Anime</span><span className="text-slate-400">{flight?'16 s · Mit Ton':sample?'Filmprobe · 10 s':'Regieentwurf'}</span>
      </div>
      <h2 className="mt-1 text-[23px] font-semibold leading-tight tracking-tight text-white">Der letzte Papierkranich</h2>
      <p className="mt-2 text-sm leading-5 text-slate-300">{flight?'Als das letzte Licht am anderen Ufer erlischt, fliegt der Kranich mit Naos Posttasche davon. Sie setzt zum Sprung an.':'Nao entdeckt auf einem Papierflügel die Adresse eines Hauses, das gerade im Wasser versinkt.'}</p>
      <p className="mt-2 text-xs leading-5 text-slate-400">{sample&&<>{flight?'256 Zeichnungen · 63 Geräusche':'112 Zeichnungen · ohne Ton'} · Full HD · 24 Bilder/s<br/>Regieplan · </>}8 Einstellungen · 80 Sekunden · 16:9 · Dialog auf Deutsch</p>
      {extended&&<div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-[#ffc2a6]">
        <button type="button" className="min-h-11 text-left underline underline-offset-4" onClick={()=>setSilent(value=>!value)}>
          {flight?'Stumme Fassung zeigen · 10 s':'Fassung mit Ton zeigen · 16 s'}
        </button>
        {hasNightCut()&&<a href="#abend-und-nacht" className="inline-flex min-h-11 items-center gap-1 underline underline-offset-4">Abend und Nacht schneiden · 25 s</a>}
        <a href={flightFolder+'index.html'} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1">Film und Dateien <MoveUpRight size={14}/></a>
      </div>}
      {ask&&confirm?<div className="mt-4 rounded-xl bg-black/20 p-3 text-sm text-slate-100">
        <p>Aktuelle Eingabe durch den Anime-Entwurf ersetzen? Sichere deinen eigenen Text vorher unter „Meine Filmentwürfe“.</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="min-h-11 font-semibold underline" disabled={busy} onClick={()=>{if(onLoad())setAsk(false);}}>Entwurf einsetzen</button>
          <button type="button" className="min-h-11" onClick={()=>setAsk(false)}>Abbrechen</button>
        </div></div>:
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" className="inline-flex min-h-11 grow items-center justify-center gap-2 rounded-xl bg-[#ffc2a6] px-4 text-sm font-semibold text-[#241627] disabled:opacity-50"
            disabled={busy} onClick={()=>{if(confirm)setAsk(true);else onLoad();}}>Anime-Entwurf öffnen <MoveUpRight size={16}/></button>
          <button type="button" className="inline-flex min-h-11 grow items-center justify-center gap-2 text-sm font-medium text-slate-100"
            disabled={busy} onClick={onWrite}>Eigene Idee schreiben <ArrowDown size={16}/></button>
        </div>}
      <p className="mt-2 text-xs leading-5 text-slate-400">{sample?'Öffne unten „Eigene Zeichnungen animieren“ für die Einzelbilder oder „Einstellungen zur Folge verbinden“ für den Schnitt. Diese Probe wurde eigens illustriert. Die automatische KI-Videoproduktion ist hier aus.':'Die Grafik gehört zur Oberfläche. Hier kannst du die Szenen planen und speichern. Die private Vorschau hat keinen Zugang zur KI-Videoproduktion.'}</p>
    </div>
  </section>;
}

export function readDirection(idea:string,duration:number){
  try{return {plan:planFilmDirection(idea,duration)};}
  catch(e){return {issue:e instanceof Error?e.message:'Regieplan prüfen.'};}
}

export function FilmDirectionPanel({plan,preview,local}:{plan:FilmDirectionPlan;preview:boolean;local:boolean}){
  const [position,setPosition]=useState(0);
  const [notice,setNotice]=useState('');
  const [jump,setJump]=useState(false);
  const index=Math.min(position,Math.max(0,plan.shots.length-1)),current=plan.shots[index];
  const treatment=current?.treatment??plan.example;
  const {styles,spec,needsClips}=plan;
  const anime=styles.some(s=>s.id==='anime');
  const seconds=(s:number)=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
  const title=styles.map(s=>s.name).join(' · ')||'Filmstil offen';
  function save(){
    try{
      const result=triggerBrowserDownload(new Blob([directionDocument(plan)],{type:'text/plain;charset=utf-8'}),'ZERO-Regieplan.txt');
      setNotice(result==='opened'?'Der Regieplan ist in einem neuen Tab geöffnet.':'Der Download des Regieplans wurde angefordert.');
    }catch{setNotice('Speichern war nicht möglich. Die Eingabe bleibt erhalten.');}
  }
  return <section aria-label="Regieplan" className="min-w-0 space-y-3 rounded-xl border border-white/10 bg-[#171b29] p-3.5 text-sm text-slate-200 [overflow-wrap:anywhere]">
    <header>
      <p className="text-xs font-medium text-[#ffb297]">{spec.durationSec} s · {spec.aspectRatio} · {plan.shots.length?'':'ca. '}{plan.total} Einstellungen</p>
      <h3 className="mt-1 text-lg font-semibold leading-6 text-white">{title}</h3>
      {spec.language!=='de'&&<p className="mt-1 text-xs text-amber-100">Die gewünschte Sprachfassung ist noch offen. Das Studio unterstützt die durchgängige Produktion derzeit nur auf Deutsch.</p>}
      {plan.excluded.length>0&&<p className="mt-1 text-xs text-slate-300">Ausgeschlossen · {plan.excluded.join(', ')}</p>}
    </header>
    {current&&<>
      <div className="flex items-center justify-between gap-1">
        <button type="button" aria-label="Vorige Einstellung" disabled={!index} onClick={()=>setPosition(index-1)} className="grid size-11 shrink-0 place-items-center rounded-lg border border-white/15 disabled:opacity-35"><ArrowLeft size={17}/></button>
        <button type="button" aria-expanded={jump} onClick={()=>setJump(v=>!v)} className="min-h-11 text-xs font-medium text-slate-200 underline underline-offset-4">Einstellung {index+1} von {plan.shots.length}</button>
        <button type="button" aria-label="Nächste Einstellung" disabled={index+1===plan.shots.length} onClick={()=>setPosition(index+1)} className="grid size-11 shrink-0 place-items-center rounded-lg border border-white/15 disabled:opacity-35"><ArrowRight size={17}/></button>
      </div>
      {jump&&<div className="grid max-h-48 grid-cols-4 gap-1 overflow-y-auto">{plan.shots.map((s,i)=><button type="button"
        key={i} className={'min-h-11 rounded-lg text-sm '+(index===i?'bg-[#ffc2a6] text-slate-950':'bg-black/25 text-slate-100')}
        aria-label={'Zu Einstellung '+(i+1)} aria-pressed={i===index} onClick={()=>{setPosition(i);setJump(false);}}>{i+1}</button>)}</div>}
      <article aria-live="polite">
        <p className="font-mono text-xs text-slate-400">{seconds(current.start)} – {seconds(current.start+current.duration)}{styles.length>1&&' · '+(current.style?filmStyleNames[current.style]:'Stil offen')}</p>
        <p className="mt-1.5 leading-[1.55] text-white">{current.action||'Die Handlung dieser Einstellung ist noch offen.'}</p>
        {current.design?.line&&<blockquote className="mt-2 text-sm text-[#fff3ce]">
          <span className="mr-2 font-semibold">{current.design.line.speaker}</span>„{current.design.line.text}“
        </blockquote>}
        {current.design&&<div className="mt-3 space-y-2 rounded-lg bg-white/[.04] p-3 text-xs leading-5">
          <p className="font-medium text-slate-300">{current.design.time} · Kamera · {current.design.camera}</p>
          {current.design.items.map(item=><p key={item.key}><strong className="mr-1.5 text-[#ffc3ac]">{item.name}</strong>{item.description}</p>)}
          {!current.design.items.length&&<p>Keine benannte Figur oder Requisite im Bild.</p>}
        </div>}
      </article>
    </>}
    {treatment?<div className="border-l-2 border-[#ffb297] pl-3">
      <p className="mb-1 font-semibold text-[#ffb297]">{treatment.name}</p>
      <p className="text-[13px] leading-5">{treatment.notes}</p>
    </div>:styles.map(s=><p key={s.id} className="text-[13px] leading-5">{s.blocking}</p>)}
    {anime&&<details className="text-[13px] leading-5">
      <summary className="min-h-11 cursor-pointer py-3 text-slate-200">Zeichnung und Bewegung</summary>
      {plan.design&&<p className="mb-2">Ändere die Beschreibungen oben in der Filmidee. Nenne die Figur oder Requisite in jeder Handlungszeile, in der sie zu sehen sein soll. Ein Name im gesprochenen Text zählt dabei nicht.</p>}
      <p>Feine, auslaufende Konturen. Klare Licht- und Schattenflächen vor gemalten Hintergründen. Gesichtsform, Frisur und Kostümfarben bleiben als Vorgaben erhalten.</p>
      {treatment&&<p lang="en" className="mt-2 text-xs leading-5 text-slate-400">{treatment.motion}</p>}
    </details>}
    <div className="rounded-lg bg-black/25 p-3 text-xs leading-5 text-slate-300">
      {preview?(needsClips?'Die private Vorschau bereitet die Regie vor. Das Videomodell ist hier nicht freigeschaltet.':'Die lokale MP4 ist eine technische Vorschau. Die gewünschte Bildästhetik ist damit nicht bestätigt.'):
        local&&needsClips?'Für die Animation im Produktionsmodus „Echte KI-Szenenclips“ wählen.':'Das Studio prüft vor der Produktion die Freigabe und das kostenlose Kontingent.'}
      {anime&&<p className="mt-1">Für bewegte Szenen ist LTX 2.3 vorgesehen. Für eine sichtbare sprechende Figur kann LTX 2.5 Audio mit Bild und Sprachaufnahme infrage kommen.</p>}
    </div>
    <button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/20 text-xs font-semibold text-white" type="button" onClick={save}><Download size={15}/>Regieplan speichern</button>
    {notice&&<p role="status" className="text-xs text-slate-300">{notice}</p>}
    <LocalClipReview key={index+'-'+spec.aspectRatio+'-'+current?.duration} seconds={current?.duration} wide={spec.aspectRatio==='16:9'}/>
  </section>;
}
