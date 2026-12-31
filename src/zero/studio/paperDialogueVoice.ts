import {readLocalVoice} from '../../../lib/localVoiceWav.ts';
import type {NarratorDirection} from '../../../lib/narratorDirection.ts';
import {attachDialogueTrack,directScript,rehearsalVoice,type Script,type Shot,type Track} from './paperDialogue.ts';
import {dialogueRecording} from './paperDialogueProject.ts';

declare const __ZERO_REHEARSAL_VOICE__:string|null;
const path=typeof __ZERO_REHEARSAL_VOICE__==='undefined'?null:__ZERO_REHEARSAL_VOICE__;
export const hasRehearsalVoice=Boolean(path);
const direction:Record<Shot['mood'],NarratorDirection>={
  resolve:'restrained',question:'actor-quiet',startled:'actor-urgent',relief:'actor-joyful',
};

export function turnPlan(book:Script,only?:number){
  const {shots}=directScript(book);
  if(only!==undefined&&(!Number.isInteger(only)||!shots[only]))throw Error('Wähle eine Dialogzeile.');
  const todo=[];
  for(const s of shots){
    const l=book.lines[s.index];
    if(only!==undefined&&s.index!==only)continue;
    if(l.track&&(!l.track.draft||only===undefined))continue;
    const voice=rehearsalVoice(book.cast[l.actor],l.actor);
    if(!/\p{L}/u.test(l.text))throw Error('Zeile '+(s.index+1)+' braucht einen aussprechbaren Satz.');
    todo.push({index:s.index,voice,mood:s.mood,text:l.text,direction:direction[s.mood]});
  }
  if(!todo.length)throw Error('Alle ausgewählten Zeilen haben bereits Aufnahmen.');
  return todo;
}

type TakeOne=(turn:ReturnType<typeof turnPlan>[number])=>Promise<Track>;
type Progress=(v:number,label:string)=>void;
/** No partial rewrite on a failed or cancelled line. A manually selected
 * recording is never replaced by the synthetic rehearsal. */
export async function voiceLines(book:Script,only:number|undefined,signal:AbortSignal,progress:Progress,speak:TakeOne){
  signal.throwIfAborted();
  const todo=turnPlan(book,only);
  const completed=new Map<string,Track>();
  const next={...book,lines:book.lines.slice()};
  for(const [i,turn] of todo.entries()){
    signal.throwIfAborted();
    const line=book.lines[turn.index],label='Zeile '+(turn.index+1)+' · '+book.cast[line.actor].name;
    progress(15+Math.round(84*i/todo.length),label+' · Probestimme '+(i+1)+' von '+todo.length);
    try{
      const key=JSON.stringify([turn.voice,turn.mood,turn.text]);
      const track=completed.get(key)??await speak(turn);
      signal.throwIfAborted();
      completed.set(key,track);
      next.lines[turn.index]=attachDialogueTrack(line,{...track,draft:{voice:turn.voice,mood:turn.mood}},true);
      directScript(next);
    }catch(error){
      signal.throwIfAborted();
      throw Error(label+' · '+(error instanceof Error?error.message:'Bitte die Stimme erneut versuchen.'));
    }
  }
  return next;
}

export async function rehearse(book:Script,only:number|undefined,signal:AbortSignal,progress:Progress){
  signal.throwIfAborted();
  if(!path||!/^speech\/voice-[\w-]+\.js$/.test(path))throw Error('Die lokale Sprechprobe fehlt in dieser Ausgabe.');
  turnPlan(book,only);
  const worker=new Worker(new URL(path,location.href),{type:'module'});
  try{
    return await voiceLines(book,only,signal,progress,async turn=>{
      const bytes=await readLocalVoice(worker,turn.text,signal,{voice:turn.voice,direction:turn.direction});
      return dialogueRecording(new File([bytes],'Probe.wav',{type:'audio/wav'}),signal);
    });
  }finally{worker.terminate();}
}
