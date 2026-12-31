import {useEffect,useMemo,useState} from 'react';
import {dialogueSlot,slotChanged,slotInvalid,type Snapshot} from '../memory/dialogueSlot.ts';
import {beginShoot,keepPicture,recoverShoot} from '../studio/paperDialogueResume.ts';
import type {Script} from '../studio/paperDialogue.ts';

type Run=(label:string,work:(s:AbortSignal,progress:(value:number,label:string)=>void)=>Promise<void>)=>void;
type Saved=Awaited<ReturnType<typeof recoverShoot>>;
type Props={enabled:boolean;open:boolean;book:Script;disabled:boolean;pristine:boolean;
  run:Run;accept:(data:Saved)=>void};

function explanation(error:unknown){
  if(error instanceof Error&&[slotChanged,slotInvalid].includes(error.message))return error.message;
  if((error as DOMException)?.name==='QuotaExceededError')return 'Auf diesem Gerät ist zu wenig Speicher frei.';
  return 'Der Browser konnte den Drehstand nicht sicher speichern oder prüfen.';
}

// Only the standalone device editor opts in. Looking up the slot never
// reads a user's script or recordings. Those require an explicit open.
export function useDialogueShoot({enabled,open,book,disabled,pristine,run,accept}:Props){
  const slot=useMemo(()=>enabled&&typeof window!=='undefined'?dialogueSlot():undefined,[enabled]);
  const [stored,setStored]=useState<Snapshot>();
  const [bound,bind]=useState<Script>();
  const [keep,choose]=useState<Script>();
  const [loaded,show]=useState(false);
  const [issue,warn]=useState('');
  const [confirm,ask]=useState<'recover'|'remove'>();
  const same=bound===book;
  useEffect(()=>{
    ask(undefined);
    bind(previous=>previous===book?previous:undefined);
    choose(previous=>previous===book?previous:undefined);
  },[book,open]);
  useEffect(()=>{
    if(!slot||!open||loaded)return;
    let cancelled=false;
    void slot.head().then(value=>{
      if(cancelled)return;
      setStored(value);show(true);
    },e=>{if(!cancelled)warn(explanation(e));});
    return ()=>{cancelled=true;};
  },[slot,open,loaded]);
  function recover(){
    if(!stored||!slot)return;
    ask(undefined);
    run('Gesicherten Drehstand prüfen',async(signal,progress)=>{
      try{
        const data=await recoverShoot(slot,stored,signal,progress);
        signal.throwIfAborted();
        accept(data);
        bind(data.writable?data.book:undefined);
        choose(undefined);
        warn(data.writable?'':'Dialogbuch geöffnet. Unpassende Bildspuren werden neu gezeichnet. Der alte Drehstand bleibt erhalten.');
      }catch(e){if(!signal.aborted){warn(explanation(e));show(false);bind(undefined);}}
    });
  }
  function remove(){
    if(!stored||!slot)return;
    ask(undefined);
    run('Drehstand entfernen',async signal=>{
      signal.throwIfAborted();
      try{
        await slot.remove(stored);
        setStored(undefined);bind(undefined);choose(undefined);warn('');
      }catch(e){warn(explanation(e));show(false);bind(undefined);}
    });
  }
  async function prepare(signal:AbortSignal){
    if(!slot||!loaded||!(stored?same:keep===book))return;
    warn('');ask(undefined);
    let state:Snapshot;
    try{
      state=await beginShoot(book,slot,signal,stored);
      setStored(state);bind(book);choose(undefined);
    }catch(error){
      signal.throwIfAborted();
      bind(undefined);choose(undefined);show(false);
      throw Error(explanation(error)+' Du kannst ohne neuen Drehstand exportieren.');
    }
    let stopped=false;
    return async(index:number,key:string,file:File)=>{
      if(stopped)return;
      try{
        state=await keepPicture(slot,state,index,key,file,signal);
        setStored(state);
      }catch(error){
        signal.throwIfAborted();
        stopped=true;bind(undefined);show(false);
        warn(explanation(error)+' Der Film wird im offenen Fenster weitergedreht.');
      }
    };
  }
  const action='min-h-11 rounded-lg border border-white/15 px-3 text-xs font-semibold text-slate-100 disabled:opacity-40';
  const notice=slot&&(stored||issue)&&<section aria-label="Gesicherter Dreh" className="space-y-2 rounded-xl bg-black/20 p-3 text-xs leading-5 text-slate-300">
    {stored&&<>
      <p className="font-semibold text-white">Drehstand auf diesem Gerät · {stored.pictures.length} {stored.pictures.length===1?'Bildspur':'Bildspuren'}</p>
      <p>{same?'Beim Weiterdrehen ergänzt ZERO neue Bildspuren.':'Gespeichert sind das Dialogbuch zum Drehbeginn, seine Stimmen und die geprüften Bildspuren.'}</p>
      {confirm?<div className="space-y-2">
        <p className="text-amber-100">{confirm==='remove'?'Diesen Drehstand vom Gerät entfernen? Das offene Projekt und Dateien in „Dateien“ bleiben erhalten.':'Geöffnetes Dialogbuch ersetzen? Sichere deine Änderungen vorher in „Dateien“.'}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={disabled} onClick={()=>ask(undefined)}>Behalten</button>
          <button type="button" className={action} disabled={disabled} onClick={confirm==='recover'?recover:remove}>
            {confirm==='remove'?'Drehstand löschen':'Dialogbuch ersetzen'}
          </button>
        </div>
      </div>:<div className="flex flex-wrap gap-2">
        {!same&&<button type="button" disabled={disabled||!loaded} className={action} onClick={()=>pristine?recover():ask('recover')}>Drehstand öffnen</button>}
        <button type="button" disabled={disabled||!loaded} className={action} onClick={()=>ask('remove')}>Drehstand entfernen</button>
      </div>}
    </>}
    {issue&&<p className="text-amber-100">{issue}</p>}
  </section>;
  const option=slot&&loaded&&!stored&&<div className="space-y-1">
    <label className="flex min-h-11 items-center gap-2 text-sm text-slate-100">
      <input type="checkbox" className="size-5 shrink-0 accent-[#ffc2a6]" disabled={disabled} checked={keep===book}
        onChange={e=>choose(e.target.checked?book:undefined)}/>Nach Neustart weiterdrehen
    </label>
    <p className="text-xs leading-5 text-slate-300">Speichert beim Export einen Drehstand mit Text, Stimmen und Bildspuren auf diesem Gerät. Andere Personen im selben Browser können ihn öffnen. iOS kann diesen Speicher leeren.</p>
  </div>;
  return {notice,option,prepare,attached:same&&loaded&&Boolean(stored)};
}
