import { sceneSpeechText } from './sceneSpeech.ts';
import { assignMatchingVoiceAssets, blockedAutomaticAssetUrls, type AssignableVoiceAsset, type AssignableVoiceScene, type VoiceModelPreference } from './autoVoiceAssets.ts';
import { prepareEditorVoiceTiming } from './editorVoiceTiming.ts';

export interface ProductionMediaScene extends AssignableVoiceScene {
  id: string;
  durationSec: number;
  imagePrompt: string;
  videoUrl?: string;
  subtitleText?: string;
}

const normalized = (text: string) => text.trim().replace(/\s+/gu, ' ');

/** Only complete source prompts, never shortened asset titles, identify images. */
export function assignMatchingProjectMedia<T extends ProductionMediaScene>(scenes: readonly T[], assets: readonly AssignableVoiceAsset[], preferredVoice?: VoiceModelPreference, protectedIds: ReadonlySet<string> = new Set()) {
  const blocked = blockedAutomaticAssetUrls(assets, 'image');
  const images = new Map<string, Set<string>>();
  for (const asset of assets) {
    if (asset.type !== 'image' || !asset.sourceText || !asset.url || asset.url.startsWith('blob:') || blocked.has(asset.url)) continue;
    const prompt = normalized(asset.sourceText);
    if (!prompt) continue;
    const urls = images.get(prompt) ?? new Set<string>();
    urls.add(asset.url);
    images.set(prompt, urls);
  }
  let imagesAssigned = 0;
  const withImages = scenes.map(scene => {
    if (scene.imageUrl || protectedIds.has(scene.id)) return scene;
    const urls = images.get(normalized(scene.imagePrompt));
    if (!urls || urls.size !== 1) return scene;
    imagesAssigned++;
    return { ...scene, imageUrl: [...urls][0], status: scene.audioDataUrl || scene.videoUrl ? 'Szenenbereit' : 'Bild bereit' };
  });
  const voices = assignMatchingVoiceAssets<T>(withImages, assets, preferredVoice, scene => !protectedIds.has(scene.id));
  return { scenes: voices.scenes, imagesAssigned, voicesAssigned: voices.assigned };
}

/** Unique stored music can be proposed, but an explicit selection (including silence) wins. */
export function suggestProjectMusic(assets: readonly AssignableVoiceAsset[], currentUrl: string, explicitSelection: boolean): string | undefined {
  if (currentUrl || explicitSelection) return undefined;
  const foreignUrls = new Set(assets.filter(a => a.type !== 'music').map(a => a.url));
  const urls = new Set(assets.filter(a => a.type === 'music' && a.url && !a.url.startsWith('blob:') && !foreignUrls.has(a.url)).map(a => a.url));
  return urls.size === 1 ? [...urls][0] : undefined;
}

/** Inventory only: a media reference is not proof of successful decoding. */
export function summarizeProductionMedia(scenes: readonly ProductionMediaScene[]) {
  const images = scenes.filter(s => Boolean(s.imageUrl)).length;
  const clips = scenes.filter(s => Boolean(s.videoUrl)).length;
  const storyboard = scenes.filter(s => !s.imageUrl && !s.videoUrl).length;
  const voices = scenes.filter(s => Boolean(s.audioDataUrl)).length;
  const subtitles = scenes.filter(s => Boolean(s.subtitleText?.trim() || sceneSpeechText(s))).length;
  return { scenes: scenes.length, images, clips, storyboard, voices, subtitles, durationSec: scenes.reduce((sum, s) => sum + s.durationSec, 0) };
}

/** Combine local media assignment and the existing voice-led planning in one operation. */
export async function prepareEditorProduction<T extends ProductionMediaScene>(
  scenes: readonly T[], assets: readonly AssignableVoiceAsset[],
  measure: ((url: string, signal?: AbortSignal) => Promise<number>) | undefined,
  isCurrent: () => boolean, signal: AbortSignal, protectedSceneIds: ReadonlySet<string> = new Set(),
) {
  const check = () => {
    signal.throwIfAborted();
    if (!isCurrent()) throw new DOMException('Produktionsvorbereitung nicht mehr aktuell.', 'AbortError');
  };
  check();
  if (!Array.isArray(scenes) || !scenes.length ||
      Array.from(scenes).some(s => !s || typeof s.id !== 'string' || !s.id.trim() || !Number.isFinite(s.durationSec) || s.durationSec <= 0) ||
      new Set(scenes.map(s => s.id)).size !== scenes.length ||
      scenes.reduce((sum, scene) => sum + scene.durationSec, 0) > 1200) throw new RangeError('Ungültige Produktions-Timeline.');
  const protectedIds = new Set(scenes.filter(scene => scene.videoUrl || protectedSceneIds.has(scene.id)).map(scene => scene.id));
  const assigned = assignMatchingProjectMedia(scenes, assets, undefined, protectedIds);
  const plan = measure && assigned.scenes.some(s => Boolean(s.audioDataUrl))
    ? await prepareEditorVoiceTiming(assigned.scenes, measure, isCurrent, signal, protectedIds.size > 0)
    : { scenes: assigned.scenes, warnings: [] as string[] };
  check();
  return { ...assigned, ...plan, warnings: [...(protectedIds.size ? ['Archivierter oder begonnener Schnitt: Medienzuordnung geschützter Szenen und alle Framegrenzen bleiben unverändert.'] : []), ...plan.warnings], summary: summarizeProductionMedia(plan.scenes) };
}
