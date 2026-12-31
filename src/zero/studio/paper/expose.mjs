// One dedicated worker per performance. The caller requests another
// drawing only once the previous JPEG has passed its size and header checks.
import {makeStage} from './scene.mjs';
let area,stage,count,waiting=0;
self.onmessage=async({data})=>{
 try{
   const {frame,viseme}=data;
   if(frame!==waiting)throw Error();
   if(frame===0){
     if(typeof OffscreenCanvas!=='function'||typeof Path2D!=='function')throw Error();
     count=data.count;
     if(!Number.isInteger(count)||count<1||count>144||typeof data.settings.hd!=='boolean')throw Error();
     area=new OffscreenCanvas(data.settings.hd?1920:1280,data.settings.hd?1080:720);
     stage=makeStage(area,data.settings,count);
   }
   stage.draw(frame,viseme);
   const jpeg=await area.convertToBlob({type:'image/jpeg',quality:.92});
   if(!jpeg.size||jpeg.type!=='image/jpeg')throw Error();
   const bytes=await jpeg.arrayBuffer();
   waiting++;
   if(waiting===count){stage.dispose();area.width=area.height=0;}
   self.postMessage({frame,bytes},[bytes]);
 }catch{
   stage?.dispose();
   self.postMessage({failure:true});
 }
};
