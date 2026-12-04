import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText, type SceneSpeech } from './sceneSpeech.ts';

export type LocalVoiceSwitch = 'device' | 'local';
export function isLocalVoiceSwitch(value: unknown): value is LocalVoiceSwitch {
  return value === 'device' || value === 'local';
}

type VoiceScene = SceneSpeech & { audioDataUrl?: string; voiceover?: { modelId: string; sourceText: string; castSignature?: string } };

/** A deliberate local fallback only changes unbound cloud voice selections in
 * incomplete mixes. Completed matching mixes and explicit role takes survive. */
export function prepareLocalVoiceFallbackScenes<T extends VoiceScene>(scenes: readonly T[]): T[] {
  return scenes.map(scene => {
    const turns = scene.speechTurns;
    if (!turns?.length) return scene;
    if (scene.audioDataUrl && scene.voiceover?.modelId === CAST_VOICE_MODEL &&
        scene.voiceover.castSignature === castSpeechSignature(turns) && scene.voiceover.sourceText === sceneSpeechText(scene)) return scene;
    let changed = false;
    const next = turns.map(turn => {
      if (turn.audioAssetId || !turn.geminiVoice) return turn;
      changed = true;
      const { geminiVoice: _oldCloudVoice, ...localTurn } = turn;
      return localTurn;
    });
    return changed ? { ...scene, speechTurns: next, audioDataUrl: undefined, voiceover: undefined } : scene;
  });
}

/** Keep broken explicit links fail-closed; local fallback is for missing takes. */
export function canSynthesizeUnboundTurn(turn: { speakerId: string; audioAssetId?: string; geminiVoice?: string }, cloudSynthesis: boolean, localFallback: boolean): boolean {
  return !turn.audioAssetId && (localFallback || (turn.geminiVoice ? cloudSynthesis : turn.speakerId === 'narrator'));
}
