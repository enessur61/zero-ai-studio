import { castFrameVoice } from './castTimeline.mjs';

/** A local actor must never inherit the narrator's or another role's speech.
 * Do not enable a new speaking action over an authored walk/prop/reaction. */
export function localCastActorId(scene, action, strictClips){
  if(strictClips||scene?.imageUrl||scene?.videoUrl||!(action===null||action==='speak'))return undefined;
  const ids=scene?.characterIds;
  const id=Array.isArray(ids)&&ids.length===1?ids[0]:undefined;
  if(typeof id!=='string'||!/^[\w-]{1,100}$/u.test(id)||id==='narrator'||!Array.isArray(scene.speechTurns))return undefined;
  return scene.speechTurns.some(t=>t?.speakerId===id&&typeof t.text==='string'&&t.text.trim())?id:undefined;
}

/** The raw envelope must come from the actual fitted PCM, before any temporal
 * smoothing. Smoothing is confined to three consecutive active frames of the
 * same original turn. Source-clock/PCM mismatch cannot authorize animation. */
export function castActorTrack(clock,timing,raw,fps,ids,pcm,turns){
  if(!clock||!timing||!(raw instanceof Float32Array)||!raw.length||raw.length>5401||
    !Number.isInteger(fps)||fps<1||fps>60||!Array.isArray(ids)||ids.length<1||ids.length>2||new Set(ids).size!==ids.length||
    ids.some(id=>typeof id!=='string'||!/^[\w-]{1,100}$/u.test(id)||id==='narrator')||
    !pcm||pcm.numberOfChannels!==1||pcm.sampleRate!==clock.sampleRate||pcm.length!==clock.totalSamples||
    !Number.isInteger(pcm.sampleRate)||pcm.sampleRate<8000||pcm.sampleRate>192000||
    !Number.isFinite(timing.durationSec)||timing.durationSec<=0||timing.durationSec>90.000001||
    !Number.isFinite(timing.playbackRate)||timing.playbackRate<=0||timing.playbackRate>1.15||
    raw.length!==Math.ceil(timing.durationSec*fps)||!Array.isArray(clock.spans)||!clock.spans.length||clock.spans.length>512)return undefined;
  // A derived WSOLA clock can contain several disjoint runs per original turn.
  // Recheck the ordered sample intervals and exact authored speaker binding
  // before letting the compositor associate performance/visemes with an index.
  if(clock.turnIndices!==undefined&&(!Array.isArray(clock.turnIndices)||clock.turnIndices.length!==clock.spans.length))return undefined;
  if(turns!==undefined&&(!Array.isArray(turns)||!turns.length||turns.length>12||
    (!clock.turnIndices&&clock.spans.length!==turns.length)))return undefined;
  let previousEnd=0,previousTurn=-1;
  for(let i=0;i<clock.spans.length;i++){
    const span=clock.spans[i],turn=clock.turnIndices?.[i]??i;
    if(!span||typeof span.speakerId!=='string'||!/^[\w-]{1,100}$/u.test(span.speakerId)||
      !Number.isSafeInteger(span.startSample)||!Number.isSafeInteger(span.endSample)||span.startSample<previousEnd||
      span.endSample<=span.startSample||span.endSample>clock.totalSamples||!Number.isInteger(turn)||turn<0||turn<previousTurn||turn>11||
      (turns!==undefined&&turns[turn]?.speakerId!==span.speakerId))return undefined;
    previousEnd=span.endSample;previousTurn=turn;
  }
  const offset=(timing.sourceOffsetSec??0)*pcm.sampleRate;
  if(!Number.isFinite(offset)||offset<0||Math.abs(offset-Math.round(offset))>1e-6)return undefined;
  const start=Math.round(offset),perFrame=pcm.sampleRate*timing.playbackRate/fps;
  const out=new Float32Array(raw.length),labels=new Int16Array(raw.length).fill(-1);
  // Match the exact integer sample window used by speechMouthFrames, not only
  // the ideal fractional time. Do not retain neighbouring-role edge samples.
  let slot=0;
  for(let f=0;f<raw.length;f++){
    const from=start+Math.floor(f*perFrame);
    const to=Math.min(pcm.length,start+Math.ceil(Math.min((f+1)/fps,timing.durationSec)*pcm.sampleRate*timing.playbackRate));
    while(slot<clock.spans.length&&clock.spans[slot].endSample<=from)slot++;
    const span=clock.spans[slot];
    if(!span||to<=from||from<span.startSample||to>span.endSample||!ids.includes(span.speakerId))continue;
    const active=castFrameVoice(clock,timing,raw,f,fps,ids);
    if(!active||active.speakerId!==span.speakerId||!Number.isInteger(active.turnIndex)||active.turnIndex<0||active.turnIndex>11)continue;
    out[f]=active.amplitude;labels[f]=active.turnIndex;
  }
  if(fps>=20){
    let previous=out[0];
    for(let f=1;f+1<out.length;f++){
      const current=out[f],next=out[f+1];
      if(labels[f]>=0&&labels[f-1]===labels[f]&&labels[f+1]===labels[f]&&previous>0&&current>0&&next>0){
        out[f]=.75*current+.125*(previous+next);
      }
      previous=current;
    }
  }
  return {frames:out,labels};
}

export function castActorFrames(clock,timing,raw,fps,ids,pcm,turns){
  return castActorTrack(clock,timing,raw,fps,ids,pcm,turns)?.frames;
}

/** Missing legacy timing is not the same as a supplied clock that failed
 * verification. In the latter case keep the sound but never guess motion. */
export function localCastMotionMode(localCast,hasSuppliedClock,hasVerifiedFrames){
  return localCast&&hasVerifiedFrames?'timed':localCast&&hasSuppliedClock?'unverified':'legacy';
}
