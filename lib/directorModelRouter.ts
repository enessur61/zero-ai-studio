import { LTX_SCENE_MIN_SECONDS, LTX_SCENE_MAX_SECONDS, LTX_PROMPT_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import { ZeroGpuContractUnavailableError } from './zeroGpuDiagnostics.ts';
import { directorAudioAllowed } from './directorVoiceTools.ts';
import { leadingFilmStyleDirections, sceneFilmStyles } from './filmStyleIntent.ts';

/** These are adapter contracts, not evidence of live quota or visual quality.
 * Other public demos do not have a verified full-scene timing contract. */
export const DIRECTOR_CLIP_CAPABILITIES = {
  ltx23: { input: 'text-or-image', maxSceneSec: LTX_SCENE_MAX_SECONDS, resolution: '512x768', availability: 'runtime-check-required' },
  ltx25audio: { input: 'image-and-audio', maxSceneSec: LTX_SCENE_MAX_SECONDS, resolution: '512p', availability: 'runtime-check-required' },
} as const;
export type DirectorClipModel = keyof typeof DIRECTOR_CLIP_CAPABILITIES;

interface SceneRouteInput {
  scene: { title: string; imagePrompt?: string; videoPrompt?: string };
  durationSec: number;
  sendClipReferences: boolean;
  sendAudioReferences: boolean;
  audioAnimationExcluded?: boolean;
  useVoice: boolean;
  singleActorDialogue: boolean;
  hasCharacterDialogue: boolean;
  hasImage: boolean;
  hasVoiceAudio: boolean;
  /** True only when the persisted film intent permits a separate dialogue track. */
  allowSeparateTrackWithoutImage?: boolean;
}

/** All detected styles can be expressed as prompt aesthetics, not native
 * capture/rigging/engine workflows. There is no measured style ranking yet.
 * Prefer the audio-capable adapter only for an explicitly authorized shot
 * with one visible speaker. The caller must still verify the public contract
 * before submission; never switch providers on quota or contract failure. */
export function routeDirectorClip(input: SceneRouteInput): {
  model: DirectorClipModel;
  styles: ReturnType<typeof sceneFilmStyles>;
  warning?: string;
} {
  if (!Number.isFinite(input.durationSec) || input.durationSec < LTX_SCENE_MIN_SECONDS || input.durationSec > LTX_SCENE_MAX_SECONDS) {
    throw new Error('Ungültige LTX-Produktionsdauer: 1 bis 10 Sekunden erforderlich.');
  }
  if (input.singleActorDialogue && !input.hasCharacterDialogue) throw new Error('Widersprüchliche Sprecherzuordnung. Kein Videoauftrag gestartet.');
  const styles = sceneFilmStyles(input.scene);
  const wantsAudio = directorAudioAllowed(input);
  if (wantsAudio && input.singleActorDialogue) {
    // A missing image is a local input limitation, not a failed GPU job.
    // The existing separate-track route is eligible only with an explicitly
    // permitted downgrade and a complete voice. Never guess lip-sync intent.
    if (!input.hasImage && input.hasVoiceAudio && input.allowSeparateTrackWithoutImage === true) {
      return { model: 'ltx23', styles, warning: 'Keine geeignete Bildreferenz für audiogesteuerte Animation. LTX 2.3 erzeugt den KI-Clip mit separater Dialogspur; Lippensynchronisation ist unbestätigt.' };
    }
    if (!input.hasImage || !input.hasVoiceAudio) throw new Error(`LTX Audio: Bildreferenz und vollständige Sprecheraufnahme für „${input.scene.title}“ erforderlich.`);
    return { model: 'ltx25audio', styles };
  }
  const warning = wantsAudio && input.hasCharacterDialogue
    ? 'Audiogesteuerte Animation ist nur für eine einzeln sichtbare sprechende Figur bestätigt. Diese Szene erhält normalen KI-Videoclip und die separate Tonspur; Lippensynchronisation ist unbestätigt.'
    : undefined;
  return { model: 'ltx23', styles, ...(warning && { warning }) };
}

/** Keep the existing provider prompt ordering and preserve its complete
 * movement instruction. A shortened supplementary reference is explicit. */
export function buildDirectorModelPrompt(scene: { videoPrompt: string; imagePrompt: string; location: string }, image: boolean, continuesShot: boolean) {
  const motion = scene.videoPrompt.replace(/Renderstil:\s*Figur 2D\./gi, '');
  const reference = continuesShot ? 'Continue the reference frame naturally; preserve identity, clothes and lighting.' : image ? 'Preserve character identity and clothing from the reference.' : '';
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

const lipSyncSignals = [
  /\b(?:lippen(?:bewegungen)?|mundbewegungen)\s+(?:(?:müssen|sollen|sollten)\s+)?(?:genau\s+)?(?:zur|zum|mit\s+der|mit\s+dem)\s+(?:gesprochenen\s+)?(?:stimme|dialog|sprache|ton|audio)\s+(?:passen|übereinstimmen|synchron\s+sein)/giu,
  /\b(?:lips|lip movements|mouth movements)\s+(?:(?:must|should|need to|have to)\s+)?(?:exactly\s+)?(?:match|follow|align with)\s+(?:the\s+)?(?:spoken\s+)?(?:dialogue|dialog|voice|speech|audio)\b/giu,
  /lippensynchron|lip[ -]?sync|mouth[ -]?sync|synchron\s+(?:zum\s+)?mund/giu,
  /synchronisier\p{L}*\s+(?:(?:die|seine|ihre)\s+)?(?:lippen|mundbewegungen)/giu,
  /(?:sync|synchroni[sz]\p{L}*)\s+(?:(?:the|his|her)\s+)?(?:lips|mouth movements)/giu,
  /mundbewegungen\s+(?:(?:müssen|sollen)\s+)?(?:zur|zum|mit dem)\s+(?:gesprochenen\s+)?(?:dialog|sprache|ton)\s+(?:passen|übereinstimmen|synchron sein)/giu,
  /mundbewegungen\s+synchron\s+(?:zur|zum|mit dem)\s+(?:gesprochenen\s+)?(?:dialog|sprache|ton)/giu,
];

const lipSyncExclusion =
  /\b(?:ohne|kein(?:e|en)?|nicht|without|no|not|do\s+not|don['’]t)\s+(?:(?:jede[nsr]?|any|automatisch\p{L}*|präzis\p{L}*|exakt\p{L}*|echt\p{L}*|perfekt\p{L}*|automatic|precise|exact|perfect|real)\s+){0,2}$/iu;

// Negative modal instructions place the negation inside the sentence rather
// than immediately before the action. "Need not" is optional, not prohibited.
const negativeLipSyncSignals = [
  /\b(?:lippen(?:bewegungen)?|mundbewegungen)\s+(?:sollen|sollten|dürfen)\s+nicht\s+(?:genau\s+)?(?:zur|zum|mit\s+der|mit\s+dem)\s+(?:gesprochenen\s+)?(?:stimme|dialog|sprache|ton|audio)\s+(?:passen|übereinstimmen|synchron\s+sein)/iu,
  /\b(?:lips|lip movements|mouth movements)\s+(?:must|should)\s+not\s+(?:exactly\s+)?(?:match|follow|align with)\s+(?:the\s+)?(?:spoken\s+)?(?:dialogue|dialog|voice|speech|audio)\b/iu,
];

/** An explicit positive request takes precedence over a scoped exclusion. */
export function directorLipSyncIntent(idea: string): 'required' | 'excluded' | 'optional' {
  let excluded = negativeLipSyncSignals.some(signal => signal.test(idea));
  for (const signal of lipSyncSignals) {
    for (const match of idea.matchAll(signal)) {
      // Negations of other requirements, such as "ohne Verzögerung", leave lip sync required.
      if (!lipSyncExclusion.test(idea.slice(Math.max(0, match.index - 80), match.index))) return 'required';
      excluded = true;
    }
  }
  return excluded ? 'excluded' : 'optional';
}

export function mayUseSeparateDialogueTrack(idea: string): boolean {
  return directorLipSyncIntent(idea) !== 'required';
}

export async function resolveDirectorAudioContract(
  check: () => Promise<void>,
  allowSeparateTrack: boolean,
  signal?: AbortSignal,
): Promise<'audio' | 'separate-track'> {
  signal?.throwIfAborted();
  try {
    await check();
    signal?.throwIfAborted();
    return 'audio';
  } catch (error) {
    signal?.throwIfAborted();
    if (allowSeparateTrack && error instanceof ZeroGpuContractUnavailableError) return 'separate-track';
    throw error;
  }
}
