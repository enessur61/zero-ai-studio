export type AdditionalSceneSound = 'heartbeat' | 'thunder' | 'door-slam';

/** Bounded, deterministic synthesized accents; not recordings of real objects. */
export function renderAdditionalSceneSound(kind: AdditionalSceneSound, rate: number, duration: number): Float32Array {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 48000 || !Number.isFinite(duration) || duration <= 0 || duration > 4) throw new RangeError('Ungültiges Sounddesign-Format.');
  const samples = new Float32Array(Math.round(rate * duration));
  let seed = 1640531527, low = 0, rumble = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low = low * 0.96 + noise * 0.04;
    rumble = rumble * 0.995 + noise * 0.005;
    let value = 0;
    if (kind === 'heartbeat') {
      for (const onset of [0.12, 0.29, 0.87, 1.04]) {
        const age = t - onset;
        if (age >= 0 && age < 0.22) value += Math.sin(age * Math.PI * 2 * (onset === 0.29 || onset === 1.04 ? 57 : 43)) * Math.exp(-age * 21) * Math.min(1, age * 160) * 0.8;
      }
    } else if (kind === 'thunder') {
      const attack = Math.min(1, t / 0.12);
      value = (low * 2.2 + rumble * 3 + Math.sin(t * Math.PI * 2 * 37) * 0.12) * attack * Math.exp(-t * 1.6);
    } else if (kind === 'door-slam') {
      const age = t - 0.1;
      if (age >= 0) value = (Math.sin(age * Math.PI * 2 * 72) * 0.5 + low * 1.8 + (noise - low) * 0.25) * Math.exp(-age * 12) * Math.min(1, age * 600);
    }
    const fade = Math.max(0, Math.min(1, t / 0.015, (samples.length - 1 - i) / (rate * 0.05)));
    samples[i] = Math.max(-1, Math.min(1, value * fade));
  }
  return samples;
}
