import Interpolation from '../src/zero/vendor/tween/interpolation.ts';
import bezier from '../src/zero/vendor/bezier/easing.mjs';

const unit = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const walkTracks = {
  vorsichtig: { travel: [0, 0.10, 0.26, 0.56, 1], stride: [0.65, 0.7, 0.8, 0.9, 0.8], cadence: 0.75 },
  zielstrebig: { travel: [0, 0.42, 0.72, 0.92, 1], stride: [1.15, 1.3, 1.15, 0.85, 0.65], cadence: 1.35 },
};
export type WalkProfile = keyof typeof walkTracks;

/** Fixed, local renderer profiles; never execute arbitrary prompt data. */
export function resolveWalkProfile(context: string): WalkProfile | undefined {
  const matches = [...context.matchAll(/(?:^|[.!?\n]\s*)Gangart:\s*(vorsichtig|zielstrebig)(?=\s*[.!?\n]|\s*$)/giu)];
  const choices = new Set(matches.map(match => match[1].toLowerCase() as WalkProfile));
  return choices.size === 1 ? [...choices][0] : undefined;
}

/** Monotone, segment-bounded spatial interpolation and a separate gait track.
 * Equal-time keyframes span the existing scene; do not extend the cut. */
export function actorWalkTrack(progress: number, profile: WalkProfile) {
  const p = unit(progress), track = walkTracks[profile];
  const slot = Math.min(track.travel.length - 2, Math.floor(p * (track.travel.length - 1)));
  const travel = Math.max(track.travel[slot], Math.min(track.travel[slot + 1], Interpolation.CatmullRom(track.travel, p)));
  return { travel, stride: Interpolation.Linear(track.stride, p), cadence: track.cadence };
}

const softDissolve = bezier(0.42, 0, 0.58, 1);
const dramaticDissolve = bezier(0.65, 0, 0.85, 1);

/** Change opacity only inside an already authorized dissolve. Default and
 * conflicting cues keep the historic linear curve. No extra frames/layers. */
export function directedDissolve(progress: number, context = ''): number {
  const p = unit(progress);
  const matches = [...context.matchAll(/(?:^|[.!?\n]\s*)Überblendung:\s*(sanft|dramatisch)(?=\s*[.!?\n]|\s*$)/giu)];
  const choices = new Set(matches.map(match => match[1].toLowerCase()));
  if (choices.size !== 1) return p;
  return unit(choices.has('sanft') ? softDissolve(p) : dramaticDissolve(p));
}
