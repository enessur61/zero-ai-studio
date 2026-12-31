import {awaitVideoRead,MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';
import {MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {sha256Blob} from './localArtifactShelf.ts';
import {makePackage,openPackage} from './celPackage.ts';
import {frameLimit,fps} from './celAnimation.ts';
import {isolatedSpeechClock} from './speechMatch.ts';
import {readTweaks} from './paperPerformance.ts';
import {decodeCutVoice} from './celCutAudio.ts';
import {localRecording} from './paperTake.ts';
import {actorFields,draftFields,timingOptions,directScript,exampleText,invalidDialogue,lineSettings,scriptFromText,voiceMouth,
  type Line,type Script,type Track} from './paperDialogue.ts';

const headerLimit=300_000;
const version='ZERO-Dialog-1';
declare const __ZERO_DIALOGUE_TAKES__:string[]|null;
const takes=typeof __ZERO_DIALOGUE_TAKES__==='undefined'?null:__ZERO_DIALOGUE_TAKES__;
export const hasDialogueExample=Boolean(takes);

export async function dialogueRecording(input:File,signal:AbortSignal):Promise<Track>{
  signal.throwIfAborted();
  const file=await localRecording(input,signal);
  const digest=await awaitVideoRead(()=>sha256Blob(file),signal);
  const pcm=await decodeCutVoice(file,signal,frameLimit);
  signal.throwIfAborted();
  const clock=file.type==='audio/wav'&&file.size<=2*1024*1024&&pcm.numberOfChannels===1
    ?isolatedSpeechClock(new Uint8Array(await awaitVideoRead(()=>file.arrayBuffer(),signal)),pcm,fps):undefined;
  const mouth=voiceMouth(pcm,clock);
  if(!mouth.some(p=>p.opening>0))throw Error('Die Aufnahme enthält keine erkennbare Stimmbewegung. Bitte prüfe sie.');
  return {file,digest,samples:pcm.length,mouth,...(clock?{clock}:{})};
}

export async function openDialogueExample(signal:AbortSignal){
  const script=scriptFromText(exampleText);
  if(!takes||takes.length!==script.lines.length)throw Error('Die Beispielstimmen fehlen in dieser Ausgabe.');
  for(const [i,s] of takes.entries()){
    signal.throwIfAborted();
    const b=Uint8Array.from(atob(s),ch=>ch.charCodeAt(0));
    script.lines[i].track=await dialogueRecording(new File([b],'Dialog.wav',{type:'audio/wav'}),signal);
  }
  directScript(script);
  return script;
}

function manifest(s:Script){
  directScript(s);
  return {version,cast:s.cast.map(actorFields),light:s.light,hd:s.hd,captions:s.captions,sound:s.sound,...timingOptions(s),
    lines:s.lines.map(l=>({...lineSettings(l),audio:l.track?{digest:l.track.digest,size:l.track.file.size,...draftFields(l.track.draft),
      ...(l.track.tweaks?.length?{tweaks:l.track.tweaks}:{})}:null}))};
}
export async function saveDialogue(s:Script,signal:AbortSignal){
  signal.throwIfAborted();
  const doc=manifest(s),entries=new Map<string,File>();
  for(const {track} of s.lines){
    if(!track)continue;
    const {file,digest}=track;
    if(file.size>=8_000_000||await awaitVideoRead(()=>sha256Blob(file),signal)!==digest)throw Error(invalidDialogue);
    entries.set(digest,file);
  }
  return makePackage('Dialog',doc,[...entries.values()],headerLimit,signal);
}
export async function loadDialogue(file:File,signal:AbortSignal,requiredId?:string):Promise<Script>{
  signal.throwIfAborted();
  const data=await openPackage([file],headerLimit,MAX_VIDEO_EXPORT_BYTES,signal,true);
  if(!data||data.manifest?.version!==version)throw Error('Wähle ein Dialogbuch aus „Dialog sichern“. Ein Schnittprojekt öffnest du im Schnitt.');
  if(requiredId!==undefined&&data.id!==requiredId)throw Error(invalidDialogue);
  const {manifest:doc,raw,media}=data;
  if(!Array.isArray(doc.lines)||!doc.lines.length||doc.lines.length>MAX_VIDEO_SCENES||
    !Array.isArray(doc.cast)||doc.cast.length!==2)throw Error(invalidDialogue);
  const loaded:Script={cast:[actorFields(doc.cast[0]),actorFields(doc.cast[1])],
    light:doc.light,hd:doc.hd,captions:doc.captions,sound:doc.sound,...timingOptions(doc),lines:[]};
  const found=new Map<string,Track>();
  let at=0,budget=0;
  for(const entry of doc.lines){
    const l:Line=lineSettings(entry);
    if(entry.audio!==null){
      const {size,digest}=entry.audio??{};
      if(!Number.isSafeInteger(size)||size<44||size>=8_000_000||typeof digest!=='string'||
         !/^[a-f0-9]{64}$/.test(digest)||(budget+=size)>MAX_VIDEO_EXPORT_BYTES)throw Error(invalidDialogue);
      let track=found.get(digest);
      if(!track){
        const part=media.slice(at,at+size);
        if(part.size!==size||await awaitVideoRead(()=>sha256Blob(part),signal)!==digest)throw Error(invalidDialogue);
        track=await dialogueRecording(new File([part],'Dialogaufnahme'),signal);
        found.set(digest,track);at+=size;
      }
      if(track.file.size!==size)throw Error(invalidDialogue);
      l.track={...track,...draftFields(entry.audio.draft),
        ...(entry.audio.tweaks===undefined?{}:{tweaks:readTweaks(entry.audio.tweaks,track.mouth.length)})};
    }
    loaded.lines.push(l);
  }
  if(at!==media.size||JSON.stringify(manifest(loaded))!==raw)throw Error(invalidDialogue);
  signal.throwIfAborted();
  return loaded;
}
