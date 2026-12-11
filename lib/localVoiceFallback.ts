import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText, type SceneSpeech } from './sceneSpeech.ts';

import { findUniqueQwenRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';

export type LocalVoiceSwitch = 'device' | 'local' | 'piper';
export function isLocalVoiceSwitch(value: unknown): value is LocalVoiceSwitch {
  return value === 'device' || value === 'local' || value === 'piper';
}

type VoiceScene = SceneSpeech & { audioDataUrl?: string; voiceover?: { modelId: string; sourceText: string; castSignature?: string } };

type FallbackAsset = { id: string; type: string; url: string; modelId?: string; sourceText?: string; voiceLabel?: string };

/** A deliberate fallback retains completed mixes and explicit links. Recover
 * exact, unambiguous Qwen takes saved before a previous run could bind them.
 * Never guess a voice or issue another public speech request here. */
export function prepareLocalVoiceFallbackScenes<T extends VoiceScene>(scenes: readonly T[], assets: readonly FallbackAsset[] = []): T[] {
  return scenes.map(scene => {
    const turns = scene.speechTurns;
    if (!turns?.length) return scene;
    if (scene.audioDataUrl && scene.voiceover?.modelId === CAST_VOICE_MODEL &&
        scene.voiceover.castSignature === castSpeechSignature(turns) && scene.voiceover.sourceText === sceneSpeechText(scene)) return scene;
    let changed = false;
    const next = turns.map(turn => {
      if (turn.audioAssetId) return turn;
      // An explicit Gemini voice is not an implicit Qwen voice assignment.
      const ryan = turn.geminiVoice ? undefined : findUniqueQwenRoleTake(assets, turn, 'Ryan');
      const vivian = turn.geminiVoice ? undefined : findUniqueQwenRoleTake(assets, turn, 'Vivian');
      if (ryan && vivian) throw new Error(`Mehrdeutige Rollenaufnahme für ${turn.speakerId}. Bitte eine archivierte Aufnahme zuordnen.`);
      const archived = ryan ?? vivian;
      if (!archived && !turn.geminiVoice) return turn;
      changed = true;
      const { geminiVoice: _oldCloudVoice, ...localTurn } = turn;
      return archived ? { ...localTurn, audioAssetId: archived.id } : localTurn;
    });
    return changed ? { ...scene, speechTurns: next, audioDataUrl: undefined, voiceover: undefined } : scene;
  });
}

/** Keep broken explicit links fail-closed; local fallback is for missing takes. */
export function canSynthesizeUnboundTurn(turn: { speakerId: string; audioAssetId?: string; geminiVoice?: string }, cloudSynthesis: boolean, localFallback: boolean): boolean {
  return !turn.audioAssetId && (localFallback || (turn.geminiVoice ? cloudSynthesis : turn.speakerId === 'narrator'));
}
