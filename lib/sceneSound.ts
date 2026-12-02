export type SceneSound = 'rain' | 'wind' | 'knock' | 'buzz';
export const SCENE_SOUND_SAMPLE_RATE = 16000;
export const SCENE_SOUND_DURATION_SEC = 1.6;
// One effect at most per scene; maintain headroom over the existing music/voice mix.
export const SCENE_SOUND_GAIN = 0.045;

export function resolveSceneSound(cue: string): SceneSound | null {
  const text = cue.toLocaleLowerCase('de-DE');
  if (/\b(kein\w*|ohne|stille|silent|no)\b/u.test(text)) return null;
  if (/(klopfen|klopft|knock)/u.test(text)) return 'knock';
  if (/(vibrier|vibration|buzz)/u.test(text)) return 'buzz';
  if (/(regen|rain)/u.test(text)) return 'rain';
  if (/(wind|windgeräusch|storm)/u.test(text)) return 'wind';
  return null;
}

/** Deterministic short sound-design accent. Not a sampled recording. */
export function renderSceneSound(kind: SceneSound): Float32Array {
  const rate = SCENE_SOUND_SAMPLE_RATE;
  const samples = new Float32Array(rate * SCENE_SOUND_DURATION_SEC);
  let seed = 1640531527, low = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low = low * 0.94 + noise * 0.06;
    let value = 0;
    if (kind === 'rain') value = (noise - low) * 0.55;
    else if (kind === 'wind') value = low * (0.65 + 0.35 * Math.sin(t * Math.PI * 1.3));
    else if (kind === 'buzz') {
      const pulse = t % 0.65;
      if (pulse < 0.28) value = Math.sin(t * 2 * Math.PI * 165) * Math.sin(Math.PI * pulse / 0.28) * 0.75;
    } else {
      for (const onset of [0.12, 0.48]) {
        const age = t - onset;
        if (age >= 0 && age < 0.25) value += (low * 0.4 + Math.sin(age * 2 * Math.PI * 98) * 0.6) * Math.exp(-age * 24) * Math.min(1, age * 500);
      }
    }
    const fade = Math.max(0, Math.min(1, t / 0.03, (samples.length - 1 - i) / (rate * 0.06)));
    samples[i] = Math.max(-1, Math.min(1, value * fade));
  }
  return samples;
}

/** Reusable periodic ambience, with the overlap blended into its loop seam.
 * Two short buffers for rain/wind, rather than a full-length film audio allocation.
 */
export function renderSceneSoundBed(kind: SceneSound): Float32Array {
  if (kind === 'buzz' || kind === 'knock') return renderSceneSound(kind);
  const rate = SCENE_SOUND_SAMPLE_RATE;
  const length = rate * 4, overlap = Math.round(rate * 0.2);
  const samples = new Float32Array(length + overlap);
  let seed = 1640531527, low = 0;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low = low * 0.94 + noise * 0.06;
    samples[i] = kind === 'rain' ? (noise - low) * 0.55
      : low * (0.65 + 0.35 * Math.sin(i / rate * Math.PI * 1.3));
  }
  for (let i = 0; i < overlap; i++) {
    const mix = i / (overlap - 1);
    samples[i] = samples[length + i] * (1 - mix) + samples[i] * mix;
  }
  return samples.subarray(0, length);
}

/** Ambience lasts throughout the authored scene; object effects remain one-shot. */
export function planSceneSound(kind: SceneSound, bufferDuration: number, filmDuration: number, sceneStart: number, sceneDuration: number) {
  if (![bufferDuration, filmDuration, sceneStart, sceneDuration].every(Number.isFinite) || bufferDuration <= 0 || filmDuration <= 0 || filmDuration > 1200 || sceneStart < 0 || sceneStart >= filmDuration || sceneDuration <= 0) throw new RangeError('Ungültige Geräusch-Timeline.');
  const ambient = kind === 'rain' || kind === 'wind';
  const available = Math.min(sceneDuration, filmDuration - sceneStart);
  const lead = ambient ? 0 : Math.min(0.2, available / 4);
  const durationSec = ambient ? available : Math.min(bufferDuration, SCENE_SOUND_DURATION_SEC, available - lead);
  const offsetSec = sceneStart + lead, end = offsetSec + durationSec;
  const attack = Math.min(ambient ? 0.25 : 0.008, durationSec / 3);
  const release = Math.min(ambient ? 0.4 : 0.015, durationSec / 3);
  return {
    timing: { offsetSec, durationSec, loop: ambient && durationSec > bufferDuration },
    points: [
      { timeSec: offsetSec, gain: 0 },
      { timeSec: offsetSec + attack, gain: SCENE_SOUND_GAIN },
      { timeSec: end - release, gain: SCENE_SOUND_GAIN },
      { timeSec: end, gain: 0 },
    ],
  };
}
