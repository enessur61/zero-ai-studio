import { LTX_PROMPT_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import { leadingFilmStyleDirections } from './filmStyleIntent.ts';

/** Keep the existing provider prompt ordering and preserve its complete
 * movement instruction. A shortened supplementary reference is explicit. */
export function buildDirectorModelPrompt(
  scene: { videoPrompt: string; imagePrompt: string; location: string },
  image: boolean,
  continuesShot: boolean,
  referenceCharacterNames: readonly string[] = [],
  referenceCharacterTraits: readonly string[] = [],
) {
  const motion = scene.videoPrompt.replace(/Renderstil:\s*Figur 2D\./gi, '');
  const castReference = referenceCharacterNames.length ? [
    `Reference portraits are ordered left-to-right, top-to-bottom: ${referenceCharacterNames.map((name, index) => `Figur ${index + 1} (${name})`).join(', ')}`,
    referenceCharacterTraits.some(Boolean)
      ? `Preserve these stored visual traits by portrait order: ${referenceCharacterTraits.map((traits, index) => traits ? `Figur ${index + 1}: ${traits}` : '').filter(Boolean).join('; ')}`
      : '',
    'Keep each identity and clothing distinct.',
  ].filter(Boolean).join('. ') : '';
  const reference = continuesShot ? 'Continue the reference frame naturally; preserve identity, clothes and lighting.'
    : image ? ['Preserve character identity and clothing from the reference.', castReference].filter(Boolean).join(' ') : '';
  const authoredMotion = leadingFilmStyleDirections(motion).rest;
  if (!/[\p{L}\p{N}]/u.test(authoredMotion)) throw new Error('KI-Animation benötigt eine konkrete Bewegungsanweisung.');
  const essential = [reference, motion].filter(Boolean).join('. ').trim();
  if (essential.length > LTX_PROMPT_MAX_CHARS) throw new Error('Bewegungsanweisung überschreitet das LTX-Promptlimit. Keine automatische Kürzung.');
  const full = [reference, motion, scene.imagePrompt, scene.location].filter(Boolean).join('. ').trim();
  return {
    prompt: full.length <= LTX_PROMPT_MAX_CHARS ? full : full.slice(0, LTX_PROMPT_MAX_CHARS).trimEnd(),
    ...(full.length > LTX_PROMPT_MAX_CHARS && { warning: 'Zusätzliche Bild-/Ortsbeschreibung wurde wegen des LTX-Promptlimits gekürzt. Bewegungsanweisung bleibt vollständig.' }),
  };
}

/** Validate every strict motion instruction before synthesis, and again after
 * persistence. Reference-specific validation remains at actual tool selection. */
export function assertDirectorMotionPlan(scenes: readonly { videoPrompt: string; imagePrompt: string; location: string }[], signal?: AbortSignal): void {
  signal?.throwIfAborted();
  for (const scene of scenes) {
    signal?.throwIfAborted();
    buildDirectorModelPrompt(scene, false, false);
  }
}
