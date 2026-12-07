import { audioDbToGain, audioGainToDb, truePeak } from './vendor/hyperframes/audioPeak.ts';
import type { GainPoint } from './videoAudioEnvelope.ts';

const CEILING = audioDbToGain(-1);
type PcmBuffer = Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'getChannelData'>;
export interface PeakTrack { peak: number; points: readonly GainPoint[]; }

/** Reuse the already measured voice peak; inspect other decoded media once per
 * buffer. Optional upstream oversampling is bounded for mobile CPU usage.
 * This estimates source peaks, not the encoded output's true-peak level. */
export function createMixPeakReader(signal?: AbortSignal) {
  const cache = new WeakMap<PcmBuffer, number>();
  let oversampleBudget = 192_000;
  return (buffer: PcmBuffer, verifiedSamplePeak?: number): number => {
    signal?.throwIfAborted();
    const cached = cache.get(buffer);
    if (cached !== undefined) return cached;
    const { length, numberOfChannels: channels } = buffer;
    if (!Number.isSafeInteger(length) || length < 1 || !Number.isInteger(channels) || channels < 1 || channels > 32 ||
        (verifiedSamplePeak !== undefined && (!Number.isFinite(verifiedSamplePeak) || verifiedSamplePeak < 0))) throw new Error('Ungültiges Audio-Mixsignal.');
    let peak = verifiedSamplePeak ?? 0;
    const oversample = length * channels <= Math.min(48_000, oversampleBudget);
    for (let channel = 0; channel < channels; channel++) {
      const pcm = buffer.getChannelData(channel);
      if (pcm.length !== length) throw new Error('Ungültiges Audio-Mixsignal.');
      if (verifiedSamplePeak === undefined) for (let i = 0; i < length; i++) {
        if ((i & 65535) === 0) signal?.throwIfAborted();
        if (!Number.isFinite(pcm[i])) throw new Error('Ungültiges Audio-Mixsignal.');
        peak = Math.max(peak, Math.abs(pcm[i]));
      }
      if (oversample) peak = Math.max(peak, truePeak(pcm));
    }
    if (oversample) oversampleBudget -= length * channels;
    // Mono/stereo use the largest channel; for wider layouts use a deliberately
    // conservative sum bound rather than assuming a specific downmix matrix.
    peak *= channels > 2 ? channels : 1;
    if (!Number.isFinite(peak)) throw new Error('Ungültiges Audio-Mixsignal.');
    signal?.throwIfAborted();
    cache.set(buffer, peak);
    return peak;
  };
}

/** The sum of peak-weighted linear gain envelopes is piecewise linear.
 * Its maximum is at a shared knot. Sweep active segments only; no PCM mix,
 * extra AudioContext, delay line or change to the original source recordings. */
export function masterAudioHeadroom(tracks: readonly PeakTrack[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  type Event = { timeSec: number; track: number; index: number };
  const events: Event[] = [];
  for (const [track, { peak, points }] of tracks.entries()) {
    if (!Number.isFinite(peak) || peak < 0 || points.length < 2 || points[0].gain !== 0 || points.at(-1)!.gain !== 0) throw new Error('Ungültige Audio-Mixautomation.');
    let previous = -1;
    for (const [index, point] of points.entries()) {
      if (!Number.isFinite(point.timeSec) || point.timeSec < 0 || point.timeSec <= previous || !Number.isFinite(point.gain) || point.gain < 0 || point.gain > 1) throw new Error('Ungültige Audio-Mixautomation.');
      previous = point.timeSec;
      events.push({ timeSec: point.timeSec, track, index });
    }
  }
  events.sort((a, b) => a.timeSec - b.timeSec);
  const active = new Map<number, number>();
  let estimatedPeak = 0;
  for (let i = 0; i < events.length;) {
    signal?.throwIfAborted();
    const time = events[i].timeSec;
    do {
      const { track, index } = events[i++];
      if (index === tracks[track].points.length - 1) active.delete(track);
      else active.set(track, index);
    } while (i < events.length && events[i].timeSec === time);
    let sum = 0;
    for (const [track, index] of active) {
      const { peak, points } = tracks[track];
      const a = points[index], b = points[index + 1];
      const gain = a.gain + (b.gain - a.gain) * ((time - a.timeSec) / (b.timeSec - a.timeSec));
      sum += peak * gain;
    }
    estimatedPeak = Math.max(estimatedPeak, sum);
  }
  if (!Number.isFinite(estimatedPeak)) throw new Error('Ungültiger Audio-Mixpegel.');
  const gain = estimatedPeak > CEILING ? CEILING / estimatedPeak : 1;
  return { gain, estimatedPeak, attenuationDb: gain === 1 ? 0 : -audioGainToDb(gain) };
}
