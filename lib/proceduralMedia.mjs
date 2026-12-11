import { resolvePostCue, drawCinematicFinish } from './cinematicPerformance.mjs';
import lcg from '../src/zero/vendor/d3-random/lcg.mjs';
import { distance, normalize } from '../src/zero/vendor/gl-matrix/vec2.mjs';

const unit = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const wrap = value => value - Math.floor(value);

// Only standalone, allowlisted scene directives. Conflicts disable that category.
function uniqueCue(context, pattern) {
  const values = new Set([...context.matchAll(pattern)].map(match => match[1].toLowerCase()));
  return values.size === 1 ? [...values][0] : undefined;
}
export function usesJointRig(context) {
  return typeof context === 'string' && /(?:^|[.!?\n]\s*)Figurenbewegung:\s*Gelenke(?=\s*[.!?\n]|\s*$)/iu.test(context);
}

/** Analytic two-bone inverse kinematics. Preserve authored endpoints; unreachable
 * targets use the existing rig, rather than moving the hand away from a prop. */
export function jointOrLegacy(start, end, legacy, upper, lower) {
  const d = distance(start, end);
  if (![...start, ...end, ...legacy, upper, lower, d].every(Number.isFinite) ||
      upper <= 0 || lower <= 0 || d <= 1e-8 || d < Math.abs(upper - lower) || d > upper + lower) return legacy;
  const direction = normalize([0, 0], [end[0] - start[0], end[1] - start[1]]);
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  const bend = direction[0] * (legacy[1] - start[1]) - direction[1] * (legacy[0] - start[0]) < 0 ? -1 : 1;
  return [start[0] + direction[0] * along - direction[1] * height * bend,
    start[1] + direction[1] * along + direction[0] * height * bend];
}

/** Compile once per shot. No frame-dependent random state, network, or assets. */
export function compileVisualEffects(context, sceneIndex) {
  if (typeof context !== 'string' || context.length > 8192) return undefined;
  const effect = uniqueCue(context, /(?:^|[.!?\n]\s*)Bildeffekt:\s*(regen|schnee|funken|staub)(?=\s*[.!?\n]|\s*$)/giu);
  const look = uniqueCue(context, /(?:^|[.!?\n]\s*)Farblook:\s*(kühl|warm|düster)(?=\s*[.!?\n]|\s*$)/giu);
  const post = resolvePostCue(context);
  if (!effect && !look && !post) return undefined;
  const seed = Number.isFinite(sceneIndex) ? Math.trunc(sceneIndex) : 0;
  const random = lcg(seed + 101);
  const count = effect === 'regen' ? 44 : effect === 'schnee' ? 36 : effect ? 24 : 0;
  const particles = Array.from({ length: count }, () => ({
    x: random(), y: random(), speed: 0.35 + random() * 0.65,
    size: 0.45 + random() * 0.55, alpha: 0.2 + random() * 0.45,
  }));
  return { effect, look, particles, ...(post ? { post } : {}) };
}

/** Paint within the shot layer, before subtitles and the recorder. */
export function drawVisualEffects(ctx, width, height, progress, durationSec, plan) {
  if (!plan || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const elapsed = unit(progress) * (Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 1200) : 4);
  const scale = Math.min(width, height);
  const alpha = ctx.globalAlpha;
  ctx.save();
  try {
    ctx.globalCompositeOperation = 'source-over';
    if (plan.look) {
      ctx.globalAlpha = alpha * (plan.look === 'düster' ? 0.2 : 0.11);
      ctx.fillStyle = plan.look === 'warm' ? '#e5a159' : plan.look === 'kühl' ? '#4279b8' : '#081120';
      ctx.fillRect(0, 0, width, height);
    }
    const rain = plan.effect === 'regen', snow = plan.effect === 'schnee', sparks = plan.effect === 'funken';
    for (const particle of plan.particles) {
      const t = elapsed * particle.speed;
      const x = width * wrap(particle.x + (rain ? -0.07 * t : 0.025 * Math.sin(t + particle.y * 6.28)));
      const y = height * wrap(particle.y + t * (rain ? 0.62 : snow ? 0.095 : sparks ? -0.18 : -0.035));
      ctx.globalAlpha = alpha * particle.alpha * (rain ? 0.65 : sparks ? 0.9 : 0.55);
      ctx.beginPath();
      if (rain) {
        ctx.strokeStyle = '#b7d5ed';
        ctx.lineWidth = Math.max(0.7, scale * 0.0015 * particle.size);
        ctx.moveTo(x, y); ctx.lineTo(x - scale * 0.012, y + scale * 0.045 * particle.size);
        ctx.stroke();
      } else {
        ctx.fillStyle = snow ? '#e9f4ff' : sparks ? '#ffb759' : '#e1cbb1';
        ctx.arc(x, y, Math.max(0.7, scale * (snow ? 0.004 : 0.0025) * particle.size), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } finally { ctx.restore(); }
  drawCinematicFinish(ctx, width, height, progress, durationSec, plan.post);
}
