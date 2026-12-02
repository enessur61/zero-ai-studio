import { sceneSpeechText } from './sceneSpeech.ts';

export interface AssignableVoiceScene { narrationText: string; dialogueText?: string; audioDataUrl?: string; imageUrl?: string; videoUrl?: string; }
export interface AssignableVoiceAsset { type: string; url: string; sourceText?: string; modelId?: string; }

export type VoiceModelPreference = 'local' | 'piper';

const selectedModelIds: Record<VoiceModelPreference, readonly string[]> = {
  local: ['Lokale deutsche Stimme (eSpeak NG)'],
  piper: ['Piper ONNX · de_DE-thorsten-medium (eigener ZERO-Worker)', 'piper-tts-de-worker'],
};

const normalized = (text: string) => text.trim().replace(/\s+/gu, ' ');

/** Only unambiguous exact text matches may fill empty voice slots. */
export function assignMatchingVoiceAssets<T extends AssignableVoiceScene>(scenes: readonly T[], assets: readonly AssignableVoiceAsset[], preferredVoice?: VoiceModelPreference): { scenes: T[]; assigned: number } {
  const matches = new Map<string, Set<string>>();
  for (const asset of assets) {
    if (asset.type !== 'audio' || !asset.sourceText || !asset.url || asset.url.startsWith('blob:')) continue;
    if (preferredVoice && !selectedModelIds[preferredVoice].includes(asset.modelId ?? '')) continue;
    const text = normalized(asset.sourceText);
    if (!text) continue;
    const urls = matches.get(text) ?? new Set<string>();
    urls.add(asset.url);
    matches.set(text, urls);
  }
  let assigned = 0;
  const next = scenes.map(scene => {
    const text = normalized(sceneSpeechText(scene));
    const urls = matches.get(text);
    if (scene.audioDataUrl && (!preferredVoice || !text || urls?.has(scene.audioDataUrl))) return scene;
    if (!urls || urls.size !== 1) {
      // Explicit voice selection applies only to the production copy. Keep the
      // original recording in the project assets; never play an unproven voice.
      return preferredVoice && scene.audioDataUrl && text
        ? { ...scene, audioDataUrl: undefined, status: scene.imageUrl || scene.videoUrl ? 'Bild bereit' : 'Entwurf' }
        : scene;
    }
    assigned++;
    return { ...scene, audioDataUrl: [...urls][0], status: scene.imageUrl ? 'Szenenbereit' : 'Audio bereit' };
  });
  return { scenes: next, assigned };
}
