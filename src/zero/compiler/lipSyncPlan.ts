import { mixedVisibleActor } from '../../../lib/actorReferenceTrack.ts';
import type { DirectorLipSyncIntent } from '../../../lib/directorModelRouter.ts';

/** Validate known prerequisites of an explicitly required lip-sync plan before
 * any new video request. Reference bytes, provider availability and exact
 * archive signatures must still be checked in the actual clip path. */
export function assertRequiredLipSyncPlan(input: {
  required: boolean;
  phase?: 'structure' | 'media';
  sendClipReferences: boolean;
  sendAudioReferences: boolean;
  useVoice: boolean;
  scenes: readonly { title: string; hasCharacterDialogue: boolean; singleActorDialogue: boolean; hasVoiceAudio: boolean }[];
}): void {
  if (!input.required) return;
  for (const scene of input.scenes) {
    if (!scene.hasCharacterDialogue) continue;
    if (!input.sendClipReferences || !input.sendAudioReferences || !input.useVoice ||
        !scene.singleActorDialogue || (input.phase !== 'structure' && !scene.hasVoiceAudio)) {
      throw new Error(`„${scene.title}“: Angeforderte Lippenanimation benötigt eine einzeln sichtbare sprechende Figur, eine vollständige Sprecheraufnahme sowie freigegebene Bild- und Audioreferenzen. Keine neuen Clips gestartet.`);
    }
  }
}

type SpeechShot = { characterIds?: readonly string[]; narrationText?: string; dialogueText?: string; speechTurns?: readonly { speakerId: string; text: string }[] };
const roleId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,100}$/u.test(id);

/** A valid explicit cast may describe a reaction shot or an empty room while
 * other characters speak from off screen. Do not equate any dialogue with
 * visible speech. Legacy drafts without explicit assignment remain conservative.
 * Optional/excluded historical routes retain their existing model selection. */
export function describeDirectorSpeechShot(scene: SpeechShot, required: boolean) {
  const ids = scene.characterIds, turns = scene.speechTurns;
  const actor = Array.isArray(ids) && ids.length === 1 && roleId(ids[0]) && ids[0] !== 'narrator' ? ids[0] : undefined;
  const validTurns = Array.isArray(turns) && turns.length > 0 && turns.length <= 12 && Array.from(turns).every(t => t && roleId(t.speakerId) && typeof t.text === 'string' && t.text.trim());
  // Malformed explicit role metadata must not become an off-screen exemption.
  const invalidTurns = turns !== undefined && (!Array.isArray(turns) || (turns.length > 0 && !validTurns));
  const hasDialogue = Boolean(scene.dialogueText?.trim() || (Array.isArray(turns) && turns.some(t => t?.speakerId !== 'narrator' && typeof t?.text === 'string' && t.text.trim())) || (required && invalidTurns));
  const soleActor = Boolean(actor && (turns?.length ? validTurns && turns.every(t => t.speakerId === actor) : !scene.narrationText?.trim() && scene.dialogueText?.trim()));
  const knownCast = Array.isArray(ids) && ids.length <= 16 && Array.from(ids).every(id => roleId(id) && id !== 'narrator') && new Set(ids).size === ids.length;
  const offscreenOnly = Boolean(knownCast && validTurns && turns!.some(t => t.speakerId !== 'narrator') && turns!.every(t => !ids!.includes(t.speakerId)));
  return {
    hasCharacterDialogue: hasDialogue && !(required && offscreenOnly),
    singleActorDialogue: !invalidTurns && (soleActor || Boolean(required && mixedVisibleActor(scene))),
    offscreenOnly,
  };
}

/** Apply the same per-scene structure/media gate at server and client. */
export function assertDirectorSceneLipSyncPlan<T extends SpeechShot & { title: string; hasVoiceAudio: boolean }>(input: {
  intents: readonly (DirectorLipSyncIntent | undefined)[];
  phase: 'structure' | 'media';
  sendClipReferences: boolean;
  sendAudioReferences: boolean;
  useVoice: boolean;
  scenes: readonly T[];
}): void {
  if (input.scenes.length !== input.intents.length) throw new Error('Lippenanimationsregie passt nicht zum Szenenplan.');
  assertRequiredLipSyncPlan({ ...input, required: true,
    scenes: input.scenes.filter((_scene, index) => input.intents[index] === 'required')
      .map(scene => ({ title: scene.title, ...describeDirectorSpeechShot(scene, true), hasVoiceAudio: scene.hasVoiceAudio })),
  });
}

/** New scoped productions must review all required role clocks before the
 * first clip request. Legacy/complete exact archive recovery stays separate. */
export function assertRequiredDirectorRoleClocks<T extends SpeechShot & { title: string }>(
  scenes: readonly T[], intents: readonly (DirectorLipSyncIntent | undefined)[], hasClock: (scene: T) => boolean,
): void {
  if (scenes.length !== intents.length) throw new Error('Lippenanimationsregie passt nicht zum Szenenplan.');
  for (const [index, scene] of scenes.entries()) {
    if (intents[index] === 'required' && describeDirectorSpeechShot(scene, true).hasCharacterDialogue && !hasClock(scene)) {
      throw new Error(`„${scene.title}“: Bestätigter Rollen-Sampletakt fehlt. Keine neuen Clips gestartet.`);
    }
  }
}

/** Server-side check for a new Director claim. Recovery of an already accepted
 * exact event and explicitly separate Video Studio requests do not use it. */
export function assertDirectorSceneClipModel(scene: SpeechShot, intent: DirectorLipSyncIntent | undefined, model: string): void {
  if (intent !== 'required' && intent !== 'optional' && intent !== 'excluded') throw new Error('Unbekannte Lippenanimationsregie.');
  const shot = describeDirectorSpeechShot(scene, intent === 'required');
  if (model === 'ltx25audio' && (intent === 'excluded' || !shot.singleActorDialogue || !shot.hasCharacterDialogue)) {
    throw new Error('Audiogesteuertes Modell widerspricht der gespeicherten Szenenregie.');
  }
  if (intent === 'required' && shot.hasCharacterDialogue && model !== 'ltx25audio') {
    throw new Error('Angeforderte Lippenanimation darf nicht durch einen normalen Videoclip ersetzt werden.');
  }
}

/** After a NEW draft has been saved, verify only unavoidable video contracts
 * before spending speech quota. Optional audio-driven shots can defer their
 * exact route until their real image/audio inputs exist. A resume must still
 * recover exact archive signatures and pending jobs before readiness checks. */
export type RequiredVideoContract = 'ltx23' | 'ltx25audio';
export function requiredNewDirectorVideoContracts(scenes: readonly SpeechShot[], required: boolean, audioAllowed: boolean): RequiredVideoContract[] {
  const models = new Set<RequiredVideoContract>();
  for (const scene of scenes) {
    const shot = describeDirectorSpeechShot(scene, required);
    if (required && shot.hasCharacterDialogue) {
      if (!shot.singleActorDialogue || !audioAllowed) throw new Error('Angeforderte Lippenanimation kann nicht sicher geplant werden.');
      models.add('ltx25audio');
    } else if (!audioAllowed || !shot.singleActorDialogue) models.add('ltx23');
  }
  return [...models];
}

export async function reviewNewDirectorVideoContracts(models: readonly RequiredVideoContract[], check: (model: RequiredVideoContract, signal?: AbortSignal) => Promise<void>, verified: Set<RequiredVideoContract>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  for (const model of models) {
    if (verified.has(model)) continue;
    await check(model, signal);
    signal?.throwIfAborted();
    verified.add(model);
  }
}
