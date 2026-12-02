import { sceneSpeechText } from './sceneSpeech.ts';

export interface AssignableVoiceScene { narrationText: string; dialogueText?: string; audioDataUrl?: string; imageUrl?: string; }
export interface AssignableVoiceAsset { type: string; url: string; sourceText?: string; }

const normalized = (text: string) => text.trim().replace(/\s+/gu, ' ');

/** Only unambiguous exact text matches may fill empty voice slots. */
export function assignMatchingVoiceAssets<T extends AssignableVoiceScene>(scenes: readonly T[], assets: readonly AssignableVoiceAsset[]): { scenes: T[]; assigned: number } {
  const matches = new Map<string, Set<string>>();
  for (const asset of assets) {
    if (asset.type !== 'audio' || !asset.sourceText || !asset.url || asset.url.startsWith('blob:')) continue;
    const text = normalized(asset.sourceText);
    if (!text) continue;
    const urls = matches.get(text) ?? new Set<string>();
    urls.add(asset.url);
    matches.set(text, urls);
  }
  let assigned = 0;
  const next = scenes.map(scene => {
    if (scene.audioDataUrl) return scene;
    const urls = matches.get(normalized(sceneSpeechText(scene)));
    if (!urls || urls.size !== 1) return scene;
    assigned++;
    return { ...scene, audioDataUrl: [...urls][0], status: scene.imageUrl ? 'Szenenbereit' : 'Audio bereit' };
  });
  return { scenes: next, assigned };
}
