import { portraitCaptionArea } from '../../../lib/videoSubtitles.ts';
import { VIDEO_EXPORT_FPS as fps } from '../../../lib/videoFramePlan.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import { captionChanges,type CaptionChanges } from './captionChanges.ts';

// The lower 96 rows cover the usual three-line Studio caption. Only the
// last line is scored. A missing, very dense or uncertain source stays open.
const width=360,height=640;
const x=Math.round(width*portraitCaptionArea.left);
export const stripWidth=Math.round(width*portraitCaptionArea.right)-x;
export const stripHeight=96;
const y=Math.round(height*portraitCaptionArea.bottom)-stripHeight;
const noReview='Für diese Bildprobe sind zwei lesbare Hochkant-MP4s und die ursprünglichen Studio-Untertitel erforderlich.';
type Pair={original:Uint8Array;copy:Uint8Array};
export type CaptionDecision='match'|'unclear'|'different'|'retained';
export type CaptionImage=Pair & {frame:number;cue:number;active:boolean;decision:CaptionDecision};
export type CaptionReview={images:CaptionImage[];count:number};

function stats(ref:Uint8Array,candidate:Uint8Array) {
  let cross=0,power=0,dark=0,light=0,count=0;
  // Film and copy are compared in their own image space. No dependency
  // on a second device having the font used when the film was made.
  for(let row=stripHeight-32;row<stripHeight-3;row++){
    for(let i=3;i<stripWidth-3;i++){
      const n=row*stripWidth+i;
      const a=Math.min(148,Math.max(0,ref[n]-65));
      const b=Math.min(148,Math.max(0,candidate[n]-65));
      cross+=2*a*b;
      power+=a*a+b*b;
      if(ref[n]<80)dark++;
      if(ref[n]>165)light++;
      count++;
    }
  }
  return {score:power?cross/power:0,ink:dark>=count*.67 && light>=32};
}

/** Check both sides of each change. When a caption should be absent, look
 * explicitly for the adjacent caption drawn in a gap in the original. */
export function compareCaptionImages(changes:CaptionChanges,source:ReadonlyMap<number,Uint8Array>,
                                     copy:ReadonlyMap<number,Uint8Array>):CaptionReview {
  function get(images:ReadonlyMap<number,Uint8Array>,frame:number){
    const value=images.get(frame);
    if(!(value instanceof Uint8Array) || value.length!==stripWidth*stripHeight)throw Error(noReview);
    return value;
  }
  const cueAt=(f:number)=>changes.cues.findIndex(c=>f>=c.start && f<c.end);
  const images:CaptionImage[]=changes.frames.map(frame=>{
    const ref=get(source,frame),result=get(copy,frame);
    let cue=cueAt(frame);
    const active=cue>=0;
    let decision:CaptionDecision='unclear';
    if(active){
      const {score,ink}=stats(ref,result);
      if(ink){
        if(score>=.88 && stats(result,result).ink)decision='match';
        else if(score<.65)decision='different';
      }
    }else{
      // A one-frame pause can border two distinct lines. Check both.
      const adjacent=[frame-1,frame+1].filter(f=>cueAt(f)>=0);
      if(!adjacent.length)throw Error(noReview);
      cue=cueAt(adjacent[0]);
      let clear=true;
      for(const other of adjacent){
        const written=get(source,other);
        const original=stats(written,ref);
        const copied=stats(written,result);
        if(!original.ink || original.score>.55){clear=false;continue;}
        if(copied.score>=.88 && stats(result,result).ink){
          decision='retained';
          cue=cueAt(other);
          clear=false;
          break;
        }
        if(copied.score>.65)clear=false;
      }
      if(clear)decision='match';
    }
    return {frame,cue:cue+1,active,decision,original:ref,copy:result};
  });
  return {images,count:changes.cues.length};
}

async function read(blob:Blob,changes:CaptionChanges,signal:AbortSignal,next:()=>void) {
  const {Input,BlobSource,MP4,CanvasSink}=await import('mediabunny');
  signal.throwIfAborted();
  const input=new Input({formats:[MP4],source:new BlobSource(blob)});
  const stop=()=>input.dispose();
  signal.addEventListener('abort',stop,{once:true});
  try {
    const track=await input.getPrimaryVideoTrack();
    if(!track || await track.getCodec()!=='avc' || await track.getRotation()!==0 ||
        !['720x1280','1080x1920'].includes(await track.getDisplayWidth()+'x'+await track.getDisplayHeight()) ||
        !await track.canDecode())throw Error(noReview);
    signal.throwIfAborted();
    const sink=new CanvasSink(track,{width,height,fit:'fill',poolSize:2});
    const result=new Map<number,Uint8Array>();
    const times=changes.frames.map(f=>(f+.5)/fps);
    for await(const sample of sink.canvasesAtTimestamps(times)){
      signal.throwIfAborted();
      const f=changes.frames[result.size];
      if(f===undefined || !sample || !Number.isFinite(sample.timestamp) ||
          Math.abs(sample.timestamp-f/fps)>.001 || !Number.isFinite(sample.duration) ||
          Math.abs(sample.duration-1/fps)>.001)throw Error(noReview);
      const ctx=sample.canvas.getContext('2d',{willReadFrequently:true});
      if(!ctx || !('getImageData' in ctx))throw Error(noReview);
      const pixels=ctx.getImageData(x,y,stripWidth,stripHeight).data;
      const mono=new Uint8Array(stripWidth*stripHeight);
      for(let i=0;i<mono.length;i++){
        mono[i]=(77*pixels[i*4]+150*pixels[i*4+1]+29*pixels[i*4+2]+128)>>8;
      }
      result.set(f,mono);
      next();
    }
    if(result.size!==times.length)throw Error(noReview);
    return result;
  }finally{signal.removeEventListener('abort',stop);input.dispose();}
}

// Only the already verified export and its own freshly encoded copy enter
// this path. Release the first decoder before opening the second on mobile.
export async function inspectCaptionCopy(original:Blob,copy:Blob,srt:string,duration:number,
                                         signal:AbortSignal,onProgress?:(percent:number)=>void) {
  signal.throwIfAborted();
  const changes=captionChanges(srt,duration);
  if(!changes || original===copy || ![original,copy].every(b=>b instanceof Blob && b.type==='video/mp4' &&
      b.size>0 && b.size<=MAX_VIDEO_EXPORT_BYTES) || copy.size>=20_000_000)throw Error(noReview);
  let completed=0;
  const next=()=>onProgress?.(Math.round(++completed*100/(2*changes.frames.length)));
  const before=await read(original,changes,signal,next);
  signal.throwIfAborted();
  const after=await read(copy,changes,signal,next);
  signal.throwIfAborted();
  return compareCaptionImages(changes,before,after);
}
