// Convert verified sample-clock turns to bounded caption windows. The entire
// original authored order must survive, or the existing caption path wins.
// Unknown overlap between runs of one original turn may be bridged for text
// only; no such bridge is permitted for mouth/speaker attribution.
export function castCaptionWindows(clock,timing,turns,frameCount,fps){
  if(!clock||!timing||!Array.isArray(turns)||!turns.length||turns.length>12||
    !Number.isInteger(fps)||fps<1||fps>60||!Number.isSafeInteger(frameCount)||frameCount<1||frameCount>72000||
    !Number.isFinite(clock.sampleRate)||clock.sampleRate<=0||
    !Number.isSafeInteger(clock.totalSamples)||clock.totalSamples<1||
    !Number.isFinite(timing.playbackRate)||timing.playbackRate<=0||
    !Number.isFinite(timing.durationSec)||timing.durationSec<=0||
    !Number.isFinite(timing.sourceOffsetSec??0)||(timing.sourceOffsetSec??0)<0||
    !Array.isArray(clock.spans)||!clock.spans.length||clock.spans.length>512||
    (clock.turnIndices!==undefined&&(!Array.isArray(clock.turnIndices)||clock.turnIndices.length!==clock.spans.length))||
    (!clock.turnIndices&&clock.spans.length!==turns.length))return undefined;
  const windows=Array.from({length:turns.length},()=>undefined);
  let prevIndex=-1,prevEnd=0;
  for(let i=0;i<clock.spans.length;i++){
    const s=clock.spans[i],index=clock.turnIndices?.[i]??i;
    if(!Number.isInteger(index)||index<prevIndex||index>=turns.length||index<0||!s||
      s.speakerId!==turns[index]?.speakerId||!Number.isSafeInteger(s.startSample)||!Number.isSafeInteger(s.endSample)||
      s.startSample<prevEnd||s.endSample<=s.startSample||s.endSample>clock.totalSamples)return undefined;
    if(windows[index])windows[index].end=s.endSample;
    else windows[index]={start:s.startSample,end:s.endSample};
    prevIndex=index;prevEnd=s.endSample;
  }
  const output=[],sourceOffset=timing.sourceOffsetSec??0;
  const endSec=Math.min(timing.durationSec,frameCount/fps);
  let previous=0;
  for(let i=0;i<turns.length;i++){
    const w=windows[i],text=typeof turns[i]?.text==='string'?turns[i].text.trim():'';
    if(!w||!text)return undefined;
    const start=(w.start/clock.sampleRate-sourceOffset)/timing.playbackRate;
    const end=(w.end/clock.sampleRate-sourceOffset)/timing.playbackRate;
    // Do not claim exact turn captions if source trimming cuts any take.
    if(start< -1/clock.sampleRate||end>endSec+1/clock.sampleRate)return undefined;
    const startFrame=Math.max(0,previous,Math.ceil(start*fps-1e-6));
    const endFrame=Math.min(frameCount,Math.floor(end*fps+1e-6));
    if(endFrame<=startFrame)return undefined;
    output.push({startFrame,endFrame,text});previous=endFrame;
  }
  return output;
}
