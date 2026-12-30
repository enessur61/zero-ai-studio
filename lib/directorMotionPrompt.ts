import { LTX_PROMPT_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import type { FilmScene } from '../src/types/zero.ts';
import { leadingFilmStyleDirections } from './filmStyleIntent.ts';

const continuationReference = 'Continue the reference frame naturally; preserve identity, clothes and lighting.';
const imageReference = 'Preserve character identity and clothing from the reference.';
const cameraDirections = {
  Statisch: 'The camera holds its framing throughout the shot.',
  'Langsamer Zoom-In': 'The camera slowly zooms in while keeping the main subject in frame.',
  'Sanfter Zoom-Out': 'The camera gently zooms out to reveal the surrounding space.',
  'Schwenk Links': 'The camera pans smoothly left on its existing axis.',
  'Schwenk Rechts': 'The camera pans smoothly right on its existing axis.',
  'Vertikaler Tilt': 'The camera tilts smoothly along the vertical axis.',
} satisfies Record<FilmScene['cameraMovement'], string>;
const authoredCamera = /\b(?:camera|kamera\p{L}*|zoom\p{L}*|schwenk\p{L}*|tilt\p{L}*|dolly|handheld|rack\s+focus|pan(?:s|ning)?\s+(?:left|right)|static\s+(?:frame|shot)|locked[- ]off)\b/iu;
const stripLocalRenderCue = (prompt: string) => prompt.replace(/Renderstil:\s*Figur 2D\./gi, '');

/** Only for unsaved strict drafts. Storing the composed motion preserves exact
 * signed inputs on later runs. Existing camera direction and full motion win. */
export function applyDirectorCameraDirection(videoPrompt: string, camera: FilmScene['cameraMovement']): string {
  const { rest } = leadingFilmStyleDirections(stripLocalRenderCue(videoPrompt));
  if (!/[\p{L}\p{N}]/u.test(rest) || authoredCamera.test(rest)) return videoPrompt;
  const motion = videoPrompt.trimEnd();
  const composed = motion + (/[.!?]$/u.test(motion) ? ' ' : '. ') + cameraDirections[camera];
  // The continuity frame needs the longest fixed reference instruction.
  return continuationReference.length + 2 + stripLocalRenderCue(composed).trimEnd().length <= LTX_PROMPT_MAX_CHARS
    ? composed : videoPrompt;
}

function buildCastReference(available: number, names: readonly string[], traits: readonly string[]) {
  const order = `Reference portraits are ordered left-to-right, top-to-bottom: ${names.map((name, index) => `Figur ${index + 1} (${name})`).join(', ')}`;
  const distinction = 'Keep each identity and clothing distinct.';
  const traitHeading = 'Preserve these stored visual traits by portrait order: ';
  const traitEntries = traits.flatMap((value, index) => value ? [`Figur ${index + 1}: ${value}`] : []);
  const assemble = (entries: readonly string[]) => [
    order, ...(entries.length ? [traitHeading + entries.join('; ')] : []), distinction,
  ].join('. ');
  const full = assemble(traitEntries);
  if (full.length <= available) return { text: full, shortened: false };

  // Keep the entire cell-to-character mapping before adding optional traits.
  // A partial mapping would leave the remaining reference cells unidentified.
  if (assemble([]).length > available) {
    if (order.length <= available) return { text: order, shortened: true };
    return { text: distinction.length <= available ? distinction : '', shortened: true };
  }
  const includedTraits: string[] = [];
  for (const entry of traitEntries) {
    if (assemble([...includedTraits, entry]).length > available) break;
    includedTraits.push(entry);
  }
  return { text: assemble(includedTraits), shortened: true };
}

/** Keep the existing provider prompt ordering and preserve its complete
 * movement instruction. A shortened supplementary reference is explicit. */
export function buildDirectorModelPrompt(
  scene: { videoPrompt: string; imagePrompt: string; location: string },
  image: boolean,
  continuesShot: boolean,
  referenceCharacterNames: readonly string[] = [],
  referenceCharacterTraits: readonly string[] = [],
) {
  const motion = stripLocalRenderCue(scene.videoPrompt);
  const baseReference = continuesShot ? continuationReference : image ? imageReference : '';
  const authoredMotion = leadingFilmStyleDirections(motion).rest;
  if (!/[\p{L}\p{N}]/u.test(authoredMotion)) throw new Error('KI-Animation benötigt eine konkrete Bewegungsanweisung.');
  const required = [baseReference, motion].filter(Boolean).join('. ').trim();
  if (required.length > LTX_PROMPT_MAX_CHARS) throw new Error('Bewegungsanweisung überschreitet das LTX-Promptlimit. Keine automatische Kürzung.');
  const castReference = image && !continuesShot && referenceCharacterNames.length
    ? buildCastReference(LTX_PROMPT_MAX_CHARS - required.length - 1, referenceCharacterNames, referenceCharacterTraits)
    : undefined;
  const reference = [baseReference, castReference?.text].filter(Boolean).join(' ');
  // The new hand-authored anime sheets repeat the same drawing, cast and
  // location in the still and the motion. One copy leaves room for acting
  // cues. A different or reordered still keeps its original prompt intact.
  const marker='Original Japanese 2D anime.';
  let cursor=0;
  const repeated=motion.includes(marker) && scene.imagePrompt.includes(marker) &&
    scene.imagePrompt.split(/(?<=[.!?])\s+/u).every(sentence=>{
      const start=motion.indexOf(sentence,cursor);
      if(start<0)return false;
      cursor=start+sentence.length;
      return true;
    });
  const full = [reference, motion, !repeated && scene.imagePrompt, !(repeated && motion.includes(scene.location)) && scene.location].filter(Boolean).join('. ').trim();
  const warnings = [];
  if (castReference?.shortened) warnings.push('Zusätzliche Figurenmerkmale oder Beschriftungen der Bildreferenz wurden wegen des LTX-Promptlimits gekürzt. Bewegungsanweisung bleibt vollständig.');
  if (full.length > LTX_PROMPT_MAX_CHARS) warnings.push('Zusätzliche Bild-/Ortsbeschreibung wurde wegen des LTX-Promptlimits gekürzt. Bewegungsanweisung bleibt vollständig.');
  return {
    prompt: full.length <= LTX_PROMPT_MAX_CHARS ? full : full.slice(0, LTX_PROMPT_MAX_CHARS).trimEnd(),
    ...(warnings.length && { warning: warnings.join(' ') }),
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
