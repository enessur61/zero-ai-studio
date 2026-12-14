import { squaredDistance, angle, lerp, rotateY, bezier } from '../src/zero/vendor/gl-matrix/vec3.mjs';
import { quadInOut } from '../src/zero/vendor/d3-ease/quad.mjs';
import { sinInOut } from '../src/zero/vendor/d3-ease/sin.mjs';

const unit=v=>Math.max(0,Math.min(1,Number.isFinite(v)?v:0));
const safeIds=ids=>Array.isArray(ids)&&ids.length===2&&new Set(ids).size===2&&Array.from(ids).every(id=>typeof id==='string'&&/^[\w-]{1,100}$/u.test(id)&&id!=='narrator');
const cache=new Map();
/** Recognize only concrete, mutually authored spatial interactions. Null
 * means a requested but unsupported/ambiguous interaction: do not fall
 * through to a different automatic tool. No inferred contact or actor IDs. */
export function selectEnsembleSpatialInteraction(authored,mutualApproach){
  const back=/(?:\b(?:step|steps|stepping)\s+back\s+from\s+each\s+other\b|\btreten\s+voneinander\s+zurück\b|\bgehen\s+rückwärts\s+auseinander\b)/iu.test(authored);
  const touch=/(?:\b(?:touch|touches|touching)\s+(?:each other['’]s\s+)?hands\b|\bberühren\s+(?:einander|gegenseitig)\s+(?:an\s+den\s+händen|die\s+hände)\b|\bberühren\s+sich\s+an\s+den\s+händen\b)/iu.test(authored);
  if(!back&&!touch)return undefined;
  if(/\b(?:not|never|without|no|doesn['’]t|don['’]t|nicht|kein(?:e|en)?|ohne|handshake|hug|kiss|fight|push|grab|embrace|umarm\w*|küss\w*|kuess\w*|kämpf\w*|kaempf\w*|handschlag|schubs\w*|door|tür|tuer|klinke|phone|handy|smartphone|telefon)\b/iu.test(authored))return null;
  if(back)return mutualApproach||touch?null:'trennung';
  return mutualApproach?'handkontakt':null;
}
// Opt-in only. Role slots refer to the exact persisted scene cast order, never
// a name guessed from a prompt. Global single-actor tracks are not duplicated.
export function compileEnsemble(context,ids,action){
  if(typeof context!=='string'||context.length>8192||!safeIds(ids)||!['speak','reaction','walk',null].includes(action))return undefined;
  if(!/(?:^|[.!?]\s+)Renderstil: Raum 3D\.(?:\s|$)/u.test(context))return undefined;
  const key=JSON.stringify([context,ids]);
  if(cache.has(key))return cache.get(key);
  const modes=[...context.matchAll(/(?:^|[.!?\n]\s*)Ensemble:\s*(dialog|begegnung|kontakt)(?=\s*[.!?\n]|\s*$)/giu)];
  if(modes.length!==1)return undefined;
  const roles=ids.map((id,i)=>{
    const prefix='Rolle '+(i+1)+' ';
    // Fixed grammar, independent tracks. No arbitrary instructions or actor IDs from text.
    const cues=[...context.matchAll(/(?:^|[.!?\n]\s*)(Rolle [12] )(Körperspur(?: HD)?|Mimikspur|Phonemspur|Choreografie|Mimik):\s*([^\n.!?]{1,6750})(?=[.!?\n]|$)/giu)]
      .filter(m=>m[1].toLowerCase()===prefix.toLowerCase());
    const names=new Set(cues.map(m=>m[2].toLowerCase()));
    const hasBody=[...names].some(n=>n.startsWith('körperspur'));
    const hasFace=names.has('mimikspur')||names.has('mimik');
    const roleContext=['spricht.',...cues.map(m=>m[2]+': '+m[3].trim()+'.'),
      ...(!hasBody&&!names.has('choreografie')?['Choreografie: dialog.']:[]),
      ...(!hasFace?['Mimik: dialog.']:[])].join(' ');
    return {id,context:roleContext};
  });
  const mode=modes[0][1].toLowerCase();
  // Shared hand contact only for the standard rig; authored body cues win.
  if(mode==='kontakt'&&/(?:Körperspur(?: HD)?|Choreografie):/iu.test(context))return undefined;
  // The new route is opt-in. Preserve all old prompts and never reinterpret
  // authored body tracks, prop contact or an ambiguous route as automatic motion.
  const routeCount=(context.match(/Raumweg:/giu)??[]).length;
  const diagonal=mode==='begegnung'&&routeCount===1&&
    /(?:^|[.!?\n]\s*)Raumweg: diagonal\.(?:\s|$)/u.test(context)&&
    !/(?:Körperspur(?: HD)?|Choreografie|Bodenkontakt|Gangart):/iu.test(context);
  const special=[...context.matchAll(/(?:^|[.!?\n]\s*)Raumweg: (trennung|handkontakt|gemeinsam)\.(?=\s|$)/gu)];
  const blocking=special[0]?.[1];
  if(special.length&&(special.length!==1||routeCount!==1||
    (blocking==='trennung'?mode!=='begegnung':blocking==='gemeinsam'?mode!=='dialog':mode!=='kontakt')||
    /(?:Körperspur(?: HD)?|Choreografie|Bodenkontakt|Gangart):/iu.test(context)))return undefined;
  const result={mode,roles,...(blocking?{blocking}:diagonal?{blocking:'diagonal'}:{})};
  if(cache.size>=8)cache.delete(cache.keys().next().value);
  cache.set(key,result);return result;
}
// Fixed standing positions or two deterministic short steps. Each foot stays
// at its exact previous world anchor outside its own swing interval.
function footAt(side,sign,p,approach){
  const from=side*(approach?.95:.65)+sign*.13,to=side*.65+sign*.13;
  const start=sign===-1?.12:.42,end=sign===-1?.42:.72;
  const t=approach?unit((p-start)/(end-start)):1;
  return [from+(to-from)*quadInOut(t),.13+.055*Math.sin(Math.PI*t),.15];
}
// Two staggered spatial steps, each using an immutable world-space foot
// anchor while the other foot swings. This is authored geometry, not mocap.
// The existing fixed-length leg solver receives these targets directly.
function diagonalFoot(side,sign,p,index){
  const origin=[side*.94,.13,side*.16],destination=[side*.65,.13,side*.04];
  const from=rotateY([0,0,0],[origin[0]+sign*.13,.13,origin[2]],origin,side*.20);
  const to=rotateY([0,0,0],[destination[0]+sign*.13,.13,destination[2]],destination,side*.48);
  const delay=index*.08,start=(sign===-side?.10:.44)+delay,end=start+.28;
  if(p<=start)return from;
  if(p>=end)return to;
  const t=quadInOut(unit((p-start)/(end-start)));
  const a=lerp([0,0,0],from,to,1/3),b=lerp([0,0,0],from,to,2/3);
  a[1]+=.07333333333333333;b[1]+=.07333333333333333;
  return bezier([0,0,0],from,a,b,to,t);
}
/** Explicit contact uses two planted, staggered steps, then stationary
 * feet throughout reach, touch, and release. No timeline or audio retiming. */
function contactFoot(side,sign,p,index){
  const from=[side*.95+sign*.13,.13,.15],to=[side*.65+sign*.13,.13,.15];
  const start=(sign===-side?.04:.25)+index*.035,end=start+.18;
  if(p<=start)return from;
  if(p>=end)return to;
  const a=lerp([],from,to,1/3),b=lerp([],from,to,2/3);
  a[1]+=.07333333333333333;b[1]+=.07333333333333333;
  return bezier([],from,a,b,to,quadInOut(unit((p-start)/(end-start))));
}
// A short forward walk with alternating support feet. Both trajectories
// end together before the dialogue holds. Evaluate from the absolute scene
// clock so an arbitrary seek or resume reproduces the exact same footfall.
function forwardFoot(side, sign, seconds, index) {
  const phase = Math.max(0, Math.min(6, (seconds - index * .12) / .47));
  const step = Math.floor(phase);
  const fraction = phase - step;
  const swinging = step < 6 && (step % 2 === index ? -1 : 1) === sign;
  const anchor = swinging ? Math.max(0, step - 1) : Math.min(5, step);
  const destination = swinging ? Math.min(5, step + 1) : Math.min(5, step);
  const travelled = anchor + (destination - anchor) * sinInOut(fraction);
  const lift = swinging ? .07 * Math.sin(Math.PI * fraction) ** 2 : 0;
  return [side*.65 + sign*.13, .13+lift, 1.05 - travelled*.36];
}
function sequencePhase(progress,durationSec,limit){
  const p=unit(progress);
  return Number.isFinite(durationSec)&&durationSec>0&&durationSec<=1200
    ?unit(p*durationSec/Math.min(durationSec,limit)):p;
}
export function ensembleAt(plan,progress,durationSec){
  if(!plan)return [];
  const p=unit(progress),approach=plan.mode!=='dialog';
  // New spatial blocking uses at most 4.5 seconds of the scene clock. Longer
  // scenes hold their final stance instead of stretching two steps to minutes.
  const separation=plan.blocking==='trennung',contact=plan.blocking==='handkontakt';
  const diagonal=plan.blocking==='diagonal'||separation;
  const forward = plan.blocking==='gemeinsam';
  const elapsed = p * (Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec,1200) : 4);
  const motion=contact?sequencePhase(p,durationSec,6):diagonal?sequencePhase(p,durationSec,4.5):p;
  const path=separation?1-motion:motion;
  const actors=plan.roles.map((role,i)=>{
    const side=i===0?-1:1,feet=forward
      ? [forwardFoot(side,-1,elapsed,i),forwardFoot(side,1,elapsed,i)]
      : contact
      ? [contactFoot(side,-1,motion,i),contactFoot(side,1,motion,i)]
      : diagonal ? [diagonalFoot(side,-1,path,i),diagonalFoot(side,1,path,i)]
      : [footAt(side,-1,p,approach),footAt(side,1,p,approach)];
    const x=(feet[0][0]+feet[1][0])/2,z=diagonal||forward?(feet[0][2]+feet[1][2])/2:.15;
    // Feed the existing arm/torso rig with signed swing, not an audio estimate.
    const stride=forward ? (feet[0][2]-feet[1][2])/.36
      : Math.max(-1,Math.min(1,(feet[1][1]-feet[0][1])/.055));
    return {...role,x,z,feet,yaw:0,gaze:0,...(diagonal||contact||forward?{stride}:{})};
  });
  for(let i=0;i<actors.length;i++){
    const a=actors[i],b=actors[1-i],delta=[b.x-a.x,0,b.z-a.z];
    if(squaredDistance([a.x,0,a.z],[b.x,0,b.z])>=.64){
      const turn=Math.min(.8,angle([0,0,-1],delta));
      const facing = forward ? .24 + .76*quadInOut(unit((elapsed-2.44)/.58)) : quadInOut(separation?1:unit(motion*4));
      a.yaw=-Math.sign(delta[0])*turn*facing;
      a.gaze=Math.sign(delta[0])*.65;
    }
  }
  return actors;
}
/** Wide common camera, bounded for 9:16. No actor-specific zoom/crop. */
export function ensembleCamera(actors,voice){
  const x=(actors[0].x+actors[1].x)/2,z=(actors[0].z+actors[1].z)/2;
  const separation=Math.sqrt(squaredDistance([actors[0].x,0,actors[0].z],[actors[1].x,0,actors[1].z]));
  const speaker=actors.find(a=>a.id===voice?.speakerId);
  const shift=speaker?(speaker.x-x)*.16*unit(voice.focus??0):0;
  return {eye:[x+shift,1.52,z-3.8-separation*.75],target:[x+shift,1.04,z]};
}
/** A mixed recording has no reliable per-turn clock. Only a verified cast
 * recording with one explicitly identified speaker can drive that actor. */
export function ensembleSingleSpeaker(scene,signature,spoken,castModel){
  if(!safeIds(scene?.characterIds)||!Array.isArray(scene.speechTurns)||!scene.speechTurns.length||
    scene.speechTurns.length>12||!scene.audioDataUrl||!scene.voiceover||
    scene.voiceover.modelId!==castModel||scene.voiceover.castSignature!==signature||
    scene.voiceover.sourceText!==spoken)return undefined;
  const id=scene.speechTurns[0]?.speakerId;
  return scene.characterIds.includes(id)&&scene.speechTurns.every(t=>t?.speakerId===id&&typeof t.text==='string'&&t.text.trim())?id:undefined;
}
// The first two bits of a UUID hash routinely collided across cast members.
// Use the full persisted ID, independent of shot order, dialogue and time.
export function stageCharacterLook(id) {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ hash >>> 16, 0x7feb352d);
  hash = Math.imul(hash ^ hash >>> 15, 0x846ca68b);
  hash = (hash ^ hash >>> 16) >>> 0;
  // Textile swatches with a small deterministic variation in luminance.
  const swatches = [
    [203,76,51], [47,152,163], [212,144,46], [86,115,184], [92,144,86],
    [172,68,106], [60,123,155], [172,104,64], [120,87,157], [49,150,113],
  ];
  const color = swatches[hash % swatches.length];
  const shift = (hash >>> 12) % 29 - 14;
  const jacket = '#' + color.map(value => (value + shift).toString(16).padStart(2, '0')).join('');
  const trim = [[248,196,93],[215,230,216],[244,118,71],[108,214,199]][hash >>> 30];
  const hair = [[56,39,39],[125,68,43],[45,39,43],[88,58,43],[182,132,74]][(hash >>> 8) % 5];
  return { jacket, trim, hair, cut: (hash >>> 16) % 4, stature: ((hash >>> 22) % 15 - 7) * .01 };
}
export function ensembleAccent(id) {
  return stageCharacterLook(id).jacket;
}

/** Bounded listening nod, only while another known on-screen role is audible. */
export function ensembleListener(actor,voice,progress){
  if(!actor||!voice||voice.speakerId===actor.id)return 0;
  const p=unit(Number.isFinite(voice.turnProgress)?voice.turnProgress:progress);
  let amplitude=.055,cycles=Number.isFinite(voice.turnProgress)?1:3;
  switch(voice.direction){
    case 'actor-quiet':
    case 'actor-sad':
    case 'narrator-soft':
    case 'narrator-sad':
    case 'actor-release':
    case 'narrator-release': amplitude=.035;cycles=.75;break;
    case 'actor-urgent':
    case 'narrator-urgent': amplitude=.068;cycles=1.35;break;
    case 'actor-joyful':
    case 'narrator-joyful': amplitude=.05;cycles=1.15;break;
    case 'actor-escalating':
    case 'narrator-escalating': amplitude=.04+.025*p;cycles=.8+.5*p;break;
    case 'dark-escalating': amplitude=.04+.025*p;cycles=.8+.5*p;break;
    case 'dark-release': amplitude=.035;cycles=.75;break;
  }
  const gate=Number.isFinite(voice.focus)?sinInOut(unit(voice.focus)):1;
  return unit(voice.amplitude)*gate*Math.sin(p*Math.PI*2*cycles)*amplitude;
}
/** Two inner palm centers approach adjacent contact surfaces; blend into the
 * shared world target, not a screen overlay. The fixed-length IK still owns
 * the endpoints. Standard rig only, not a general collision solver. */
export function ensembleHandTarget(plan,placement,armIndex,progress,start,target,durationSec){
  if(plan?.mode!=='kontakt'||!placement||!Number.isFinite(progress)||
    ![start,target].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))return undefined;
  const side=placement.x<0?-1:1;
  if(armIndex!==(side<0?1:0))return undefined;
  const contact=[side*.064,1.14,.06];
  if(squaredDistance(start,contact)>(.58-.0001)**2)return undefined;
  let blend;
  if(plan.blocking==='handkontakt'){
    const phase=sequencePhase(progress,durationSec,6);
    // The full contact interval is shared by both actors. Release smoothly;
    // the same world targets and fixed-length solver remain authoritative.
    if(phase<=.52||phase>=.93)return undefined;
    blend=phase<.64?quadInOut(unit((phase-.52)/.12))
      :phase<=.80?1:1-quadInOut(unit((phase-.80)/.13));
  }else{
    if(progress<.72)return undefined;
    blend=quadInOut(unit((progress-.72)/.12));
  }
  return lerp([0,0,0],target,contact,blend);
}

/** Existing authored performance directions, not emotion recognition. Only
 * automatic geometry is modulated, never mouth amplitude or authored keys. */
export function ensembleExpression(voice,actorId){
  if(!voice||voice.speakerId!==actorId||!Number.isFinite(voice.turnProgress))return 1;
  const p=sinInOut(unit(voice.turnProgress)),gate=sinInOut(unit(voice.focus??0));
  let scale=1;
  switch(voice.direction){
    case 'actor-quiet':scale=.55;break;
    case 'actor-sad':scale=.65;break;
    case 'actor-urgent':scale=1.35;break;
    case 'actor-joyful':scale=1.2;break;
    case 'actor-escalating':scale=.55+.8*p;break;
    case 'actor-release':scale=1.35-.8*p;break;
  }
  return 1+(scale-1)*gate;
}
