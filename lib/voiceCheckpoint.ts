import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechIdentity, sceneSpeechText } from './sceneSpeech.ts';
import type { FilmScene } from '../src/types/zero.ts';

export interface VoiceCheckpoint {
  sceneId: string;
  speechIdentity: string;
  audioDataUrl: string;
  voiceover: NonNullable<FilmScene['voiceover']>;
}

/** Never replace prior audio or edit timeline/role metadata through a checkpoint. */
export function applyVoiceCheckpoint(scene: FilmScene, input: unknown): FilmScene {
  if (!input || typeof input !== 'object') throw new Error('Ungültiger Sprach-Checkpoint.');
  const value = input as Partial<VoiceCheckpoint>;
  const voice = value.voiceover;
  const text = sceneSpeechText(scene);
  if (value.sceneId !== scene.id || value.speechIdentity !== sceneSpeechIdentity(scene) || !text ||
      typeof value.audioDataUrl !== 'string' || !value.audioDataUrl.startsWith('data:audio/') ||
      !voice || typeof voice.modelId !== 'string' || !voice.modelId.trim() || voice.modelId.length > 200 ||
      voice.sourceText !== text || voice.sourceText.length > 5000) throw new Error('Sprach-Checkpoint passt nicht zur gespeicherten Szene.');
  if (scene.speechTurns?.length ? voice.modelId !== CAST_VOICE_MODEL || voice.castSignature !== castSpeechSignature(scene.speechTurns)
      : voice.modelId === CAST_VOICE_MODEL || voice.castSignature !== undefined) throw new Error('Sprecherrollen im Checkpoint stimmen nicht überein.');
  if (scene.audioDataUrl) {
    if (scene.audioDataUrl === value.audioDataUrl && JSON.stringify(scene.voiceover) === JSON.stringify(voice)) return scene;
    throw new Error('Vorhandene Aufnahme bleibt erhalten. Ersatz nur über reguläre Projektversion.');
  }
  return { ...scene, audioDataUrl: value.audioDataUrl, voiceover: { modelId: voice.modelId, sourceText: text,
    ...(voice.castSignature !== undefined ? { castSignature: voice.castSignature } : {}) }, status: 'Szenenbereit' };
}

export function createVoiceCheckpoint(scene: FilmScene): VoiceCheckpoint | undefined {
  if (!scene.audioDataUrl || !scene.voiceover) return;
  return { sceneId: scene.id, speechIdentity: sceneSpeechIdentity(scene), audioDataUrl: scene.audioDataUrl, voiceover: scene.voiceover };
}
