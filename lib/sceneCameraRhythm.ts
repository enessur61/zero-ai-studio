import { SPEED_PRESETS, type SpeedPresetId } from './vendor/hyperframes/speedPresets.ts';
import { evaluateSpringEase } from './vendor/hyperframes/springEase.ts';
import { expInOut } from '../src/zero/vendor/d3-ease/exp.mjs';

export type CameraRhythm = (progress: number) => number;
const unit = (p: number) => Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0;
export const CAMERA_RHYTHMS = ['standard', 'montage', 'hero', 'zeitlupe', 'anlauf', 'auslauf', 'einschwingen', 'dramatisch'] as const;
export type CameraRhythmName = typeof CAMERA_RHYTHMS[number];
const names = { montage: 'montage', hero: 'hero', zeitlupe: 'slowmo-middle', anlauf: 'ramp-in', auslauf: 'ramp-out' } as const satisfies Record<string, SpeedPresetId>;

/** Integrate positive piecewise-linear preset rates, then normalize the total
 * to one. This remaps camera progress only; it is not source-video retiming. */
export function compileVisualRatePreset(id: SpeedPresetId): CameraRhythm {
  const points = SPEED_PRESETS.find(p => p.id === id)?.points;
  if (!points) throw new RangeError('Unbekannter Kamerarhythmus.');
  const segments: {start: number; span: number; rate: number; slope: number; before: number}[] = [];
  let total = 0;
  for (let i=1;i<points.length;i++) {
    const [start, rate] = points[i-1], [end, next] = points[i];
    const span = end-start;
    segments.push({start, span, rate, slope:(next-rate)/span, before:total});
    total += span*(rate+next)/2;
  }
  return progress => {
    const p = unit(progress);
    if (p === 0 || p === 1) return p;
    const s = segments.find(s => p <= s.start+s.span) ?? segments.at(-1)!;
    const t = Math.min(s.span, Math.max(0,p-s.start));
    return unit((s.before+s.rate*t+s.slope*t*t/2)/total);
  };
}

/** Explicit local-still camera cue only. Conflicts preserve existing pacing.
 * Spring blends bounded physical settling into the path, not into actor/audio time. */
export function compileSceneCameraRhythm(scene: { imageUrl?: string; videoUrl?: string; videoPrompt?: string }, strict = false): CameraRhythm | undefined {
  const cue = scene.videoPrompt;
  if (strict || !scene.imageUrl || scene.videoUrl || typeof cue !== 'string' || cue.length > 8192 || /\bKameratempo:/iu.test(cue)) return;
  const markers = [...cue.matchAll(/(?:^|[.!?\n]\s*)Kamerarhythmus:/giu)];
  if (markers.length !== 1 || (cue.match(/\bKamerarhythmus:/giu)?.length ?? 0) !== 1) return;
  const mode = cue.slice(markers[0].index + markers[0][0].length).match(/^[ \t]*(montage|hero|zeitlupe|anlauf|auslauf|einschwingen|dramatisch)(?=\s*[.!?\n]|\s*$)/iu)?.[1]?.toLowerCase();
  // Blend exponential easing with linear motion to avoid an abrupt camera
  // acceleration. The source clip, actors, audio and cut duration never change.
  if (mode === 'dramatisch') return value => { const p = unit(value); return p === 0 || p === 1 ? p : unit(.35 * p + .65 * expInOut(p)); };
  if (mode === 'einschwingen') return value => {
    const p = unit(value);
    return unit(.75*p+.25*evaluateSpringEase(p,.15));
  };
  if (mode && Object.hasOwn(names,mode)) return compileVisualRatePreset(names[mode as keyof typeof names]);
}
