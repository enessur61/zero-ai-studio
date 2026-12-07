import { encodeDenseBodyCue } from './denseMotionTrack.mjs';
import { setAxisAngle, multiply, slerp } from '../src/zero/vendor/gl-matrix/quat.mjs';
import { transformQuat, lerp, distance } from '../src/zero/vendor/gl-matrix/vec3.mjs';

export const MAX_BVH_BYTES=512*1024;
const MAX_FRAMES=6000, MAX_JOINTS=96, MAX_CHANNELS=300;
const axes={X:[1,0,0],Y:[0,1,0],Z:[0,0,1]};
const identity=()=>[0,0,0,1];
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const fail=()=>{throw new Error('BVH: ungültiges oder nicht unterstütztes Bewegungsformat.');};
const bounded=(v,max)=>Number.isFinite(v)&&Math.abs(v)<=max;
const numberPattern=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const unit=v=>Math.max(0,Math.min(1,Number.isFinite(v)?v:0));
const signed=v=>Math.max(-100,Math.min(100,Math.round(v*100)));

/** Independently implemented bounded BVH subset: one hierarchy, 3 rotation
 * channels per joint, optional XYZ translation at root; Y up. */
export function parseBvh(text){
  if(typeof text!=='string'||!text.length||text.length>MAX_BVH_BYTES)fail();
  const tokens=text.match(/[{}]|[^\s{}]+/gu)??[];
  let at=0,channels=0;
  const joints=[],names=new Set();
  const take=()=>{if(at>=tokens.length)fail();return tokens[at++];};
  const expect=value=>{if(take()!==value)fail();};
  const num=max=>{const token=take();if(!numberPattern.test(token))fail();const n=Number(token);if(!bounded(n,max))fail();return n;};
  const offset=()=>{expect('OFFSET');return [num(1e6),num(1e6),num(1e6)];};
  function joint(parent,depth){
    if(depth>32||joints.length>=MAX_JOINTS)fail();
    const name=take();
    if(!/^[A-Za-z0-9_.:-]{1,80}$/u.test(name)||names.has(name))fail();
    names.add(name);expect('{');
    const rest=offset();expect('CHANNELS');
    const count=num(6);
    if(!Number.isInteger(count)||!(count===3||(parent===-1&&count===6)))fail();
    const order=Array.from({length:count},take);
    const rotations=order.filter(x=>/^[XYZ]rotation$/u.test(x)),positions=order.filter(x=>/^[XYZ]position$/u.test(x));
    if(new Set(rotations).size!==3||new Set(positions).size!==count-3||rotations.length+positions.length!==count)fail();
    if(count===6&&!order.slice(0,3).every(x=>/position$/u.test(x)))fail();
    const index=joints.length;
    joints.push({name,parent,rest,order,channel:channels});
    channels+=count;if(channels>MAX_CHANNELS)fail();
    let endSite=false;
    while(tokens[at]!=='}'){
      const kind=take();
      if(kind==='JOINT'&&!endSite)joint(index,depth+1);
      else if(kind==='End'&&!endSite){expect('Site');expect('{');offset();expect('}');endSite=true;}
      else fail();
    }
    expect('}');
  }
  expect('HIERARCHY');expect('ROOT');joint(-1,0);expect('MOTION');expect('Frames:');
  const frames=num(MAX_FRAMES);expect('Frame');expect('Time:');const frameTime=num(1);
  if(!Number.isInteger(frames)||frames<2||frameTime<.001||frames*frameTime>120||
     tokens.length-at!==frames*channels)fail();
  const values=new Float64Array(frames*channels);
  for(let i=0;i<values.length;i++)values[i]=num(1e6);
  return {joints,frames,frameTime,channels,values};
}
function localPose(clip,joint,frame){
  let rotation=identity();const position=joint.rest.slice();
  for(let i=0;i<joint.order.length;i++){
    const name=joint.order[i],value=clip.values[frame*clip.channels+joint.channel+i],axis=axes[name[0]];
    if(name.endsWith('rotation'))rotation=multiply(rotation,rotation,setAxisAngle(identity(),axis,value*Math.PI/180));
    else position['XYZ'.indexOf(name[0])]+=value;
  }
  return {rotation,position};
}
/** Quaternion interpolation before hierarchy evaluation; shortest arc and
 * actual parent-to-child rotation order, not Euler angle lerp. */
export function sampleBvh(clip,progress){
  const frame=unit(progress)*(clip.frames-1),lo=Math.floor(frame),hi=Math.min(clip.frames-1,lo+1),t=frame-lo;
  const world=[];
  for(const joint of clip.joints){
    const a=localPose(clip,joint,lo),b=localPose(clip,joint,hi);
    const localRotation=slerp(identity(),a.rotation,b.rotation,t);
    const norm=Math.hypot(...localRotation);if(!Number.isFinite(norm)||norm<1e-8)fail();
    for(let i=0;i<4;i++)localRotation[i]/=norm;
    const localPosition=lerp([0,0,0],a.position,b.position,t);
    const parent=world[joint.parent];
    world.push(parent?{rotation:multiply(identity(),parent.rotation,localRotation),
      position:add(parent.position,transformQuat([0,0,0],localPosition,parent.rotation))}:
      {rotation:localRotation,position:localPosition});
  }
  return world;
}
const normalizedName=name=>name.split(':').at(-1).toLowerCase().replace(/[^a-z0-9]/gu,'');
const aliases={leftHand:['lefthand','lhand','leftwrist','lwrist'],rightHand:['righthand','rhand','rightwrist','rwrist'],
  leftFoot:['leftfoot','lfoot','leftankle','lankle'],rightFoot:['rightfoot','rfoot','rightankle','rankle']};
function rigIndices(clip){
  const out={};
  for(const [key,allowed] of Object.entries(aliases)){
    const found=clip.joints.map((j,i)=>allowed.includes(normalizedName(j.name))?i:-1).filter(i=>i>0);
    if(found.length!==1)throw new Error('BVH: eindeutige linke/rechte Hand- und Fußgelenke erforderlich.');
    out[key]=found[0];
  }
  return out;
}
/** Reduce to existing ZERO normalized body offsets (lossy, 12 samples).
 * Relative to initial pose and root, ignores root translation; no skinning. */
export function bvhToBodyCue(text){
  const clip=parseBvh(text),rig=rigIndices(clip),initial=sampleBvh(clip,0);
  const root=initial[0].position;
  const scale=(distance(root,initial[rig.leftFoot].position)+distance(root,initial[rig.rightFoot].position))/2;
  if(!Number.isFinite(scale)||scale<1e-6)fail();
  const relative=(frame,i)=>sub(frame[i].position,frame[0].position);
  const base=Object.fromEntries(Object.entries(rig).map(([key,i])=>[key,relative(initial,i)]));
  const n=Math.min(12,clip.frames),keys=[];
  for(let k=0;k<n;k++){
    const p=k/(n-1),pose=sampleBvh(clip,p);
    // Root orientation contributes a modest lean; crouch from vertical hip displacement.
    const up=transformQuat([0,0,0],[0,1,0],pose[0].rotation);
    const initialUp=transformQuat([0,0,0],[0,1,0],initial[0].rotation);
    const crouch=Math.max(0,-(pose[0].position[1]-root[1])/scale);
    const values=[Math.round(p*100),signed(up[0]-initialUp[0]),Math.max(0,signed(crouch))];
    for(const key of ['leftHand','rightHand','leftFoot','rightFoot']){
      const delta=sub(relative(pose,rig[key]),base[key]);
      values.push(...delta.map(x=>signed(x/scale)));
    }
    keys.push(values.join(':'));
  }
  return {cue:'Körperspur: '+keys.join(' | ')+'.',frames:clip.frames,durationSec:(clip.frames-1)*clip.frameTime,keyframes:n};
}
// Only accept unambiguous directly connected anatomical bend joints; otherwise
// retain legacy pole directions. Do not invent a skeleton mapping.
const poleAliases={leftElbow:['leftforearm','leftlowerarm','leftelbow','lforearm','lelbow'],
  rightElbow:['rightforearm','rightlowerarm','rightelbow','rforearm','relbow'],
  leftKnee:['leftleg','leftlowerleg','leftshin','leftknee','lknee','lshin'],
  rightKnee:['rightleg','rightlowerleg','rightshin','rightknee','rknee','rshin']};
export function bvhToDenseBodyCue(text,maxCueChars=6800){
  const clip=parseBvh(text),rig=rigIndices(clip),initial=sampleBvh(clip,0),root=initial[0].position;
  const scale=(distance(root,initial[rig.leftFoot].position)+distance(root,initial[rig.rightFoot].position))/2;
  if(!Number.isFinite(scale)||scale<1e-6)fail();
  const endpoints=['leftHand','rightHand','leftFoot','rightFoot'],poles=Object.keys(poleAliases);
  const poleIndices=poles.map((key,i)=>{
    const parent=clip.joints[rig[endpoints[i]]].parent;
    return parent>0&&poleAliases[key].includes(normalizedName(clip.joints[parent].name))?parent:-1;
  });
  const extended=poleIndices.every(i=>i>0)&&new Set(poleIndices).size===4;
  const stride=extended?26:14,indices=endpoints.map(key=>rig[key]).concat(extended?poleIndices:[]);
  const budget=Math.min(6800,Number.isFinite(maxCueChars)?Math.floor(maxCueChars):0);
  const n=Math.min(clip.frames,extended?128:240,Math.floor((budget-20)/(stride*2)));
  if(n<2)throw new Error('BVH: zu wenig Platz in der bestehenden Szenenregie.');
  const relative=(frame,i)=>sub(frame[i].position,frame[0].position);
  const rest=indices.map(i=>relative(initial,i)),initialUp=transformQuat([0,0,0],[0,1,0],initial[0].rotation),rows=[];
  for(let k=0;k<n;k++){
    const pose=sampleBvh(clip,k/(n-1)),up=transformQuat([0,0,0],[0,1,0],pose[0].rotation);
    const values=[signed(up[0]-initialUp[0]),Math.max(0,signed(-(pose[0].position[1]-root[1])/scale))];
    for(let i=0;i<indices.length;i++)values.push(...sub(relative(pose,indices[i]),rest[i]).map(x=>signed(x/scale)));
    rows.push(values);
  }
  return {cue:encodeDenseBodyCue(rows,stride),frames:clip.frames,durationSec:(clip.frames-1)*clip.frameTime,keyframes:n,channels:stride};
}
/** No imported motion is attached to a clip or to a different character.
 * Existing explicit body/choreography data must be removed separately. */
export function canAttachBvh(scene,project){
  return Boolean(scene&&project?.directorMode==='storyboard'&&
    Array.isArray(scene.characterIds)&&scene.characterIds.length===1&&typeof scene.characterIds[0]==='string'&&scene.characterIds[0].trim()&&
    !scene.videoUrl&&!scene.imageUrl&&Array.isArray(project.assets)&&!project.assets.some(a=>a.type==='video')&&
    typeof scene.videoPrompt==='string'&&!/Körperspur(?: HD)?:|Choreografie:|Bewegungszeit:|ZERO DATENFILM|ZERO_DATA_FILM/iu.test(scene.videoPrompt));
}
export function attachBvhCue(prompt,cue){
  if(typeof prompt!=='string'||typeof cue!=='string'||!(cue.startsWith('Körperspur: ')||cue.startsWith('Körperspur HD: '))||!cue.endsWith('.')||
     /Körperspur(?: HD)?:|Choreografie:|Bewegungszeit:/iu.test(prompt))throw new Error('BVH: vorhandene Bewegungsspur nicht überschrieben.');
  const prefix=prompt.trim();
  const next=prefix+(prefix&&!/[.!?]$/u.test(prefix)?'.':'')+' '+cue;
  if(next.length>8192)throw new Error('BVH: Szenenregie zu lang.');
  return next.trim();
}
