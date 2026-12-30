import {VIDEO_EXPORT_FPS as fps} from '../../../lib/videoFramePlan.ts';
import {MAX_VIDEO_EXPORT_BYTES} from '../../../lib/videoValidation.ts';

/** Only the centre frame carries a measurement. These additional pictures
 * are for human review and never change the result of the classifier. */
export type ReviewFrame={frame:number;picture:string};
export type FrameReader=(frame:number,signal:AbortSignal)=>Promise<ReviewFrame[]>;
const unavailable='Die Einzelbilder sind gerade nicht verfügbar. Die Messung bleibt erhalten.';
export function reviewFrameNumbers(frame:number,total:number):number[] {
  if(!Number.isInteger(total)||total<20*fps||total>120*fps||total%fps!==0||
      !Number.isInteger(frame)||frame<0||frame>=total)throw Error(unavailable);
  return [-2,-1,0,1,2].map(n=>n+frame).filter(n=>n>=0&&n<total);
}
type Timed<T>={timestamp:number;duration:number;canvas:T};

/** Snapshot the canvas before advancing the decoder's reusable buffer.
 * Reject any missing, duplicated, reordered or substituted frame. */
export async function collectReviewFrames<T>(frame:number,total:number,items:AsyncIterable<Timed<T>|null>,
    capture:(canvas:T)=>string,signal:AbortSignal) {
  const planned=reviewFrameNumbers(frame,total);
  const pictures:ReviewFrame[]=[];
  let bytes=0;
  signal.throwIfAborted();
  for await(const item of items){
    signal.throwIfAborted();
    const n=planned[pictures.length];
    if(n===undefined||!item||!Number.isFinite(item.timestamp)||!Number.isFinite(item.duration)||
        Math.abs(item.timestamp-n/fps)>.001||Math.abs(item.duration-1/fps)>.001)throw Error(unavailable);
    const picture=capture(item.canvas);
    bytes+=picture.length;
    if(!picture.startsWith('data:image/png;base64,')||picture.length<=22||bytes>8*1024*1024)throw Error(unavailable);
    pictures.push({frame:n,picture});
  }
  signal.throwIfAborted();
  if(pictures.length!==planned.length)throw Error(unavailable);
  return pictures;
}

/** Bind the reader to the exact, already verified film and to inconclusive
 * samples from its own inspection. No network, archive write or new render.
 * Decode only after a tap, keeping at most one short sequence in memory. */
export function frameReader(blob:Blob,total:number,targets:readonly number[]):FrameReader {
  const permitted=new Set(targets);
  return async(frame,signal)=>{
    signal.throwIfAborted();
    const plan=reviewFrameNumbers(frame,total);
    if(!permitted.has(frame)||!(blob instanceof Blob)||blob.type!=='video/mp4'||
       blob.size<=0||blob.size>MAX_VIDEO_EXPORT_BYTES)throw Error(unavailable);
    const {Input,BlobSource,MP4,CanvasSink}=await import('mediabunny');
    signal.throwIfAborted();
    const input=new Input({formats:[MP4],source:new BlobSource(blob)});
    const stop=()=>input.dispose();
    signal.addEventListener('abort',stop,{once:true});
    try{
      const track=await input.getPrimaryVideoTrack();
      if(!track||await track.getCodec()!=='avc'||await track.getRotation()!==0||
        !['720x1280','1080x1920'].includes(await track.getDisplayWidth()+'x'+await track.getDisplayHeight())||
        !await track.canDecode())throw Error(unavailable);
      signal.throwIfAborted();
      // Same framing as the original 360 × 244 evidence, with twice the
      // detail on each axis. Include both figures at a wide camera angle.
      const sink=new CanvasSink(track,{width:720,height:1280,fit:'fill',poolSize:1});
      const area=document.createElement('canvas');
      area.width=720;area.height=488;
      const ctx=area.getContext('2d');
      if(!ctx)throw Error(unavailable);
      const canvasAt=sink.canvasesAtTimestamps(plan.map(n=>(n+.5)/fps));
      try {
        return await collectReviewFrames(frame,total,canvasAt,canvas=>{
          if(canvas.width!==720||canvas.height!==1280)throw Error(unavailable);
          ctx.clearRect(0,0,720,488);
          ctx.drawImage(canvas,0,224,720,488,0,0,720,488);
          return area.toDataURL('image/png');
        },signal);
      } finally { area.width=area.height=1; }
    } finally { signal.removeEventListener('abort',stop);input.dispose(); }
  };
}

export function reviewCaption(frame:number,centre:number) {
  const delta=frame-centre;
  const time=(frame/fps).toLocaleString('de-DE',{minimumFractionDigits:3,maximumFractionDigits:3});
  const label=delta===0?'Messbild':Math.abs(delta)+(Math.abs(delta)===1?' Bild':' Bilder')+(delta<0?' davor':' danach');
  return 'Bild '+(frame+1)+' · '+time+' s · '+label;
}
