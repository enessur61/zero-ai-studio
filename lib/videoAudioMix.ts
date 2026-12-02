/** Conservative gains leave headroom for normalized PCM when one voice overlaps music. */
export function videoAudioGains(hasMusic: boolean, hasVoice: boolean) {
  return { music: hasMusic ? (hasVoice ? 0.22 : 0.85) : 0, voice: hasVoice ? (hasMusic ? 0.72 : 0.9) : 0 };
}

export interface VideoAudioTiming { offsetSec: number; durationSec: number; loop: boolean; sourceDurationSec?: number; }

/** Audio follows the same frame-aligned timeline as the video. Only music loops. */
export function videoAudioTiming(kind: 'music' | 'voice', bufferDuration: number, filmDuration: number, sceneStart = 0, sceneDuration = filmDuration): VideoAudioTiming {
  if (![bufferDuration, filmDuration, sceneStart, sceneDuration].every(Number.isFinite) || bufferDuration <= 0 || filmDuration <= 0 || sceneStart < 0 || sceneDuration <= 0 || sceneStart >= filmDuration) {
    throw new RangeError('Ungültige Audio-Timeline.');
  }
  if (kind === 'music') return { offsetSec: 0, durationSec: filmDuration, loop: bufferDuration < filmDuration };
  return { offsetSec: sceneStart, durationSec: Math.min(bufferDuration, sceneDuration, filmDuration - sceneStart), loop: false };
}

export const MAX_VOICE_PLAYBACK_RATE = 1.15;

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
  source.start(baseTime + timing.offsetSec, 0, timing.sourceDurationSec ?? timing.durationSec);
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
