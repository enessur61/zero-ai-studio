import {checkLayers,exposurePlan,fps,frameLimit,openDrawing,paintLayer,type Sheet} from './celAnimation.ts';

/** Use a small, bounded review cache. Holds and repeat passes only use
 * indices. The original drawing and the MP4 encoding surface are untouched. */
const budget=20*1024*1024;

export function reviewSize(count:number,wide:boolean){
  if(!Number.isInteger(count)||count<2||count>frameLimit)throw Error('Ungültige Bildanzahl.');
  const units=Math.min(40,Math.floor(Math.sqrt(budget/(count*4*16*9))));
  return wide?{width:units*16,height:units*9}:{width:units*9,height:units*16};
}

export function previewFrame(start:number,elapsedMs:number,speed:number,count:number){
  if(!Number.isInteger(start)||start<0||start>=count||!Number.isInteger(count)||count>frameLimit||
     !Number.isFinite(elapsedMs)||elapsedMs<0||![1,.5,.25].includes(speed))throw Error('Ungültige Abspielzeit.');
  return Math.min(count-1,start+Math.floor(elapsedMs*fps*speed/1000+1e-8));
}

export async function makePencilTest(sheet:Sheet,signal:AbortSignal,progress:(n:number)=>void){
  const {drawings,background,wide,repetitions}=sheet;
  signal.throwIfAborted();
  checkLayers(drawings.map(d=>d.file),background);
  const plan=exposurePlan(drawings.map(d=>d.frames),repetitions);
  const {width,height}=reviewSize(drawings.length,wide);
  const surface=document.createElement('canvas');
  surface.width=width;surface.height=height;
  const ctx=surface.getContext('2d',{alpha:false,willReadFrequently:true});
  if(!ctx)throw Error('Die Testansicht ist nicht verfügbar.');
  let backdrop:ImageBitmap|undefined;
  const frames:ImageData[]=[];
  try{
    if(background)backdrop=await openDrawing(background,signal);
    for(const {file} of drawings){
      const image=await openDrawing(file,signal);
      try{
        signal.throwIfAborted();
        ctx.fillStyle='#fff';
        ctx.fillRect(0,0,width,height);
        if(backdrop)paintLayer(ctx,backdrop);
        paintLayer(ctx,image);
        frames.push(ctx.getImageData(0,0,width,height));
      }finally{image.close();}
      progress(frames.length);
    }
    signal.throwIfAborted();
    return {width,height,frames,plan};
  }finally{backdrop?.close();surface.width=surface.height=0;}
}
