import { layers } from './coastalWeights.ts';

// Small CPU radiance network for an explicitly directed coastal stage.
// It predicts distant sky and reflected water radiance from the current ray,
// weather probes and light. Ships with the app, no inference or asset service.
type Vec=[number,number,number];
export type CoastalLens={eye:Vec;forward:Vec;right:Vec;up:Vec;focal:number};
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x));
export const COASTAL_LIGHT_CUE='Himmel: Küstenlicht.';
// Keep the low sun between the two speaking positions in the wide shot.
export const COASTAL_SUN_X=1.6;

export function wantsCoastalLight(text:string) {
  return typeof text==='string' && text.length<=7800 &&
    /\b(?:wolken(?:himmel|bank|band|feld|meer)?|morgenwolken|abendwolken|clouds|cloudy)\b/iu.test(text) &&
    /\b(?:hafen|meer|ufer|kai|steg|holzsteg|küste|strand|klippen|mole|pier|coast|harbou?r|beach)\b/iu.test(text) &&
    !/\b(?:ohne|nicht|kein(?:e|en)?|wolkenlos|klarer himmel|no|not|without|clear sky)\b|Himmel:/iu.test(text);
}

export function hasCoastalLight(text:string) {
  return (text.match(/Himmel:/giu)??[]).length===1 && /(?:^|[.!?]\s+)Himmel: Küstenlicht\.(?:\s|$)/u.test(text);
}

type Layer={rows:Float32Array; width:number; height:number};
const dense=layers.map(layer=>({
  rows:Float32Array.from(layer.flat()),width:layer[0].length-1,height:layer.length,
}));

function apply(layer:Layer,input:Float32Array,out:Float32Array,last:boolean) {
  let index=0;
  const {rows,width,height}=layer;
  for(let i=0;i<height;i++){
    let sum=0;
    for(let j=0;j<width;j++)sum+=rows[index++]*input[j];
    sum+=rows[index++];
    out[i]=last ? clamp(sum,0,1) : Math.max(0,sum);
  }
}

// Workspaces are private to the view. Inputs and returned RGB are reused.
export function coastalModel() {
  const input=new Float32Array(12),hidden=new Float32Array(24);
  const mid=new Float32Array(18),rgb=new Float32Array(6);
  return {input,predict(){
    apply(dense[0],input,hidden,false);
    apply(dense[1],hidden,mid,false);
    apply(dense[2],mid,rgb,true);
    return rgb;
  }};
}

// A fixed lattice supplies smoothly moving weather probes. It is the same in
// each edit, independent of resolution, random state and previous frames.
const grid=new Float32Array(128*128);
let seed=260315;
for(let i=0;i<grid.length;i++) {
  seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
  grid[i]=seed/2147483648;
}
function noise(x:number,y:number) {
  const i=Math.floor(x),j=Math.floor(y);
  const a=i&127,b=(i+1)&127,c=(j&127)<<7,d=((j+1)&127)<<7;
  const u=(x-i)**2*(3-2*(x-i)),v=(y-j)**2*(3-2*(y-j));
  return (1-v)*((1-u)*grid[c+a]+u*grid[c+b])+v*((1-u)*grid[d+a]+u*grid[d+b]);
}
function bank(x:number,y:number) {
  return .72*noise(x,y)+.36*noise(2.07*x+32,2.1*y+41)+.18*noise(4.21*x,4.27*y);
}

/** Evaluate true world-space view directions, including changes in camera yaw
 * and pitch. The half-space below the horizon samples animated wave normals.
 * The nearby pier, ground, actors, sun disc and vessels remain 3D/vector art. */
export function renderCoastalField(data:Uint8ClampedArray,w:number,h:number,width:number,height:number,
                                   lens:CoastalLens,seconds:number,mode:number) {
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>320||h>320||data.length!==4*w*h||
     !Number.isInteger(mode)||mode<0||mode>3||![seconds,width,height,lens.focal,...lens.eye,
       ...lens.forward,...lens.right,...lens.up].every(Number.isFinite)||seconds<0||seconds>1200||
     !(width>0&&height>0&&lens.focal>0))return false;
  const {input,predict}=coastalModel();
  input[mode+8]=1;
  const {eye,forward,right,up,focal}=lens;
  const sunX=Math.atan2(COASTAL_SUN_X-eye[0],74-eye[2]);
  const sunY=[.173,.06,.113,.173][mode];
  const dx=width/(w*focal),dy=height/(h*focal);
  const wind=seconds*.029;
  let index=0;
  for(let y=0;y<h;y++) {
    const v=(h*.5-y-.5)*dy;
    const ax=forward[0]+up[0]*v,ay=forward[1]+up[1]*v,az=forward[2]+up[2]*v;
    for(let x=0;x<w;x++){
      const u=(x+.5-w*.5)*dx;
      const rx=ax+u*right[0],ry=ay+u*right[1],rz=az+u*right[2];
      const ray=Math.atan2(rx,rz);
      const vertical=Math.atan2(ry,Math.sqrt(rx*rx+rz*rz));
      const water=vertical<0;
      const ripple=water ? noise(ray*17+seconds*.18,vertical*123+seconds*1.03) : 0;
      const altitude=clamp(Math.abs(vertical)+ripple*.044,0,.84);
      const across=clamp(Math.abs(ray-sunX+ripple*.09),0,1);
      const q=ray*4.6-wind+10.7, r=7.6*Math.log(1+3.45*altitude)+.1*Math.sin(ray*4)+19.3;
      const coarse=bank(q,r),fine=.6*noise(7.23*q,5.62*r+wind)+.4*noise(13.9*q,10.4*r);
      const slope=2.2*(coarse-bank(q+.09,r+.17));
      input[0]=altitude/.42-1;
      input[1]=across*2-1;
      input[2]=2/(1+29*across**2+41*(altitude-sunY)**2)-1;
      input[3]=2*Math.exp(-5.4*altitude)-1;
      input[4]=clamp(coarse,-1,1);
      input[5]=fine;
      input[6]=clamp(slope,-1,1);
      input[7]=Math.cos(49*altitude);
      const rgb=predict(),start=water?3:0;
      data[index++]=255*rgb[start];
      data[index++]=255*rgb[start+1];
      data[index++]=255*rgb[start+2];
      data[index++]=255;
    }
  }
  return true;
}

type View={surface:HTMLCanvasElement;context:CanvasRenderingContext2D;image:ImageData};
const views=new WeakMap<CanvasRenderingContext2D,View>();

/** One small reusable lighting buffer per output context. Older or server
 * renderers without a canvas retain the conventional stage lighting. */
export function paintCoastalLight(ctx:CanvasRenderingContext2D,width:number,height:number,lens:CoastalLens,
                                 seconds:number,mode:number) {
  if (typeof document==='undefined'||typeof ctx.drawImage!=='function'||width<1||height<1)return false;
  const scale=Math.min(1,256/Math.max(width,height),150/Math.min(width,height));
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
  let view=views.get(ctx);
  if(!view || view.surface.width!==w || view.surface.height!==h) {
    const surface=document.createElement('canvas');
    surface.width=w;surface.height=h;
    const context=surface.getContext('2d',{alpha:false});
    if(!context)return false;
    view={surface,context,image:context.createImageData(w,h)};
    views.set(ctx,view);
  }
  if(!renderCoastalField(view.image.data,w,h,width,height,lens,seconds,mode))return false;
  view.context.putImageData(view.image,0,0);
  ctx.save();
  try {
    ctx.imageSmoothingEnabled=true;
    ctx.drawImage(view.surface,0,0,width,height);
  } finally {ctx.restore();}
  return true;
}
