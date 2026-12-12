import { arrangeLocalMusic, planLocalMusic, type LocalMusicStyle } from './localMusicPlan.ts';
import { audioBufferToWavBlob, type MusicParams } from './localAudioSynth.ts';
import { inspectGeneratedStudioWav } from './studioWavQuality.ts';
import type { StudioProject } from '../src/types/zero.ts';

// A deliberately short, bounded production cue for the existing JSON-backed
// scheduler. Longer arrangements still belong to Music Studio's normal path.
export const STUDIO_SCORE_RATE = 24000;
export const STUDIO_SCORE_SECONDS = 4;
export const STUDIO_SCORE_FRAMES = STUDIO_SCORE_RATE * STUDIO_SCORE_SECONDS;
export const STUDIO_SCORE_BYTES = 44 + STUDIO_SCORE_FRAMES * 2;
export const STUDIO_SCORE_BASE64_LENGTH = Math.ceil(STUDIO_SCORE_BYTES / 3) * 4;

export function studioScorePlan(project: Pick<StudioProject, 'title' | 'genre' | 'scenes'>) {
  const clip = (value: unknown, length: number) => typeof value === 'string' ? value.slice(0, length) : '';
  // Use only bounded, authored mood hints. No inference, remote data or URL.
  const prompt = [clip(project.genre, 160), clip(project.title, 160),
    ...project.scenes.slice(0, 6).map(scene => clip(scene.title, 100))].join(' ').trim();
  return planLocalMusic(prompt || 'Instrumental', STUDIO_SCORE_SECONDS);
}

/** PCM rendering of the existing harmonic arrangement. No WebAudio device,
 * random seed, samples or provider needed. Envelopes avoid clicks and leave
 * headroom for dialogue. This is instrumental procedural audio, not neural. */
export async function renderStudioScore(params: MusicParams, style: LocalMusicStyle): Promise<Blob> {
  if (params.durationSec !== STUDIO_SCORE_SECONDS) throw new Error('Ungültige Musikmotiv-Dauer.');
  const bars = arrangeLocalMusic(params, style);
  const samples = new Float32Array(STUDIO_SCORE_FRAMES);
  const tau = 2 * Math.PI;
  const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
  const envelope = (t: number, span: number, attack: number, release: number) =>
    Math.max(0, Math.min(1, t / Math.min(attack, span * .25), (span - t) / Math.min(release, span * .4)));
  const beat = 60 / params.bpm;
  for (const bar of bars) {
    const start = Math.round(bar.startSec * STUDIO_SCORE_RATE);
    const end = Math.min(samples.length, Math.round(bar.endSec * STUDIO_SCORE_RATE));
    const span = (end - start) / STUDIO_SCORE_RATE;
    if (span <= 0) continue;
    const chord = bar.chordMidi.map(frequency);
    const bass = frequency(bar.bassMidi);
    for (let frame = start; frame < end; frame++) {
      const t = (frame - start) / STUDIO_SCORE_RATE;
      const pad = chord.reduce((sum, hz) => sum + Math.sin(tau * hz * t) +
        .12 * params.padBrightness * Math.sin(tau * hz * 2 * t), 0) * .075;
      const pulseIndex = Math.floor(t / (beat / 2));
      const pulseTime = t - pulseIndex * beat / 2;
      const pulseSpan = beat * .38;
      const pulse = (pulseIndex % 2 === 0 || style === 'action') && pulseTime < pulseSpan ?
        Math.sin(tau * chord[pulseIndex % chord.length] * 2 * pulseTime) *
          envelope(pulseTime, pulseSpan, .018, .10) * .10 * params.pulseIntensity : 0;
      const master = envelope(frame / STUDIO_SCORE_RATE, STUDIO_SCORE_SECONDS, .22, .45);
      samples[frame] = master * bar.intensity * (envelope(t, span, .10, .18) *
        (.15 * params.subBassLevel * Math.sin(tau * bass * t) + pad) + pulse * envelope(t, span, .02, .08));
    }
  }
  const blob = audioBufferToWavBlob({ length: samples.length, sampleRate: STUDIO_SCORE_RATE,
    numberOfChannels: 1, getChannelData: () => samples });
  await verifyStudioScore(blob);
  return blob;
}

export async function verifyStudioScore(blob: Blob) {
  const result = await inspectGeneratedStudioWav(blob, { frames: STUDIO_SCORE_FRAMES, channels: 1, sampleRate: STUDIO_SCORE_RATE });
  if (result.rms < .005 || result.peak > .7) throw new Error('Musikmotiv außerhalb der Signalgrenzen.');
  return result;
}

export function scoreBytesToBase64(bytes: Uint8Array): string {
  if (bytes.length !== STUDIO_SCORE_BYTES) throw new Error('Ungültige Musikmotiv-Größe.');
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 12288) chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 12288))));
  return chunks.join('');
}
