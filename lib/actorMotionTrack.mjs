import { denseBodyTrack, sampleDenseBody } from './denseMotionTrack.mjs';
import { distance, normalize, dot, lerp, subtract, scale, scaleAndAdd } from '../src/zero/vendor/gl-matrix/vec3.mjs';
import { easeKeyframe } from './creativeKeyframes.mjs';
import { quadInOut } from '../src/zero/vendor/d3-ease/quad.mjs';

const unit = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const cache = new Map();
// Explicit in-project motion data: time, lean, crouch, L/R hand XYZ, L/R foot XYZ.
// Coordinates are normalized offsets, Y upwards, Z in stage depth, not BVH or capture.
function motionKeys(text) {
  const matches=[...text.matchAll(/(?:^|[.!?\n]\s*)Körperspur:\s*([^\n.!?]{1,2048})(?=[.!?\n]|$)/giu)];
  if(matches.length!==1)return null;
  const keys=matches[0][1].trim().split(/\s*\|\s*/u);
  if(keys.length<2||keys.length>12)return null;
  const frames=[];
  for(const key of keys){
    if(!/^\d{1,3}(?::-?\d{1,3}){14}$/u.test(key))return null;
    const [time,...v]=key.split(':').map(Number);
    if(time>100||v.some(x=>Math.abs(x)>100)||v[1]<0||
       (frames.length&&time<=frames.at(-1).time))return null;
    frames.push({time,lean:v[0]/100,crouch:v[1]/100,
      leftHand:v.slice(2,5).map(x=>x/100),rightHand:v.slice(5,8).map(x=>x/100),
      leftFoot:v.slice(8,11).map(x=>x/100),rightFoot:v.slice(11,14).map(x=>x/100)});
  }
  return frames[0].time===0&&frames.at(-1).time===100?frames:null;
}
const mouthShapes={
  RUHE:[1,0], M:[1,0], P:[1,0], B:[1,0],
  A:[1.05,1], E:[1.35,.55], I:[1.4,.28], O:[.65,.85], U:[.5,.5],
  F:[1.05,.18], V:[1.05,.18], S:[1.25,.25], SCH:[.65,.4],
  T:[1.05,.3], D:[1.05,.3], K:[1,.5], G:[1,.5], N:[1,.25],
  L:[1.05,.5], R:[.9,.45], H:[1,.6], CH:[1.2,.35],
  AE:[1.2,.75], OE:[.65,.55], UE:[.5,.32]
};
function phonemeKeys(text){
  const matches=[...text.matchAll(/(?:^|[.!?\n]\s*)Phonemspur:\s*([^\n.!?]{1,1024})(?=[.!?\n]|$)/giu)];
  if(matches.length!==1)return null;
  const keys=matches[0][1].trim().split(/\s*\|\s*/u);
  if(keys.length<2||keys.length>64)return null;
  const frames=[];
  for(const key of keys){
    const m=/^(\d{1,3}):([A-Z]{1,4})$/iu.exec(key);
    if(!m)return null;
    const time=Number(m[1]),shape=mouthShapes[m[2].toUpperCase()];
    if(!shape||time>100||(frames.length&&time<=frames.at(-1).time))return null;
    frames.push({time,shape});
  }
  return frames[0].time===0&&frames.at(-1).time===100?frames:null;
}
function authoredCurve(text){
  // Only the explicit authored editor marker changes the legacy short-track curve.
  const curves=[...text.matchAll(/(?:^|[.!?\n]\s*)Körperspur-Kurve:\s*(linear|sanft|dramatisch|abprall)(?=\s*[.!?\n]|\s*$)/gu)];
  const authored=(text.match(/ZERO Keyframe-Regie: v1\./gu)??[]).length===1;
  return authored&&curves.length===1&&(text.match(/Körperspur-Kurve:/gu)??[]).length===1?curves[0][1]:'sanft';
}
function tracks(context){
  if(typeof context!=='string'||context.length>8192)return {};
  if(!cache.has(context)){
    if(cache.size>=8)cache.delete(cache.keys().next().value);
    cache.set(context,{body:motionKeys(context),curve:authoredCurve(context),dense:denseBodyTrack(context),mouth:phonemeKeys(context),
      choreography:[...context.matchAll(/(?:^|[.!?\n]\s*)Choreografie:\s*(ruhig|dialog|dynamisch)(?=\s*[.!?\n]|\s*$)/giu)]});
  }
  return cache.get(context);
}
function segment(frames,p){
  const time=unit(p)*100;
  const index=Math.max(1,frames.findIndex(f=>f.time>=time));
  return {a:frames[index-1],b:frames[index],time};
}
export function actorBodyAt(context,progress,action,amplitude=0,sceneDurationSec){
  // A free-body track cannot override the prop-contact choreography.
  if(!['walk','speak','reaction'].includes(action))return undefined;
  const plan=tracks(context);
  if(plan.dense)return sampleDenseBody(plan.dense,progress,sceneDurationSec,action);
  if(typeof context!=='string'||context.length>8192||/Körperspur HD:/iu.test(context))return undefined;
  const frames=plan.body;
  if(!frames){
    if(/Körperspur:/iu.test(context))return undefined;
    const choices=plan.choreography??[];
    if(choices.length!==1)return undefined;
    const mode=choices[0][1].toLowerCase(),p=unit(progress),voice=action==='speak'?unit(amplitude):0;
    const wave=Math.sin(p*Math.PI*4),pulse=Math.sin(p*Math.PI),strength=mode==='ruhig'?.2:mode==='dialog'?.45:.8;
    const gesture=mode==='dialog'?voice:strength*pulse;
    return {lean:wave*strength*.3,crouch:mode==='dynamisch'?pulse*.2:0,
      leftHand:[-.25*gesture,.65*gesture,-.25*gesture],rightHand:[.25*gesture,.4*gesture,.2*gesture],
      leftFoot:[0,Math.max(0,wave)*strength*.35,0],rightFoot:[0,Math.max(0,-wave)*strength*.35,0]};
  }
  const {a,b,time}=segment(frames,progress),t=easeKeyframe(plan.curve,(time-a.time)/(b.time-a.time));
  return {lean:a.lean+(b.lean-a.lean)*t,crouch:a.crouch+(b.crouch-a.crouch)*t,
    leftHand:lerp([0,0,0],a.leftHand,b.leftHand,t),rightHand:lerp([0,0,0],a.rightHand,b.rightHand,t),
    leftFoot:lerp([0,0,0],a.leftFoot,b.leftFoot,t),rightFoot:lerp([0,0,0],a.rightFoot,b.rightFoot,t)};
}
/** Analytic fixed-length two-bone target solve; only for free limbs.
 * Clamp unreachable targets rather than stretching limbs, retain bend plane. */
export function solveMotionLimb(start,target,pole,upper,lower){
  if(![start,target,pole].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||
    ![upper,lower].every(v=>Number.isFinite(v)&&v>1e-6&&v<1e6))return undefined;
  const delta=subtract([0,0,0],target,start),d=distance(start,target);
  if(!Number.isFinite(d)||d<1e-8)return undefined;
  const axis=normalize([0,0,0],delta);
  const low=Math.abs(upper-lower)+1e-7,high=upper+lower-1e-7;
  const reach=Math.max(low,Math.min(high,d));
  const end=scaleAndAdd([0,0,0],start,axis,reach);
  const offset=subtract([0,0,0],pole,start);
  let bend=scaleAndAdd([0,0,0],offset,axis,-dot(offset,axis));
  if(Math.hypot(...bend)<1e-8){
    const fallback=Math.abs(axis[0])<.9?[1,0,0]:[0,1,0];
    bend=scaleAndAdd([0,0,0],fallback,axis,-dot(fallback,axis));
  }
  normalize(bend,bend);
  const along=(upper*upper-lower*lower+reach*reach)/(2*reach);
  const height=Math.sqrt(Math.max(0,upper*upper-along*along));
  const joint=scaleAndAdd([0,0,0],scaleAndAdd([0,0,0],start,axis,along),bend,height);
  return {joint,end};
}
/** 2D front projection of authored X/Y offsets and the same fixed-length rig. */
export function motionLimb2d(start,target,pole,offset,amount,upper,lower,poleOffset){
  const desired=[target[0]+offset[0]*amount,target[1]-offset[1]*amount,0];
  const bend=poleOffset?[pole[0]+poleOffset[0]*amount,pole[1]-poleOffset[1]*amount,0]:[...pole,0];
  const result=solveMotionLimb([...start,0],desired,bend,upper,lower);
  return result?{joint:result.joint.slice(0,2),end:result.end.slice(0,2)}:undefined;
}
/** Authored phoneme labels are NOT recognition/alignment. PCM silence gates all
 * mouth activity. A short eased approach to the next label avoids hard jumps. */
export function actorPhonemeAt(context,progress,amplitude){
  const frames=tracks(context).mouth;
  if(!frames)return undefined;
  const a=unit(amplitude);
  if(a===0)return {width:1,opening:0};
  const {a:from,b:to,time}=segment(frames,progress);
  const span=to.time-from.time,blend=Math.min(4,span/3);
  const t=quadInOut(unit((time-(to.time-blend))/blend));
  return {width:from.shape[0]+(to.shape[0]-from.shape[0])*t,
    opening:a*(from.shape[1]+(to.shape[1]-from.shape[1])*t)};
}

/** Optional floor-plane constraint. Standing lock is separate from walk contact. */
export function groundContactMode(context,action){
  if(!['walk','speak','reaction'].includes(action)||typeof context!=='string'||context.length>8192)return undefined;
  const matches=[...context.matchAll(/(?:^|[.!?\n]\s*)Bodenkontakt:\s*(stabil|fixiert)(?=\s*[.!?\n]|\s*$)/giu)];
  if(matches.length!==1)return undefined;
  return matches[0][1].toLowerCase()==='fixiert'&&action!=='walk'?'fixed':'floor';
}
/** Clamp to reachable horizontal disk at or above floor, without stretching. */
export function solveGroundedLimb(start,target,pole,upper,lower,floorY){
  if(![start,target,pole].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||
    !Number.isFinite(floorY)||!Number.isFinite(upper)||!Number.isFinite(lower)||upper<=1e-6||lower<=1e-6)return undefined;
  const y=Math.max(floorY,target[1]),dy=y-start[1],reach=upper+lower-1e-7;
  if(Math.abs(dy)>reach)return undefined;
  const maxHorizontal=Math.sqrt(Math.max(0,reach*reach-dy*dy)),dx=target[0]-start[0],dz=target[2]-start[2],d=Math.hypot(dx,dz);
  const k=d>maxHorizontal?maxHorizontal/d:1;
  const solved=solveMotionLimb(start,[start[0]+dx*k,y,start[2]+dz*k],pole,upper,lower);
  return solved&&solved.end[1]>=floorY-1e-7?solved:undefined;
}
export function groundedLimb2d(start,target,pole,offset,amount,upper,lower,floorY,mode,poleOffset){
  if(!mode)return motionLimb2d(start,target,pole,offset,amount,upper,lower,poleOffset);
  const desired=mode==='fixed'?[target[0],-floorY,0]:[target[0]+offset[0]*amount,Math.max(-floorY,-target[1]+offset[1]*amount),0];
  const bend=[pole[0]+(poleOffset?.[0]??0)*amount,-pole[1]+(poleOffset?.[1]??0)*amount,0];
  const solved=solveGroundedLimb([start[0],-start[1],0],desired,bend,upper,lower,-floorY);
  if(!solved)return undefined;
  return {joint:[solved.joint[0],-solved.joint[1]],end:[solved.end[0],-solved.end[1]]};
}
