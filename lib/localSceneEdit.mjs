import { cubicInOut } from '../src/zero/vendor/d3-ease/cubic.mjs';
import { circleInOut } from '../src/zero/vendor/d3-ease/circle.mjs';

const unit = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
function cue(text, pattern) {
  const choices = new Set([...text.matchAll(pattern)].map(m => m[1].toLowerCase().replace(/\s+/gu, ' ')));
  return choices.size === 1 ? [...choices][0] : undefined;
}

/** Compile explicit, bounded editing cues once per local scene. */
export function compileLocalEdit(text) {
  if (typeof text !== 'string' || text.length > 8192) return undefined;
  const focus = cue(text, /(?:^|[.!?\n]\s*)Motivfokus:\s*(links|rechts|oben|unten|mitte)(?=\s*[.!?\n]|\s*$)/giu);
  const transition = cue(text, /(?:^|[.!?\n]\s*)Bildwechsel:\s*(wischen\s+links|wischen\s+rechts|iris|schwarzblende)(?=\s*[.!?\n]|\s*$)/giu);
  return focus || transition ? { focus, transition } : undefined;
}

/** Reframe a still around its authored point without exposing canvas edges.
 * Invalid dimensions and absent/unknown focus preserve the existing crop. */
export function focusedCover(focus, width, height, drawW, drawH, cameraX, cameraY) {
  const original = { x: (width-drawW)/2+width*cameraX, y: (height-drawH)/2+height*cameraY };
  if (!['links','rechts','oben','unten','mitte'].includes(focus) ||
      ![width,height,drawW,drawH,cameraX,cameraY].every(Number.isFinite) ||
      width<=0 || height<=0 || drawW<width || drawH<height) return original;
  const fx = focus==='links' ? .25 : focus==='rechts' ? .75 : .5;
  const fy = focus==='oben' ? .25 : focus==='unten' ? .75 : .5;
  return {
    x: Math.max(width-drawW,Math.min(0,width*.5-drawW*fx+width*cameraX)),
    y: Math.max(height-drawH,Math.min(0,height*.5-drawH*fy+height*cameraY)),
  };
}

/** Only replace a permitted local dissolve, never an actual video edit. */
export function localTransitionKind(plan, strict, previousIsVideo, currentIsVideo) {
  return strict || previousIsVideo || currentIsVideo ? undefined : plan?.transition;
}

/** Reveal the incoming shot through a spatial mask, without new frames or
 * offscreen allocations. The caller has already painted the outgoing shot. */
export function drawLocalTransition(ctx, width, height, kind, progress, paint) {
  const p = unit(progress);
  if (!['wischen links','wischen rechts','iris','schwarzblende'].includes(kind) ||
      !Number.isFinite(width) || !Number.isFinite(height) || width<=0 || height<=0) {
    paint(p);
    return;
  }
  if (p===0) return;
  if (p===1) { paint(1); return; }
  // Dip through black within the existing local transition window.
  if (kind === 'schwarzblende') {
    if (p > .5) paint(1);
    ctx.save();
    try {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = cubicInOut(p <= .5 ? p * 2 : (1-p)*2);
      ctx.fillStyle = '#000000'; ctx.fillRect(0,0,width,height);
    } finally { ctx.restore(); }
    return;
  }
  const q = circleInOut(p);
  ctx.save();
  try {
    ctx.beginPath();
    if (kind==='iris') {
      ctx.arc(width/2,height/2,Math.hypot(width/2,height/2)*Math.sqrt(q),0,Math.PI*2);
    } else {
      const span = width*q;
      ctx.rect(kind==='wischen links' ? width-span : 0,0,span,height);
    }
    ctx.clip();
    paint(1);
  } finally { ctx.restore(); ctx.beginPath(); }
}

/** Explicit local rhythm changes only an already permitted transition.
 * Never revive a hard cut or modify strict or declared video shots. */
export function localRhythmFrames(context, baseline, sceneFrames, fps, strict, previousVideo, currentVideo) {
  if(strict||previousVideo||currentVideo||baseline<=0||!Number.isSafeInteger(baseline)||
    !Number.isSafeInteger(sceneFrames)||sceneFrames<2||!Number.isInteger(fps)||fps<1||fps>60||
    typeof context!=='string'||context.length>8192)return baseline;
  const rhythm=cue(context,/(?:^|[.!?\n]\s*)Schnittrhythmus:\s*(kurz|lang)(?=\s*[.!?\n]|\s*$)/giu);
  if(!rhythm)return baseline;
  const wanted=rhythm==='kurz'?Math.max(1,Math.floor(fps*.20)):Math.max(1,Math.floor(fps*.85));
  return Math.min(Math.floor(sceneFrames/2),24,wanted);
}
