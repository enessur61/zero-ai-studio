import { encodeKeyframes, KEYFRAME_CURVES, type KeyframeCurve, type Keyframes, type KeyframeRange } from './creativeKeyframes.mjs';
export const FOCUS_RANGES: readonly KeyframeRange[] = [[0,100],[0,100],[100,150]];
export const FOCUS_CHANNELS = ['Fokus X (%)','Fokus Y (%)','Zoom (%)'] as const;
export interface FocusKeyframeDraft { keys: Keyframes; curve: KeyframeCurve; }
export const MONTAGE_EFFECTS = ['', 'regen','schnee','funken','staub'] as const;
export const MONTAGE_LOOKS = ['', 'kühl','warm','düster'] as const;
export const MONTAGE_FINISHES = ['', 'vignette','lichtsaum'] as const;
export const MONTAGE_TRANSITIONS = ['', 'wischen links','wischen rechts','iris','schwarzblende'] as const;
export interface MontageDirection {
  focusKeys?: FocusKeyframeDraft;
  effect?: typeof MONTAGE_EFFECTS[number]; look?: typeof MONTAGE_LOOKS[number];
  finish?: typeof MONTAGE_FINISHES[number]; transition?: typeof MONTAGE_TRANSITIONS[number];
}
export function defaultFocusKeyframes(): FocusKeyframeDraft {
  return {keys:[[0,50,50,100],[100,50,50,125]],curve:'sanft'};
}
export function compileMontageDirection(shot: MontageDirection & { camera: string; rhythm?: string }): string {
  const cues: string[] = [];
  if (shot.focusKeys !== undefined) {
    if (!shot.focusKeys || shot.camera !== 'Statisch' || (shot.rhythm && shot.rhythm !== 'standard') || !KEYFRAME_CURVES.includes(shot.focusKeys.curve)) throw new Error('Fokus-Keyframes benötigen die eigene statische Kamerabasis.');
    cues.push(`Fokus-Keyframes: ${encodeKeyframes(shot.focusKeys.keys,FOCUS_RANGES,8)}. Fokus-Kurve: ${shot.focusKeys.curve}.`);
  }
  for (const [value, choices, label] of [
    [shot.effect,MONTAGE_EFFECTS,'Bildeffekt'], [shot.look,MONTAGE_LOOKS,'Farblook'],
    [shot.finish,MONTAGE_FINISHES,'Nachbearbeitung'], [shot.transition,MONTAGE_TRANSITIONS,'Bildwechsel'],
  ] as const) {
    if (value === undefined || value === '') continue;
    if (!(choices as readonly string[]).includes(value)) throw new Error(`Ungültige lokale Regie: ${label}.`);
    cues.push(`${label}: ${value}.`);
  }
  return cues.join(' ');
}
