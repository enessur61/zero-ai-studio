import { Easing } from '../src/zero/vendor/tween/easing.ts';

const unit = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
export type CameraTiming = 'standard' | 'linear' | 'sanft' | 'dramatisch';

/** Only explicit shot directives override the automatic camera profile. */
export function resolveCameraTiming(movement: string, context = ''): CameraTiming {
  const matches = [...context.matchAll(/(?:^|[.!?\n]\s*)Kameratempo:\s*(linear|sanft|dramatisch)(?=\s*[.!?\n]|\s*$)/giu)];
  const profiles = new Set(matches.map(match => match[1].toLowerCase()));
  if (profiles.size === 1) return [...profiles][0] as CameraTiming;
  if (profiles.size > 1) return 'standard';
  return movement === 'Langsamer Zoom-In' || movement === 'Sanfter Zoom-Out' ? 'sanft' : 'standard';
}

/** Dramatic shots hold the opening and closing composition, then travel
 * between them on a bounded cubic curve. No timeline duration is changed. */
export function cameraMotionProgress(progress: number, timing: CameraTiming): number {
  const p = unit(progress);
  switch (timing) {
    case 'linear': return p;
    case 'sanft': return Easing.Sinusoidal.InOut(p);
    case 'dramatisch': return Easing.Cubic.InOut(unit((p - 0.15) / 0.7));
    default: return p * p * (3 - 2 * p);
  }
}

/** The actor rig uses different physical beats: reach and settle, then
 * deliberate movement; surprise accelerates immediately and recovers softly. */
export const actorReachProgress = (progress: number) => Easing.Cubic.Out(unit(progress));
export const actorContactProgress = (progress: number) => Easing.Sinusoidal.InOut(unit(progress));
export const actorDoorProgress = (progress: number) => Easing.Cubic.InOut(unit(progress));
export const actorRecoilProgress = (progress: number) => Easing.Cubic.Out(unit(progress));
export const actorRecoveryProgress = (progress: number) => Easing.Sinusoidal.InOut(unit(progress));
