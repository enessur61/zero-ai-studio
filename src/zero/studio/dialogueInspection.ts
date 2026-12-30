import type { StudioProject } from '../../types/zero.ts';
import { decodeVerifiedCastPcm } from '../../../lib/castPcmDecode.mjs';
import { reviewVerifiedRoleMix } from '../../../lib/directorVoiceTools.ts';
import { VIDEO_EXPORT_FPS as fps } from '../../../lib/videoFramePlan.ts';
import { bindSpeechClock,confirmedLocalLine } from './speechClock.ts';
import {activityWindows,contrastFrames,dialogueAudioRate,lipWidthCue,type ContrastPoint} from './dialogueContrast.ts';
import { dialogueShots, dialogueShotAt } from './dialogueCamera.ts';
import type {CastTarget} from './dialogueContinuity.ts';
import {harborCallFrame,showingHarborResponse} from './signalRoom.ts';
import {speechMouthFrames} from '../../../lib/cinematicMotion.ts';
import {castActorTrack} from '../../../lib/castActorFrames.mjs';
import {compileEnsemble} from '../../../lib/ensembleStage.mjs';
import {castFrameVoice} from '../../../lib/castTimeline.mjs';
import {readLocalCast} from '../memory/localCast.ts';

export const CHECK_RATE = dialogueAudioRate;
export type DialogueLine = { scene:number; line:number; correlation:number; lagMs:number; matched:boolean };
export type LipTarget = { scene:number; line:number; frame:number; vowel:boolean; side:0|1 };
type Factory = Pick<BaseAudioContext,'createBuffer'>;
export const unavailable = 'Für diese Aufnahme fehlen eindeutige Zeitangaben oder passende Nahaufnahmen.';

/** A local cast with two eSpeak actors can verify activity without a
 * neural performer. No new voice is chosen when inspecting an export. */
export function inspectionCast(project:StudioProject) {
  try {
    const cast=readLocalCast(project.directorInput?.localCast);
    const actors=cast.filter(row=>row.speakerId!=='narrator');
    if(actors.some(row=>row.voice==='thorsten')||actors.length>=2)return cast;
  } catch { return; }
}

/** Compare the centre of each original line with actual decoded film sound.
 * Retain time on the MP4 clock. Do not repair a delay by moving the pictures.
 * Samples are spread across the line and include its internal pauses. */
export function compareDialogue(source:Float32Array, rate:number, start:number, end:number,
                                offset:number, audio:Float32Array) {
  const size=end-start, pad=Math.min(Math.floor(.05*rate),Math.floor(.1*size));
  const unknown={correlation:0,lagMs:0,matched:false};
  if (!Number.isInteger(rate) || rate<8000 || rate>48000 || !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) || start<0 || end>source.length || size<.15*rate ||
      !Number.isFinite(offset) || offset<0 || offset+end/rate>audio.length/CHECK_RATE+1/fps) return unknown;
  const from=Math.ceil((start+pad)*CHECK_RATE/rate);
  const to=Math.floor((end-pad)*CHECK_RATE/rate);
  const stride=Math.max(3,Math.floor((to-from)/4096));
  const sequence:number[]=[];
  let energy=0;
  for (let n=from;n<to;n+=stride) {
    const t=n*rate/CHECK_RATE, i=Math.floor(t);
    const v=source[i]+(source[i+1]-source[i])*(t-i);
    sequence.push(v);
    energy+=v*v;
  }
  if (!(energy>sequence.length*1e-7))return unknown;
  let best=0, lag=0;
  const peaks=new Float32Array(961);
  const base=Math.round(offset*CHECK_RATE)+from;
  for (let shift=-480;shift<=480;shift++) {
    let cross=0,power=0;
    for (let k=0,j=base+shift;k<sequence.length;k++,j+=stride) {
      const sample=audio[j]??0;
      cross+=sequence[k]*sample;
      power+=sample*sample;
    }
    const value=cross/Math.sqrt(power*energy);
    peaks[shift+480]=value;
    if(value>best){best=value;lag=shift;}
  }
  // A sparse scan can alias periodic energy into a plausible delay. Check
  // the winning offset again at every sample, and reject competing peaks.
  let cross=0,power=0,full=0;
  for(let n=from;n<to;n++) {
    const t=n*rate/CHECK_RATE, i=Math.floor(t);
    const v=source[i]+(source[i+1]-source[i])*(t-i);
    const sample=audio[base+n-from+lag]??0;
    cross+=v*sample;
    full+=v*v;power+=sample*sample;
  }
  const correlation=cross/Math.sqrt(full*power);
  if(!Number.isFinite(correlation))return unknown;
  const ambiguous=peaks.some((value,j)=>Math.abs(j-480-lag)>16 && value>=best-.035);
  return {correlation,lagMs:lag*1000/CHECK_RATE,
    matched:correlation>=.65 && !ambiguous && Math.abs(lag)*fps<CHECK_RATE};
}

// Select positions from the saved model durations and raw recording energy.
// No mouth pose, renderer output or text-based estimate is used here.
export async function inspectDialogueClock(project:StudioProject, audio:Float32Array,
                                            factory:Factory,signal:AbortSignal) {
  const {scenes,targetDurationSec:duration}=project;
  const cast=inspectionCast(project);
  if (!cast || !project.directorInput?.offlineOnly || project.directorMode!=='storyboard' ||
      !Number.isInteger(duration) || duration<20 || duration>120 || audio.length!==duration*CHECK_RATE ||
      !scenes.length || scenes.length>24) throw Error(unavailable);
  const neural=cast.find(r=>r.voice==='thorsten');
  const lines:DialogueLine[]=[], targets:LipTarget[]=[],castTargets:CastTarget[]=[];
  const contrasts:ContrastPoint[]=[];
  let partnerLines=0;
  let offset=0;
  for(const [sceneIndex,scene] of scenes.entries()) {
    signal.throwIfAborted();
    const turns=scene.speechTurns;
    if (!turns?.length || turns.length>12 || !scene.audioDataUrl || scene.imageUrl || scene.videoUrl ||
        !Number.isInteger(scene.durationSec) || scene.durationSec<=0 ||
        offset+scene.durationSec>duration) throw Error(unavailable);
    const decoded=await decodeVerifiedCastPcm(factory,scene.voiceover?.castTimeline,turns,scene.audioDataUrl,signal);
    // Fitted/retimed, cropped and unknown mixes need separate evidence.
    if (!decoded || decoded.buffer.duration>scene.durationSec)throw Error(unavailable);
    const clock=await reviewVerifiedRoleMix(scene,decoded.buffer,signal);
    if (!clock || clock.spans.length!==turns.length) throw Error(unavailable);
    const marks=await bindSpeechClock(clock,turns,project.assets,decoded.buffer,signal);
    const pcm=decoded.buffer.getChannelData(0),rate=clock.sampleRate;
    const ids=scene.characterIds??[];
    const shots=dialogueShots(clock,ids,decoded.buffer.duration,clock);
    const time={durationSec:decoded.buffer.duration,playbackRate:1};
    const ensemble=compileEnsemble(scene.videoPrompt,ids,'speak');
    const track=ensemble?.mode==='dialog'
      ? castActorTrack(clock,time,speechMouthFrames(decoded.buffer,time.durationSec,1,fps,0,false),fps,ids,decoded.buffer,turns)
      : undefined;
    const call=track ? harborCallFrame(scene,track,fps):undefined;
    for(const [n,span] of clock.spans.entries()) {
      signal.throwIfAborted();
      const {startSample:start,endSample:end,speakerId}=span;
      const role=cast.find(r=>r.speakerId===speakerId);
      if(!role)throw Error(unavailable);
      const check=compareDialogue(pcm,rate,start,end,offset,audio);
      const ref={scene:sceneIndex+1,line:n+1};
      lines.push({...ref,...check});
      const side=ids.indexOf(speakerId);
      // Take one central frame of each verified on-screen speaking turn.
      // Keep this independent of lip shape, assigned synthesizer and pixels.
      const local=Math.floor((start+end)*fps/(2*rate));
      const mid=dialogueShotAt(shots,local);
      const current=track && castFrameVoice(clock,time,track.frames,local,fps,ids);
      if(check.matched && current?.speakerId===speakerId && ids.length===2 && (side===0 || side===1) && ensemble?.mode==='dialog' &&
          !ensemble.blocking && (!mid || mid.actorId===speakerId) && (end-start)/rate>=.5) {
        castTargets.push({...ref,frame:offset*fps+local,local,side,progress:mid?.progress??.5,group:!mid,
          strength:current.amplitude,turn:current.turnProgress,response:call===undefined?undefined:(local-call)/fps});
      }
      const addContrast=(local:number,kind:ContrastPoint['kind'])=>{
        const point={...ref,frame:local,kind,wide:false};
        const frames=contrastFrames(point);
        if(!frames.every(f=>dialogueShotAt(shots,f)?.actorId===speakerId))return;
        const wide=call!==undefined && frames.some(f=>showingHarborResponse((f-call)/fps));
        contrasts.push({...point,frame:offset*fps+local,wide});
      };
      if(speakerId!==neural?.speakerId) {
        if(speakerId==='narrator')continue;
        partnerLines++;
        if(!check.matched||ids.length!==2||(side!==0&&side!==1)||
            ensemble?.mode!=='dialog'||ensemble.blocking||!track||
            !await confirmedLocalLine(turns[n],role.voice,project.assets,pcm,rate,start,end,signal))continue;
        for(const row of activityWindows(pcm,rate,start,end,audio,offset,check.lagMs))addContrast(row.local,row.kind);
        continue;
      }
      if(!marks)throw Error(unavailable);
      if(!check.matched || ids.length!==2 || (side!==0 && side!==1)) continue;
      for(let f=Math.ceil(start*fps/rate);f<Math.floor(end*fps/rate);f++){
        if(dialogueShotAt(shots,f)?.actorId!==speakerId)continue;
        const center=Math.floor((f+.5)*rate/fps);
        const value=marks[center],code=(value&15)-1;
        if ((value>>4)!==n+1)continue;
        let power=0,count=0;
        for(let j=Math.floor(f*rate/fps);j<(f+1)*rate/fps;j+=4){
          power+=pcm[j]*pcm[j];count++;
        }
        const width=lipWidthCue(code,power/count);
        if(width&&track&&ensemble?.mode==='dialog'&&!ensemble.blocking)addContrast(f,width);
        if(code!==1&&code!==4)continue;
        // Eliminate inaudible consonants and weak vowel tails.
        if (power/count<(code===4?.0004:.000004))continue;
        targets.push({...ref,frame:offset*fps+f,vowel:code===4,side});
      }
    }
    offset+=scene.durationSec;
  }
  if(offset!==duration)throw Error(unavailable);
  return {lines,targets,castTargets,contrasts,partnerLines};
}

/** Bound decoder work and choose BOTH classes before seeing any pixels. */
export function sampleLipTargets(points:readonly LipTarget[],limit=30) {
  if (!Number.isInteger(limit) || limit<1 || limit>48) throw Error(unavailable);
  const sample=(values:LipTarget[])=>values.length<=limit ? values
    : Array.from({length:limit},(_,i)=>values[Math.floor((i+.5)*values.length/limit)]);
  return [...sample(points.filter(p=>p.vowel)),...sample(points.filter(p=>!p.vowel))].sort((a,b)=>a.frame-b.frame);
}
