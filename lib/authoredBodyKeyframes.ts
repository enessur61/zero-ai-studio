import { canAttachBvh, attachBvhCue } from './bvhMotionImport.mjs';
import { encodeKeyframes, readAuthoredBodyCue, BODY_KEYFRAME_RANGES, KEYFRAME_CURVES, type Keyframes, type KeyframeCurve } from './creativeKeyframes.mjs';
import { resolveNarrativeAction } from './narrativeActionIntent.ts';
import { usesNarrativeScene3d } from './narrativeScene3d.ts';
import type { FilmScene, StudioProject } from '../types/zero.ts';

export const BODY_CHANNELS = ['Neigung','Kniebeuge','Linke Hand X','Linke Hand Y','Linke Hand Z','Rechte Hand X','Rechte Hand Y','Rechte Hand Z','Linker Fuß X','Linker Fuß Y','Linker Fuß Z','Rechter Fuß X','Rechter Fuß Y','Rechter Fuß Z'] as const;
export const BODY_RANGES = BODY_KEYFRAME_RANGES;
export interface BodyKeyframeDraft { keys: Keyframes; curve: KeyframeCurve; }
const marker = 'ZERO Keyframe-Regie: v1.';
export function defaultBodyKeyframes(): BodyKeyframeDraft {
  const zero = [0,...Array(14).fill(0)];
  const pose = [50,10,12,-12,45,0,14,30,0,0,10,0,0,0,0];
  return {keys:[zero,pose,[100,...zero.slice(1)]],curve:'sanft'};
}
/** Only this editor's exact canonical suffix may be replaced. Existing BVH,
 * arbitrary/imported motion and procedural choreography stay untouched. */
export function authoredBodySource(prompt: string): { base: string; draft?: BodyKeyframeDraft } | undefined {
  if (typeof prompt !== 'string' || prompt.length > 8192) return undefined;
  if (!/ZERO Keyframe-Regie:/iu.test(prompt)) return {base:prompt};
  const source=readAuthoredBodyCue(prompt);
  return source ? {base:source.base,draft:{keys:source.keys,curve:source.curve}} : undefined;
}
export function canAuthorBodyKeys(scene: FilmScene, project: StudioProject | null | undefined): boolean {
  const source = authoredBodySource(scene.videoPrompt);
  const id=scene.characterIds?.[0];
  if (!source || /Körperspur-Kurve:|Ensemble:/iu.test(source.base) || !Number.isFinite(scene.durationSec) || scene.durationSec<=0 || scene.durationSec>1200 ||
      typeof id!=='string' || !id || id==='narrator' || id.trim()!==id) return false;
  const action = resolveNarrativeAction(source.base);
  const styles=[...source.base.matchAll(/Renderstil:/giu)];
  const context=[scene.title,scene.location,scene.timeOfDay,scene.subtitleText,scene.imagePrompt,source.base].filter(Boolean).join(' ');
  const local2d=/Renderstil:\s*Figur 2D\./u.test(source.base) && /flur|corridor|hallway|wohnung|apartment|tür|tuer|door|zimmer|room|küche|kitchen/iu.test(context);
  return canAttachBvh({...scene,videoPrompt:source.base},project ?? undefined) && (action==='walk'||action==='speak'||action==='reaction') &&
    styles.length===1 && (usesNarrativeScene3d(source.base) || local2d);
}
export function compileAuthoredBodyPrompt(scene: FilmScene, project: StudioProject | null | undefined, draft: BodyKeyframeDraft): string {
  if (!canAuthorBodyKeys(scene,project) || !draft || !KEYFRAME_CURVES.includes(draft.curve)) throw new Error('Diese Figurenszene ist nicht für lokale Keyframe-Regie freigegeben.');
  const source = authoredBodySource(scene.videoPrompt)!;
  return attachBvhCue(source.base, `Körperspur: ${encodeKeyframes(draft.keys,BODY_RANGES)}. Körperspur-Kurve: ${draft.curve}. ${marker}`);
}

/** Mood-driven editable pose offsets for the already-supported local action.
 * These are deliberately stylized gesture suggestions, not motion capture,
 * lip sync or a prediction of physical body dynamics. Foot offsets stay zero
 * so the existing rig retains its walking/contact solution. */
export function suggestBodyKeyframes(scene: FilmScene, project: StudioProject | null | undefined, mood: import('./localMusicPlan.ts').LocalMusicStyle): BodyKeyframeDraft {
  if (!canAuthorBodyKeys(scene, project)) throw new Error('Diese Figurenszene ist nicht für lokale Stimmungsregie freigegeben.');
  const profiles = {
    calm: { times: [32, 70], lean: 3, crouch: 2, gesture: 12, curve: 'sanft' },
    suspense: { times: [20, 72], lean: -9, crouch: 11, gesture: 22, curve: 'dramatisch' },
    hopeful: { times: [28, 62], lean: 6, crouch: 2, gesture: 35, curve: 'sanft' },
    action: { times: [18, 45, 76], lean: 14, crouch: 14, gesture: 42, curve: 'dramatisch' },
    sad: { times: [35, 83], lean: -5, crouch: 9, gesture: 8, curve: 'sanft' },
  } as const;
  if (!Object.hasOwn(profiles, mood)) throw new Error('Unbekannte lokale Stimmungsregie.');
  const profile = profiles[mood];
  const action = resolveNarrativeAction(authoredBodySource(scene.videoPrompt)!.base);
  const neutral = (time: number) => [time, ...Array<number>(14).fill(0)];
  const keys = [neutral(0), ...profile.times.map((time, index) => {
    const row = neutral(time);
    const side = index % 2 ? -1 : 1;
    const walking = action === 'walk';
    const intensity = walking ? .4 : action === 'speak' ? .7 : 1;
    row[1] = Math.round(profile.lean * (walking ? .5 : 1));
    row[2] = Math.round(profile.crouch * (walking ? .35 : 1));
    row[3] = Math.round(-profile.gesture * intensity * .35 * side);
    row[4] = Math.round(profile.gesture * intensity * (side > 0 ? 1 : .35));
    row[6] = Math.round(profile.gesture * intensity * .35 * side);
    row[7] = Math.round(profile.gesture * intensity * (side < 0 ? 1 : .35));
    return row;
  }), neutral(100)];
  const draft: BodyKeyframeDraft = { keys, curve: profile.curve };
  // Reuse the exact current scene/archive eligibility and canonical encoder.
  compileAuthoredBodyPrompt(scene, project, draft);
  return draft;
}
