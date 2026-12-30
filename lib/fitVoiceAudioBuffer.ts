import { createCastFitTracker, type CastPlaybackClock, type CastTimeline } from './castTimeline.mjs';
import type { FittedVoiceTiming } from './videoAudioMix.ts';

/** Shorten slightly overlong speech using waveform-aligned overlapping blocks. */
export function fitVoiceAudioBuffer(
  context: Pick<BaseAudioContext, 'createBuffer'>,
  buffer: AudioBuffer,
  timing: FittedVoiceTiming,
  signal?: AbortSignal,
  verifiedCast?: CastTimeline,
  sourceMouth?: Uint8Array,
): { buffer: AudioBuffer; timing: FittedVoiceTiming; castClock?: CastPlaybackClock; mouthClock?: Uint8Array } {
  signal?.throwIfAborted();
  if (timing.playbackRate <= 1) return { buffer, timing };
  const { sampleRate, numberOfChannels } = buffer;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 ||
      !Number.isSafeInteger(buffer.length) || buffer.length < 1 ||
      !Number.isInteger(numberOfChannels) || numberOfChannels < 1 || numberOfChannels > 8 ||
      !Number.isFinite(buffer.duration) || Math.abs(buffer.duration * sampleRate - buffer.length) > 0.5 ||
      !Number.isFinite(timing.playbackRate) || !Number.isFinite(timing.durationSec) || timing.durationSec <= 0 ||
      !Number.isFinite(timing.sourceDurationSec) || timing.sourceDurationSec <= 0 ||
      !Number.isFinite(timing.sourceOffsetSec ?? 0) || (timing.sourceOffsetSec ?? 0) < 0) {
    throw new Error('Sprach-Zeitabgleich: ungültiger PCM-Sampletakt.');
  }
  const start = Math.floor((timing.sourceOffsetSec ?? 0) * sampleRate);
  const end = Math.min(buffer.length, start + Math.ceil(timing.sourceDurationSec * sampleRate));
  const outputLength = Math.floor(timing.durationSec * sampleRate);
  if (outputLength < 6 || end - start <= outputLength) return { buffer, timing };

  signal?.throwIfAborted();
  const inputChannels = Array.from({ length: numberOfChannels }, (_, index) => buffer.getChannelData(index));
  if (inputChannels.some(pcm => !(pcm instanceof Float32Array) || pcm.length !== buffer.length)) {
    throw new Error('Sprach-Zeitabgleich: ungültiger PCM-Sampletakt.');
  }
  const output = context.createBuffer(numberOfChannels, outputLength, sampleRate);
  if (output.sampleRate !== sampleRate || output.length !== outputLength || output.numberOfChannels !== numberOfChannels ||
      !Number.isFinite(output.duration) || Math.abs(output.duration * sampleRate - outputLength) > 0.5) {
    throw new Error('Sprach-Zeitabgleich: Ausgabe-Sampletakt stimmt nicht überein.');
  }
  const outputChannels = Array.from({ length: numberOfChannels }, (_, index) => output.getChannelData(index));
  if (outputChannels.some((pcm, i) => !(pcm instanceof Float32Array) || pcm.length !== outputLength ||
      inputChannels.some(input => input.buffer === pcm.buffer) ||
      outputChannels.slice(0, i).some(other => other.buffer === pcm.buffer))) {
    throw new Error('Sprach-Zeitabgleich: ungültiger Ausgabepuffer.');
  }
  const hop = Math.min(Math.floor(outputLength / 3), Math.max(2, Math.round(0.02 * sampleRate)));
  const window = hop * 2;
  const searchRadius = Math.max(1, Math.round(0.009 * sampleRate));
  const sampleStep = Math.max(1, Math.floor(sampleRate / 8000));
  const candidateStep = Math.max(1, Math.floor(sampleRate / 3000));
  const stride = (end - start) / outputLength;
  const tracker = verifiedCast && numberOfChannels === 1
    ? createCastFitTracker(verifiedCast, sampleRate, buffer.length, outputLength) : undefined;
  const mouthClock = tracker && sourceMouth instanceof Uint8Array && sourceMouth.length === buffer.length
    ? new Uint8Array(outputLength) : undefined;
  function recordSelection(offset: number, source: number, length: number, overlap: number) {
    tracker?.write(offset,source,length,overlap);
    if (!mouthClock || !sourceMouth) return;
    // Transport the exact same source blocks as the sound. A crossfade
    // between different phones/turns must not invent a single precise cue.
    for (let i=0; i<overlap; i++) {
      if (mouthClock[offset+i] !== sourceMouth[source+i]) mouthClock[offset+i]=0;
    }
    mouthClock.set(sourceMouth.subarray(source+overlap,source+length),offset+overlap);
  }

  for (let channel = 0; channel < numberOfChannels; channel++) {
    outputChannels[channel].set(inputChannels[channel].subarray(start, start + window));
  }

  recordSelection(0, start, window, 0);

  for (let offset = hop; offset < outputLength; offset += hop) {
    signal?.throwIfAborted();
    const length = Math.min(window, outputLength - offset);
    const target = Math.min(end - length, start + Math.round(offset * stride));
    let selected = target;
    if (length === window && offset + window < outputLength) {
      const first = Math.max(start, target - searchRadius);
      const last = Math.min(end - window, target + searchRadius);
      let energy = 0;
      let referenceChannel = 0;
      for (let channel = 0; channel < numberOfChannels; channel++) {
        let power = 0;
        for (let index = 0; index < hop; index += sampleStep) power += outputChannels[channel][offset + index] ** 2;
        if (power > energy) { energy = power; referenceChannel = channel; }
      }
      const input = inputChannels[referenceChannel];
      const reference = outputChannels[referenceChannel];
      if (energy > 1e-8) {
        const similarity = (candidate: number) => {
          let dot = 0, power = 0;
          for (let index = 0; index < hop; index += sampleStep) {
            const sample = input[candidate + index];
            dot += reference[offset + index] * sample;
            power += sample ** 2;
          }
          return power > 1e-8
            ? dot / Math.sqrt(energy * power) - 0.02 * Math.abs(candidate - target) / searchRadius
            : -Infinity;
        };
        let bestScore = similarity(target);
        for (let candidate = first; candidate <= last; candidate += candidateStep) {
          const score = similarity(candidate);
          if (score > bestScore) { bestScore = score; selected = candidate; }
        }
        const coarse = selected;
        for (let candidate = Math.max(first, coarse - candidateStep); candidate <= Math.min(last, coarse + candidateStep); candidate++) {
          const score = similarity(candidate);
          if (score > bestScore) { bestScore = score; selected = candidate; }
        }
      }
    } else {
      // Keep the end of the source recording, including the final phoneme.
      selected = end - length;
    }
    for (let channel = 0; channel < numberOfChannels; channel++) {
      const destination = outputChannels[channel];
      const input = inputChannels[channel];
      const overlap = Math.min(hop, length);
      for (let index = 0; index < overlap; index++) {
        const mix = (index + 1) / overlap;
        destination[offset + index] = destination[offset + index] * (1 - mix) + input[selected + index] * mix;
      }
      destination.set(input.subarray(selected + overlap, selected + length), offset + overlap);
    }
    recordSelection(offset, selected, length, Math.min(hop, length));
    if (offset + length === outputLength) break;
  }

  signal?.throwIfAborted();
  const castClock = tracker?.finish();
  return {
    buffer: output,
    ...(castClock ? { castClock } : {}),
    ...(castClock && mouthClock ? { mouthClock } : {}),
    timing: { ...timing, playbackRate: 1, sourceOffsetSec: 0, durationSec: output.duration, sourceDurationSec: output.duration },
  };
}
