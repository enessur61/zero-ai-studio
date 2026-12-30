import { isCastFitOf, type CastPlaybackClock, type CastTimeline } from '../../../lib/castTimeline.mjs';
import type { EnsembleActor } from '../../../lib/ensembleStage.mjs';
import { VIDEO_EXPORT_FPS } from '../../../lib/videoFramePlan.ts';

export interface DialogueShot {
  actorId:string;
  start:number;
  end:number;
}

// The verified cast recording supplies the cut list. An edit never authorizes
// mouth motion, speech attribution or a change to the recording.
export function dialogueShots(clock:CastPlaybackClock, ids:readonly string[], durationSec:number, original?:CastTimeline):DialogueShot[] {
  const {sampleRate, spans, totalSamples, turnIndices}=clock;
  if (ids.length!==2 || ids[0]===ids[1] || ids.some(id=>!id||id==='narrator') ||
      !Number.isSafeInteger(sampleRate) || sampleRate<8000 || sampleRate>192000 || !Number.isSafeInteger(totalSamples) || totalSamples<1 ||
      !Number.isFinite(durationSec) || durationSec<=0 || totalSamples > (durationSec+.001)*sampleRate ||
      !Array.isArray(spans) || !spans.length || spans.length>(turnIndices?512:12)) return [];
  if(turnIndices!==undefined && (!original || !isCastFitOf(clock,original) ||
      original.sampleRate!==sampleRate || original.totalSamples<totalSamples ||
      turnIndices.length!==spans.length || original.spans.length>12)) return [];
  const shots:DialogueShot[]=[];
  let previousEnd=0;
  let previousIndex=-2;
  let previousTurn=-2;
  let lastSeen=-1;
  for(const [index,span] of spans.entries()){
    const turn=turnIndices?.[index]??index;
    if(!span || !Number.isSafeInteger(turn) || turn<0 || turn<lastSeen || turn>11 ||
        (turnIndices && original?.spans[turn]?.speakerId!==span.speakerId) ||
        !Number.isSafeInteger(span.startSample) || !Number.isSafeInteger(span.endSample) ||
        span.startSample<previousEnd || span.startSample>=span.endSample || span.endSample>totalSamples) return [];
    lastSeen=turn;
    previousEnd=span.endSample;
    if(!ids.includes(span.speakerId))continue;
    const start=Math.ceil(span.startSample*VIDEO_EXPORT_FPS/sampleRate);
    const end=Math.floor(span.endSample*VIDEO_EXPORT_FPS/sampleRate);
    if(end-start<VIDEO_EXPORT_FPS)continue;
    const last=shots.at(-1);
    // Hold the listener-side edit through a brief inter-line breath. Never
    // bridge across narration, a third actor or an unverified short line.
    // Missing source turns (including a short narrator) interrupt a fitted
    // sequence even when they left no labelled output span. Same-turn holes
    // never extend an edit into an uncertain overlap.
    const adjacent=previousIndex===index-1 && previousTurn===turn-1;
    previousIndex=index;
    previousTurn=turn;
    if(last && adjacent && start-last.end<=Math.floor(.35*VIDEO_EXPORT_FPS)){
      last.end=start;
      if(last.actorId===span.speakerId){last.end=end;continue;}
    }
    shots.push({actorId:span.speakerId,start,end});
  }
  return ids.every(id=>shots.some(shot=>shot.actorId===id)) ? shots : [];
}

export function dialogueShotAt(shots:readonly DialogueShot[]|undefined,frame:number) {
  const shot=shots?.find(item=>frame>=item.start && frame<item.end);
  return shot ? {actorId:shot.actorId,progress:(frame-shot.start)/Math.max(1,shot.end-shot.start-1)} : undefined;
}

// Keep the camera on one side of the stage axis. The off-centre target leaves
// room in the direction of the partner. Move the eye, never scale the canvas.
export function dialogueCamera(actors:readonly EnsembleActor[],shot:{actorId:string;progress:number}) {
  if(actors.length!==2 || !Number.isFinite(shot.progress) || shot.progress<0 || shot.progress>1)return;
  const actor=actors.find(a=>a.id===shot.actorId);
  const partner=actors.find(a=>a.id!==shot.actorId);
  if(!actor || !partner || Math.abs(actor.x-partner.x)<.8)return;
  const facing=Math.sign(partner.x-actor.x);
  const p=shot.progress;
  const travel=.112*p*p*(3-2*p);
  return {
    eye:[actor.x+facing*.58,1.625,actor.z-1.42+travel] as [number,number,number],
    target:[actor.x+facing*.115,1.502,actor.z] as [number,number,number],
  };
}
