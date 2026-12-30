import { inspectMp4Tracks } from '../../../lib/mp4Tracks.ts';
import { assertMp4TimelineMatches, inspectMp4Timeline } from '../../../lib/mp4Timeline.ts';
import { encodeGraphicFrames } from './dataFilmFrames.ts';
import { checkLayers, exposurePlan, fps, openDrawing, paintLayer, type Sheet } from './celAnimation.ts';

const failure='Die MP4 hat die Prüfung der Einzelbilder nicht bestanden.';
const unsupported='Diese Einstellung braucht H.264-Kodierung und Videodekodierung im Browser.';
type Progress=(progress:number,label:string)=>void;

function surface(width:number,height:number,read=false){
  const area=document.createElement('canvas');
  area.width=width;area.height=height;
  const ctx=area.getContext('2d',{alpha:false,willReadFrequently:read});
  if(!ctx)throw Error('Keine Zeichenfläche verfügbar.');
  ctx.imageSmoothingEnabled=true;
  ctx.imageSmoothingQuality='high';
  return ctx;
}
function clear(ctx?:CanvasRenderingContext2D){
  if(ctx)ctx.canvas.width=ctx.canvas.height=0;
}
function sample(ctx:CanvasRenderingContext2D,source:CanvasImageSource){
  const {width,height}=ctx.canvas;
  ctx.drawImage(source,0,0,width,height);
  return ctx.getImageData(0,0,width,height).data;
}
/** A coarse post-encode check catches lost layers, major substitutions and
 * black frames. It is not proof of line accuracy or aesthetic quality. */
export function drawingMatches(original:Uint8ClampedArray,copy:Uint8ClampedArray){
  if(original.length!==copy.length||!original.length||original.length%4)return false;
  let error=0,outliers=0;
  for(let i=0;i<original.length;i+=4){
    let high=0;
    for(let k=0;k<3;k++){
      const delta=Math.abs(original[i+k]-copy[i+k]);
      high=Math.max(high,delta);error+=delta;
    }
    if(high>74)outliers++;
  }
  return error/(original.length*.75)<16&&outliers/(original.length/4)<.075;
}

async function checkMovie(blob:Blob,frames:readonly number[],art:readonly Uint8ClampedArray[],width:number,height:number,
  probe:CanvasRenderingContext2D,signal:AbortSignal,progress:Progress){
  if(!blob.size||blob.size>=20_000_000)throw Error('Die Szene liegt außerhalb der 20-MB-Grenze. Bitte die Länge oder die Auflösung verringern.');
  const tracks=await inspectMp4Tracks(blob,signal);
  const timeline=await inspectMp4Timeline(blob,signal);
  const seconds=frames.length/fps;
  assertMp4TimelineMatches(timeline,seconds,false);
  const {video,audio}=timeline;
  if(!tracks.hasVideoSamples||!tracks.hasVideoTrack||tracks.hasAudioTrack||tracks.hasAudioSamples||audio||
    video.codec!=='avc1'||video.sampleCount!==frames.length||tracks.videoSampleCount!==frames.length||
    video.presentationStartSec!==0||Math.abs(video.durationSec-seconds)>.001)throw Error(failure);
  const {Input,BlobSource,MP4,CanvasSink}=await import('mediabunny');
  signal.throwIfAborted();
  const input=new Input({formats:[MP4],source:new BlobSource(blob)});
  const stop=()=>input.dispose();
  signal.addEventListener('abort',stop,{once:true});
  try{
    const track=await input.getPrimaryVideoTrack();
    if(!track||await track.getCodec()!=='avc'||await track.getRotation()!==0||
        await track.getDisplayWidth()!==width||await track.getDisplayHeight()!==height||!await track.canDecode())throw Error(unsupported);
    // The full-size track is decoded. Keep only a small intermediate
    // canvas for the colour comparison instead of a second full HD canvas.
    const sink=new CanvasSink(track,{width:probe.canvas.width*4,height:probe.canvas.height*4,fit:'fill',poolSize:1});
    let n=0;
    for await(const picture of sink.canvases()){
      signal.throwIfAborted();
      if(n>=frames.length||!Number.isFinite(picture.timestamp)||Math.abs(picture.timestamp-n/fps)>.001||
         !Number.isFinite(picture.duration)||Math.abs(picture.duration-1/fps)>.001||
         !drawingMatches(art[frames[n]],sample(probe,picture.canvas)))throw Error(failure+' Bild '+(n+1)+'.');
      n++;
      if(n%6===0||n===frames.length)progress(75+Math.round(24*n/frames.length),'Bildprüfung · '+n+' von '+frames.length);
    }
    signal.throwIfAborted();
    if(n!==frames.length)throw Error(failure);
  }finally{signal.removeEventListener('abort',stop);input.dispose();}
}

/** Render only user-selected flat drawings in exposure-sheet order. Apart
 * from the small comparison samples, keep at most a background and a
 * single active full-resolution drawing. The output has no audio track. */
export async function makeCelMovie(sheet:Sheet,signal:AbortSignal,progress:Progress){
  signal.throwIfAborted();
  const {drawings,background,wide,hd,repetitions}=sheet;
  checkLayers(drawings.map(d=>d.file),background);
  const plan=exposurePlan(drawings.map(d=>d.frames),repetitions);
  const long=hd?1920:1280,short=hd?1080:720;
  const width=wide?long:short,height=wide?short:long;
  const art:Uint8ClampedArray[]=[];
  let page:CanvasRenderingContext2D|undefined,probe:CanvasRenderingContext2D|undefined;
  let backdrop:ImageBitmap|undefined,current:ImageBitmap|undefined;
  let selected=-1;
  try{
    progress(0,'Zeichnungen vorbereiten');
    const ctx=page=surface(width,height);
    const thumb=probe=surface(wide?64:36,wide?36:64,true);
    if(background)backdrop=await openDrawing(background,signal);
    const movie=await encodeGraphicFrames(ctx.canvas,hd?9_000_000:5_000_000,{
      signal,label:'Zeichenfolge',plan:[{startSec:0,durationSec:plan.seconds,frameCount:plan.count}],
      progress:(value,label)=>progress(Math.round(value*.75),label),
      async prepare(_,frame){
        const index=plan.frames[frame];
        if(selected===index)return;
        current?.close();current=undefined;
        current=await openDrawing(drawings[index].file,signal);
        selected=index;
      },
      paint(_,frame){
        if(!current||selected!==plan.frames[frame])throw Error(failure);
        if(frame>0&&selected===plan.frames[frame-1])return;
        ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);
        if(backdrop)paintLayer(ctx,backdrop);
        paintLayer(ctx,current);
        if(!art[selected])art[selected]=sample(thumb,ctx.canvas);
      },
    });
    if(!movie)throw Error(unsupported);
    current?.close();current=undefined;
    backdrop?.close();backdrop=undefined;
    clear(page);
    progress(75,'MP4 prüfen');
    await checkMovie(movie,plan.frames,art,width,height,thumb,signal,progress);
    signal.throwIfAborted();
    progress(100,'Alle Einzelbilder gelesen');
    return {movie,count:plan.count,seconds:plan.seconds,width,height};
  }finally{current?.close();backdrop?.close();clear(page);clear(probe);}
}
