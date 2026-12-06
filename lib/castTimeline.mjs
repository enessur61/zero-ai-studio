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
  return JSON.stringify(readCastTimeline(a,turns))===JSON.stringify(readCastTimeline(b,turns));
}
export async function verifyCastTimeline(value,turns,url,decoded){
  const timeline=readCastTimeline(value,turns);
  if(!timeline||!decoded||decoded.numberOfChannels!==1||!Number.isFinite(decoded.duration)||
    !Number.isFinite(decoded.sampleRate)||decoded.sampleRate<=0||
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
  const span=timeline.spans.find(s=>from>=s.startSample-1e-6&&to<=s.endSample+1e-6);
  if(!span||span.speakerId==='narrator'||!ids.includes(span.speakerId))return undefined;
  const center=(from+to)/2,edge=Math.min(center-span.startSample,span.endSample-center)/timeline.sampleRate;
  const focus=Math.max(0,Math.min(1,edge/.20));
  return {speakerId:span.speakerId,amplitude:Math.max(0,Math.min(1,Number.isFinite(frames[frame])?frames[frame]:0)),focus};
}
