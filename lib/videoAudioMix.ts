import { MAX_VOICE_PLAYBACK_RATE } from '../src/zero/core/mediaContracts.ts';
/** Conservative gains leave headroom for normalized PCM when one voice overlaps music. */
export function videoAudioGains(hasMusic: boolean, hasVoice: boolean) {
  return { music: hasMusic ? (hasVoice ? 0.22 : 0.85) : 0, voice: hasVoice ? (hasMusic ? 0.72 : 0.9) : 0 };
}

export interface VideoAudioTiming { offsetSec: number; durationSec: number; loop: boolean; sourceDurationSec?: number; sourceOffsetSec?: number; }

/** Audio follows the same frame-aligned timeline as the video. Only music loops. */
export function videoAudioTiming(kind: 'music' | 'voice', bufferDuration: number, filmDuration: number, sceneStart = 0, sceneDuration = filmDuration): VideoAudioTiming {
  if (![bufferDuration, filmDuration, sceneStart, sceneDuration].every(Number.isFinite) || bufferDuration <= 0 || filmDuration <= 0 || sceneStart < 0 || sceneDuration <= 0 || sceneStart >= filmDuration) {
    throw new RangeError('Ungültige Audio-Timeline.');
  }
  if (kind === 'music') return { offsetSec: 0, durationSec: filmDuration, loop: bufferDuration < filmDuration };
  return { offsetSec: sceneStart, durationSec: Math.min(bufferDuration, sceneDuration, filmDuration - sceneStart), loop: false };
}

export { MAX_VOICE_PLAYBACK_RATE };

export interface FittedVoiceTiming extends VideoAudioTiming {
  playbackRate: number;
  sourceDurationSec: number;
  truncatedSourceSec: number;
}

/** Fit speech without changing the saved timeline. Playback rate is bounded; excess speech is reported. */
export function fitVideoVoiceTiming(bufferDuration: number, filmDuration: number, sceneStart: number, sceneDuration: number): FittedVoiceTiming {
  const timing = videoAudioTiming('voice', bufferDuration, filmDuration, sceneStart, sceneDuration);
  if (filmDuration > 1200) throw new RangeError('Ungültige Audio-Timeline.');
  const available = Math.min(sceneDuration, filmDuration - sceneStart);
  const playbackRate = Math.min(MAX_VOICE_PLAYBACK_RATE, Math.max(1, bufferDuration / available));
  const sourceDurationSec = Math.min(bufferDuration, available * playbackRate);
  return {
    ...timing,
    durationSec: Math.min(available, sourceDurationSec / playbackRate),
    playbackRate,
    sourceDurationSec,
    truncatedSourceSec: Math.max(0, bufferDuration - sourceDurationSec),
  };
}

export function startVideoAudioSource(source: Pick<AudioBufferSourceNode, 'start'>, baseTime: number, timing: VideoAudioTiming): void {
  source.start(baseTime + timing.offsetSec, timing.sourceOffsetSec ?? 0, timing.sourceDurationSec ?? timing.durationSec);
}

/** Short edge fades prevent discontinuities when PCM is cut at scene boundaries.
 * Times are playback-clock seconds, not source seconds (which may be accelerated).
 */
export function voiceGainEnvelope(timing: VideoAudioTiming, gain: number): Array<{ timeSec: number; gain: number }> {
  const { offsetSec, durationSec, loop } = timing;
  if (!Number.isFinite(offsetSec) || offsetSec < 0 || !Number.isFinite(durationSec) || durationSec <= 0 ||
      !Number.isFinite(gain) || gain < 0 || gain > 1 || loop) throw new RangeError('Ungültige Sprecher-Automation.');
  const end = offsetSec + durationSec;
  if (!Number.isFinite(end) || end <= offsetSec) throw new RangeError('Ungültige Sprecher-Automation.');
  const attackEnd = offsetSec + Math.min(0.008, durationSec / 3);
  const releaseStart = end - Math.min(0.015, durationSec / 3);
  return [
    { timeSec: offsetSec, gain: 0 },
    { timeSec: attackEnd, gain },
    { timeSec: releaseStart, gain },
    { timeSec: end, gain: 0 },
  ];
}

export interface DecodedVoiceSamples {
  duration: number;
  sampleRate?: number;
  length?: number;
  numberOfChannels?: number;
  getChannelData?(channel: number): Float32Array;
}

/** Require a changing signal in the part of the recording the film will actually play. */
export function hasUsableVoiceSignal(buffer: AudioBuffer, timing: Pick<FittedVoiceTiming, 'sourceOffsetSec' | 'sourceDurationSec'> = { sourceDurationSec: buffer.duration }): boolean {
  const { sampleRate, length, numberOfChannels } = buffer;
  const start = Math.floor((timing.sourceOffsetSec ?? 0) * sampleRate);
  const end = Math.min(length, start + Math.ceil(timing.sourceDurationSec * sampleRate));
  const minimumActiveSamples = Math.ceil(0.02 * sampleRate);

  for (let channel = 0; channel < numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    let activeSamples = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let index = start; index < end; index++) {
      const sample = samples[index];
      if (Math.abs(sample) < 0.001 || !Number.isFinite(sample)) continue;
      activeSamples++;
      low = Math.min(low, sample);
      high = Math.max(high, sample);
      if (activeSamples >= minimumActiveSamples && high - low >= 0.002) return true;
    }
  }
  return false;
}

/** Estimate caption edges from actual PCM, without mistaking short background noise for speech. */
export function voiceCaptionWindow(buffer: Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>, timing: FittedVoiceTiming): { startSec: number; endSec: number } {
  const { sampleRate, numberOfChannels } = buffer;
  const start = Math.floor((timing.sourceOffsetSec ?? 0) * sampleRate);
  const end = Math.min(buffer.length, start + Math.ceil(timing.sourceDurationSec * sampleRate));
  const block = Math.max(1, Math.round(0.01 * sampleRate));
  const limit = Math.min(60, Math.floor((end - start) / (2 * block)));
  const channels = Array.from({ length: numberOfChannels }, (_, index) => buffer.getChannelData(index));

  function firstActiveBlock(from: number, direction: 1 | -1) {
    let sustained = 0;
    for (let index = 0; index < limit; index++) {
      const offset = from + direction * index * block;
      const active = channels.some(samples => {
        let low = Infinity;
        let high = -Infinity;
        for (let sample = offset; sample < offset + block; sample++) {
          low = Math.min(low, samples[sample]);
          high = Math.max(high, samples[sample]);
        }
        return high - low >= 0.008;
      });
      sustained = active ? sustained + 1 : 0;
      if (sustained === 2) return index - 1;
    }
    return 0;
  }
  const elapsed = (blocks: number) => blocks * block / sampleRate / timing.playbackRate;
  const startSec = elapsed(firstActiveBlock(start, 1));
  const endSec = timing.durationSec - elapsed(firstActiveBlock(end - block, -1));
  return { startSec, endSec };
}

export function fitDecodedVoiceTiming(buffer: DecodedVoiceSamples, filmDuration: number, sceneStart: number, sceneDuration: number, preserveCastClock = false): FittedVoiceTiming & { trimmedSilenceSec: number } {
  // A verified, fitting cast mix starts at sample zero. Even removing 14 ms
  // of room tone would cut its first measured span and discard all cue times.
  if (preserveCastClock && buffer.duration <= Math.min(sceneDuration, filmDuration - sceneStart)) {
    return { ...fitVideoVoiceTiming(buffer.duration, filmDuration, sceneStart, sceneDuration), trimmedSilenceSec: 0 };
  }
  const fit = fitVoiceWithQuietEdges(buffer, filmDuration, sceneStart, sceneDuration, 0.0001);
  if (fit.playbackRate === 1) return fit;
  // Recorded room tone or a TTS noise floor can mask the silence at either edge.
  // Use the higher threshold only if the entire take then fits at natural speed.
  const withRoomTone = fitVoiceWithQuietEdges(buffer, filmDuration, sceneStart, sceneDuration, 0.002);
  return withRoomTone.playbackRate === 1 && withRoomTone.truncatedSourceSec === 0 ? withRoomTone : fit;
}

/** Inspect bounded quiet edges across all channels, keeping 20ms before onset and 80ms at the tail. */
function fitVoiceWithQuietEdges(buffer: DecodedVoiceSamples, filmDuration: number, sceneStart: number, sceneDuration: number, quietPeak: number): FittedVoiceTiming & { trimmedSilenceSec: number } {
  const original = fitVideoVoiceTiming(buffer.duration, filmDuration, sceneStart, sceneDuration);
  const available = Math.min(sceneDuration, filmDuration - sceneStart);
  const rate = buffer.sampleRate ?? 0, length = buffer.length ?? 0, channels = buffer.numberOfChannels ?? 0;
  if (!Number.isInteger(rate) || rate < 1 || rate > 192000 ||
      !Number.isSafeInteger(length) || length < 1 || Math.abs(length / rate - buffer.duration) > 1 / rate ||
      !Number.isInteger(channels) || channels < 1 || channels > 8 || !buffer.getChannelData) {
    return { ...original, trimmedSilenceSec: 0 };
  }
  const headGuard = Math.ceil(0.02 * rate);
  const headScan = Math.min(Math.floor(0.75 * rate) + headGuard, length);
  let headQuiet = headScan;
  for (let channel = 0; channel < channels && headQuiet > headGuard; channel++) {
    const pcm = buffer.getChannelData(channel);
    if (pcm.length !== length) return { ...original, trimmedSilenceSec: 0 };
    let count = 0;
    while (count < headQuiet && Number.isFinite(pcm[count]) && Math.abs(pcm[count]) <= quietPeak) count++;
    headQuiet = count;
  }
  // Only trim when an actual onset was seen within the inspected window.
  const headTrim = headQuiet < headScan ? Math.max(0, headQuiet - headGuard) / rate : 0;
  const fitted = headTrim ? { ...fitVideoVoiceTiming(buffer.duration - headTrim, filmDuration, sceneStart, sceneDuration), sourceOffsetSec: headTrim } : original;
  const excess = buffer.duration - headTrim - available;
  const guard = Math.ceil(0.08 * rate);
  const maxTrim = Math.min(Math.floor(excess * rate + 1e-7), Math.floor(2 * rate), length - guard - 1);
  if (maxTrim <= 0) return { ...fitted, trimmedSilenceSec: 0 };
  const maxScan = Math.min(length, maxTrim + guard);
  let quiet = maxScan;
  for (let channel = 0; channel < channels && quiet > guard; channel++) {
    const pcm = buffer.getChannelData(channel);
    if (pcm.length !== length) return { ...fitted, trimmedSilenceSec: 0 };
    let count = 0;
    while (count < quiet) {
      const sample = pcm[length - 1 - count];
      if (!Number.isFinite(sample) || Math.abs(sample) > quietPeak) break;
      count++;
    }
    quiet = count;
  }
  const trimmedSilenceSec = Math.min(maxTrim, Math.max(0, quiet - guard)) / rate;
  if (!trimmedSilenceSec) return { ...fitted, trimmedSilenceSec: 0 };
  return { ...fitted, ...fitVideoVoiceTiming(buffer.duration - headTrim - trimmedSilenceSec, filmDuration, sceneStart, sceneDuration), trimmedSilenceSec };
}

/** A required voice recording must not be silently cut to make the video fit. */
export function assertCompleteVoiceTiming(timing: FittedVoiceTiming, required: boolean, sceneTitle: string): void {
  if (required && timing.truncatedSourceSec > 0.000001) {
    throw new Error(`Sprecheraufnahme „${sceneTitle}“ passt nicht vollständig in die Szene. Bitte Szenendauer verlängern oder Sprechertext kürzen; ZERO schneidet Pflicht-Sprecheraufnahmen nicht ab.`);
  }
}

/** Release soundtrack ducking only during proven near-silent interior pauses
 * of the actual fitted voice PCM. This is not speech recognition or editing:
 * preserve the old outer voice window, protect all channels and short pauses,
 * and fall back to the original span for unsupported or ambiguous input. */
export function speechDuckSpans(
  buffer: Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>,
  timing: FittedVoiceTiming,
  window: { startSec: number; endSec: number },
  signal?: AbortSignal,
): Array<{ offsetSec: number; durationSec: number }> {
  signal?.throwIfAborted();
  const margin = 0.06;
  const begin = Math.max(0, window.startSec - margin);
  const end = Math.min(timing.durationSec, window.endSec + margin);
  const fallback = [{ offsetSec: timing.offsetSec + begin, durationSec: end - begin }];
  const { sampleRate: rate, length, numberOfChannels: channels } = buffer;
  const speed = timing.playbackRate, sourceOffset = timing.sourceOffsetSec ?? 0;
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 ||
      !Number.isSafeInteger(length) || length < 1 || !Number.isInteger(channels) || channels < 1 || channels > 8 ||
      !Number.isFinite(speed) || speed < 1 || speed > MAX_VOICE_PLAYBACK_RATE || timing.loop ||
      !Number.isFinite(sourceOffset) || sourceOffset < 0 || !Number.isFinite(timing.sourceDurationSec) || timing.sourceDurationSec <= 0 ||
      !Number.isFinite(begin) || !Number.isFinite(end) || end - begin < 1 ||
      !Number.isFinite(timing.offsetSec) || timing.offsetSec < 0) return fallback;
  const from = Math.ceil((sourceOffset + begin * speed) * rate);
  const to = Math.floor((sourceOffset + end * speed) * rate);
  if (from < 0 || to > length || to <= from || (to - from) * channels > 12_000_000 ||
      to > Math.ceil((sourceOffset + timing.sourceDurationSec) * rate)) return fallback;
  const pcm = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  if (pcm.some(data => data.length !== length)) return fallback;
  const quietPeak = 0.0001;
  const minimum = Math.ceil(rate * speed); // >= 1 second on the playback clock
  const results: typeof fallback = [];
  let quietStart = -1, cursor = begin;
  for (let i = from; i < to; i++) {
    if ((i & 65535) === 0) signal?.throwIfAborted();
    let quiet = true;
    for (const data of pcm) {
      const sample = data[i];
      if (!Number.isFinite(sample)) return fallback;
      if (Math.abs(sample) > quietPeak) quiet = false;
    }
    if (quiet) {
      if (quietStart < 0) quietStart = i;
      continue;
    }
    // Do not change the outer window or release on incomplete/edge pauses.
    if (quietStart > from && i - quietStart >= minimum) {
      const releaseFrom = Math.max(cursor, (quietStart / rate - sourceOffset) / speed + margin);
      const duckAgain = Math.min(end, (i / rate - sourceOffset) / speed - margin);
      if (releaseFrom > cursor && duckAgain < end && duckAgain - releaseFrom > 0.63) {
        results.push({ offsetSec: timing.offsetSec + cursor, durationSec: releaseFrom - cursor });
        if (results.length >= 32) return fallback;
        cursor = duckAgain;
      }
    }
    quietStart = -1;
  }
  signal?.throwIfAborted();
  if (!results.length) return fallback;
  results.push({ offsetSec: timing.offsetSec + cursor, durationSec: end - cursor });
  return results;
}
