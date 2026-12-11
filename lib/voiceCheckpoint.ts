import { readCastTimeline, sameCastTimeline } from './castTimeline.mjs';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechIdentity, sceneSpeechText } from './sceneSpeech.ts';
import { hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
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
    throw new Error('Vorhandene Aufnahme bleibt erhalten. Ersatz nur über reguläre Projektversion.');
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
