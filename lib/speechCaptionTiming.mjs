import { snapper } from './vendor/hyperframes/audioSnap.ts';

/** Estimated text boundaries from decoded PCM activity, not word alignment.
 * Keep all captions, at least one frame each and the original voice window. */
export function speechCaptionBoundaries(weights, available, lead, activity, fps) {
  if (!(activity instanceof Float32Array) || !Array.isArray(weights) ||
      weights.length < 2 || weights.length > available || !Number.isSafeInteger(available) ||
      !Number.isSafeInteger(lead) || lead < 0 || available > 72000 ||
      activity.length < lead + available || weights.some(v=>!Number.isFinite(v)||v<=0)) return undefined;
  const prefix=new Float64Array(available+1);
  let active=0;
  for(let i=0;i<available;i++){
    const v=activity[lead+i];
    if(!Number.isFinite(v)||v<0||v>1)return undefined;
    if(v>0.015)active++;
    prefix[i+1]=prefix[i]+0.05+v*0.95;
  }
  if(active<weights.length*2 || active===available)return undefined;
  const total=weights.reduce((a,b)=>a+b,0);
  if(!Number.isFinite(total)||total<=0)return undefined;
  let sum=0,previous=0;
  const result=[];
  for(let i=0;i<weights.length-1;i++){
    sum+=weights[i];
    const min=previous+1,max=available-(weights.length-i-1);
    const target=prefix[available]*sum/total;
    let lo=min,hi=max;
    while(lo<hi){const mid=Math.floor((lo+hi)/2);if(prefix[mid]<target)lo=mid+1;else hi=mid;}
    const before=Math.max(min,lo-1);
    const boundary=Math.abs(prefix[before]-target)<=Math.abs(prefix[lo]-target)?before:lo;
    result.push(boundary);previous=boundary;
  }
  result.push(available);
  // The weight estimate remains authoritative outside a small, measured quiet
  // interval. This is not a word timestamp or speech recognition.
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) return result;
  const tolerance = Math.floor(fps * 0.125);
  if (!tolerance) return result;
  const minimum = Math.max(2, Math.ceil(fps * 0.1)), pauses=[];
  for(let i=0;i<available;){
    if(activity[lead+i]>0.015){i++;continue;}
    const start=i;
    while(i<available && activity[lead+i]<=0.015)i++;
    if(start>0 && i<available && i-start>=minimum)pauses.push(Math.floor((start+i)/2)/fps);
  }
  if(!pauses.length)return result;
  const snap=snapper(pauses,tolerance/fps+1e-9,'decoded quiet frame activity');
  const adjusted=[...result];
  for(let i=0;i<result.length-1;i++){
    const proposed=Math.round(snap.snap(result[i]/fps)*fps);
    // Never consume a neighbouring page, move the final boundary, or snap
    // twice onto one frame. Preserve original result when no safe move exists.
    if(Math.abs(proposed-result[i])<=tolerance && proposed>(adjusted[i-1]??0) && proposed<result[i+1])adjusted[i]=proposed;
  }
  return adjusted;
}
