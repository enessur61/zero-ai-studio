import {MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';
import {cutList,cutTooLarge,inspectCutClip,makeCelCut,type CutClip} from './celCut.ts';
import {makeDrawnShot} from './celMovie.ts';
import {dialoguePictureKey,directScript,type Script} from './paperDialogue.ts';
import {dialogueStage} from './paper/conversation.mjs';

export type DialogueCache=Map<string,Omit<CutClip,'line'|'sounds'>>;
type Progress=(v:number,label:string)=>void;

/** Only verified, silent picture tracks are reusable. Sound, dialogue and
 * placement are rebuilt from the current script even on a complete hit. */
export function trimDialogueCache(book:Script,cache:DialogueCache){
  const plan=directScript(book);
  const keys=plan.shots.map(s=>dialoguePictureKey(book,s));
  const live=new Set(keys);
  for(const key of cache.keys())if(!live.has(key))cache.delete(key);
  return {...plan,keys,ready:keys.filter(key=>cache.has(key)).length};
}

export async function renderDialogue(book:Script,signal:AbortSignal,progress:Progress,cache:DialogueCache=new Map(),
  checkpoint?:(index:number,key:string,file:File)=>Promise<void>){
  signal.throwIfAborted();
  const {shots,frames,keys}=trimDialogueCache(book,cache);
  const clips:CutClip[]=[];
  let reused=0,bytes=0;
  let held=Array.from(cache.values()).reduce((n,c)=>n+c.file.size,0);
  for(const shot of shots){
    signal.throwIfAborted();
    const prefix='Einstellung '+(shot.index+1)+'/'+shots.length+' · '+shot.line.role+' · ';
    const update=(v:number,label:string)=>progress(Math.round(84*(shot.start+v*shot.frames/100)/frames),prefix+label);
    const key=keys[shot.index],name='Dialog-'+String(shot.index+1).padStart(2,'0')+'.mp4';
    let clip=cache.get(key);
    if(clip){reused++;update(100,'Bildspur übernommen');}
    else{
      update(0,'Zeichnen');
      const movie=await makeDrawnShot(shot.frames,book.hd,signal,update,canvas=>dialogueStage(canvas,book,shot));
      signal.throwIfAborted();
      held+=movie.size;
      if(held>MAX_VIDEO_EXPORT_BYTES)throw Error(cutTooLarge);
      clip=await inspectCutClip(new File([movie],name,{type:'video/mp4'}),signal);
      signal.throwIfAborted();
      if(clip.frames!==shot.frames)throw Error(prefix+'Bildzahl stimmt nicht.');
      cache.set(key,clip);
    }
    bytes+=clip.file.size;
    if(bytes>MAX_VIDEO_EXPORT_BYTES)throw Error(cutTooLarge);
    if(checkpoint){
      await checkpoint(shot.index,key,clip.file);
      signal.throwIfAborted();
    }
    const file=clip.file.name===name?clip.file:new File([clip.file],name,{type:'video/mp4'});
    clips.push({...clip,file,sounds:shot.sounds,line:shot.line});
  }
  if(cutList(clips).frames!==frames)throw Error('Fehler in der Dialoglänge.');
  const result=await makeCelCut(clips,undefined,signal,(v,label)=>progress(84+Math.round(.16*v),label));
  signal.throwIfAborted();
  return {clips,result,reused};
}
