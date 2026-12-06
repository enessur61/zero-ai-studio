import interpolateNumber from '../src/zero/vendor/d3-interpolate/number.mjs';
import { smoothstep } from '../src/zero/vendor/three/smoothstep.mjs';
import { dot, normalize, lerp } from '../src/zero/vendor/gl-matrix/vec3.mjs';

const unit = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const elapsed = (progress, duration) => unit(progress) * (Number.isFinite(duration) && duration > 0 ? Math.min(duration,1200) : 4);
function cue(context, pattern) {
  if (typeof context !== 'string' || context.length > 8192) return undefined;
  const choices = new Set([...context.matchAll(pattern)].map(m=>m[1].toLowerCase()));
  return choices.size === 1 ? [...choices][0] : undefined;
}
export function resolveLightCue(context) {
  return cue(context, /(?:^|[.!?\n]\s*)Lichtregie:\s*(suchlicht|notlicht|fensterlicht)(?=\s*[.!?\n]|\s*$)/giu);
}
export function resolvePostCue(context) {
  return cue(context, /(?:^|[.!?\n]\s*)Nachbearbeitung:\s*(vignette|lichtsaum)(?=\s*[.!?\n]|\s*$)/giu);
}
/** Only explicitly speaking actors with the existing decoded-voice envelope
 * receive gesture energy; no motion inferred from silence or narration. */
export function speechGesture(context, action, mouthOpen) {
  if (action !== 'speak' || unit(mouthOpen) === 0) return 0;
  const mode = cue(context, /(?:^|[.!?\n]\s*)Sprechgestik:\s*(dezent|ausdrucksstark)(?=\s*[.!?\n]|\s*$)/giu);
  return mode ? smoothstep(unit(mouthOpen), .08, .9) * (mode==='dezent'?.45:1) : 0;
}
const sweep = interpolateNumber(-1.1,1.1);
const emergency = interpolateNumber(.35,.68);
const windowLight = interpolateNumber(.55,.75);

/** World-space key direction, bounded ambient/key and material tint.
 * Slow continuous variations, not flashes; deterministic at any frame. */
export function stageLighting(mode, progress, duration) {
  const t = elapsed(progress,duration);
  const wave = .5 + .5*Math.sin(t*Math.PI/3);
  if (mode==='suchlicht') return { direction:normalize([0,0,0],[sweep(wave),.85,-.8]), ambient:.38,key:.68,tint:[.83,.96,1.13] };
  if (mode==='notlicht') return { direction:normalize([0,0,0],[-.65,.8,-.4]),ambient:.32,key:emergency(wave),tint:[1.2,.68,.59] };
  if (mode==='fensterlicht') return { direction:normalize([0,0,0],[-1,.6,-.25]),ambient:.48,key:windowLight(wave),tint:[1.12,1.04,.89] };
  return undefined;
}
/** Lambert-like face shading with existing depth fog. */
export function shadeStageFace(color, normal, fog, lighting) {
  const strength = lighting.ambient + lighting.key*Math.max(0,dot(normal,lighting.direction));
  const f = unit(fog), fogColor = [35,47,63];
  return color.map((v,i)=>Math.round(Math.max(0,Math.min(255,v*strength*lighting.tint[i]*(1-f)+fogColor[i]*f))));
}
/** Local shot finishing before subtitle burn-in, without new surfaces. */
export function drawCinematicFinish(ctx, width, height, progress, duration, post) {
  if (!['vignette','lichtsaum'].includes(post) || ![width,height].every(Number.isFinite) || width<=0 || height<=0) return;
  const t = elapsed(progress,duration), short = Math.min(width,height);
  const base = ctx.globalAlpha;
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'source-over';
    if (post==='vignette') {
      const g = ctx.createRadialGradient(width*.5,height*.46,short*.18,width*.5,height*.46,Math.hypot(width,height)*.58);
      g.addColorStop(0,'rgba(0,0,0,0)'); g.addColorStop(.55,'rgba(0,0,0,0)'); g.addColorStop(1,'rgba(0,0,0,.62)');
      ctx.fillStyle=g;
    } else {
      const x=width*(.5+.24*Math.sin(t*Math.PI/4)),y=height*.24;
      const g=ctx.createRadialGradient(x,y,0,x,y,short*.85);
      g.addColorStop(0,'rgba(255,215,164,.28)');g.addColorStop(.4,'rgba(255,215,164,.09)');g.addColorStop(1,'rgba(255,215,164,0)');
      ctx.fillStyle=g;
    }
    ctx.globalAlpha=base;ctx.fillRect(0,0,width,height);
  } finally {ctx.restore();}
}

/** Share the 2D rig's character accent with the 3D rig without changing
 * unassigned characters or inventing a unique identity from a small palette. */
export function stageCostume(accent) {
  if (typeof accent !== 'string' || !/^#[0-9a-f]{6}$/iu.test(accent)) return {sleeve:[44,54,67],hood:[27,35,48]};
  const color = [1,3,5].map(i=>parseInt(accent.slice(i,i+2),16));
  return {sleeve:color,hood:lerp([0,0,0],[27,35,48],color,.45)};
}
