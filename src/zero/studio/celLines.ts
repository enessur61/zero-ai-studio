import {MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';
import {MAX_SPOKEN_FRAME_SECONDS} from '../evolution/exportReadiness.ts';
import {fps,frameLimit} from './celAnimation.ts';
import {rate,decodeCutVoice,freshCutMix,trackPlacement} from './celCutAudio.ts';

// A line belongs to one occurrence of a clip, never to its file digest.
// Moving, duplicating or removing a clip also moves its voice and text.
export type ClipLine={role:string;text:string;offset:number;file?:File};
type Shot={frames:number;line?:ClipLine};
const stride=rate/fps;
const bad='Die Dialogzeile passt nicht zu dieser Einstellung.';
export function readableLine(x:unknown,max:number):x is string{
  return typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(x)&&!/[\ud800-\udfff]/u.test(x);
}
export function lineFields(line:Omit<ClipLine,'file'>,frames:number){
  if(!line||!readableLine(line.role,36)||line.role.includes(':')||
     line.text!==''&&!readableLine(line.text,160)||
     !Number.isSafeInteger(line.offset)||line.offset<0||line.offset>=frames)throw Error(bad);
  return {role:line.role,text:line.text,offset:line.offset};
}
export function checkLines(clips:readonly Shot[],continuous=false){
  let bytes=0,count=0,frames=0;
  for(const clip of clips){
    frames+=clip.frames;
    if(clip.line===undefined)continue;
    const {line}=clip;
    if(!Number.isSafeInteger(clip.frames)||clip.frames<1||clip.frames>frameLimit)throw Error(bad);
    lineFields(line,clip.frames);
    if(line.file===undefined){if(!line.text||line.offset)throw Error(bad);continue;}
    if(!(line.file instanceof File)||line.file.size<44)throw Error(bad);
    count++;bytes+=line.file.size;
  }
  if(bytes>MAX_VIDEO_EXPORT_BYTES)throw Error('Die Aufnahmen überschreiten zusammen das lokale Speicherbudget.');
  if(count&&continuous)throw Error('Diese Folge hat eine durchgehende Aufnahme. Entferne sie zuerst, um einzelne Stimmen zu verwenden.');
  if(count&&frames>MAX_SPOKEN_FRAME_SECONDS*fps)throw Error('Mit Dialog sind höchstens '+MAX_SPOKEN_FRAME_SECONDS+' Sekunden pro Schnitt möglich.');
  return count;
}

type Samples=Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>;
/** Adjust an entire line with one gain. Preserve pauses, dynamics, both
 * channels and the exact sample positions. Foley ducking happens later. */
export function placeLine(out:Samples,pcm:Samples,at:number,frames:number,offset:number){
  if(out.numberOfChannels!==2||out.sampleRate!==rate||![1,2].includes(pcm.numberOfChannels)||
    pcm.sampleRate!==rate||!Number.isSafeInteger(at)||at<0||at+frames>out.length/stride)throw Error(bad);
  const start=at*stride+trackPlacement(frames,offset,pcm.length).offset;
  const left=pcm.getChannelData(0),right=pcm.getChannelData(pcm.numberOfChannels-1);
  if(left.length!==pcm.length||right.length!==pcm.length)throw Error(bad);
  let peak=0,power=0,active=0;
  for(let i=0;i<pcm.length;i++){
    const v=Math.max(Math.abs(left[i]),Math.abs(right[i]));
    peak=Math.max(peak,v);
    if(v>.006){power+=v*v;active++;}
  }
  if(!Number.isFinite(peak)||peak<.0005)throw Error('Eine Dialogaufnahme ist stumm oder enthält ungültige Werte.');
  const gain=Math.min(3,.84/peak,active ? .135/Math.sqrt(power/active) : 1);
  const a=out.getChannelData(0),b=out.getChannelData(1);
  if(a.length!==out.length||b.length!==out.length)throw Error(bad);
  for(let i=0;i<pcm.length;i++){a[start+i]=left[i]*gain;b[start+i]=right[i]*gain;}
  return {start,end:start+pcm.length,gain};
}

/** Decode one voice at a time. Never allocate one episode-sized PCM track
 * per line. Validation on import follows the very same placement rules. */
export async function clipVoices(clips:readonly Shot[],signal:AbortSignal,validateOnly=false){
  signal.throwIfAborted();
  if(!checkLines(clips))return;
  const total=clips.reduce((n,c)=>n+c.frames,0);
  const out=validateOnly?undefined:await freshCutMix(total,signal);
  let at=0;
  for(const [index,{line,frames}] of clips.entries()){
    if(line?.file){
      try{
        const pcm=await decodeCutVoice(line.file,signal,frames-line.offset);
        signal.throwIfAborted();
        trackPlacement(frames,line.offset,pcm.length);
        if(out)placeLine(out,pcm,at,frames,line.offset);
      }catch(error){
        signal.throwIfAborted();
        throw Error('Einstellung '+(index+1)+' · '+line.role+' · '+(error instanceof Error?error.message:bad));
      }
    }
    at+=frames;
  }
  return out;
}

function clock(frame:number){
  const ms=Math.round(frame*1000/fps);
  const two=(v:number)=>String(Math.floor(v)%60).padStart(2,'0');
  return two(ms/3600000)+':'+two(ms/60000)+':'+two(ms/1000)+','+String(ms%1000).padStart(3,'0');
}
export function dialogueSrt(clips:readonly Shot[]){
  checkLines(clips);
  const entries:string[]=[];
  let frame=0;
  for(const {frames,line} of clips){
    if(line?.text){
      const cue=(line.role+' · '+line.text).replaceAll('<','‹').replaceAll('>','›');
      entries.push([entries.length+1,clock(frame)+' --> '+clock(frame+frames),cue,''].join('\r\n'));
    }
    frame+=frames;
  }
  return entries.join('\r\n');
}
