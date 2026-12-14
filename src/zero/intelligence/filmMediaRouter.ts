import { createLazyReadinessCheck } from '../core/lazyReadiness.ts';
import { hasPositiveFilmInstruction } from './goalRouter.ts';
import { ZeroGpuModelUseUnavailableError } from '../../../lib/zeroGpuDiagnostics.ts';
import { describeDirectorSpeechShot, requiredNewDirectorVideoContracts } from '../compiler/lipSyncPlan.ts';
import type { DirectorLipSyncIntent } from '../../../lib/directorModelRouter.ts';
import { directorAudioAllowed } from '../../../lib/directorVoiceTools.ts';
import { ZERO_GPU_QUOTA_REQUIREMENTS } from '../../../lib/zeroGpuQuotaPolicy.ts';

/** New-production metadata routing only. The existing execution adapters,
 * provider authorization, quota reservation and job journals remain mandatory.
 * Never call this when resuming an existing signed project. */
export type DirectorAutomaticVoice = 'device' | 'piper' | 'gemini' | 'qwen';
type Signal = AbortSignal | undefined;

/** Match the workspace's default narration policy for a one-prompt film.
 * Only an explicit silent-film instruction suppresses speech. Reuse the
 * goal router's negation-aware matching: a rejected speech technique cannot
 * re-enable cloud cast, and a rejected silent film is not a silent request. */
export function requiresFilmSpeech(prompt: string): boolean {
  const text = prompt.normalize('NFKC');
  const explicitlySilent = hasPositiveFilmInstruction(text, /\b(?:ohne|kein(?:e[nsrm]?)?)\s+(?:(?:jede\p{L}*|gesprochen\p{L}*|hörbar\p{L}*|automatisch\p{L}*)\s+){0,2}(?:sprecher(?:stimme[n]?)?|erzähler(?:stimme[n]?)?|voice[- ]?over|sprache)\b/giu) ||
    hasPositiveFilmInstruction(text, /\b(?:als\s+)?stummfilm\b/giu);
  const explicitlySpoken = hasPositiveFilmInstruction(text, /\b(?:(?:mit|nur)\s+(?:(?:ein\p{L}*|zwei|drei|vier|mehrer\p{L}*|verschieden\p{L}*|getrennt\p{L}*|unterschiedlich\p{L}*|eigen\p{L}*|natürlich\p{L}*|emotional\p{L}*|deutsch\p{L}*|tief\p{L}*|dunkel\p{L}*|gesprochen\p{L}*)\s+){0,4}(?:dialog(?:e|en)?|sprecher(?:stimme[n]?)?|erzähler(?:stimme[n]?)?|voice[- ]?over|(?:rollen)?stimme[n]?)|mehrstimmen|mehrere[nr]?\s+stimmen)\b/giu);
  return !explicitlySilent || explicitlySpoken;
}

export interface NewDirectorMediaIntent {
  strictClips: boolean;
  audioAnimationPossible: boolean;
  requireAudioAnimation?: boolean;
  automaticVoice: boolean;
  /** Fresh explicit permission for ALL cast text (including narration) to
   * either of the two existing cloud speech services. Not saved role intent. */
  allowCloudCast: boolean;
}
export interface DirectorMediaProbes {
  video(signal?: AbortSignal): Promise<void>;
  videoQuotaFloor(model: NewFilmVideoModel, signal?: AbortSignal): Promise<void>;
  thorsten(signal?: AbortSignal): Promise<'device' | 'piper'>;
  gemini(signal?: AbortSignal): Promise<unknown>;
  qwen(signal?: AbortSignal): Promise<void>;
}

function checkCancellation(error: unknown, signal: Signal) {
  signal?.throwIfAborted();
  if (error instanceof Error && error.name === 'AbortError') throw error;
}

/** Prefer the existing authenticated free-tier status gate, then confirm the
 * Qwen contract and free quota. Both are observations before synthesis. */
export async function selectAutomaticCloudCast(probes: Pick<DirectorMediaProbes, 'gemini' | 'qwen'>, signal?: AbortSignal): Promise<'gemini' | 'qwen'> {
  signal?.throwIfAborted();
  try {
    const status = await probes.gemini(signal);
    signal?.throwIfAborted();
    if (status === 'eligible') return 'gemini';
  } catch (error) { checkCancellation(error, signal); }
  signal?.throwIfAborted();
  try {
    await probes.qwen(signal);
    signal?.throwIfAborted();
    return 'qwen';
  } catch (error) { checkCancellation(error, signal); }
  // Multi-voice consent is not permission to silently use one synthetic voice.
  throw new Error('ZERO AUTO Rollenstimmen: Keine bestätigte Gemini-Free- oder Qwen-ZeroGPU-Route mit ausreichender Freigabe und Kapazität. Kein Sprachauftrag gestartet; keine Ein-Stimmen-Ersetzung.');
}

/** A new strict text/image-to-video-only film necessarily needs LTX 2.3.
 * Check that route before spending text, image or speech quota. If audio-driven
 * animation is possible, check the least demanding quota floor before the
 * draft and review concrete routes once the shots exist. Local storyboards
 * need no video model or video quota. */
export async function preflightNewDirectorMedia(intent: NewDirectorMediaIntent, probes: DirectorMediaProbes, signal?: AbortSignal): Promise<DirectorAutomaticVoice | undefined> {
  signal?.throwIfAborted();
  if (intent.strictClips) {
    if (intent.requireAudioAnimation) {
      if (!intent.audioAnimationPossible) throw new Error('Lippenanimation benötigt freigegebene Bild- und Sprachreferenzen. Kein Auftrag gestartet.');
      await probes.videoQuotaFloor('ltx25audio', signal);
    } else if (intent.audioAnimationPossible) {
      const minimum = ZERO_GPU_QUOTA_REQUIREMENTS.ltx23 <= ZERO_GPU_QUOTA_REQUIREMENTS.ltx25audio ? 'ltx23' : 'ltx25audio';
      try {
        await probes.videoQuotaFloor(minimum, signal);
      } catch (error) {
        checkCancellation(error, signal);
        // Eligibility is model-specific. Never substitute an uncertain quota
        // or a provider failure. The saved plan still checks every required shot.
        if (!(error instanceof ZeroGpuModelUseUnavailableError)) throw error;
        await probes.videoQuotaFloor(minimum === 'ltx23' ? 'ltx25audio' : 'ltx23', signal);
      }
    } else await probes.video(signal);
    signal?.throwIfAborted();
  }
  if (!intent.automaticVoice) return undefined;
  if (intent.allowCloudCast) return selectAutomaticCloudCast(probes, signal);
  const engine = await probes.thorsten(signal);
  signal?.throwIfAborted();
  if (engine !== 'device' && engine !== 'piper') throw new Error('ZERO AUTO: Kein verifizierter Thorsten-Cache.');
  return engine;
}

export type NewFilmVideoModel = 'ltx23' | 'ltx25audio';
export type OptionalAudioRoute = 'audio' | 'separate-track';
type NewFilmZeroGpuModel = NewFilmVideoModel | 'qwen3tts';

/** Only structurally eligible visible-speaker shots enter this check. A
 * missing reference rules out audio-driven animation before role synthesis. */
export function planNewFilmSpeakerRoutes(input: {
  required: readonly NewFilmVideoModel[];
  lipSync: 'required' | 'excluded' | 'optional';
  audioAllowed: boolean;
  speakers: readonly { title: string; hasReference: boolean }[];
}) {
  if (!input.audioAllowed || input.lipSync === 'excluded') return { required: input.required, optionalAudio: false };
  const missing = input.speakers.find(shot => !shot.hasReference);
  if (missing && input.lipSync === 'required') {
    throw new Error(`„${missing.title}“: Für die angeforderte Lippenanimation fehlt ein verwendbares Szenenbild, Figurenporträt oder ein passender Vorgängerschnitt. Keine Rollenaufnahme gestartet.`);
  }
  const required = missing && !input.required.includes('ltx23') ? [...input.required, 'ltx23' as const] : input.required;
  return { required, optionalAudio: input.lipSync === 'optional' && input.speakers.some(shot => shot.hasReference) };
}

/** Resolve each shot before role synthesis, then deduplicate only the required
 * adapter probes. A forbidden shot never needs an audio reference or probe. */
export function planDirectorSceneVideoRoutes<T extends Parameters<typeof describeDirectorSpeechShot>[0] & { title: string }>(input: {
  scenes: readonly T[];
  intents: readonly (DirectorLipSyncIntent | undefined)[];
  sendClipReferences: boolean;
  sendAudioReferences: boolean;
  useVoice: boolean;
} & ({ phase: 'structure'; hasReference?: never } | { phase?: 'references'; hasReference: (scene: T, required: boolean) => boolean })): { required: NewFilmVideoModel[]; optionalAudio: boolean } {
  if (input.phase !== 'structure' && typeof input.hasReference !== 'function') throw new Error('Bildreferenzprüfung fehlt. Kein Auftrag gestartet.');
  if (input.scenes.length !== input.intents.length) throw new Error('Lippenanimationsregie passt nicht zum Szenenplan.');
  const required = new Set<NewFilmVideoModel>();
  let optionalAudio = false;
  for (const [index, scene] of input.scenes.entries()) {
    const intent = input.intents[index];
    if (intent !== 'required' && intent !== 'optional' && intent !== 'excluded') throw new Error('Unbekannte Lippenanimationsregie. Kein Auftrag gestartet.');
    const audioAllowed = directorAudioAllowed({ ...input, audioAnimationExcluded: intent === 'excluded' });
    const requiredContracts = requiredNewDirectorVideoContracts([scene], intent === 'required', audioAllowed);
    if (input.phase === 'structure') {
      requiredContracts.forEach(model => required.add(model));
      continue;
    }
    const shot = describeDirectorSpeechShot(scene, intent === 'required');
    const plan = planNewFilmSpeakerRoutes({
      required: requiredContracts,
      lipSync: intent, audioAllowed,
      speakers: audioAllowed && shot.singleActorDialogue ? [{ title: scene.title, hasReference: input.hasReference(scene, intent === 'required') }] : [],
    });
    plan.required.forEach(model => required.add(model));
    optionalAudio ||= plan.optionalAudio;
  }
  return { required: [...required], optionalAudio };
}

/** Repeated checks for the same model can share the preflight observation
 * within a new production. Never use this at an upload or submission gate. */
export function createNewFilmQuotaProbe(check: (model: NewFilmZeroGpuModel, signal?: AbortSignal) => Promise<void>) {
  const checks = new Map<NewFilmZeroGpuModel, ReturnType<typeof createLazyReadinessCheck>>();
  return (model: NewFilmZeroGpuModel, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    let existing = checks.get(model);
    if (!existing) {
      existing = createLazyReadinessCheck(active => check(model, active));
      checks.set(model, existing);
    }
    return existing(signal);
  };
}

/** New saved draft only. Review the compiler's mandatory contracts and, if
 * optional single-speaker shots exist, verify a usable adapter before speech
 * synthesis. The caller owns contract and quota checks, positive metadata
 * deduplication and the explicit separate-track permission. This observation
 * is request-local; actual reference inputs, archive identity and fresh
 * submission quota remain authoritative. Never run on resume. */
export async function reviewNewFilmVideoRoutes(
  plan: { required: readonly NewFilmVideoModel[]; optionalAudio: boolean },
  probes: {
    review: (models: readonly NewFilmVideoModel[], signal?: AbortSignal) => Promise<void>;
    optionalAudio: (signal?: AbortSignal) => Promise<OptionalAudioRoute>;
  },
  signal?: AbortSignal,
): Promise<OptionalAudioRoute | undefined> {
  signal?.throwIfAborted();
  const required = [...new Set(plan.required)];
  if (required.some(model => model !== 'ltx23' && model !== 'ltx25audio')) throw new Error('Unbekannter Video-Modellvertrag. Kein Auftrag gestartet.');
  if (required.length) await probes.review(required, signal);
  signal?.throwIfAborted();
  if (!plan.optionalAudio) return undefined;
  // Required audio has already passed the same contract; do not probe again.
  if (required.includes('ltx25audio')) return 'audio';
  const route = await probes.optionalAudio(signal);
  signal?.throwIfAborted();
  if (route !== 'audio' && route !== 'separate-track') throw new Error('Unbekannter Modellstatus. Kein Auftrag gestartet.');
  if (route === 'separate-track' && !required.includes('ltx23')) await probes.review(['ltx23'], signal);
  signal?.throwIfAborted();
  return route;
}

/** Check mandatory adapters before spending deferred image quota. Then check
 * actual reference availability and newly required routes before speech.
 * Only for new drafts: exact historical archive recovery must run first. */
export async function prepareNewFilmVideoRoutes<P>(project: P, io: {
  plan: (project: P, phase: 'structure' | 'references') => { required: readonly NewFilmVideoModel[]; optionalAudio: boolean };
  prepareImages: (project: P, signal?: AbortSignal) => Promise<P>;
  review: (models: readonly NewFilmVideoModel[], signal?: AbortSignal) => Promise<void>;
  optionalAudio: (signal?: AbortSignal) => Promise<OptionalAudioRoute>;
}, signal?: AbortSignal): Promise<{ project: P; optionalAudioRoute: OptionalAudioRoute | undefined }> {
  signal?.throwIfAborted();
  const checked = new Set<NewFilmVideoModel>();
  const review = async (models: readonly NewFilmVideoModel[], active?: AbortSignal) => {
    active?.throwIfAborted();
    const missing = models.filter(model => !checked.has(model));
    if (!missing.length) return;
    await io.review(missing, active);
    active?.throwIfAborted();
    missing.forEach(model => checked.add(model));
  };
  const probes = { review, optionalAudio: io.optionalAudio };
  const before = io.plan(project, 'structure');
  await reviewNewFilmVideoRoutes({ required: before.required, optionalAudio: false }, probes, signal);
  signal?.throwIfAborted();
  const prepared = await io.prepareImages(project, signal);
  signal?.throwIfAborted();
  const after = io.plan(prepared, 'references');
  const optionalAudioRoute = await reviewNewFilmVideoRoutes(after, probes, signal);
  return { project: prepared, optionalAudioRoute };
}
