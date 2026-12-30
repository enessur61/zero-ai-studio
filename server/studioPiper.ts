import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { FilmSpeechTurn, StudioProject } from '../src/types/zero.ts';
import { localRoleLabel, readLocalCast } from '../src/zero/memory/localCast.ts';
import { PIPER_ROLE_MODEL } from '../src/zero/studio/piperTake.mjs';
import { findSeriesRecording, validateLocalCastScenes } from './localCastArchive.ts';
import { piperLine, piperModelDigest, piperConfigDigest } from '../src/zero/studio/piperPronunciation.mjs';
import { readPiperTake } from '../src/zero/studio/piperTake.mjs';
import { devicePiperLengthScale, devicePiperPerformanceSpeed } from '../lib/voicePerformance.ts';
import { spokenGermanText } from '../lib/sceneSpeech.ts';
import { isNarratorDirection } from '../lib/narratorDirection.ts';
import { isNarrationWav } from '../lib/localNarration.ts';

function privateRuntime() {
  return process.env.NODE_ENV==='test' && process.env.ZERO_HTTP_TEST_HANDLER==='1' &&
    !process.env.DATABASE_URL && !process.env.RENDER;
}
let localModel: string | undefined;
export function studioPiperReady() { return Boolean(localModel && privateRuntime()); }

// Called only by the optional personal test service, never from an HTTP
// request, a project, an environment-provided URL or a production startup.
export async function registerStudioPiper(path: string) {
  if (localModel || !privateRuntime() || !isAbsolute(path)) return false;
  async function verified(file:string, length:number, digest:string) {
    const info = await lstat(file);
    return info.isFile() && info.size===length && await realpath(file)===file &&
      createHash('sha256').update(await readFile(file)).digest('hex')===digest;
  }
  try {
    if (!await verified(path+'.json',5033,piperConfigDigest) ||
        !await verified(path,63516051,piperModelDigest) || localModel || !privateRuntime()) return false;
    localModel=path;
    return true;
  } catch { return false; }
}

let worker: Worker | undefined;
let busy=false;
let retire: NodeJS.Timeout | undefined;
function stop(active:Worker) {
  if (worker!==active) return;
  worker=undefined;
  clearTimeout(retire);
  void active.terminate();
}

export class StudioVoiceError extends Error {
  constructor(public readonly status:400|409|503,message:string){super(message);}
}

export function selectedPiperSpeaker(name:unknown, cast:readonly {id:string;name:string}[], turns:readonly FilmSpeechTurn[]) {
  if (typeof name!=='string' || name.length>100 || !name.trim()) throw Error('Wähle genau eine sprechende Figur für Thorsten.');
  const key=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('de-DE');
  const roles=cast.filter(actor=>key(actor.name)===key(name) && turns.some(t=>t.speakerId===actor.id) && actor.id!=='narrator');
  if (roles.length!==1) throw Error('Der Name für Thorsten muss genau einer Figur mit Dialog entsprechen.');
  if (turns.some(t=>t.speakerId===roles[0].id && (t.geminiVoice || !piperLine(spokenGermanText(t.text))))) {
    throw Error('Für Thorsten bitte kurze deutsche Sätze mit höchstens 420 Zeichen pro Dialogzeile verwenden.');
  }
  return roles[0].id;
}

// No free-form synthesis endpoint. Only an unbound, already saved line of
// the authenticated project can be rendered. The client never supplies PCM,
// text, performance or a model path. Recheck the project after the slow step.
export function planPiperTake(project:StudioProject, owner:string, body:unknown) {
  const request = body as { type?:string; studioVoice?:{sceneId?:string; turnIndex?:number}; expectedVersion?:number };
  const ref = request?.studioVoice;
  if (request?.type!=='audio' || !ref || typeof ref!=='object' ||
      Object.keys(request).length!==3 || !Object.hasOwn(request,'expectedVersion') ||
      Object.keys(ref).length!==2 || typeof ref.sceneId!=='string' || !ref.sceneId ||
      typeof ref.turnIndex!=='number' || !Number.isInteger(ref.turnIndex) || ref.turnIndex<0 || ref.turnIndex>11) {
    throw new StudioVoiceError(400,'Ungültige Zeilenauswahl.');
  }
  const input=project.directorInput;
  if (!owner || project.ownerId!==owner || project.version!==request.expectedVersion ||
      !Number.isInteger(project.version) || project.directorMode!=='storyboard' || project.directorVoice!=='local' ||
      !input?.localCast || !input.offlineOnly || !input.roleDialogue || input.generateImages ||
      input.sendAudioReferences || input.sendClipReferences || input.allowOwnServerCpuMp4 || project.directorLocalRoleFallback) {
    throw new StudioVoiceError(409,'Der lokale Rollenplan oder die Version stimmt nicht mehr.');
  }
  const scenes=project.scenes.filter(s=>s.id===ref.sceneId);
  const turn = scenes.length===1 ? scenes[0].speechTurns?.[ref.turnIndex] : undefined;
  if (!turn || turn.speakerId==='narrator' || turn.geminiVoice || !piperLine(spokenGermanText(turn.text)) ||
      !readLocalCast(input.localCast).some(role=>role.voice==='thorsten' && role.speakerId===turn.speakerId)) {
    throw new StudioVoiceError(400,'Diese Zeile ist keiner Thorsten-Rolle zugeordnet.');
  }
  validateLocalCastScenes(project,project.scenes);
  const existing = findSeriesRecording([project],turn,'thorsten');
  if (!existing && (turn.audioAssetId || project.status==='Exportiert' || project.assets.length>=200)) {
    throw new StudioVoiceError(409,'Für diese Zeile ist keine neue Aufnahme zulässig.');
  }
  return { turn, existing, stamp:createHash('sha256').update(JSON.stringify(project)).digest('hex'),
    fields:{ type:'audio' as const, modelId:PIPER_ROLE_MODEL, voiceLabel:localRoleLabel(turn,'thorsten'),
      title:'Thorsten · '+turn.text.slice(0,60),sourceText:turn.text,expectedVersion:project.version } };
}

export async function recordPiperRole(turn: FilmSpeechTurn): Promise<string> {
  const text=spokenGermanText(turn.text);
  const direction=turn.performance;
  if (!studioPiperReady()) throw new StudioVoiceError(503,'Die lokale Thorsten-Stimme ist nicht bereit. Deine Aufnahmen bleiben erhalten.');
  if (busy) throw new StudioVoiceError(409,'Eine Aufnahme läuft bereits. Warte, bis sie gespeichert ist.');
  if (!piperLine(text) || (direction!==undefined && !isNarratorDirection(direction))) {
    throw new StudioVoiceError(400,'Diese Zeile ist für die lokale Stimme ungeeignet.');
  }
  busy=true;
  clearTimeout(retire);
  try {
    if (!worker) {
      const current = new Worker(new URL('./studioPiperWorker.mjs',import.meta.url),
        {workerData:{path:localModel},env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:512}});
      worker=current;
      current.on('error',()=>stop(current));
      current.on('exit',()=>{ if (worker===current) worker=undefined; });
    }
    const active=worker;
    const lengthScale=devicePiperLengthScale(devicePiperPerformanceSpeed(direction));
    const noise=/quiet|sad|soft|restrained/.test(direction??'') ? .46 : /urgent|joyful|escalating/.test(direction??'') ? .74 : .60;
    const data=await new Promise<Uint8Array>((resolve,reject)=>{
      const failed=()=>finish();
      const result=(message:{bytes?:Uint8Array})=>finish(message?.bytes);
      const timer=setTimeout(failed,75_000);
      function finish(bytes?:Uint8Array) {
        clearTimeout(timer);
        active.off('message',result);
        active.off('error',failed);
        active.off('exit',failed);
        if (bytes instanceof Uint8Array && readPiperTake(bytes) && isNarrationWav(new Uint8Array(bytes).buffer)) resolve(bytes);
        else {stop(active);reject(Error('Keine geprüfte Aufnahme.'));}
      }
      active.once('message',result);
      active.once('error',failed);
      active.once('exit',failed);
      try {active.postMessage({text,lengthScale,noise});} catch { failed(); }
    });
    retire=setTimeout(()=>stop(active),90_000);
    retire.unref();
    return 'data:audio/wav;base64,'+Buffer.from(data).toString('base64');
  } catch {
    throw new StudioVoiceError(503,'Thorsten konnte diese Zeile nicht vollständig aufnehmen. Keine Ersatzstimme verwendet.');
  } finally {busy=false;}
}
