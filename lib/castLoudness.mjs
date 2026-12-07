// Relative speech-level matching for newly assembled role mixes. This is not
// LUFS measurement or emotion recognition. Never boost quiet or noisy takes.
export function castSpeechLevel(samples,sampleRate){
  if(!(samples instanceof Float32Array)||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||
    samples.length<Math.ceil(.1*sampleRate)||samples.length>90*sampleRate)return undefined;
  const window=Math.round(sampleRate*.02),levels=[];
  let peak=0;
  for(let start=0;start+window<=samples.length;start+=window){
    let energy=0;
    for(let i=start;i<start+window;i++){
      const s=samples[i];if(!Number.isFinite(s))return undefined;
      energy+=Math.min(1,s*s);
    }
    const rms=Math.sqrt(energy/window);levels.push(rms);peak=Math.max(peak,rms);
  }
  const active=levels.filter(rms=>rms>=Math.max(.008,peak*.15));
  if(active.length<5)return undefined;
  active.sort((a,b)=>a-b);
  const mid=Math.floor(active.length/2);
  const rms=active.length%2?active[mid]:(active[mid-1]+active[mid])*.5;
  return rms>=.025&&rms<=1?rms:undefined;
}
/** Use one modest trim per role, estimated only from neutral lines. Applying
 * the same trim to its other lines preserves authored quiet/urgent contrast.
 * No normalisation across different episodes or changes to peak limiting. */
export function castRoleTrims(turns,levels,peakGains,directions){
  const unity=turns.map(()=>1);
  if(!turns.length||turns.length>12||levels.length!==turns.length||
    peakGains.length!==turns.length||directions.length!==turns.length)return unity;
  const groups=new Map();
  for(let i=0;i<turns.length;i++){
    const id=turns[i]?.speakerId,level=levels[i],gain=peakGains[i],direction=directions[i];
    if(typeof id!=='string'||!id||!(direction===undefined||direction==='restrained')||
      !Number.isFinite(level)||level<.025||level>1||!Number.isFinite(gain)||gain<=0||gain>1||level*gain<.025)continue;
    const values=groups.get(id)??[];values.push(level*gain);groups.set(id,values);
  }
  if(groups.size<2)return unity;
  const baselines=new Map();
  for(const [id,values] of groups){
    values.sort((a,b)=>a-b);const mid=Math.floor(values.length/2);
    baselines.set(id,values.length%2?values[mid]:(values[mid-1]+values[mid])*.5);
  }
  const reference=Math.min(...baselines.values());
  const trims=new Map([...baselines].map(([id,rms])=>[id,Math.max(Math.SQRT1_2,Math.min(1,reference*1.6/rms))]));
  return turns.map(turn=>trims.get(turn.speakerId)??1);
}
