import { analyseLevelling } from './vendor/hyperframes/audioLeveller.ts';
import { audioDbToGain } from './vendor/hyperframes/audioPeak.ts';

type Pcm = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>;
type Timing = { durationSec: number; sourceDurationSec: number; sourceOffsetSec?: number; playbackRate: number; truncatedSourceSec: number; loop: boolean };
type Point = { timeSec: number; gain: number };
type Review = { status: 'inactive' | 'ineligible' | 'budget' | 'unchanged' } | { status: 'applied'; points: Point[] };
const CUT_LIMIT_DB = 3;
const MAX_SCENE_SAMPLES = 1_440_000;

/** An explicitly authored, unique cue, never inferred from spoken text. */
export function wantsVoiceLevelCorrection(cue: string): boolean {
  if (typeof cue !== 'string' || cue.length > 8192) return false;
  const markers = [...cue.matchAll(/(?:^|[.!?;\n]\s*)Tonregie:/giu)];
  return markers.length === 1 && /^[ \t]*Pegel ausgleichen(?=\s*[.!?;\n]|\s*$)/iu.test(cue.slice(markers[0].index + markers[0][0].length));
}

/** Request-local mobile budget. Analyse only a complete natural-speed, mono,
 * neutral narrator take; never lift quiet passages or touch a role mix. */
export function createVoiceLevelReviewer(signal?: AbortSignal) {
  let remaining = 2 * MAX_SCENE_SAMPLES;
  let scenes = 8;
  return (cue: string, eligible: boolean, direction: string | undefined, buffer: Pcm, timing: Timing): Review => {
    signal?.throwIfAborted();
    if (!wantsVoiceLevelCorrection(cue)) return { status: 'inactive' };
    if (!eligible || (direction !== undefined && direction !== 'restrained') || buffer.numberOfChannels !== 1 ||
        !Number.isInteger(buffer.sampleRate) || buffer.sampleRate < 8000 || buffer.sampleRate > 96000 ||
        !Number.isSafeInteger(buffer.length) || buffer.length < 1 || timing.loop || timing.playbackRate !== 1 ||
        timing.truncatedSourceSec !== 0 || !Number.isFinite(timing.durationSec) || timing.durationSec < 0.8 || timing.durationSec > 30 ||
        !Number.isFinite(timing.sourceDurationSec) || Math.abs(timing.sourceDurationSec - timing.durationSec) > 1 / buffer.sampleRate ||
        !Number.isFinite(timing.sourceOffsetSec ?? 0) || (timing.sourceOffsetSec ?? 0) < 0) return { status: 'ineligible' };
    const rate = buffer.sampleRate;
    const from = Math.round((timing.sourceOffsetSec ?? 0) * rate);
    const to = Math.round(((timing.sourceOffsetSec ?? 0) + timing.sourceDurationSec) * rate);
    const count = to - from;
    if (from < 0 || to > buffer.length || count < 0.8 * rate - 1 || count > MAX_SCENE_SAMPLES) return { status: 'ineligible' };
    if (scenes <= 0 || count > remaining) return { status: 'budget' };
    // Reserve even if no correction is needed. No repeated scans of a long film.
    remaining -= count; scenes--;
    const pcm = buffer.getChannelData(0);
    if (!(pcm instanceof Float32Array) || pcm.length !== buffer.length) return { status: 'ineligible' };
    const used = pcm.subarray(from, to);
    for (let i = 0; i < used.length; i++) {
      if ((i & 65535) === 0) signal?.throwIfAborted();
      if (!Number.isFinite(used[i])) return { status: 'ineligible' };
    }
    const raw = analyseLevelling(used, rate, 0.5);
    signal?.throwIfAborted();
    const points: Point[] = [];
    for (const { t, v } of raw) {
      if (!Number.isFinite(t) || t < 0 || !Number.isFinite(v) || (points.length && t < points.at(-1)!.timeSec)) return { status: 'ineligible' };
      const timeSec = Math.min(t, timing.durationSec);
      const gain = audioDbToGain(Math.max(-CUT_LIMIT_DB, Math.min(0, v)));
      if (points.at(-1)?.timeSec === timeSec) points[points.length - 1].gain = Math.min(points.at(-1)!.gain, gain);
      else points.push({ timeSec, gain });
    }
    if (!points.some(point => point.gain < 1)) return { status: 'unchanged' };
    if (points[0].timeSec !== 0) points.unshift({ timeSec: 0, gain: points[0].gain });
    if (points.at(-1)!.timeSec < timing.durationSec) points.push({ timeSec: timing.durationSec, gain: points.at(-1)!.gain });
    return { status: 'applied', points };
  };
}

function gainAt(points: readonly Point[], t: number): number {
  const index = points.findIndex(point => point.timeSec >= t);
  if (index < 0) return points.at(-1)!.gain;
  if (index === 0) return points[0].gain;
  const a = points[index - 1], b = points[index];
  return a.gain + (b.gain - a.gain) * (t - a.timeSec) / (b.timeSec - a.timeSec);
}

/** Merge into the existing four-point edge-fade envelope. No extra graph,
 * no PCM write, no new clock, and no gain above the original curve. */
export function applyVoiceLevelCorrection(base: Point[], correction?: readonly Point[]): Point[] {
  if (!correction?.length || base.length !== 4) return base;
  const [first, attack, release, last] = base;
  if (!base.every(p => Number.isFinite(p.timeSec) && Number.isFinite(p.gain) && p.gain >= 0 && p.gain <= 1) ||
      first.gain !== 0 || last.gain !== 0 || attack.gain !== release.gain ||
      !(first.timeSec < attack.timeSec && attack.timeSec < release.timeSec && release.timeSec < last.timeSec) ||
      correction.length > 802 || correction[0].timeSec !== 0 ||
      !correction.every((p,i) => Number.isFinite(p.timeSec) && p.timeSec >= 0 && Number.isFinite(p.gain) &&
        p.gain >= audioDbToGain(-CUT_LIMIT_DB) && p.gain <= 1 && (!i || p.timeSec > correction[i-1].timeSec))) return base;
  const origin = first.timeSec;
  if (Math.abs(correction.at(-1)!.timeSec - (last.timeSec - origin)) > 1e-6) return base;
  const start = attack.timeSec - origin, end = release.timeSec - origin;
  const inner = correction.filter(p => p.timeSec > start && p.timeSec < end)
    .map(p => ({ timeSec: origin + p.timeSec, gain: attack.gain * p.gain }));
  return [first, { timeSec: attack.timeSec, gain: attack.gain * gainAt(correction, start) }, ...inner,
    { timeSec: release.timeSec, gain: release.gain * gainAt(correction, end) }, last];
}
