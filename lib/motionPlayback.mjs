import { hermite } from '../src/zero/vendor/gl-matrix/hermite.mjs';

/** Local imported motion timing. A cue records the original BVH sample span,
 * not a new edit to the scene clock. Keep older tracks on normalized timing. */
const MIN_MS = 250;
const MAX_MS = 120000;
const validDuration = ms => Number.isSafeInteger(ms) && ms >= MIN_MS && ms <= MAX_MS;
const timedAction = action => action === 'speak' || action === 'reaction';
const unit = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

export function motionSourceDuration(context) {
  if (typeof context !== 'string' || context.length > 8192 ||
      (context.match(/Bewegungszeit:/giu)?.length ?? 0) !== 1) return undefined;
  const match = /(?:^|[.!?\n]\s*)Bewegungszeit:\s*(\d{3,6})\s*ms(?=\s*[.!?\n]|\s*$)/iu.exec(context);
  if (!match) return undefined;
  const ms = Number(match[1]);
  return validDuration(ms) ? ms : undefined;
}

/** Only the local import path emits this standalone cue, for speaking and
 * reacting figures. Keep the existing scaled gait and short fixture behavior. */
export function appendImportedMotionTiming(cue, durationSec, action) {
  if (typeof cue !== 'string' || !cue.startsWith('Körperspur HD: ') || !cue.endsWith('.') ||
      /Bewegungszeit:/iu.test(cue)) throw new Error('BVH: ungültige oder bereits zeitlich markierte Bewegungsspur.');
  const ms = Math.round(durationSec * 1000);
  if (!timedAction(action) || !validDuration(ms)) return cue;
  const next = `${cue} Bewegungszeit: ${ms} ms.`;
  if (next.length > 8192) throw new Error('BVH: Bewegungsspur zu lang.');
  return next;
}

export function usesImportedMotionClock(sceneDurationSec, sourceDurationMs, action) {
  return timedAction(action) && validDuration(sourceDurationMs) && Number.isFinite(sceneDurationSec) &&
    sceneDurationSec > 0 && sceneDurationSec <= 1200;
}

/** Preserve source speed when it fits; a shorter cut fits all source poses
 * without discarding the end. On a longer cut only the imported offsets hold
 * after source completion. No loops, no change to voice or scene timing. */
export function motionPlaybackProgress(progress, sceneDurationSec, sourceDurationMs, action) {
  const p = unit(progress);
  if (!usesImportedMotionClock(sceneDurationSec, sourceDurationMs, action)) return p;
  const sceneMs = sceneDurationSec * 1000;
  return unit(p * sceneMs / Math.min(sceneMs, sourceDurationMs));
}

/** Per-channel monotone tangents for the existing quantized uniform sample
 * grid. Zero at both endpoints (including a later pose hold); opposite signs
 * or stationary intervals also force zero. Compile only once per cached cue. */
export function compileMotionTangents(data, stride, count) {
  const tangents = new Float32Array(data.length);
  for (let frame = 1; frame + 1 < count; frame++) {
    for (let c = 0; c < stride; c++) {
      const i = frame * stride + c;
      const before = data[i] - data[i - stride], after = data[i + stride] - data[i];
      if (before * after > 0) tangents[i] = 2 * before * after / (before + after);
    }
  }
  return tangents;
}

/** Original gl-matrix Hermite kernel, with ZERO's monotone tangent and
 * segment-bounds policy. Sample each channel group without per-joint arrays;
 * exact sampled poses and signed coordinate bounds are retained. */
export function sampleSmoothMotionChannels(data, tangents, stride, lo, hi, t) {
  const values = new Float64Array(stride);
  const a = [0,0,0], b = [0,0,0], c = [0,0,0], d = [0,0,0], out = [0,0,0];
  for (let offset = 0; offset < stride; offset += 3) {
    for (let j = 0; j < 3; j++) {
      const channel = offset + j;
      if (channel >= stride) { a[j] = b[j] = c[j] = d[j] = 0; continue; }
      const left = lo * stride + channel, right = hi * stride + channel;
      a[j] = data[left]; b[j] = tangents[left]; c[j] = tangents[right]; d[j] = data[right];
    }
    hermite(out, a, b, c, d, t);
    for (let j = 0; j < Math.min(3, stride - offset); j++) {
      values[offset + j] = Math.max(Math.min(a[j], d[j]), Math.min(Math.max(a[j], d[j]), out[j])) / 100;
    }
  }
  return values;
}
