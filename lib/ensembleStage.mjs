import { squaredDistance, angle } from '../src/zero/vendor/gl-matrix/vec3.mjs';
import { quadInOut } from '../src/zero/vendor/d3-ease/quad.mjs';

const unit=v=>Math.max(0,Math.min(1,Number.isFinite(v)?v:0));
const safeIds=ids=>Array.isArray(ids)&&ids.length===2&&new Set(ids).size===2&&ids.every(id=>typeof id==='string'&&/^[\w-]{1,100}$/u.test(id)&&id!=='narrator');
const cache=new Map();
// Opt-in only. Role slots refer to the exact persisted scene cast order, never
// a name guessed from a prompt. Global single-actor tracks are not duplicated.
export function compileEnsemble(context,ids,action){
  if(typeof context!=='string'||context.length>8192||!safeIds(ids)||!['speak','reaction','walk',null].includes(action))return undefined;
  if(!/(?:^|[.!?]\s+)Renderstil: Raum 3D\.(?:\s|$)/u.test(context))return undefined;
  const key=JSON.stringify([context,ids]);
  if(cache.has(key))return cache.get(key);
  const modes=[...context.matchAll(/(?:^|[.!?\n]\s*)Ensemble:\s*(dialog|begegnung)(?=\s*[.!?\n]|\s*$)/giu)];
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
  const result={mode:modes[0][1].toLowerCase(),roles};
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
export function ensembleAt(plan,progress){
  if(!plan)return [];
  const p=unit(progress),approach=plan.mode==='begegnung';
  const actors=plan.roles.map((role,i)=>{
    const side=i===0?-1:1,feet=[footAt(side,-1,p,approach),footAt(side,1,p,approach)];
    const x=(feet[0][0]+feet[1][0])/2,z=.15;
    return {...role,x,z,feet,yaw:0,gaze:0};
  });
  for(let i=0;i<actors.length;i++){
    const a=actors[i],b=actors[1-i],delta=[b.x-a.x,0,b.z-a.z];
    if(squaredDistance([a.x,0,a.z],[b.x,0,b.z])>=.64){
      const turn=Math.min(.8,angle([0,0,-1],delta));
      a.yaw=-Math.sign(delta[0])*turn*quadInOut(unit(p*4));
      a.gaze=Math.sign(delta[0])*.65;
    }
  }
  return actors;
}
/** Wide common camera, bounded for 9:16. No actor-specific zoom/crop. */
export function ensembleCamera(actors){
  const x=(actors[0].x+actors[1].x)/2,z=(actors[0].z+actors[1].z)/2;
  const separation=Math.sqrt(squaredDistance([actors[0].x,0,actors[0].z],[actors[1].x,0,actors[1].z]));
  return {eye:[x,1.52,z-3.8-separation*.75],target:[x,1.04,z]};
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
/** Stable identity accent derived from stored ID, not actor index. */
export function ensembleAccent(id){
  let h=2166136261;
  for(const ch of id)h=Math.imul(h^ch.charCodeAt(0),16777619);
  // Same palette and UTF-16 hash as narrativeCostumeAccent (single actor).
  return ['#26354a','#35303e','#233b39','#343947'][(h>>>0)%4];
}
