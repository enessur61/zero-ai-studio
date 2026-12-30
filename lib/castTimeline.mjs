// Source sample clock for the existing mono WAV roles mix. No diarization.
export function castMixSpans(turns,lengths,gaps){
  if(!Array.isArray(turns)||!turns.length||turns.length>12||lengths.length!==turns.length||gaps.length!==turns.length)throw Error('Ungültiger Rollenmix.');
  let cursor=0;
  return turns.map((turn,i)=>{
    if(!/^[\w-]{1,100}$/u.test(turn.speakerId)||!Number.isSafeInteger(lengths[i])||lengths[i]<=0||
       !Number.isSafeInteger(gaps[i])||gaps[i]<0||(i===0&&gaps[i]!==0))throw Error('Ungültige Sprechergrenze.');
    cursor+=gaps[i];const startSample=cursor;cursor+=lengths[i];
    if(!Number.isSafeInteger(cursor))throw Error('Ungültige Sprechergrenze.');
    return {speakerId:turn.speakerId,startSample,endSample:cursor};
  });
}
export async function castAudioDigest(url){
  if(typeof url!=='string'||url.length>16*1024*1024||!url.startsWith('data:audio/wav;base64,')||
    !globalThis.crypto?.subtle||typeof TextEncoder==='undefined')return undefined;
  try{
    // Hash the exact persisted URL, not decoded/resampled audio or a short prefix.
    const bytes=new TextEncoder().encode(url);
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  }catch{return undefined;}
}
export function readCastTimeline(value,turns){
  if(!value||typeof value!=='object'||value.version!==1||!Array.isArray(turns)||!turns.length||turns.length>12||
    !Number.isInteger(value.sampleRate)||value.sampleRate<8000||value.sampleRate>192000||
    !Number.isSafeInteger(value.totalSamples)||value.totalSamples<1||value.totalSamples>Math.min(value.sampleRate*90,(12*1024*1024-44)/2)||
    typeof value.audioDigest!=='string'||!/^[0-9a-f]{64}$/u.test(value.audioDigest)||
    !Array.isArray(value.spans)||value.spans.length!==turns.length)return undefined;
  let previous=0;
  const spans=[];
  for(let i=0;i<turns.length;i++){
    const s=value.spans[i];
    if(!s||typeof s.speakerId!=='string'||!/^[\w-]{1,100}$/u.test(s.speakerId)||s.speakerId!==turns[i]?.speakerId||
      !Number.isSafeInteger(s.startSample)||!Number.isSafeInteger(s.endSample)||s.startSample<previous||
      s.startSample-previous>Math.ceil(value.sampleRate*.25)||(i===0&&s.startSample!==0)||
      s.endSample<=s.startSample||s.endSample>value.totalSamples)return undefined;
    spans.push({speakerId:s.speakerId,startSample:s.startSample,endSample:s.endSample});previous=s.endSample;
  }
  if(previous!==value.totalSamples)return undefined;
  return {version:1,sampleRate:value.sampleRate,totalSamples:value.totalSamples,audioDigest:value.audioDigest,spans};
}
export function sameCastTimeline(a,b,turns){
  // An absent legacy clock is valid; malformed supplied metadata is not
  // equivalent to absence, even when both inputs fail validation.
  if(a===undefined&&b===undefined)return true;
  const left=readCastTimeline(a,turns),right=readCastTimeline(b,turns);
  return Boolean(left&&right&&JSON.stringify(left)===JSON.stringify(right));
}
export async function verifyCastTimeline(value,turns,url,decoded){
  const timeline=readCastTimeline(value,turns);
  if(!timeline||!decoded||decoded.numberOfChannels!==1||!Number.isFinite(decoded.duration)||decoded.duration<=0||
    !Number.isFinite(decoded.sampleRate)||decoded.sampleRate<8000||
    Math.abs(decoded.duration-timeline.totalSamples/timeline.sampleRate)>Math.max(2/decoded.sampleRate,2/timeline.sampleRate))return undefined;
  return await castAudioDigest(url)===timeline.audioDigest?timeline:undefined;
}
/** Only complete video frame windows inside one source take are assigned.
 * A boundary frame or narrator/unlisted role never drives an actor mouth.
 * Playback timing is the actual linear source clock, not a text estimate. */
export function castFrameVoice(timeline,timing,frames,frame,fps,ids){
  if(!timeline||!timing||!frames||!Number.isInteger(frame)||frame<0||frame>=frames.length||
    !Number.isInteger(fps)||fps<1||fps>60||!Array.isArray(ids)||
    !Number.isFinite(timing.durationSec)||!Number.isFinite(timing.playbackRate)||timing.playbackRate<=0||
    !Number.isFinite(timing.sourceOffsetSec??0)||(timing.sourceOffsetSec??0)<0)return undefined;
  const t0=frame/fps,t1=Math.min((frame+1)/fps,timing.durationSec);
  if(t1<=t0)return undefined;
  const from=((timing.sourceOffsetSec??0)+t0*timing.playbackRate)*timeline.sampleRate;
  const to=((timing.sourceOffsetSec??0)+t1*timing.playbackRate)*timeline.sampleRate;
  const slot=timeline.spans.findIndex(s=>from>=s.startSample-1e-6&&to<=s.endSample+1e-6);
  const span=timeline.spans[slot];
  if(!span||span.speakerId==='narrator'||!ids.includes(span.speakerId))return undefined;
  const center=(from+to)/2,edge=Math.min(center-span.startSample,span.endSample-center)/timeline.sampleRate;
  const focus=Math.max(0,Math.min(1,edge/.20));
  const turnIndex=timeline.turnIndices?.[slot]??slot;
  let first=span.startSample,last=span.endSample;
  if(timeline.turnIndices)for(let i=0;i<timeline.spans.length;i++)if(timeline.turnIndices[i]===turnIndex){
    first=Math.min(first,timeline.spans[i].startSample);last=Math.max(last,timeline.spans[i].endSample);
  }
  const turnProgress=Math.max(0,Math.min(1,(center-first)/Math.max(1,last-first)));
  return {speakerId:span.speakerId,amplitude:Math.max(0,Math.min(1,Number.isFinite(frames[frame])?frames[frame]:0)),focus,turnIndex,turnProgress};
}

// A fitted clock may guide an edit only while the producer still holds the
// exact original. A restored or copied turnIndices array is not evidence.
const fitOrigins = new WeakMap();
export function isCastFitOf(clock, original) {
  return Boolean(original && fitOrigins.get(clock)===original);
}

/** Request-local provenance for the actual WSOLA output. The original verified
 * WAV clock remains immutable; this derived clock must never be persisted as it.
 * Only equal-rate decoded PCM is eligible (resampler kernels are not tracked).
 * Overlap labels survive only when both contributing source regions belong to
 * the same original turn. Unknown or mixed samples are deliberately unlabelled. */
export function createCastFitTracker(timeline,sampleRate,sourceLength,outputLength){
  if(!timeline||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||
    timeline.sampleRate!==sampleRate||timeline.totalSamples!==sourceLength||
    !Number.isSafeInteger(outputLength)||outputLength<1||outputLength>sourceLength||outputLength>6*1024*1024||
    !Array.isArray(timeline.spans)||!timeline.spans.length||timeline.spans.length>12)return undefined;
  const sourceSpans=timeline.spans;
  let previous=0;
  for(const s of sourceSpans){
    if(!s||typeof s.speakerId!=='string'||!Number.isSafeInteger(s.startSample)||!Number.isSafeInteger(s.endSample)||
       s.startSample<previous||s.endSample<=s.startSample||s.endSample>sourceLength)return undefined;
    previous=s.endSample;
  }
  if(previous!==sourceLength)return undefined;
  const labels=new Uint8Array(outputLength);
  let written=0,invalid=false,finished=false;
  return {
    write(offset,source,length,overlap){
      if(invalid||finished)return;
      if(![offset,source,length,overlap].every(Number.isSafeInteger)||offset<0||source<0||length<=0||
        overlap<0||overlap>length||offset+overlap!==written||source+length>sourceLength||offset+length>outputLength){invalid=true;return;}
      // Match the source block actually selected by the audio algorithm. Each
      // overlap is previously written PCM; even the final crossfade sample is
      // conservatively cleared on a disagreement rather than guessed.
      let slot=0;
      while(slot<sourceSpans.length&&sourceSpans[slot].endSample<=source)slot++;
      for(let i=0;i<length;i++){
        const sample=source+i;
        while(slot<sourceSpans.length&&sourceSpans[slot].endSample<=sample)slot++;
        const label=slot<sourceSpans.length&&sample>=sourceSpans[slot].startSample?slot+1:0;
        const out=offset+i;
        labels[out]=i<overlap&&labels[out]!==label?0:label;
      }
      written=offset+length;
    },
    finish(){
      if(invalid||finished||written!==outputLength)return undefined;
      finished=true;
      const spans=[],turnIndices=[];
      for(let i=0;i<outputLength;){
        const label=labels[i],start=i++;
        while(i<outputLength&&labels[i]===label)i++;
        if(label){
          spans.push({speakerId:sourceSpans[label-1].speakerId,startSample:start,endSample:i});
          turnIndices.push(label-1);
          if(spans.length>512)return undefined;
        }
      }
      const clock=Object.freeze({sampleRate,totalSamples:outputLength,
        spans:Object.freeze(spans.map(span=>Object.freeze(span))),turnIndices:Object.freeze(turnIndices)});
      fitOrigins.set(clock,timeline);
      return clock;
    }
  };
}
