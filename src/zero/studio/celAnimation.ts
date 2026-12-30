import { VIDEO_EXPORT_FPS } from '../../../lib/videoFramePlan.ts';
import { assertImageGeometry } from '../../../lib/localImageExport.ts';
import { awaitVideoRead, MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';

export const fps=VIDEO_EXPORT_FPS;
export const frameLimit=fps*10;
export type Drawing={file:File;frames:number};
export type Sheet={drawings:readonly Drawing[];background?:File;wide:boolean;hd:boolean;repetitions:number};

/** Integer exposures. Each frame presents exactly one original drawing.
 * No generated in-betweens, camera transform, dissolve or time rounding. */
export function exposurePlan(holds:readonly number[],repetitions=1){
  if(holds.length<2||holds.length>frameLimit||!Number.isInteger(repetitions)||repetitions<1||repetitions>frameLimit||
    holds.some(n=>!Number.isInteger(n)||n<1||n>frameLimit))throw Error('Bitte mindestens zwei Zeichnungen mit ganzen Bildzahlen wählen.');
  const count=holds.reduce((a,b)=>a+b,0)*repetitions;
  if(count>frameLimit)throw Error('Eine Einstellung kann höchstens 240 Bilder oder 10 Sekunden lang sein.');
  const frames:number[]=[];
  for(let loop=0;loop<repetitions;loop++)for(const [i,n] of holds.entries())for(let j=0;j<n;j++)frames.push(i);
  if(count!==frames.length)throw Error('Die Bildfolge enthält eine Lücke.');
  return {frames,count,seconds:count/fps};
}

export function distributeExposures(count:number,total:number){
  if(!Number.isInteger(count)||!Number.isInteger(total)||count<2||total<count||total>frameLimit)throw Error('Zu wenig Einzelbilder für die Zeichnungen.');
  return Array.from({length:count},(_,i)=>Math.round((i+1)*total/count)-Math.round(i*total/count));
}

/** Only static raster files are allowed. Validate dimensions before bitmap
 * allocation and again after the browser has applied its EXIF orientation. */
const invalid='Bitte einzelne PNG- oder JPEG-Zeichnungen bis 8 MiB verwenden.';
export function drawingHeader(bytes:Uint8Array,mime:string){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const check=(w:number,h:number)=>{assertImageGeometry(w,h);return {width:w,height:h};};
  if(bytes.length<24||bytes.length>8*1024*1024)throw Error(invalid);
  if(mime==='image/png'&&view.getUint32(0)===0x89504e47&&view.getUint32(4)===0x0d0a1a0a&&
    view.getUint32(8)===13&&view.getUint32(12)===0x49484452){
    const geometry=check(view.getUint32(16),view.getUint32(20));
    let image=false;
    for(let i=8;i+12<=bytes.length;){
      const size=view.getUint32(i),type=view.getUint32(i+4);
      i+=size+12;
      if(i>bytes.length)break;
      if(type===0x6163544c||type===0x6663544c)throw Error('Animiertes PNG bitte als einzelne Zeichnungen importieren.');
      if(type===0x49444154)image=true;
      if(type===0x49454e44&&image&&size===0&&i===bytes.length)return geometry;
    }
  }
  if(mime==='image/jpeg'&&view.getUint16(0)===0xffd8&&view.getUint16(bytes.length-2)===0xffd9){
    for(let i=2;i+4<bytes.length;){
      if(bytes[i++]!==255)break;
      while(i<bytes.length&&bytes[i]===255)i++;
      if(i+3>bytes.length)break;
      const marker=bytes[i++];
      if(marker===0xda||marker===0xd9)break;
      const size=view.getUint16(i);
      if(size<2||i+size>bytes.length)break;
      if([0xc0,0xc1,0xc2].includes(marker)&&size>=8)return check(view.getUint16(i+5),view.getUint16(i+3));
      i+=size;
    }
  }
  throw Error(invalid);
}

function checkFile(file:File){
  if(!file||file.size<24||file.size>8*1024*1024||!['image/png','image/jpeg'].includes(file.type))throw Error(invalid);
}

export function checkLayers(files:readonly File[],background?:File){
  if(files.length>frameLimit)throw Error('Höchstens 240 Zeichnungen pro Einstellung.');
  let size=0;
  for(const file of background?[...files,background]:files){checkFile(file);size+=file.size;}
  if(size>MAX_VIDEO_EXPORT_BYTES)throw Error('Die ausgewählten Bilder sind zusammen größer als 220 MiB.');
}

export async function openDrawing(file:File,signal:AbortSignal){
  checkFile(file);
  const header=drawingHeader(new Uint8Array(await awaitVideoRead(()=>file.arrayBuffer(),signal)),file.type);
  if(typeof createImageBitmap!=='function')throw Error('Dieser Browser unterstützt das Lesen von Zeichnungen nicht.');
  const bitmap=await awaitVideoRead(()=>createImageBitmap(file),signal,value=>value.close());
  try{
    signal.throwIfAborted();
    assertImageGeometry(bitmap.width,bitmap.height);
    if(!(header.width===bitmap.width&&header.height===bitmap.height||header.width===bitmap.height&&header.height===bitmap.width))throw Error(invalid);
    return bitmap;
  }catch(error){bitmap.close();throw error;}
}

export function paintLayer(ctx:CanvasRenderingContext2D,image:ImageBitmap|HTMLCanvasElement){
  const width=ctx.canvas.width,height=ctx.canvas.height,scale=Math.min(width/image.width,height/image.height);
  const w=Math.round(scale*image.width),h=Math.round(scale*image.height);
  ctx.drawImage(image,Math.floor((width-w)/2),Math.floor((height-h)/2),w,h);
}
