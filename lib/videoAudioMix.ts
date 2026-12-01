/** Conservative gains leave headroom for normalized PCM when one voice overlaps music. */
export function videoAudioGains(hasMusic: boolean, hasVoice: boolean) {
  return { music: hasMusic ? (hasVoice ? 0.22 : 0.85) : 0, voice: hasVoice ? (hasMusic ? 0.72 : 0.9) : 0 };
}

export interface VideoAudioTiming { offsetSec: number; durationSec: number; loop: boolean; }

/** Audio follows the same frame-aligned timeline as the video. Only music loops. */
export function videoAudioTiming(kind: 'music' | 'voice', bufferDuration: number, filmDuration: number, sceneStart = 0, sceneDuration = filmDuration): VideoAudioTiming {
  if (![bufferDuration, filmDuration, sceneStart, sceneDuration].every(Number.isFinite) || bufferDuration <= 0 || filmDuration <= 0 || sceneStart < 0 || sceneDuration <= 0 || sceneStart >= filmDuration) {
    throw new RangeError('Ungültige Audio-Timeline.');
  }
  if (kind === 'music') return { offsetSec: 0, durationSec: filmDuration, loop: bufferDuration < filmDuration };
  return { offsetSec: sceneStart, durationSec: Math.min(bufferDuration, sceneDuration, filmDuration - sceneStart), loop: false };
}

export function startVideoAudioSource(source: Pick<AudioBufferSourceNode, 'start'>, baseTime: number, timing: VideoAudioTiming): void {
  source.start(baseTime + timing.offsetSec, 0, timing.durationSec);
}
