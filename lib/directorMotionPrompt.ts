import { LTX_PROMPT_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import { leadingFilmStyleDirections } from './filmStyleIntent.ts';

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
  const motion = scene.videoPrompt.replace(/Renderstil:\s*Figur 2D\./gi, '');
  const baseReference = continuesShot ? 'Continue the reference frame naturally; preserve identity, clothes and lighting.'
    : image ? 'Preserve character identity and clothing from the reference.' : '';
  const authoredMotion = leadingFilmStyleDirections(motion).rest;
  if (!/[\p{L}\p{N}]/u.test(authoredMotion)) throw new Error('KI-Animation benötigt eine konkrete Bewegungsanweisung.');
  const required = [baseReference, motion].filter(Boolean).join('. ').trim();
  if (required.length > LTX_PROMPT_MAX_CHARS) throw new Error('Bewegungsanweisung überschreitet das LTX-Promptlimit. Keine automatische Kürzung.');
  const castReference = image && !continuesShot && referenceCharacterNames.length
    ? buildCastReference(LTX_PROMPT_MAX_CHARS - required.length - 1, referenceCharacterNames, referenceCharacterTraits)
    : undefined;
  const reference = [baseReference, castReference?.text].filter(Boolean).join(' ');
  const full = [reference, motion, scene.imagePrompt, scene.location].filter(Boolean).join('. ').trim();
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
