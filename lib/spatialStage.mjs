import { polyInOut } from '../src/zero/vendor/d3-ease/poly.mjs';
import { distance, normalize, dot, cross } from '../src/zero/vendor/gl-matrix/vec3.mjs';
import lcg from '../src/zero/vendor/d3-random/lcg.mjs';

const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const add = (a,b) => [a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const mul = (a,n) => [a[0]*n,a[1]*n,a[2]*n];
const unit = a => normalize([0,0,0],a);
const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
function cue(text, pattern) {
  if (typeof text !== 'string' || text.length > 8192) return undefined;
  const choices = new Set([...text.matchAll(pattern)].map(m=>m[1].toLowerCase()));
  return choices.size === 1 ? [...choices][0] : undefined;
}

/** Explicit, bounded world-space staging; no arbitrary prompt execution. */
export function compileSpatialStage(text) {
  const framing = cue(text, /(?:^|[.!?\n]\s*)Kameraperspektive:\s*(nah|halbnah|total|seitlich)(?=\s*[.!?\n]|\s*$)/giu);
  const set = cue(text, /(?:^|[.!?\n]\s*)Raumausstattung:\s*(industrie|labor)(?=\s*[.!?\n]|\s*$)/giu);
  return { framing, set };
}

/** Reframe within the existing room, using the authored actor position.
 * Do not change the default camera when there is no explicit framing cue. */
export function spatialCamera(framing, eye, target, actorX, actorZ, action) {
  if (!framing || ![...eye,...target,actorX,actorZ].every(Number.isFinite)) return {eye,target};
  // Preserve hand/door composition for tight shots by targeting both subjects.
  const door = action === 'door';
  const x = door ? (actorX + 1.25) / 2 : actorX;
  const z = door ? (actorZ + 1.36) / 2 : actorZ;
  if (framing === 'nah') return {eye:[x-.24,1.64,z-1.6],target:[x,1.48,z]};
  if (framing === 'halbnah') return {eye:[x-.42,1.53,z-2.65],target:[x,1.17,z]};
  if (framing === 'total') return {eye:[x-.48,1.72,z-4.25],target:[x,.97,z]};
  if (framing === 'seitlich') return {eye:[clamp(x-2.05,-2.5,2.5),1.48,z-2.1],target:[x,1.08,z]};
  return {eye,target};
}

/** True three-dimensional two-bone solution. The bend plane is taken from the
 * legacy pose, not a random axis. Do not displace unreachable hand/foot targets. */
export function spatialJoint(start,end,legacy,upper,lower) {
  const d=distance(start,end);
  if (![...start,...end,...legacy,upper,lower,d].every(Number.isFinite) ||
      upper<=0 || lower<=0 || d<1e-8 || d<Math.abs(upper-lower) || d>upper+lower) return legacy;
  const axis=unit(sub(end,start));
  const legacyOffset=sub(legacy,start);
  const normal=cross([0,0,0],axis,legacyOffset);
  if (Math.hypot(...normal)<1e-8) return legacy;
  const bend=unit(cross([0,0,0],normal,axis));
  // Guard a nearly degenerate bend plane rather than introducing a joint flip.
  if (dot(bend,legacyOffset)<=0) return legacy;
  const along=(upper*upper-lower*lower+d*d)/(2*d);
  const height=Math.sqrt(Math.max(0,upper*upper-along*along));
  return add(add(start,mul(axis,along)),mul(bend,height));
}

/** Deterministic set geometry at the far wall, outside the actor and door area.
 * The same authored location and set cue have identical prop identities. */
export function spatialSet(set,location) {
  if (set !== 'industrie' && set !== 'labor') return [];
  let hash=2166136261;
  for(const ch of String(location??'').trim().normalize('NFC').toLowerCase().slice(0,256)) hash=Math.imul(hash^ch.codePointAt(0),16777619);
  const random=lcg(hash>>>0);
  const props=[];
  const box=(center,size,color)=>props.push({center,size,color});
  for (let i=0;i<4;i++) {
    const x=-2.2+i*.47, height=.42+random()*.32;
    if(set==='industrie') {
      box([x,height/2,4.52],[.35,height,.45],[61,73,83]);
      box([x,height+.035,4.52],[.39,.07,.49],[103,114,124]);
      box([x,height*.65,4.28],[.15,.045,.02],[178,141,72]);
    } else {
      box([x,.72,4.5],[.37,.08,.54],[107,126,139]);
      box([x,.35,4.5],[.32,.66,.42],[48,64,78]);
      box([x,.82+height*.18,4.46],[.13,.14+height*.36,.15],[62,150,161]);
      box([x,.91+height*.36,4.46],[.15,.035,.16],[159,195,200]);
    }
  }
  return props;
}

/** Opt-in actor-relative camera; explicit framing and prop contact win. */
export function directedSpatialCamera(context,baseline,x,z,action,progress,explicitFraming=false){
  if(explicitFraming||!['walk','speak','reaction'].includes(action)||![x,z,progress].every(Number.isFinite))return baseline;
  const mode=cue(context,/(?:^|[.!?\n]\s*)Kameraregie:\s*(verfolgen|annäherung)(?=\s*[.!?\n]|\s*$)/giu);
  if(!mode)return baseline;
  const p=polyInOut(clamp(progress,0,1)),close=mode==='annäherung',dist=close?3.45-1.10*p:3.1;
  return {eye:[clamp(x-.45+.25*p,-2.5,2.5),1.55,z-dist],target:[x,close?1.05+.22*p:1.04,z]};
}
