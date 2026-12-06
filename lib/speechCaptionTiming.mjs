/** Estimated text boundaries from decoded PCM activity, not word alignment.
 * Keep all captions, at least one frame each and the original voice window. */
export function speechCaptionBoundaries(weights, available, lead, activity) {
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
  return result;
}
