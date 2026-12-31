import {useState,type ReactNode} from 'react';
import {castChanges,continueSeries,marker,matchCast,nextEpisode,openEpisode,orderedEpisodes,type Collection} from '../studio/paperSeries.ts';
import {rehearsalVoice} from '../studio/paperDialogue.ts';

type Props={
  collection:Collection;disabled:boolean;switchTo:(collection:Collection)=>boolean;
  children:ReactNode;files:ReactNode;
};
const label='block text-xs leading-5 text-slate-300';
const input='mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-white/10 bg-[#151925] px-2 text-base text-white disabled:opacity-50';
const action='min-h-11 w-full rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-xs font-semibold text-slate-100 disabled:opacity-40';
const pad=(n:number)=>String(n).padStart(2,'0');

export function DialogueSeries({collection,disabled,switchTo,children,files}:Props){
  const [title,name]=useState('');
  const [script,write]=useState('');
  const [season,begin]=useState(false);
  const [issue,warn]=useState('');
  const {book}=collection;
  const rows=book.credits?.series?orderedEpisodes(collection):[];
  const active=rows.findIndex(r=>r.book===book);
  const last=rows.at(-1),previous=rows[active-1];
  const next=last&&nextEpisode(last,season);
  const changes=previous&&castChanges(previous.book,book);
  const final=last?.book.lines.at(-1);
  const different=book.lines.flatMap(l=>l.track?.draft&&l.track.draft.voice!==rehearsalVoice(book.cast[l.actor],l.actor)?[book.cast[l.actor].name]:[]);
  function perform(make:()=>Collection,created=false){
    try{
      const changed=switchTo(make());
      if(changed){
        warn('');
        if(created){write('');name('');begin(false);}
      }
    }catch(error){warn(error instanceof Error?error.message:'Bitte prüfe die Folge.');}
  }
  return <details className="min-w-0 rounded-xl border border-white/10 px-3">
    <summary className="min-h-12 cursor-pointer break-words py-3 text-sm font-semibold text-white">
      Serienmappe{active>=0?' · '+marker(rows[active])+' · '+rows[active].series:''}
    </summary>
    <div className="min-w-0 space-y-3 pb-3">
      {rows.length>1&&<label className={label}>Folge wechseln · {rows.length} Dialogbücher
        <select className={input+' truncate'} aria-label="Folge wechseln" disabled={disabled} value={active}
          onChange={e=>{const target=rows[Number(e.target.value)].book;perform(()=>openEpisode(collection,target));}}>
          {rows.map((r,i)=><option key={marker(r)} value={i}>{marker(r)} · {r.title}</option>)}
        </select>
      </label>}
      {children}
      {previous&&changes&&<div className="space-y-2 border-l-2 border-sky-300/50 pl-3">
        <p className={label}>Anschluss an {marker(previous)} · {previous.title}</p>
        {changes.changes.length?<>{changes.changes.map((item,i)=><p key={i} className="text-xs text-amber-100">{item}</p>)}
          {changes.matched&&<button type="button" className={action} disabled={disabled}
            onClick={()=>perform(()=>({...collection,book:matchCast(previous.book,book)}))}>
            Aussehen und Probestimmen angleichen
          </button>}</>:<p className="text-xs text-emerald-200">Aussehen und gewählte Probestimmen stimmen überein.</p>}
        <p className={label}>Vorhandene Aufnahmen bleiben unverändert.</p>
      </div>}
      {different.length>0&&<p className="text-xs text-amber-100">Abweichende Sprechproben bei {Array.from(new Set(different)).join(', ')}.</p>}
      {last&&final&&next?<details className="rounded-lg border border-white/10 bg-black/10 px-3">
        <summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold text-[#ffc2a6]">Fortsetzung schreiben · {marker(next)}</summary>
        <div className="space-y-3 pb-3">
          <p className={label}>Schluss von {marker(last)} · {last.book.cast[final.actor].name}</p>
          <p className="break-words text-sm leading-5 text-slate-100">„{final.text}“</p>
          <label className="flex min-h-11 items-center gap-2 text-xs text-slate-200">
            <input type="checkbox" className="size-5 shrink-0 accent-[#ffc2a6]" checked={season} disabled={disabled}
              onChange={e=>begin(e.target.checked)}/>Neue Staffel beginnen
          </label>
          <label className={label}>Titel der Fortsetzung
            <input aria-label="Titel der Fortsetzung" className={input} value={title} type="text" maxLength={48} disabled={disabled} onChange={e=>name(e.target.value)}/>
          </label>
          <label className={label}>Dialog der Fortsetzung
            <textarea aria-label="Dialog der Fortsetzung" className={input+' py-2'} value={script} maxLength={24000} rows={4} disabled={disabled}
              spellCheck={false} onChange={e=>write(e.target.value)}
              placeholder={book.cast.map(a=>a.name+': …').join('\n')}/>
          </label>
          <p className={label}>Aussehen und Probestimmen aus {marker(rows[active])} bleiben für {book.cast.map(a=>a.name).join(' und ')} erhalten. Die neue Folge startet ohne Aufnahmen und passt ihre Länge dem Text an.</p>
          <button type="button" className={action+' text-[#ffc2a6]'} disabled={disabled||!title.trim()||!script.trim()}
            onClick={()=>perform(()=>continueSeries(collection,title,script,season),true)}>
            Staffel {pad(next.season)} · Folge {pad(next.episode)} anlegen
          </button>
          {issue&&<p role="alert" className="text-xs text-amber-100">{issue}</p>}
        </div>
      </details>:<p className={label}>Für eine Fortsetzung gib deinem Dialog unter „Titel und Serie“ einen Filmtitel und einen Serientitel.</p>}
      <div className="grid min-w-0 grid-cols-2 gap-2">{files}</div>
      {last&&<p className={label}>Die Mappe enthält alle Dialogbücher mit Originalaufnahmen. Speichere sie vor dem Schließen in „Dateien“. Ein Drehstand sichert jeweils nur die offene Folge.</p>}
    </div>
  </details>;
}
