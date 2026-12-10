import type { MusicParams } from './localAudioSynth.ts';

// Deterministic local composition, not neural music generation. Profiles use
// musical scale degrees so tempo, key and intensity remain editable.
export type LocalMusicStyle = 'suspense' | 'calm' | 'hopeful' | 'action' | 'sad';
const profiles = {
  suspense: { label: 'Spannung', bpm: 84, root: 40, scale: [0, 2, 3, 5, 7, 8, 10], degrees: [0, 5, 2, 6], brightness: .36, pulse: .68, bass: .75 },
  calm: { label: 'Ruhig', bpm: 68, root: 48, scale: [0, 2, 4, 5, 7, 9, 11], degrees: [0, 3, 5, 4], brightness: .40, pulse: .12, bass: .32 },
  hopeful: { label: 'Hoffnungsvoll', bpm: 104, root: 48, scale: [0, 2, 4, 5, 7, 9, 11], degrees: [0, 4, 5, 3], brightness: .75, pulse: .45, bass: .45 },
  action: { label: 'Action', bpm: 132, root: 38, scale: [0, 2, 3, 5, 7, 8, 10], degrees: [0, 6, 5, 4], brightness: .74, pulse: .94, bass: .8 },
  sad: { label: 'Melancholisch', bpm: 64, root: 45, scale: [0, 2, 3, 5, 7, 8, 10], degrees: [0, 5, 2, 3], brightness: .32, pulse: .18, bass: .45 },
} as const;

export const localMusicStyleLabel = (style: LocalMusicStyle) => profiles[style].label;

export function planLocalMusic(prompt: string, durationSec: number): { style: LocalMusicStyle; params: MusicParams } {
  const text = prompt.trim();
  if (!text || text.length > 1200) throw new Error('Lokale Komposition benötigt 1–1200 Zeichen.');
  if (!Number.isFinite(durationSec) || durationSec < 4 || durationSec > 60) throw new Error('Lokale Musikdauer muss zwischen 4 und 60 Sekunden liegen.');
  const words = text.toLowerCase();
  const matches: [LocalMusicStyle, RegExp][] = [
    ['suspense', /thriller|noir|horror|d[üu]ster|spannung|suspense|dark|mysteri|tension/gu],
    ['action', /action|episch|epic|kampf|battle|verfolgung|energetic|dramatisch/gu],
    ['calm', /ruhig|entspann|meditat|calm|peaceful|relax|sanft|ambient/gu],
    ['hopeful', /hoffnung|fröhlich|froehlich|optimis|uplifting|happy|joyful|bright/gu],
    ['sad', /traurig|melanchol|trauer|sad|sorrow|grief|sehnsucht|nostalg/gu],
  ];
  let style: LocalMusicStyle = 'calm';
  let score = 0;
  for (const [candidate, pattern] of matches) {
    const count = [...words.matchAll(pattern)].length;
    if (count > score) { style = candidate; score = count; }
  }
  const p = profiles[style];
  const requestedTempo = words.match(/\b(\d{1,3})\s*bpm\b/u)?.[1];
  const bpm = requestedTempo === undefined ? p.bpm : Math.min(160, Math.max(55, Number(requestedTempo)));
  return { style, params: {
    title: `ZERO Lokal · ${p.label}`, mood: `${p.label} · regelbasierte Instrumentalmusik`,
    bpm, rootMidi: p.root, scaleIntervals: [...p.scale], padBrightness: p.brightness,
    pulseIntensity: p.pulse, subBassLevel: p.bass, durationSec,
  } };
}

export interface LocalMusicBar {
  startSec: number;
  endSec: number;
  chordMidi: readonly number[];
  bassMidi: number;
  intensity: number;
}

export function arrangeLocalMusic(params: MusicParams, style: LocalMusicStyle): LocalMusicBar[] {
  const profile = profiles[style];
  if (!profile || !Number.isFinite(params.durationSec) || params.durationSec < 4 || params.durationSec > 60 ||
      !Number.isFinite(params.bpm) || params.bpm < 55 || params.bpm > 160 ||
      !Number.isInteger(params.rootMidi) || params.rootMidi < 33 || params.rootMidi > 57 ||
      params.scaleIntervals.length !== 7 || params.scaleIntervals[0] !== 0 ||
      params.scaleIntervals.some((value, i, scale) => !Number.isInteger(value) || value < 0 || value > 11 || (i > 0 && value <= scale[i - 1])) ||
      [params.padBrightness, params.pulseIntensity, params.subBassLevel].some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error('Ungültige Parameter für die lokale Komposition.');
  }
  const length = 240 / params.bpm;
  const count = Math.ceil(params.durationSec / length);
  const pitch = (degree: number) => params.rootMidi + params.scaleIntervals[degree % 7] + 12 * Math.floor(degree / 7);
  return Array.from({ length: count }, (_, index) => {
    const degree = profile.degrees[index % profile.degrees.length];
    const startSec = index * length;
    const endSec = Math.min(params.durationSec, (index + 1) * length);
    // Build toward the middle and release toward the ending. For very short
    // cues the master envelope supplies the entrance and exit.
    const position = (index + .5) / count;
    const intensity = .55 + .45 * Math.sin(Math.PI * position);
    return { startSec, endSec, chordMidi: [pitch(degree) + 12, pitch(degree + 2) + 12, pitch(degree + 4) + 12], bassMidi: pitch(degree) - 12, intensity };
  });
}
