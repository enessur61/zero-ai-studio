import {VIDEO_EXPORT_FPS as fps} from '../../../lib/videoFramePlan.ts';
import type {LipMeasurement} from './dialoguePixels.ts';

type Kind='peak'|'pause'|'spread'|'round';
export type ContrastPoint={scene:number;line:number;frame:number;kind:Kind;wide:boolean};
type State='match'|'different'|'unclear';
export type ContrastResult=ContrastPoint & {state:State;review?:string};
type Activity={first:number;energy:number;silent:boolean};
export const dialogueAudioRate=8000;

/** On a verified role mix only. Pick one sustained loud window per turn,
 * and the centre of each internal pause of at least 125 ms. The picture
 * and the renderer are never inputs. Confirm the level contrast in AAC
 * at the line's measured offset. Never move a video measurement in time. */
export function activityWindows(pcm:Float32Array,rate:number,start:number,end:number,
    audio:Float32Array,offsetSec:number,lagMs:number) {
  const events:Array<{local:number;kind:'peak'|'pause'}>=[];
  const delay=Math.round(lagMs*dialogueAudioRate/1000);
  if(!Number.isInteger(rate)||rate<16000||rate>48000||!Number.isInteger(start)||start<0||
     !Number.isInteger(end)||end>pcm.length||end-start<rate*.25||end-start>rate*60||
     !Number.isInteger(offsetSec)||offsetSec<0||!Number.isFinite(delay)||
     Math.abs(delay)*fps>=dialogueAudioRate)return events;
  const levels:Activity[]=[];
  for(let f=Math.ceil(start*fps/rate);f<Math.floor(end*fps/rate);f++){
    const a=Math.floor(f*rate/fps),b=Math.floor((f+1)*rate/fps);
    if(a<start||b>end)return [];
    let sum=0,square=0,peak=0;
    for(let i=a;i<b;i++){
      const s=pcm[i];
      if(!Number.isFinite(s)||Math.abs(s)>1)return [];
      sum+=s;square+=s*s;peak=Math.max(peak,Math.abs(s));
    }
    const energy=square/(b-a);
    levels.push({first:f,energy:energy-(sum/(b-a))**2,silent:energy<.0015**2&&peak<.005});
  }
  let best=-1,power=0;
  for(let i=1;i+1<levels.length;i++){
    const triple=levels.slice(i-1,i+2);
    if(triple.some(t=>t.energy<.035**2))continue;
    const value=triple.reduce((s,t)=>s+t.energy,0)/3;
    if(value>power){power=value;best=i;}
  }
  if(best<0||power<.07**2)return events;
  function delivered(first:number,last:number) {
    const at=(f:number)=>offsetSec*dialogueAudioRate+Math.round(f*dialogueAudioRate/fps)+delay;
    const a=at(first), b=at(last+1);
    if(a<0||b>audio.length)return NaN;
    let sum=0,square=0;
    for(let i=a;i<b;i++){sum+=audio[i];square+=audio[i]**2;}
    return Math.sqrt(Math.max(0,square/(b-a)-(sum/(b-a))**2));
  }
  const local=levels[best].first;
  const loud=delivered(local-1,local+1);
  if(!Number.isFinite(loud)||loud<.025)return events;
  events.push({local,kind:'peak'});
  for(let i=0;i<levels.length;){
    if(!levels[i].silent){i++;continue;}
    const from=i;
    while(i<levels.length&&levels[i].silent)i++;
    if(!from||i===levels.length||i-from<3)continue;
    const center=levels[Math.floor((from+i-1)/2)].first;
    if(delivered(center,center)<=Math.min(.018,loud*.18))events.push({local:center,kind:'pause'});
  }
  return events.sort((a,b)=>a.local-b.local);
}

/** Width is a separate observation. A closed gap can still have a
 * measurable horizontal span. Never infer a precise phoneme from it. */
export function lipWidthCue(code:number,power:number) {
  if(!Number.isFinite(power)||power<.04**2)return;
  if(code===3)return 'spread' as const;
  if(code===5||code===6)return 'round' as const;
}

export function sampleContrasts(points:readonly ContrastPoint[]) {
  const selected:ContrastPoint[]=[];
  for(const kind of ['peak','pause','spread','round'] as const){
    const limit=kind==='peak'||kind==='pause'?12:18;
    const group=points.filter(p=>p.kind===kind);
    if(group.length<=limit)selected.push(...group);
    else for(let j=0;j<limit;j++)selected.push(group[Math.floor((j+.5)*group.length/limit)]);
  }
  return selected.sort((a,b)=>a.frame-b.frame);
}

export function contrastFrames(p:ContrastPoint) {
  return p.kind==='peak'?[p.frame-1,p.frame,p.frame+1]:[p.frame];
}

/** Three consecutive images cover a loud window, not a single supposed
 * vowel. Quiet and width measurements use the centre frame alone. */
export function compareContrast(point:ContrastPoint,seen:ReadonlyMap<number,LipMeasurement|undefined>):State {
  const pics=contrastFrames(point).map(n=>seen.get(n));
  if(point.wide)return 'unclear';
  if(point.kind==='peak'){
    if(pics.some(t=>t?.shape==='open'))return 'match';
    return pics.every(t=>t?.shape==='sealed')?'different':'unclear';
  }
  const lip=pics[0];
  if(!lip)return 'unclear';
  if(point.kind==='pause')return lip.shape==='sealed'?'match':lip.shape==='open'?'different':'unclear';
  // This separation applies only to the 360 × 640 close-up rig.
  const w=lip.width;
  if(!Number.isInteger(w)||w<17||w>52||w>28&&w<40)return 'unclear';
  return ((point.kind==='round')===(w<=28))?'match':'different';
}
