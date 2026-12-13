import { readCastTimeline, sameCastTimeline } from './castTimeline.mjs';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechIdentity, sceneSpeechText } from './sceneSpeech.ts';
import { hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';
import { sameSceneVoice } from '../src/zero/compiler/persistedSceneContract.ts';

export interface VoiceCheckpoint {
  sceneId: string;
  speechIdentity: string;
  audioDataUrl: string;
  voiceover: NonNullable<FilmScene['voiceover']>;
}

type SnapshotProject = Pick<StudioProject, 'snapshots' | 'version'>;

/** A replacement is eligible only if the existing take, its speaker identity
 * and timing are already preserved in an unambiguous earlier project snapshot.
 * Never create/evict snapshots here or trust a client-supplied copy of a take. */
export function findVoiceReplacementSnapshot(project: SnapshotProject, scene: FilmScene, requestedId?: string): string | undefined {
  if (!hasAudioDataUrl(scene.audioDataUrl) || !Array.isArray(project.snapshots) || !Number.isSafeInteger(project.version)) return;
  // The next ordinary project save inserts one snapshot into the existing
  // 15-entry history. Never rely on the entry that save would evict.
  for (const snapshot of project.snapshots.slice(0, 14)) {
    if (!snapshot || typeof snapshot.id !== 'string' || !snapshot.id.trim() ||
        (requestedId !== undefined && requestedId !== snapshot.id) ||
        !Number.isSafeInteger(snapshot.version) || snapshot.version < 1 || snapshot.version >= project.version ||
        project.snapshots.filter(item => item?.id === snapshot.id).length !== 1 || !Array.isArray(snapshot.state?.scenes)) continue;
    const matches = snapshot.state.scenes.filter(item => item?.id === scene.id);
    if (matches.length === 1 && sameSceneVoice(matches[0], scene)) return snapshot.id;
  }
}

/** Never overwrite prior audio without server-owned snapshot evidence; do not
 * change timeline/role metadata through this endpoint. */
export function applyVoiceCheckpoint(scene: FilmScene, input: unknown): FilmScene {
  return applyCheckpoint(scene, input, false);
}

export function applySnapshotBackedVoiceCheckpoint(project: SnapshotProject, scene: FilmScene, input: unknown, snapshotId: unknown): FilmScene {
  if (typeof snapshotId !== 'string' || !findVoiceReplacementSnapshot(project, scene, snapshotId)) {
    throw new Error('Vorhandene Aufnahme bleibt erhalten. Kein eindeutiger Sicherungsnachweis für den Sprachersatz.');
  }
  return applyCheckpoint(scene, input, true);
}

function applyCheckpoint(scene: FilmScene, input: unknown, replacementBacked: boolean): FilmScene {
  if (!input || typeof input !== 'object') throw new Error('Ungültiger Sprach-Checkpoint.');
  const value = input as Partial<VoiceCheckpoint>;
  const voice = value.voiceover;
  const text = sceneSpeechText(scene);
  if (value.sceneId !== scene.id || value.speechIdentity !== sceneSpeechIdentity(scene) || !text ||
      !hasAudioDataUrl(value.audioDataUrl) ||
      !voice || typeof voice.modelId !== 'string' || !voice.modelId.trim() || voice.modelId.length > 200 ||
      voice.sourceText !== text || voice.sourceText.length > 5000) throw new Error('Sprach-Checkpoint passt nicht zur gespeicherten Szene.');
  if (scene.speechTurns?.length ? voice.modelId !== CAST_VOICE_MODEL || voice.castSignature !== castSpeechSignature(scene.speechTurns)
      : voice.modelId === CAST_VOICE_MODEL || voice.castSignature !== undefined) throw new Error('Sprecherrollen im Checkpoint stimmen nicht überein.');
  const castTimeline=voice.modelId===CAST_VOICE_MODEL?readCastTimeline(voice.castTimeline,scene.speechTurns):undefined;
  if(voice.castTimeline!==undefined&&!castTimeline)throw new Error('Ungültige Sprecher-Zeitdaten im Checkpoint.');
  if (scene.audioDataUrl) {
    if (scene.audioDataUrl === value.audioDataUrl && scene.voiceover?.modelId === voice.modelId &&
        scene.voiceover.sourceText === voice.sourceText && scene.voiceover.castSignature === voice.castSignature && sameCastTimeline(scene.voiceover.castTimeline,castTimeline,scene.speechTurns)) return scene;
    if (!replacementBacked) throw new Error('Vorhandene Aufnahme bleibt erhalten. Ersatz nur über reguläre Projektversion.');
  }
  return { ...scene, audioDataUrl: value.audioDataUrl, voiceover: { modelId: voice.modelId, sourceText: text,
    ...(voice.castSignature !== undefined ? { castSignature: voice.castSignature } : {}), ...(castTimeline?{castTimeline}:{}) }, status: 'Szenenbereit' };
}

export function createVoiceCheckpoint(scene: FilmScene): VoiceCheckpoint | undefined {
  if (!scene.audioDataUrl || !scene.voiceover) return;
  const checkpoint = { sceneId: scene.id, speechIdentity: sceneSpeechIdentity(scene), audioDataUrl: scene.audioDataUrl, voiceover: scene.voiceover };
  try { applyVoiceCheckpoint(scene, checkpoint); } catch { return undefined; }
  return checkpoint;
}
