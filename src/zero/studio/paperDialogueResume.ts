import {awaitVideoRead} from '../../../lib/videoValidation.ts';
import {slotChanged,slotInvalid,type DialogueSlot,type Snapshot} from '../memory/dialogueSlot.ts';
import {inspectCutClip} from './celCut.ts';
import {directScript,dialoguePictureKey,type Script} from './paperDialogue.ts';
import {loadDialogue,saveDialogue} from './paperDialogueProject.ts';
import type {DialogueCache} from './paperDialogueMovie.ts';

// Increment when the drawing renderer changes. A different renderer can
// still open the script and recordings but must draw new pictures.
const renderer=1;
type Progress=(v:number,label:string)=>void;
async function digest(bytes:ArrayBuffer,signal:AbortSignal){
  const hash=await awaitVideoRead(()=>crypto.subtle.digest('SHA-256',bytes),signal);
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
}
const fingerprint=(key:string,signal:AbortSignal)=>digest(new TextEncoder().encode(key).buffer,signal);

export async function beginShoot(book:Script,slot:DialogueSlot,signal:AbortSignal,existing?:Snapshot){
  signal.throwIfAborted();
  const {blob}=await saveDialogue(book,signal);
  const bytes=await awaitVideoRead(()=>blob.arrayBuffer(),signal);
  const script=await digest(bytes,signal);
  if(existing){
    if(existing.renderer!==renderer||script!==existing.script||existing.count!==book.lines.length||
      existing.size!==bytes.byteLength||JSON.stringify(await slot.head())!==JSON.stringify(existing))throw Error(slotChanged);
    signal.throwIfAborted();
    return existing;
  }
  signal.throwIfAborted();
  return slot.start({script,size:bytes.byteLength,owner:crypto.randomUUID(),renderer,count:book.lines.length,pictures:[]},bytes);
}

/** Called only after the video reader and the frame comparison accepted a
 * finished silent clip. Duplicate shots need only one physical copy. */
export async function keepPicture(slot:DialogueSlot,state:Snapshot,index:number,key:string,file:File,signal:AbortSignal){
  const picture=await fingerprint(key,signal);
  if(state.pictures.some(p=>p.picture===picture))return state;
  const bytes=await awaitVideoRead(()=>file.arrayBuffer(),signal);
  const proof={index,picture,size:bytes.byteLength,digest:await digest(bytes,signal)};
  signal.throwIfAborted();
  return slot.append(state,proof,bytes);
}

export async function recoverShoot(slot:DialogueSlot,state:Snapshot,signal:AbortSignal,progress:Progress){
  signal.throwIfAborted();
  const body=await awaitVideoRead(()=>slot.read(state,-1),signal);
  if(body.byteLength!==state.size||await digest(body,signal)!==state.script)throw Error(slotInvalid);
  const book=await loadDialogue(new File([body],'ZERO-Dialog.zero'),signal);
  const {shots}=directScript(book);
  if(state.count!==shots.length)throw Error(slotInvalid);
  const cache:DialogueCache=new Map();
  let missed=0,setup:string|undefined;
  for(const [n,p] of state.pictures.entries()){
    signal.throwIfAborted();
    progress(Math.round(100*n/state.pictures.length),'Bildspur prüfen · '+(n+1)+' von '+state.pictures.length);
    const shot=shots[p.index];
    const key=dialoguePictureKey(book,shot);
    if(state.renderer!==renderer||cache.has(key)||await fingerprint(key,signal)!==p.picture){missed++;continue;}
    try{
      const data=await awaitVideoRead(()=>slot.read(state,p.index),signal);
      if(data.byteLength!==p.size||await digest(data,signal)!==p.digest)throw Error(slotInvalid);
      const file=new File([data],'Dialog-'+String(p.index+1).padStart(2,'0')+'.mp4',{type:'video/mp4'});
      const clip=await inspectCutClip(file,signal);
      if(clip.width!==(book.hd?1920:1280)||clip.height!==(book.hd?1080:720)||clip.frames!==shot.frames||
        setup&&clip.setup!==setup)throw Error(slotInvalid);
      setup=clip.setup;
      cache.set(key,clip);
    }catch(error){
      signal.throwIfAborted();
      if(error instanceof Error&&error.message===slotChanged)throw error;
      // Preserve the original slot, the verified script and all intact shots.
      missed++;
    }
  }
  if(JSON.stringify(await slot.head())!==JSON.stringify(state))throw Error(slotChanged);
  signal.throwIfAborted();
  return {book,cache,missed,writable:!missed&&state.renderer===renderer};
}
