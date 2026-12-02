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
