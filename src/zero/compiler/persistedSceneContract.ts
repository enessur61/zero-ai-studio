import { readLocalCast } from '../memory/localCast.ts';
import { sameCastTimeline } from '../../../lib/castTimeline.mjs';
import type { FilmScene, StudioProject } from '../../../src/types/zero.ts';
import { sceneSpeechIdentity } from '../../../lib/sceneSpeech.ts';

/** Explicit visual and sound identity before any new clip work. Exclude status
 * and temporary video URLs; neither describes the intended media. */
export function sceneVisualIdentity(scene: FilmScene): string {
  return JSON.stringify([scene.title, scene.location, scene.timeOfDay, scene.cameraMovement,
    scene.characterIds, scene.soundCue, scene.imagePrompt, scene.videoPrompt]);
}
function sceneVoiceIdentity(scene: FilmScene): string {
  const voice = scene.voiceover;
  return JSON.stringify([sceneSpeechIdentity(scene),
    voice?.modelId ?? null, voice?.sourceText ?? null, voice?.castSignature ?? null]);
}
export function sameSceneVoice(previous: FilmScene, prepared: FilmScene): boolean {
  return previous.audioDataUrl === prepared.audioDataUrl && sceneVoiceIdentity(previous) === sceneVoiceIdentity(prepared) &&
    sameCastTimeline(previous.voiceover?.castTimeline,prepared.voiceover?.castTimeline,prepared.speechTurns);
}
export function samePreparedScene(previous: FilmScene, prepared: FilmScene): boolean {
  return previous.id === prepared.id && previous.index === prepared.index &&
    previous.durationSec === prepared.durationSec && previous.imageUrl === prepared.imageUrl &&
    previous.subtitleText === prepared.subtitleText && sceneVisualIdentity(previous) === sceneVisualIdentity(prepared) &&
    sameSceneVoice(previous, prepared);
}
export function assertPersistedSceneMedia(expected: FilmScene, saved: FilmScene, strict: boolean): void {
  if (sceneVisualIdentity(expected) !== sceneVisualIdentity(saved)) {
    throw new Error(`Bild-, Bewegungs- oder Tonregie in „${saved.title}“ wurde bei der Speicherung verändert. Kein Export gestartet.`);
  }
  if ((saved.imageUrl && saved.imageUrl !== expected.imageUrl) || (strict && expected.imageUrl && !saved.imageUrl)) {
    throw new Error(`Bildreferenz in „${saved.title}“ wurde bei der Speicherung verändert. Kein Export gestartet.`);
  }
  if (saved.audioDataUrl && !sameSceneVoice(expected, saved)) {
    throw new Error(`Stimmenidentität in „${saved.title}“ wurde bei der Speicherung verändert. Kein Export gestartet.`);
  }
}

/** Capture the immutable production brief before asynchronous service calls.
 * Scene timing, status, version and assets legitimately change during production.
 * Optional legacy consent flags are false unless explicitly enabled. */
export function productionProjectIdentity(project: StudioProject): string {
  const input = project.directorInput;
  const spec = project.productionSpecification;
  // JSONB reorders object properties. Compare the validated role values in
  // a fixed field order, preserving the ordered cast and every voice binding.
  const localCast = input?.localCast === undefined ? [] :
    [readLocalCast(input.localCast).map(({speakerId, voice}) => [speakerId, voice])];
  return JSON.stringify([project.title, project.logline, project.genre, project.characterIds,
    project.directorMode ?? null, project.directorVoice ?? null, project.directorLocalRoleFallback === true,
    input ? [input.idea, input.characterId, input.offlineOnly, input.generateImages, input.roleDialogue,
      input.mixProjectMusic, input.sendClipReferences === true, input.sendAudioReferences === true,
      input.allowOwnServerCpuMp4 === true, ...localCast, ...(input.localScore !== undefined ? [input.localScore] : []), ...(input.lipSyncScopeVersion !== undefined ? [['lipSyncScopeVersion', input.lipSyncScopeVersion]] : [])] : null,
    spec ? [spec.version, spec.durationSec, spec.aspectRatio, spec.language, spec.quality, spec.qualityExplicit,
      spec.requestedResolution, spec.styles, spec.styleSource, spec.excludedStyles,
      ...(spec.clipLayout === undefined ? [] : [['clipLayout', spec.clipLayout]])] : null]);
}
