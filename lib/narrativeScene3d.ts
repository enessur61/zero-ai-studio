import { exteriorForLocation, signalRoomForLocation } from './stageLocation.ts';
import { paintSignalRoom } from '../src/zero/studio/signalRoom.ts';
import { dialogueCamera } from '../src/zero/studio/dialogueCamera.ts';
import { articulateHand, dialogueExpression, dialogueReach, sculptFace } from '../src/zero/studio/facialPerformance.ts';
import { paintLandscape } from './stageLandscape.ts';
import { hasCoastalLight } from '../src/zero/studio/coastalLight.ts';
import { blendPosition, lanternAt, lanternGiver, graspLantern, type Lantern } from '../src/zero/studio/stageLantern.ts';
import { compileEnsemble, ensembleAt, ensembleCamera, stageCharacterLook, ensembleListener, ensembleHandTarget, ensembleExpression, type EnsembleVoice } from './ensembleStage.mjs';
import { actorBodyAt, solveMotionLimb, actorPhonemeAt, groundContactMode, solveGroundedLimb } from './actorMotionTrack.mjs';
import { actorFaceAt } from './actorFaceTrack.mjs';
import { automaticDialogueMouth } from './dialogueVisemes.ts';
import { resolveLightCue, stageLighting, shadeStageFace, speechGesture, stageCostume, type StageLighting } from './cinematicPerformance.mjs';
import { compileSpatialStage, spatialCamera, spatialJoint, spatialSet, directedSpatialCamera } from './spatialStage.mjs';
import { usesJointRig } from './proceduralMedia.mjs';
import { resolveWalkProfile } from './animationTracks.ts';
import { narrativeDoorOpening, narrativeDoorStage, narrativePose, narrativeReaction, resolveNarrativeAction } from './narrativeActionMotion.ts';

// A compact CPU-rendered perspective stage, independent of WebGL and model downloads.
// This is an authored low-poly animation, not neural image/video generation.
type Vec = [number, number, number];
type RGB = [number, number, number];
type Face = { points: Vec[]; color: RGB; normal: Vec; center: Vec; relief?:number };
const add = (a: Vec, b: Vec): Vec => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const sub = (a: Vec, b: Vec): Vec => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const mul = (a: Vec, n: number): Vec => [a[0]*n,a[1]*n,a[2]*n];
const dot = (a: Vec,b: Vec) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Vec,b: Vec): Vec => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = (a: Vec): Vec => mul(a,1/(Math.hypot(...a)||1));
const mean = (a: Vec[]): Vec => mul(a.reduce(add,[0,0,0]),1/a.length);
const clamp = (n: number) => Math.min(1,Math.max(0,n));
const rgb = (r: number,g: number,b: number): RGB => [r,g,b];
const hoodie = rgb(44,54,67), trousers = rgb(36,43,53), skin = rgb(189,137,109);
const dark = rgb(24,30,40), metal = rgb(108,132,147), phone = rgb(73,154,192);
const light = unit([-0.65,0.8,-0.75]);

export const NARRATIVE_3D_CUE = 'Renderstil: Raum 3D.';
export function usesNarrativeScene3d(context: string): boolean {
  return /(?:^|[.!?]\s+)Renderstil: Raum 3D\.(?:\s|$)/u.test(context);
}

function face(list: Face[], points: Vec[], color: RGB, inside?: Vec, relief?:number) {
  const center=mean(points);
  let normal=unit(cross(sub(points[1],points[0]),sub(points[2],points[0])));
  if (relief && points.length===4 && !dot(normal,normal)) {
    normal=unit(cross(sub(points[2],points[0]),sub(points[3],points[0])));
  }
  if(inside && dot(normal,sub(center,inside))<0) normal=mul(normal,-1);
  list.push({points,color,normal,center,relief});
}
function box(list: Face[], center: Vec, size: Vec, color: RGB, yaw=0) {
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const vertices: Vec[]=[];
  for(const z of [-1,1]) for(const y of [-1,1]) for(const x of [-1,1]) {
    const dx=x*size[0]/2,dz=z*size[2]/2;
    vertices.push(add(center,[c*dx+s*dz,y*size[1]/2,-s*dx+c*dz]));
  }
  for(const ids of [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]]) face(list,ids.map(i=>vertices[i]),color,center);
}
function ellipsoid(list: Face[], center: Vec, radii: Vec, color: RGB, yaw=0, rings=6, slices=10) {
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const vertex=(i:number,j:number):Vec=>{
    const phi=Math.PI*i/rings,theta=2*Math.PI*j/slices;
    const x=radii[0]*Math.sin(phi)*Math.cos(theta),z=radii[2]*Math.sin(phi)*Math.sin(theta);
    return add(center,[c*x+s*z,radii[1]*Math.cos(phi),-s*x+c*z]);
  };
  for(let i=0;i<rings;i++) for(let j=0;j<slices;j++) {
    const a=vertex(i,j),b=vertex(i+1,j),c=vertex(i+1,j+1),d=vertex(i,j+1);
    face(list,i===0?[a,b,c]:i===rings-1?[a,b,d]:[a,b,c,d],color,center);
  }
}
function limb(list: Face[], a: Vec,b: Vec,ra:number,rb:number,color:RGB) {
  const axis=unit(sub(b,a));
  const u=unit(cross(axis,Math.abs(axis[1])>0.85?[1,0,0]:[0,1,0])),v=cross(axis,u);
  const ring=(p:Vec,r:number,i:number)=>add(p,mul(add(mul(u,Math.cos(i*Math.PI/4)),mul(v,Math.sin(i*Math.PI/4))),r));
  const center=mean([a,b]);
  for(let i=0;i<8;i++) face(list,[ring(a,ra,i),ring(b,rb,i),ring(b,rb,i+1),ring(a,ra,i+1)],color,center);
  face(list,Array.from({length:8},(_,i)=>ring(a,ra,i)),color,center);
  face(list,Array.from({length:8},(_,i)=>ring(b,rb,i)),color,center);
}

export interface NarrativeCamera3d { eye: Vec; right: Vec; up: Vec; forward: Vec; focal: number; width: number; height: number }
export function narrativeCamera3d(width:number,height:number,eye:Vec,target:Vec):NarrativeCamera3d {
  const forward=unit(sub(target,eye)),right=unit(cross([0,1,0],forward)),up=cross(forward,right);
  return {eye,right,up,forward,focal:Math.min(height*0.9,width*1.6),width,height};
}
function cameraPoint(camera:NarrativeCamera3d,p:Vec):Vec {
  const relative=sub(p,camera.eye);return [dot(relative,camera.right),dot(relative,camera.up),dot(relative,camera.forward)];
}
export function projectNarrativePoint(camera:NarrativeCamera3d,p:Vec):{x:number;y:number;depth:number}|null {
  const [x,y,z]=cameraPoint(camera,p);
  if(z<0.08) return null;
  return {x:camera.width/2+x*camera.focal/z,y:camera.height/2-y*camera.focal/z,depth:z};
}
/** One hinge transform defines both the rendered panel/handle and the hand target. */
export function narrativeDoorRig3d(opening:number) {
  const open=clamp(Number.isFinite(opening)?opening:0),angle=open*Math.PI*0.48;
  const hinge:Vec=[0.72,1.05,1.36];
  return {angle,hinge,center:add(hinge,[Math.cos(angle)*0.51,0,-Math.sin(angle)*0.51]),
    handle:add(hinge,[Math.cos(angle)*0.9,-0.04,-Math.sin(angle)*0.9-0.055]),
    actorX:0.95-0.47*open,actorZ:1.0-0.65*open};
}
function lampMesh(list:Face[],light:Lantern) {
  const {local,bar}=light;
  const brass=rgb(160,94,42),rim=rgb(64,48,42);
  limb(list,add(bar,[-.14,0,0]),add(bar,[.14,0,0]),.014,.014,brass);
  for (const sign of [-1,1]) {
    const top=add(bar,[sign*.132,0,0]);
    limb(list,top,local(sign*.105,-.095,0),.009,.009,rim);
    limb(list,local(sign*.105,-.095,0),local(sign*.067,-.145,0),.009,.009,brass);
  }
  const band=(y:number,h:number,top:number,bottom:number,color:RGB)=>
    limb(list,local(0,y,0),local(0,y-h,0),top,bottom,color);
  band(-.115,.025,.042,.042,brass);
  band(-.14,.043,.049,.097,rim);
  band(-.18,.012,.098,.094,brass);
  band(-.192,.118,.064,.072,rgb(255,215,112));
  band(-.31,.026,.097,.092,brass);
  band(-.336,.017,.092,.073,rim);
  for (let i=0;i<5;i++){
    const x=.078*Math.cos(2*Math.PI*i/5),z=.078*Math.sin(2*Math.PI*i/5);
    limb(list,local(x,-.183,z),local(x,-.317,z),.006,.008,rim);
  }
}

function paint(ctx:CanvasRenderingContext2D,camera:NarrativeCamera3d,faces:Face[],room=false,lighting?:StageLighting,lamp?:Lantern) {
  // Clip against the near plane before projection. Backfaces and hidden
  // surfaces are discarded; visible faces are ordered by camera-space depth.
  const visible: Array<{points:Vec[];depth:number;color:string}>=[];
  for(const f of faces) {
    if(!room && dot(f.normal,sub(camera.eye,f.center))<=0) continue;
    const points=f.points.map(p=>cameraPoint(camera,p)),clipped:Vec[]=[];
    for(let i=0;i<points.length;i++) {
      const a=points[i],b=points[(i+1)%points.length];
      if(a[2]>=0.08)clipped.push(a);
      if((a[2]>=0.08)!==(b[2]>=0.08))clipped.push(add(a,mul(sub(b,a),(0.08-a[2])/(b[2]-a[2]))));
    }
    if(clipped.length<3)continue;
    const depth=mean(clipped)[2],shade=0.56+0.44*Math.max(0,dot(f.normal,light));
    const fog=clamp((depth-3)/20)*0.45;
    const channels=lighting?shadeStageFace(f.color,room?mul(f.normal,-1):f.normal,fog,lighting):f.color.map((v,i)=>Math.round(v*shade*(1-fog)+[35,47,63][i]*fog));
    if(lamp) {
      const ray=sub(lamp.center,f.center),d2=dot(ray,ray);
      if (d2<2.25) {
        const facing=Math.max(0,dot(room?mul(f.normal,-1):f.normal,unit(ray)));
        const power=lamp.intensity*(.07+.93*facing)*(.18/(.16+d2))*(1-d2/2.25);
        for(let i=0;i<3;i++)channels[i]=Math.round(Math.min(255,channels[i]+[104,52,15][i]*power));
      }
    }
    const color='rgb('+channels.join(',')+')';
    visible.push({points:clipped,depth:depth-(f.relief??0),color});
  }
  visible.sort((a,b)=>b.depth-a.depth);
  for(const f of visible) {
    ctx.beginPath();f.points.forEach(([x,y,z],i)=>{const px=camera.width/2+x*camera.focal/z,py=camera.height/2-y*camera.focal/z;if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);});
    ctx.closePath();ctx.fillStyle=f.color;ctx.fill();ctx.strokeStyle=f.color;ctx.lineWidth=0.6;ctx.stroke();
  }
}

/** A complete moving stage, with a perspective camera, depth-ordered geometry,
 * independently jointed arms/legs, lit meshes and a hinged door. */
export function drawNarrativeScene3d(ctx:CanvasRenderingContext2D,width:number,height:number,progress:number,context:string,durationSec=4,location='',sceneText='',mouthOpen=0,characterKey?:string,characterIds?:readonly string[],ensembleVoice?:EnsembleVoice,timeOfDay=''):boolean {
  if(!usesNarrativeScene3d(context)||!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)return false;
  const resolvedAction=resolveNarrativeAction(context),ensemble=compileEnsemble(context,characterIds,resolvedAction);
  const action=ensemble?'speak':resolvedAction;if(!action)return false;
  const p=clamp(Number.isFinite(progress)?progress:0),duration=Number.isFinite(durationSec)&&durationSec>0?Math.min(durationSec,1200):4,t=p*duration;
  const spatial=compileSpatialStage(context),jointRig=usesJointRig(context);
  // The door, interior sets and any explicit light rig retain precedence.
  const exterior = action === 'door' || spatial.set ? undefined : exteriorForLocation(location);
  const station = action === 'door' || spatial.set ? undefined : signalRoomForLocation(location);
  const night = /nacht|night|mondlicht/iu.test(timeOfDay);
  const lighting=stageLighting(resolveLightCue(context),p,duration) ?? (station ? {
    direction:unit([-.88,.64,-.77]), ambient:.55, key:.58,
    tint:(station==='radio' ? [1.18,1.03,.86] : station==='harbor-window' ? [.9,.98,1.12] : [1.08,1.05,.99]) as RGB,
  } : exterior ? {
    direction: unit([.68,.7,-.85]), ambient: night ? .5 : .64, key: .54,
    tint: (night ? [.87, .96, 1.13] : [1.12,1.04,.94]) as RGB,
  } : undefined);
  const walkProfile=action==='walk'?resolveWalkProfile(context):undefined;
  const pose=narrativePose(action,p,duration,context),reaction=action==='reaction'?narrativeReaction(context,p,duration):{lean:0,lift:0,gaze:0,alert:0};
  const apartment=/wohnung|apartment|wohnzimmer|living room|küche|kitchen/i.test(location)&&action!=='door';
  const stage=narrativeDoorStage(p,duration),opening=narrativeDoorOpening(action,stage.opening,context);
  const doorRig=narrativeDoorRig3d(opening);
  const travel=walkProfile?clamp((pose.x-0.32)/0.33):p;
  const x=action==='walk'?-0.5+0.76*travel:action==='door'?doorRig.actorX:0;
  const z=action==='walk'?0.9-0.7*travel:action==='door'?doorRig.actorZ:0;
  const close=action==='reaction',scanning=close&&/angespannt/i.test(context);
  const framing=spatialCamera(spatial.framing,
    action==='door'?[-0.80+0.18*p,1.55,-2.25]:close?[-0.34+0.35*p,1.57,scanning?-1.85:-1.45]:[-0.42+0.26*p,1.55,action==='phone'?-2.65:-3.35],
    [action==='door'?0.85:x*0.22,close?(scanning?1.37:1.51):action==='phone'?1.18:0.95,action==='door'?0.8:z],x,z,action);
  const directed=directedSpatialCamera(context,framing,x,z,action,p,Boolean(spatial.framing));
  const placements=ensembleAt(ensemble,p,duration),groupCamera=placements.length===2?ensembleCamera(placements,ensembleVoice):directed;
  // The group camera used to ignore the authored push/pull. Keep a safe
  // two-shot and move the camera in world space, not the finished bitmap.
  if (ensemble?.mode === 'dialog' && !spatial.framing && !/Kameraregie:/iu.test(context)) {
    const push = /\b(?:Zoom[- ]?In|Kamerafahrt nach vorn|Dolly In)\b/iu.test(context);
    const pull = /\b(?:Zoom[- ]?Out|Kamerafahrt zurück|Dolly Out)\b/iu.test(context);
    if (push !== pull) {
      const travel = p*p*(3-2*p);
      const near = push ? travel : 1-travel;
      groupCamera.eye[2] += near*.57;
      groupCamera.eye[0] += .32*(travel-.5);
      groupCamera.target[1] += .15*near;
    }
  }
  if (station && ensemble?.mode==='dialog' && !spatial.framing && !/Kameraregie:/iu.test(context)) {
    groupCamera.eye[0] += station==='radio' ? .34 : station==='harbor-window' ? -.49 : .12;
    groupCamera.target[1] += .24;
    if(station==='radio')groupCamera.eye[2] += .24;
  }
  const giver=ensemble?.mode==='dialog' && !ensemble.blocking ? lanternGiver(context,duration) : undefined;
  const lamp=giver ? lanternAt(t,giver) : undefined;
  const response=station==='harbor-window' ? ensembleVoice?.harborResponseSec : undefined;
  const showingLights=response!==undefined && response>=-.12 && response<3.25;
  const dialogue=ensemble?.mode==='dialog' && !showingLights && (!lamp || t>=6.1) && ensembleVoice?.shot && !spatial.framing &&
    !/Kameraregie:|Kameraperspektive:|Kamerapfad:|Totale|durchgehende Einstellung|ohne (?:Kamerawechsel|Schnitt)|Plansequenz/iu.test(context)
    ? dialogueCamera(placements,ensembleVoice.shot) : undefined;
  const lens=dialogue ?? groupCamera;
  const camera=narrativeCamera3d(width,height,lens.eye,lens.target);
  const coastalLens=(exterior==='harbor'||exterior==='coast') && hasCoastalLight(context) ? camera : undefined;
  const room:Face[]=[],props:Face[]=[],actor:Face[]=[];
  if(lamp)lampMesh(props,lamp);
  if (station) {
    if (station==='harbor-window') {
      box(props,[0,.78,2.1],[12,.082,.39],rgb(133,89,61));
      for (const x of [-2.7,-1.23,1.23,2.7]) box(props,[x,.4,2.2],[.095,.8,.2],metal);
    } else {
      const radio=station==='radio';
      for(const x of [-1.75,1.75]) {
        box(props,[x,1.76,1.99],[.165,3.52,.245],radio?rgb(119,74,45):metal);
        for(const y of [.5,2.96])box(props,[x,y,1.97],[.21,.087,.29],rgb(166,127,83));
      }
      box(props,[0,.59,1.58],[3.32,1.18,.71],radio?rgb(89,52,35):rgb(28,66,79));
      box(props,[0,1.16,1.58],[3.55,.088,.85],metal);
      if(radio){
        box(props,[0,1.36,1.66],[3.19,.325,.45],rgb(36,38,44));
        for(let i=0;i<17;i++)box(props,[-1.42+i*.18,1.37,1.4],[.078,.102,.105],i%4?metal:rgb(254,142,54));
      }
    }
  } else if (exterior) {
    if (exterior === 'coast') {
      // Sand under the actors, then sloping wet sand and the advancing
      // edge of a wave. Share all adjoining vertices so camera moves and
      // non-sequential frame requests keep the waterline watertight.
      const beach = (x:number):Vec[] => {
        const shoal = 1.24 + .11*Math.sin(1.9*x);
        const edge = 2.45 + .40*Math.cos(1.17*t + .32*x) + .13*Math.sin(3.2*x + t);
        const foam = .13 + .06*Math.sin(2.6*x + 1.39*t);
        return [[x,0,-6],[x,0,shoal],[x,-.08*(edge-shoal),edge],
          [x,-.07*(edge-shoal),edge+foam],[x,-.14,4.35]];
      };
      for (let i=0; i<32; i++) {
        const left=beach(i*.5-8),right=beach(i*.5-7.5);
        const bands=[rgb(212,168,113),rgb(165,119,84),rgb(231,233,206)];
        if(!coastalLens) bands.push(rgb(75,147,153));
        for(let j=0;j<bands.length;j++)face(room,[left[j],right[j],right[j+1],left[j+1]],bands[j]);
      }
      for (let i=0;i<15;i++) {
        const x=(i%2?1:-1)*(.93+.5*(1+Math.sin(i*3.2))), z=.55+1.12*Math.cos(i*5.87);
        const r=.042+.046*(1+Math.cos(i*2.35));
        ellipsoid(props,[x,.005,z],[r,.42*r,.74*r],i%3?rgb(127,98,78):rgb(95,99,111),i*.7,3,6);
      }
    } else if (exterior === 'harbor') {
      for (let i=0; i<17; i++) {
        const a = 1.65-i*.42, b=a-.407;
        face(room,[[-2.2,0,b],[2.2,0,b],[2.2,0,a],[-2.2,0,a]],rgb(134-i%3*9,99-i%3*6,75-i%3*5));
        face(room,[[-2.2,0,b-.014],[2.2,0,b-.014],[2.2,0,b],[-2.2,0,b]],rgb(58,48,48));
      }
      for(const x of [-1.57,1.57]) {
        box(props,[x,.42,1.3],[.165,.84,.16],rgb(100,77,62));
        box(props,[x,.83,1.3],[.19,.075,.19],rgb(195,155,108));
        for (const y of [.53,.6]) box(props,[x,y,1.3],[.196,.053,.196],rgb(215,187,144));
      }
      // A hanging rope behind the actors, sampled along its catenary.
      const rope=(x:number):Vec=>[x,.32+.24*(Math.cosh(x*.84)-1),1.3];
      for(let i=0;i<10;i++)limb(props,rope(-1.57+i*.314),rope(-1.57+(i+1)*.314),.013,.013,rgb(211,179,128));
    } else {
      const grass=exterior==='forest';
      face(room,[[-42,0,-6],[42,0,-6],[42,0,18],[-42,0,18]],grass?rgb(84,123,83):rgb(99,113,125));
      face(room,[[-1.85,.003,-6],[1.85,.003,-6],[.26,.003,18],[-.26,.003,18]],grass?rgb(166,135,94):rgb(161,160,154));
    }
  } else {
    const wall=rgb(54,69,88),floor=rgb(42,49,60);
    face(room,[[-2.8,0,-2],[2.8,0,-2],[2.8,0,5],[-2.8,0,5]],floor,[0,-1,0]);
    face(room,[[-2.8,0,5],[2.8,0,5],[2.8,3,5],[-2.8,3,5]],wall,[0,1,6]);
    face(room,[[-2.8,0,-2],[-2.8,0,5],[-2.8,3,5],[-2.8,3,-2]],wall,[-3,1,0]);
    face(room,[[2.8,0,5],[2.8,0,-2],[2.8,3,-2],[2.8,3,5]],rgb(41,54,73),[3,1,0]);
    face(room,[[-2.8,3,-2],[-2.8,3,5],[2.8,3,5],[2.8,3,-2]],dark,[0,4,0]);
    for(let i=0;i<9;i++)box(props,[0,0.005,-1.7+i*0.75],[5.6,0.006,0.013],rgb(65,76,88));
    if(apartment){
      box(props,[-1.45,1.82,4.91],[1.65,1.2,0.05],rgb(14,32,55));
      for(let i=0;i<5;i++){const h=0.25+(i*7%5)*0.13;box(props,[-2.02+i*0.26,1.22+h/2,4.87],[0.20,h,0.025],rgb(36,56,81));box(props,[-2.02+i*0.26,1.32+h*0.45,4.83],[0.045,0.045,0.018],rgb(185,163,108));}
      for(const xx of [-2.3,-1.45,-0.6])box(props,[xx,1.82,4.82],[0.042,1.24,0.06],metal);
      for(const yy of [1.2,1.82,2.44])box(props,[-1.45,yy,4.82],[1.74,0.04,0.06],metal);
      box(props,[-1.25,0.36,2.1],[1.65,0.48,0.74],rgb(47,64,76));
      box(props,[-1.25,0.64,2.39],[1.65,0.52,0.18],rgb(56,73,86));
      box(props,[1.45,0.68,1.8],[0.66,0.08,0.62],rgb(74,66,61));
      for(const dx of [-0.24,0.24])for(const dz of [-0.22,0.22])box(props,[1.45+dx,0.32,1.8+dz],[0.055,0.66,0.055],dark);
      limb(props,[1.45,0.72,1.8],[1.45,1.1,1.8],0.025,0.022,metal);box(props,[1.45,1.15,1.8],[0.32,0.16,0.28],rgb(173,146,101));
    } else {
      // Door occupies the same world location in every corridor shot.
      box(props,[1.25,1.08,1.47],[1.1,2.16,0.065],rgb(11,17,28));
      box(props,[2.31,1.5,1.53],[0.98,3,0.09],wall);
      box(props,[1.25,2.63,1.53],[1.16,0.74,0.09],wall);
      for(const dx of [-0.57,0.57])box(props,[1.25+dx,1.1,1.40],[0.075,2.2,0.13],metal);
      box(props,[1.25,2.22,1.4],[1.2,0.08,0.13],metal);
      box(props,doorRig.center,[1.02,2.1,0.075],rgb(75,88,103),doorRig.angle);
      box(props,doorRig.handle,[0.15,0.044,0.045],rgb(180,184,182),doorRig.angle);
      for(let i=0;i<3;i++){box(props,[0,2.93,0.5+i*1.8],[0.48,0.06,0.29],rgb(139,171,199));}
    }
    for(const prop of spatialSet(spatial.set,location))box(props,prop.center,prop.size,prop.color);
  }
  // One shared scene and depth sort. The existing body mesh is reused per
  // actual cast member, not drawn as independent full-screen scenes.
  const stageReach=pose.reach;
  for(const placement of placements.length?placements:[undefined]){
  const actorContext=placement?.context??context,actorKey=placement?.id??characterKey;
  const actorMouth=placement?(ensembleVoice?.speakerId===placement.id?clamp(ensembleVoice.amplitude):0):mouthOpen;
  const x=placement?.x??(action==='walk'?-0.5+0.76*travel:action==='door'?doorRig.actorX:0);
  const z=placement?.z??(action==='walk'?0.9-0.7*travel:action==='door'?doorRig.actorZ:0);
  const look = actorKey ? stageCharacterLook(actorKey) : undefined;
  const costume=stageCostume(look?.jacket);
  const jacket = look ? costume.sleeve : hoodie;
  const wearHood = !look || /\b(?:hoodie|kapuze|kapuzenpullover|hooded)\b/iu.test(context);
  const heightOffset = !look || action==='door' || ensemble?.mode==='kontakt' ? 0 : look.stature;
  const expression=placement||action==='speak'?ensembleExpression(ensembleVoice,actorKey):1;
  const authoredBody=/(?:Körperspur(?: HD)?|Sprechgestik):/iu.test(actorContext);
  const authoredFace=/Mimikspur:/iu.test(actorContext);
  const gesture=speechGesture(actorContext,action,actorMouth);
  const gait=placement?.stride??(action==='walk'?(walkProfile?pose.stride/0.11:Math.sin(t*2*Math.PI)):0);
  const bob=placement?.stride!==undefined?Math.abs(gait)*.014+Math.sin(t*Math.PI)*.004:action==='walk'?Math.abs(gait)*0.025:Math.sin(t*Math.PI)*0.008;
  const body=actorKey?actorBodyAt(actorContext,p,action,authoredBody?actorMouth:clamp(actorMouth*expression),duration):undefined,crouch=(body?.crouch??0)*0.18;
  const ground=body?groundContactMode(actorContext,action):undefined;
  const stanceDrop=placement?.feet?.length?0.035:0;
  const hip:Vec=[x,0.94+bob-crouch-stanceDrop,z],shoulder:Vec=[x+reaction.lean*0.7+(body?.lean??0)*0.18,1.48+heightOffset+bob+reaction.alert*0.035-crouch-stanceDrop,z-reaction.alert*0.055];
  const faceTrack=actorFaceAt(actorContext,p,actorKey&&action==='speak'?(authoredFace?actorMouth:clamp(actorMouth*expression)):0),eyeOpen=faceTrack?.eyes??1,closed=pose.blink||eyeOpen<0.12;
  const speakingOnStage=placement && placements.some(a=>a.id===ensembleVoice?.speakerId);
  const acting=actorKey && action==='speak' && !authoredFace
    ? dialogueExpression(t,Math.sign(x),actorKey,speakingOnStage || !placement ? ensembleVoice : undefined) : undefined;
  const listening=placement && speakingOnStage && !Number.isFinite(ensembleVoice?.turnProgress) && !authoredFace
    ? ensembleListener(placement,ensembleVoice,p) : 0;
  const head=add(shoulder,[reaction.gaze*0.55,0.23+listening,-0.015]);
  const lookAtProp=lamp && acting && !/Mimik(?:spur)?:/iu.test(context) ? lamp.attention : 0;
  const faceYaw=reaction.gaze*5+(action==='door'?-0.85*stage.contact:action==='phone'?-0.16*pose.reach:0)+(faceTrack?.head??0)*0.25+(placement?.yaw??0)+(acting?.yaw??0);
  const yaw=lamp && lookAtProp ? faceYaw+(Math.max(-.86,Math.min(.86,-Math.atan2(lamp.bar[0]-head[0],head[2]-lamp.bar[2])))-faceYaw)*lookAtProp : faceYaw;
  for(const side of [-1,1]){
    const a=add(hip,[side*0.105,0,0]),legacyKnee:Vec=[x+side*0.13,0.50+bob,z+side*gait*0.11-0.025],baseAnkle:Vec=[x+side*0.13,0.12+Math.max(0,side*gait)*0.065,z+side*gait*0.19];
    const poleOffset=side<0?body?.leftKnee:body?.rightKnee;
    const bend:Vec=placement && !authoredBody ? [x+side*.122,.52+bob,z-.34] : legacyKnee;
    const kneePole=poleOffset?add(bend,mul(poleOffset,0.18)):bend;
    const desired=body?add(baseAnkle,mul(side<0?body.leftFoot:body.rightFoot,0.18)):baseAnkle;
    const leg=placement?solveGroundedLimb(a,placement.feet[side<0?0:1],kneePole,0.44,0.42,0.13):body&&(ground?solveGroundedLimb(a,ground==='fixed'?[baseAnkle[0],0.13,baseAnkle[2]]:desired,kneePole,0.44,0.42,0.13):solveMotionLimb(a,desired,kneePole,0.44,0.42));
    const ankle=leg?.end??baseAnkle,knee=leg?.joint??(jointRig?spatialJoint(a,ankle,legacyKnee,0.44,0.42):legacyKnee);
    limb(actor,a,knee,0.105,0.077,trousers);limb(actor,knee,ankle,0.077,0.061,trousers);ellipsoid(actor,add(ankle,[0,-0.055,-0.075]),[0.09,0.075,0.17],dark,0,4,8);
  }
  const torsoRings = [
    {center:add(hip,[0,-0.075,0]),rx:0.185,rz:0.115},
    {center:add(hip,[0,0.075,0]),rx:0.195,rz:0.143},
    {center:add(shoulder,[0,-0.125,0]),rx:0.245,rz:0.153},
    {center:add(shoulder,[0,-0.025,0]),rx:0.265,rz:0.142},
    {center:add(shoulder,[0,0.075,0]),rx:0.105,rz:0.115},
  ];
  const torsoPoint=(r:number,i:number):Vec=>add(torsoRings[r].center,[torsoRings[r].rx*Math.cos(i*Math.PI/6),0,torsoRings[r].rz*Math.sin(i*Math.PI/6)]);
  for(let r=0;r<torsoRings.length-1;r++)for(let i=0;i<12;i++)face(actor,[torsoPoint(r,i),torsoPoint(r+1,i),torsoPoint(r+1,i+1),torsoPoint(r,i+1)],jacket,mean([torsoRings[r].center,torsoRings[r+1].center]));
  limb(actor,add(shoulder,[0,0.045,0]),head,0.105,0.10,rgb(27,35,48));
  if (look) {
    const trim = look.trim;
    limb(actor,add(shoulder,[0,.02,0]),add(shoulder,[0,.088,0]),.156,.128,trim);
    limb(actor,add(shoulder,[0,-.045,-.155]),add(hip,[0,.055,-.15]),.009,.008,trim);
    for(const side of [-1,1]) {
      limb(actor,add(hip,[side*.075,.115,-.15]),add(hip,[side*.138,.195,-.121]),.013,.01,costume.hood);
    }
  } else box(actor,add(hip,[0,0.07,-0.174]),[0.17,0.10,0.025],rgb(53,61,72));
  const left=add(shoulder,[-0.22,-0.04,0]),right=add(shoulder,[0.22,-0.04,0]);
  const reach=pose.reach,lift=reaction.lift;
  const le=add(left,[-0.05-gesture*.035,-0.26+gesture*.04,0.06-gait*0.09]),lh=add(le,[-0.02-gesture*.04,-0.23+lift+gesture*.18,-0.02-gait*0.08-gesture*.13]);
  let rh=add(right,[0.04,-0.49+lift,-0.01+gait*0.1]);
  if(action==='phone')rh=add(right,[-0.10*reach,-0.48+0.43*reach,-0.32*reach]);
  if(action==='door'){
    rh=add(mul(rh,1-stage.contact),mul(doorRig.handle,stage.contact));
  }
  const re=add(mean([right,rh]),[0.11,-0.08,0.075]);
  for(const [index,[a,legacy,target]] of ([[left,le,lh],[right,re,rh]] as [Vec,Vec,Vec][]).entries()){
    const poleOffset=index===0?body?.leftElbow:body?.rightElbow;
    const ordinary=body?add(target,mul(index===0?body.leftHand:body.rightHand,0.35)):target;
    const contact=ensembleHandTarget(ensemble,placement,index,p,a,ordinary,duration);
    // compileEnsemble supplies a default choreography even when no stage
    // direction was authored. Resolve intent against the original scene.
    const beat=placement && ensemble?.mode==='dialog' && !ensemble.blocking && !authoredBody && !contact &&
      !/(?:Körperspur(?: HD)?|Sprechgestik|Choreografie):/iu.test(context)
      ? dialogueReach(a,index,placement.x,placement.id,ensembleVoice) : undefined;
    const grip=beat && lamp && (x<0 ? index===1 : index===0) ? lamp.grip(x<0 ? -1 : 1) : undefined;
    const wrist=beat && grip ? blendPosition(beat.wrist,grip.wrist,grip.weight) : beat?.wrist;
    const arm=(body||contact||beat)&&solveMotionLimb(a,contact??wrist??ordinary,
      beat?.pole??(poleOffset?add(legacy,mul(poleOffset,0.35)):legacy),0.30,0.28);
    const c=arm?.end??target,b=arm?.joint??(jointRig?spatialJoint(a,c,legacy,0.30,0.28):legacy);
    limb(actor,a,b,0.09,0.072,jacket);limb(actor,b,c,0.072,0.052,costume.sleeve);
    if (beat && arm && look) {
      const hand=articulateHand(c,b,index,beat.lift);
      const {palm,digits}=grip ? graspLantern(hand,c,grip) : hand;
      limb(actor,add(c,mul(sub(b,c),.075)),c,.055,.053,look.trim);
      limb(actor,c,palm,.036,.044,skin);
      for (const [i,[base,joint,tip]] of digits.entries()) {
        limb(actor,base,joint,i===4?.018:.013,i===4?.014:.011,skin);
        limb(actor,joint,tip,i===4?.014:.011,i===4?.010:.0085,skin);
      }
    } else ellipsoid(actor,c,[0.064,0.07,0.052],skin,0,4,8);
  }
  const pitch=(acting?.pitch??0)+lookAtProp*.245;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const local=([a,b,c]:Vec):Vec=>{
    const z=cp*c-sp*b;
    return add(head,[cy*a+sy*z,cp*b+sp*c,-sy*a+cy*z]);
  };
  if (wearHood || !look) {
    // Hood is an open mesh, not a second solid sphere intersecting the face.
    const hoodVertex=(ring:number,i:number):Vec=>{const angle=2.03*ring/8,theta=i*Math.PI/10;return local([0.197*Math.sin(angle)*Math.cos(theta),0.237*Math.sin(angle)*Math.sin(theta),0.181*Math.cos(angle)]);};
    for(let ring=0;ring<8;ring++)for(let i=0;i<20;i++)face(actor,ring===0?[hoodVertex(0,i),hoodVertex(1,i),hoodVertex(1,i+1)]:[hoodVertex(ring,i),hoodVertex(ring+1,i),hoodVertex(ring+1,i+1),hoodVertex(ring,i+1)],costume.hood,head);
    for(let i=0;i<20;i++){
      const inner=(j:number)=>local([0.138*Math.cos(j*Math.PI/10),0.18*Math.sin(j*Math.PI/10),-0.09]);
      face(actor,[hoodVertex(8,i),hoodVertex(8,i+1),inner(i+1),inner(i)],rgb(35,44,55),head);
    }
  } else {
    // All parts rotate about the same skull. Leave the eye and mouth planes
    // exposed for the actor-specific gaze, blink and fitted dialogue tracks.
    const {hair,cut} = look;
    ellipsoid(actor,local([0,.007,-.036]),[.149,.173,.158],hair,yaw,6,12);
    ellipsoid(actor,local([0,.132,-.104]),[.142,.067+cut*.006,.124],hair,yaw,5,12);
    const side = cut%2 ? 1 : -1;
    if (cut!==0) ellipsoid(actor,local([side*.071,.112,-.183]),[.065,.038,.045],hair,yaw,4,8);
    if (cut===0) {
      ellipsoid(actor,local([-.035,.157,-.13]),[.111,.044,.081],hair,yaw,5,10);
      ellipsoid(actor,local([.084,.121,-.153]),[.044,.052,.044],hair,yaw,4,8);
    }
    if (cut===1) ellipsoid(actor,local([0,.166,.074]),[.093,.091,.092],hair,yaw,5,10);
    if (cut===2) {
      ellipsoid(actor,local([0,-.098,.047]),[.13,.124,.088],hair,yaw,5,10);
      for (const sign of [-1,1]) ellipsoid(actor,local([sign*.132,-.016,-.06]),[.035,.145,.086],hair,yaw,5,9);
    }
    if (cut===3) for (const x of [-.075,0,.075]) {
      ellipsoid(actor,local([x,.164-Math.abs(x)*.25,-.145]),[.061,.066,.071],hair,yaw,4,7);
    }
    for (const sign of [-1,1]) {
      ellipsoid(actor,local([sign*.125,-.019,-.088]),[.02,.04,.027],skin,yaw,4,7);
    }
  }
  const automatic=automaticDialogueMouth(actorKey,action,actorContext,ensembleVoice);
  const phoneme=(actorKey?actorPhonemeAt(actorContext,p,actorMouth):undefined)??automatic;
  if (look && actorKey && action==='speak') {
    const skull=local([0,-.013,-.106]);
    const eye=acting ?? {...dialogueExpression(0,0,actorKey),squint:1};
    const iris:RGB[]=[[74,124,123],[130,86,52],[76,110,142],[90,115,74]];
    const chin=[.96,1.10,1.035,.92][look.cut];
    const profile=([x,y,z]:Vec)=>local([x*(1+(chin-1)*clamp(-y/.12)),y,z]);
    sculptFace((vertices,colour,relief)=>face(actor,vertices.map(profile),colour,skull,relief),{
      expression:lookAtProp?{...eye,lookY:eye.lookY-lookAtProp*.004}:eye, skin, hair:look.hair, iris:iris[look.cut],
      eyes:eyeOpen*eye.squint, brow:faceTrack?.brow??0,
      gaze:authoredFace ? (faceTrack?.gaze??0)*.009 : (placement?.gaze??0)*.008+(faceTrack?.gaze??0)*.004,
      width:phoneme?.width??1,opening:actorMouth>0 ? (phoneme?.opening??actorMouth) : 0,
    });
  } else {
  ellipsoid(actor,local([0,-0.013,-0.115]),[0.128,0.169,0.105],skin,yaw,10,16);
  for(const side of [-1,1]){
    ellipsoid(actor,local([side*0.053,0.035,-0.207]),[0.027,closed?0.003:(0.012+reaction.alert*0.005)*eyeOpen,0.013],closed?rgb(47,32,28):rgb(202,189,175),yaw,4,8);
    if(!closed)ellipsoid(actor,local([side*0.053+(placement?placement.gaze*.009+(faceTrack?.gaze??0)*.003:faceTrack?faceTrack.gaze*0.009:reaction.gaze*0.15),0.035,-0.218]),[0.010,0.010*eyeOpen,0.006],rgb(36,36,37),yaw,4,8);
    ellipsoid(actor,local([side*0.055,0.065+reaction.alert*0.012+(faceTrack?.brow??0)*0.009,-0.203]),[0.030,0.006,0.010],rgb(63,40,33),yaw,3,8);
  }
  ellipsoid(actor,local([0,-0.018,-0.220]),[0.026,0.033,0.027],rgb(174,118,92),yaw,4,8);
  ellipsoid(actor,local([0,-0.078,-0.205]),[0.038*(phoneme?.width??1),0.008+clamp(automatic?automatic.opening:Math.max(phoneme?.opening??(actorMouth||0),reaction.alert*0.6))*0.021,0.012],rgb(66,36,39),yaw,4,8);
  }
  if(action==='phone'){const pc=add(rh,[0,0.08,-0.035]);box(actor,pc,[0.105,0.195,0.026],dark);box(actor,add(pc,[0,0,-0.017]),[0.086,0.161,0.006],phone);box(actor,add(pc,[0,0.043,-0.022]),[0.063,0.013,0.003],rgb(214,235,247));}
  }
  ctx.save();
  try{
    if (station) paintSignalRoom(ctx,width,height,station,timeOfDay,t,point=>projectNarrativePoint(camera,point),response);
    else if (exterior) paintLandscape(ctx,width,height,exterior,timeOfDay,t,point=>projectNarrativePoint(camera,point),coastalLens);
    else { ctx.fillStyle='#192537';ctx.fillRect(0,0,width,height); }
    paint(ctx,camera,room,true,lighting,lamp);
    for(const point of placements.length?placements:[{x,z}]){const shadow=projectNarrativePoint(camera,[point.x,0.015,point.z]);if(shadow){ctx.fillStyle='rgba(0,0,0,.32)';ctx.beginPath();ctx.ellipse(shadow.x,shadow.y,width*0.105,width*0.031,0,0,Math.PI*2);ctx.fill();}}
    paint(ctx,camera,[...props,...actor],false,lighting,lamp);
    if(lamp) {
      const bulb=projectNarrativePoint(camera,lamp.center);
      if (bulb && bulb.depth>.2) {
        const r=.335*camera.focal/bulb.depth;
        const glow=ctx.createRadialGradient(bulb.x,bulb.y,0,bulb.x,bulb.y,r);
        glow.addColorStop(0,'rgba(255,248,200,'+(.96*lamp.intensity)+')');
        glow.addColorStop(.24,'rgba(255,207,92,.53)');
        glow.addColorStop(1,'rgba(255,156,56,0)');
        ctx.fillStyle=glow;
        ctx.fillRect(bulb.x-r,bulb.y-r,2*r,2*r);
      }
    }
    const vignette=ctx.createRadialGradient(width*.48,height*.44,width*.2,width*.48,height*.44,height*.65);vignette.addColorStop(0,'rgba(0,0,0,0)');vignette.addColorStop(1,'rgba(0,0,0,.38)');ctx.fillStyle=vignette;ctx.fillRect(0,0,width,height);
    const message=/Nachricht:\s*([^.!?\n]{1,100}[.!?]?)/iu.exec(sceneText)?.[1]?.trim();
    if(action==='phone'&&stageReach>.95&&message){const u=Math.min(width,height),left=width*.10,top=height*.10,w=width*.80,pad=u*.035;
      ctx.font=`700 ${u*.047}px sans-serif`;ctx.textAlign='left';ctx.textBaseline='top';const rows:string[]=[];let row='';for(const word of message.split(/\s+/u)){const next=row?row+' '+word:word;if(row&&ctx.measureText(next).width>w-2*pad){rows.push(row);row=word;}else row=next;}if(row)rows.push(row);
      const h=pad*2+u*.048+rows.length*u*.060;ctx.fillStyle='#0b1321';ctx.fillRect(left,top,w,h);ctx.strokeStyle='#7690a7';ctx.lineWidth=u*.002;ctx.strokeRect(left,top,w,h);ctx.fillStyle='#9fb7cd';ctx.font=`600 ${u*.030}px sans-serif`;ctx.fillText('NEUE NACHRICHT',left+pad,top+pad);ctx.fillStyle='#f0f3f7';ctx.font=`700 ${u*.047}px sans-serif`;rows.forEach((v,i)=>ctx.fillText(v,left+pad,top+pad+u*.048+i*u*.060,w-2*pad));}
    return true;
  }finally{ctx.restore();}
}
