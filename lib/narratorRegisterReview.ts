import { PITCH_RATE, pitchTrack } from './vendor/hyperframes/audioPitch.ts';
import { resampleSteps } from './vendor/hyperframes/audioResample.ts';
import type { FittedVoiceTiming } from './videoAudioMix.ts';

type VoicePcm = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>;
export interface RegisterMeasurement { medianHz: number; periodicFrames: number; analysedSeconds: number; }

/** Review a bounded excerpt of the actual playback signal, not voice identity
 * or emotion. Keep the original audio, duration, and existing production route. */
export function measureNarratorRegister(buffer: VoicePcm, timing: FittedVoiceTiming, signal?: AbortSignal): RegisterMeasurement | undefined {
  signal?.throwIfAborted();
  const rate = buffer.sampleRate;
  if (!Number.isInteger(rate) || rate < 8000 || rate > 96000 || buffer.numberOfChannels !== 1 ||
      !Number.isSafeInteger(buffer.length) || buffer.length < 1 || timing.loop ||
      !Number.isFinite(timing.playbackRate) || timing.playbackRate !== 1 || timing.truncatedSourceSec !== 0 ||
      !Number.isFinite(timing.sourceDurationSec) || timing.sourceDurationSec < 0.8 ||
      !Number.isFinite(timing.durationSec) || Math.abs(timing.durationSec - timing.sourceDurationSec) > 1 / rate) return;
  const offset = timing.sourceOffsetSec ?? 0;
  if (!Number.isFinite(offset) || offset < 0) return;
  const from = Math.ceil(offset * rate), end = Math.floor((offset + timing.sourceDurationSec) * rate);
  if (end > buffer.length || end <= from) return;
  const pcm = buffer.getChannelData(0);
  if (pcm.length !== buffer.length) return;
  // At most three 0.8 second excerpts; no large prefix-sum or film-wide allocation.
  const size = Math.min(end - from, Math.floor(0.8 * rate));
  const starts = [...new Set([from, Math.floor((from + end - size) / 2), end - size])];
  // Do not count overlapping windows as independent observations.
  const nonoverlap = starts.filter((start, i) => i === 0 || start >= starts[i - 1] + size);
  if (nonoverlap.length === 0) return;
  const estimates: number[] = [];
  let frames = 0, analysedSeconds = 0;
  for (const start of nonoverlap) {
    signal?.throwIfAborted();
    const excerpt = pcm.subarray(start, start + size);
    for (const value of excerpt) if (!Number.isFinite(value)) return;
    const steps = resampleSteps(excerpt, rate, PITCH_RATE);
    let step = steps.next();
    while (!step.done) { signal?.throwIfAborted(); step = steps.next(); }
    const resampled = step.value;
    analysedSeconds += resampled.length / PITCH_RATE;
    frames += Math.max(0, Math.floor((resampled.length - 320 - Math.ceil(PITCH_RATE / 70)) / 320) + 1);
    for (const point of pitchTrack(resampled)) if (Number.isFinite(point.hz) && point.hz >= 70 && point.hz <= 500) estimates.push(point.hz);
  }
  signal?.throwIfAborted();
  if (estimates.length < 10 || estimates.length < frames * 0.4) return;
  estimates.sort((a,b) => a-b);
  const q = (fraction: number) => estimates[Math.round((estimates.length - 1) * fraction)];
  const median = q(0.5);
  // A wide or inconsistent estimate is not enough to judge a register.
  if (q(0.75) > q(0.25) * 1.65) return;
  return { medianHz: Math.round(median), periodicFrames: estimates.length, analysedSeconds };
}

export function wantsDarkNarratorRegister(direction: string | undefined): boolean {
  return direction !== undefined && ['restrained','quiet','urgent','dark-escalating','dark-release'].includes(direction);
}

/** Only an explicitly dark narrator direction asks for a low register.
 * Do not interpret pitch as gender, emotional quality, or a retry instruction. */
export function darkNarratorRegisterWarning(direction: string | undefined, measurement: RegisterMeasurement | undefined): string | undefined {
  if (!wantsDarkNarratorRegister(direction) || !measurement || measurement.medianHz < 180) return;
  return `Gemessene Grundfrequenz im analysierten Erzählerausschnitt: ca. ${measurement.medianHz} Hz; eher hohe Lage für die gewünschte tiefe Regie. Keine automatische Stimmänderung. Tonhöhe allein bewertet keine Natürlichkeit oder Emotion.`;
}
