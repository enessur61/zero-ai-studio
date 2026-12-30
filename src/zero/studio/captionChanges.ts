import { readStudioSrt } from '../../../lib/videoSubtitles.ts';
import { VIDEO_EXPORT_FPS as fps } from '../../../lib/videoFramePlan.ts';

/** Use only Studio timestamps that round-trip to the original 24 fps clock.
 * A foreign sidecar must not alter encoding or claim frame-level evidence. */
export function captionChanges(srt:string|undefined,duration:number) {
  if(!srt || !Number.isInteger(duration) || duration<20 || duration>120)return;
  try {
    const rows=readStudioSrt(srt);
    if(!rows.length || rows.length>Math.min(96,duration*2))return;
    const frame=(ms:number)=>{
      const index=Math.round(ms*fps/1000);
      if(Math.round(index*1000/fps)!==ms || index>duration*fps)throw Error();
      return index;
    };
    const cues=rows.map(({text,startMs,endMs})=>({text,start:frame(startMs),end:frame(endMs)}));
    const edges=new Set<number>(), frames=new Set<number>();
    for(const cue of cues){
      for(const index of [cue.start,cue.end]){
        if(index<duration*fps){edges.add(index);frames.add(index);}
        if(index>0)frames.add(index-1);
      }
    }
    const ordered=Array.from(edges).sort((a,b)=>a-b);
    // Keep dense legacy timelines on the original encoder cadence.
    if(ordered.some((n,i)=>i>=6 && n-ordered[i-6]<fps))return;
    return {cues,edges,frames:[...frames].sort((a,b)=>a-b)};
  }catch{return;}
}
export type CaptionChanges=NonNullable<ReturnType<typeof captionChanges>>;

/** Request an independently encoded image at every change of text. Leave
 * all ordinary key frames and every timestamp to the existing converter. */
export function protectCaptionChange(sample:{timestamp:number;setEncodeOptions:(o:VideoEncoderEncodeOptions)=>void},
                                     changes:CaptionChanges){
  const index=Math.round(sample.timestamp*fps);
  if(sample.timestamp>=0 && changes.edges.has(index) && Math.abs(sample.timestamp-index/fps)<.001){
    sample.setEncodeOptions({keyFrame:true});
  }
}

export type CaptionKeys={cues:number;expected:number;verified:number;portrait?:boolean};

/** Container metadata alone does not establish a key frame. The caller
 * requests verified codec packets. B frames may arrive in decode order. */
export async function inspectCaptionKeys(
  packets:AsyncIterable<{timestamp:number;duration:number;type:string}>,
  changes:CaptionChanges,duration:number,signal:AbortSignal,
):Promise<CaptionKeys>{
  const invalid=()=>new Error('Die Bildzeiten der Kopie weichen vom Original ab.');
  signal.throwIfAborted();
  if(!Number.isInteger(duration) || duration<20 || duration>120)throw invalid();
  const count=duration*fps,seen=new Uint8Array(count);
  let verified=0;
  for await(const packet of packets){
    signal.throwIfAborted();
    const index=Math.round(packet.timestamp*fps);
    if(!Number.isSafeInteger(index) || index<0 || index>=count || seen[index] ||
        Math.abs(packet.timestamp-index/fps)>.001 || !Number.isFinite(packet.duration) ||
        Math.abs(packet.duration-1/fps)>.001)throw invalid();
    seen[index]=1;
    if(changes.edges.has(index) && packet.type==='key')verified++;
  }
  signal.throwIfAborted();
  if(seen.includes(0))throw invalid();
  return {cues:changes.cues.length,expected:changes.edges.size,verified};
}
