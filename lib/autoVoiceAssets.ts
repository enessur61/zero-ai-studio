import { CAST_VOICE_MODEL, GEMINI_CAST_TTS_MODEL, castSpeechSignature, sceneSpeechText } from './sceneSpeech.ts';
import type { FilmSpeechTurn } from '../src/types/zero.ts';
import { DEVICE_PIPER_MODEL } from './devicePiperContract.ts';

export interface AssignableVoiceScene { narrationText: string; dialogueText?: string; speechTurns?: FilmSpeechTurn[]; audioDataUrl?: string; imageUrl?: string; videoUrl?: string; voiceover?: { modelId: string; sourceText: string; castSignature?: string }; }
export interface AssignableVoiceAsset { type: string; url: string; sourceText?: string; modelId?: string; voiceLabel?: string; }

export type VoiceModelPreference = 'local' | 'piper' | 'gemini' | 'qwen';

const selectedModelIds: Record<VoiceModelPreference, readonly string[]> = {
  local: ['Lokale deutsche Stimme (eSpeak NG)'],
  gemini: [GEMINI_CAST_TTS_MODEL],
  // Role-bound Qwen takes may only be matched through speechTurns, never by text alone.
  qwen: [],
  piper: ['Piper ONNX · de_DE-thorsten_cc0-medium (eigener ZERO-Worker)', DEVICE_PIPER_MODEL],
};

const normalized = (text: string) => text.trim().replace(/\s+/gu, ' ');

/** Only unambiguous exact text matches may fill empty voice slots. */
export function assignMatchingVoiceAssets<T extends AssignableVoiceScene>(scenes: readonly T[], assets: readonly AssignableVoiceAsset[], preferredVoice?: VoiceModelPreference): { scenes: T[]; assigned: number } {
  const matches = new Map<string, Map<string, AssignableVoiceAsset>>();
  for (const asset of assets) {
    if (asset.type !== 'audio' || !asset.sourceText || !asset.url || asset.url.startsWith('blob:')) continue;
    // Role recordings must never fill a generic scene slot by text alone.
    if (asset.modelId === 'Qwen3-TTS 0.6B ZeroGPU' || asset.voiceLabel?.startsWith('Qwen:')) continue;
    if (preferredVoice && !selectedModelIds[preferredVoice].includes(asset.modelId ?? '')) continue;
    const text = normalized(asset.sourceText);
    if (!text) continue;
    const urls = matches.get(text) ?? new Map<string, AssignableVoiceAsset>();
    urls.set(asset.url, asset);
    matches.set(text, urls);
  }
  let assigned = 0;
  const next = scenes.map(scene => {
    const text = normalized(sceneSpeechText(scene));
    if (scene.speechTurns?.length) {
      const currentCast = scene.audioDataUrl && scene.voiceover?.modelId === CAST_VOICE_MODEL &&
        scene.voiceover.castSignature === castSpeechSignature(scene.speechTurns) &&
        normalized(scene.voiceover.sourceText) === text;
      return currentCast ? scene : { ...scene, audioDataUrl: undefined, voiceover: undefined };
    }
    const urls = matches.get(text);
    if (scene.audioDataUrl) {
      if (!preferredVoice || !text || urls?.has(scene.audioDataUrl)) return scene;
      if (scene.voiceover && selectedModelIds[preferredVoice].includes(scene.voiceover.modelId)
          && normalized(scene.voiceover.sourceText) === text) return scene;
    }
    if (!urls || urls.size !== 1) {
      // Explicit voice selection applies only to the production copy. Keep the
      // original recording in the project assets; never play an unproven voice.
      return preferredVoice && scene.audioDataUrl && text
        ? { ...scene, audioDataUrl: undefined, voiceover: undefined, status: scene.imageUrl || scene.videoUrl ? 'Bild bereit' : 'Entwurf' }
        : scene;
    }
    assigned++;
    const [asset] = urls.values();
    const assignedScene = { ...scene, audioDataUrl: asset.url, status: scene.imageUrl ? 'Szenenbereit' : 'Audio bereit' };
    if (asset.modelId && asset.sourceText) assignedScene.voiceover = { modelId: asset.modelId, sourceText: asset.sourceText };
    else delete assignedScene.voiceover;
    return assignedScene;
  });
  return { scenes: next, assigned };
}
