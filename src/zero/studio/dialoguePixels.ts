/** A deliberately narrow measurement for the frontal 3D dialogue close-up.
 * Analyse decoded pixels at 360×640. No glyph, hidden marker, expected sound,
 * player clock or animation state enters the classifier. Non-face regions,
 * transitions and other framing can legitimately be unreadable. */
export type LipMeasurement={x:number;y:number;width:number;depth:number;shape:'sealed'|'open'|'unclear';basis?:'luma'};
export const LIP_WIDTH=360, LIP_HEIGHT=640;
export function readLipPixels(rgba:Uint8Array|Uint8ClampedArray):LipMeasurement|undefined {
  const w=LIP_WIDTH, stride=w*4;
  if(rgba.length!==stride*LIP_HEIGHT)return;
  // Look for a horizontal trough between patches of illuminated skin.
  // Relative colour and brightness allow the key light to change.
  const skin=(i:number)=>rgba[i+3]===255 && rgba[i]>=67 && rgba[i]>rgba[i+1]*1.12 &&
    rgba[i]>rgba[i+2]*1.16 && rgba[i+1]>=36 && rgba[i+1]>rgba[i+2]*.81;
  const point=(x:number,y:number,inside=false)=>{
    const i=y*stride+4*x, up=i-14*stride, down=i+14*stride;
    if(!skin(up)||!skin(down) || rgba[i+3]!==255 || rgba[i]<18 ||
        rgba[i+1]>=rgba[i]*(inside?.95:.80))return 0;
    const floor=Math.min(rgba[up],rgba[down]);
    if(floor<Math.max(rgba[up],rgba[down])*.61)return 0;
    const ratio=rgba[i]/floor;
    // Chroma subsampling and YUV rounding can turn a dim, near-neutral
    // mouth interior slightly blue. Only allow that hue deep in a trough,
    // between two verified skin patches, never on a lighter lip edge.
    if(rgba[i]<=rgba[i+2]*(ratio<.57?.8:1.04))return 0;
    const green=Math.min(rgba[up+1],rgba[down+1]);
    if(rgba[i+1]>.84*green)return 0;
    if(ratio>=.88){
      // At warm key lights a sealed lip can be almost as red as skin.
      // Require a sharp local green drop with visible skin on both sides.
      if(ratio>1.02 || rgba[i+1]>.62*green || rgba[i+1]>.46*rgba[i] ||
          rgba[i+2]>.72*rgba[i])return 0;
      for(const near of [i-5*stride,i+5*stride]){
        if(!skin(near) || rgba[near+1]<green*.8)return 0;
      }
    }
    return ratio<.57?2:1;
  };
  const columns:Array<{x:number;y:number;depth:number}[]>=[];
  for(let x=112;x<249;x++){
    const hits=[];
    for(let y=230;y<=310;y++){
      const n=point(x,y);
      if(!n)continue;
      let end=y,depth=Number(n===2),last=n,joined=false;
      while(end<310) {
        const next=point(x,end+1);
        if(!next){
          // H.264 can round the chroma of one dark row towards grey.
          // Bridge it only between two deep, normally qualified rows.
          // Never start a region on it or span a bright line of teeth.
          if(joined || last!==2 || end+2>310 || point(x,end+1,true)!==2 || point(x,end+2)!==2)break;
          joined=true;
          end+=2;
          depth+=2;
          continue;
        }
        last=next;
        end++;
        if(next===2)depth++;
      }
      if(end-y<18)hits.push({x,y:(y+end)/2,depth});
      y=end;
    }
    columns.push(hits);
  }
  let best:{x:number;y:number;depth:number}[]=[];
  for(let y=232;y<309;y++){
    let streak:typeof best=[];
    for(const column of columns){
      const closest=column.filter(v=>Math.abs(v.y-y)<=3.5).sort((a,b)=>Math.abs(a.y-y)-Math.abs(b.y-y))[0];
      if (!closest)continue;
      if(streak.length && closest.x-streak.at(-1)!.x>3)streak=[];
      streak.push(closest);
      if(streak.length>best.length && closest.x-streak[0].x<=52)best=streak.slice();
    }
  }
  if(best.length<17)return;
  const width=best.at(-1)!.x-best[0].x+1;
  const middle=best.slice(Math.floor(best.length/4),Math.ceil(best.length*.75));
  const x=Math.round((best[0].x+best.at(-1)!.x)*.5);
  const y=Math.round(middle.reduce((s,p)=>s+p.y,0)/middle.length);
  const depth=middle.map(p=>p.depth).sort((a,b)=>a-b)[Math.floor(middle.length/2)];
  if(depth===2 || depth===3){
    // At low light a colour conversion can split the aperture. Validate
    // only a previously located ambiguous mouth. Require a contiguous
    // luminance trough through its centre in two thirds of the columns.
    // Closed lips, missing faces and isolated marks are never promoted.
    const luma=(i:number)=>(77*rgba[i]+150*rgba[i+1]+29*rgba[i+2]+128)>>8;
    const spans:number[]=[];
    const radius=Math.floor(width/4);
    for(let col=x-radius;col<=x+radius;col++){
      const mid=y*stride+4*col;
      const up=mid-14*stride,down=mid+14*stride;
      if(!skin(up)||!skin(down))continue;
      const threshold=Math.min(luma(up),luma(down))*.4;
      const dim=(i:number)=>{
        const level=luma(i);
        return rgba[i+3]===255 && level>=6 && level<threshold &&
          rgba[i+2]<=rgba[i]+12 && rgba[i+1]<=rgba[i]+5;
      };
      if(!dim(mid))continue;
      let a=0,b=0;
      while(a<10 && dim(mid-(a+1)*stride))a++;
      while(b<10 && dim(mid+(b+1)*stride))b++;
      const rows=1+a+b;
      if(a<10 && b<10 && rows>=5 && rows<=14 &&
          luma(mid-(a+1)*stride)>=threshold && luma(mid+(b+1)*stride)>=threshold)spans.push(rows);
    }
    if(spans.length*3>=2*(radius*2+1)){
      const aperture=spans.sort((a,b)=>a-b)[Math.floor(spans.length/2)];
      return {x,y,width,depth:aperture,shape:'open',basis:'luma'};
    }
  }
  return {x,y,width,depth,shape:depth>=4?'open':depth<=1?'sealed':'unclear'};
}
