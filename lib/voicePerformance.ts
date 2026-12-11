import type { NarratorDirection } from './narratorDirection.ts';

/** Modest, native synthesis pacing for newly recorded device Piper takes.
 * Do not change server request bodies: existing idempotency keys include speed. */
export function devicePiperPerformanceSpeed(direction?: NarratorDirection): number {
  switch (direction) {
    case 'quiet': case 'narrator-soft': case 'actor-quiet':
    case 'narrator-sad': case 'actor-sad': return 0.94;
    case 'restrained': return 0.97;
    case 'urgent': case 'narrator-urgent': case 'actor-urgent': return 1.05;
    case 'narrator-joyful': case 'actor-joyful': return 1.03;
    default: return 1;
  }
}

/** Piper's ONNX length_scale is the inverse of requested speech speed. */
export function devicePiperLengthScale(speed: number = 1): number {
  if (!Number.isFinite(speed) || speed < 0.94 || speed > 1.05) throw new RangeError('Ungültiges lokales Piper-Sprechtempo.');
  return 1 / speed;
}

type Contour = readonly [number, number];
function arc(direction?: NarratorDirection): Contour | undefined {
  switch (direction) {
    case 'dark-escalating': case 'narrator-escalating': case 'actor-escalating': return [0.76, 1];
    case 'dark-release': case 'narrator-release': case 'actor-release': return [1, 0.76];
    default: return undefined;
  }
}
function takeContour(direction?: NarratorDirection): Contour {
  const dynamic = arc(direction);
  if (dynamic) return dynamic;
  switch (direction) {
    case 'quiet': case 'actor-quiet': return [0.8, 0.8];
    case 'narrator-soft': return [0.86, 0.86];
    case 'narrator-sad': case 'actor-sad': return [0.88, 0.82];
    default: return [1, 1];
  }
}

/** Mix a take with deterministic level direction, never boost above the
 * existing peak-limited level. Original samples, duration and pitch are unchanged. */
export function mixVoiceTake(target: Float32Array, offset: number, clip: Float32Array, peakGain: number, direction?: NarratorDirection): void {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset + clip.length > target.length ||
      !Number.isFinite(peakGain) || peakGain < 0 || peakGain > 1) throw new RangeError('Ungültiger Sprachmix.');
  const [start, end] = takeContour(direction);
  if (start === 1 && end === 1) {
    target.set(clip, offset);
    if (peakGain < 1) for (let i = 0; i < clip.length; i++) target[offset + i] *= peakGain;
    return;
  }
  const denominator = Math.max(1, clip.length - 1);
  for (let i = 0; i < clip.length; i++) {
    const p = Math.max(0, Math.min(1, (i / denominator - 0.25) * 2));
    target[offset + i] = clip[i] * peakGain * (start + (end - start) * p);
  }
}

/** Extend the existing four-point edge-fade envelope only for an explicit
 * rising/falling narration arc. Timing is estimated from playback progress,
 * not word alignment. Preserve the edge fades and the existing gain ceiling. */
export function shapeNarratorVoiceEnvelope<T extends { timeSec: number; gain: number }>(points: T[], direction?: NarratorDirection): T[] {
  const dynamic = arc(direction);
  if (!dynamic || points.length !== 4) return points;
  const [first, attack, release, last] = points;
  if (!(attack.timeSec < release.timeSec) || attack.gain !== release.gain) return points;
  const [start, end] = dynamic;
  const span = release.timeSec - attack.timeSec;
  return [first, { ...attack, gain: attack.gain * start },
    { ...attack, timeSec: attack.timeSec + span * 0.25, gain: attack.gain * start },
    { ...release, timeSec: attack.timeSec + span * 0.75, gain: release.gain * end },
    { ...release, gain: release.gain * end }, last];
}
