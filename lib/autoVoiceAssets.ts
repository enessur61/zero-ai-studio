import { CAST_VOICE_MODEL, GEMINI_CAST_TTS_MODEL, castSpeechSignature, sceneSpeechText } from './sceneSpeech.ts';
import type { FilmSpeechTurn } from '../src/types/zero.ts';
import { DEVICE_PIPER_MODEL } from './devicePiperContract.ts';
import { hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
import { isLocalRoleTake } from '../src/zero/memory/localCast.ts';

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
const invalidInlineAudio = (url: string) => /^data:/i.test(url) && !hasAudioDataUrl(url);

function roleBound(modelId?: string, voiceLabel?: string): boolean {
  return isLocalRoleTake({ modelId, voiceLabel }) || modelId === CAST_VOICE_MODEL || modelId === 'Qwen3-TTS 0.6B ZeroGPU' ||
    modelId === 'Rollenaufnahme importiert' || Boolean(voiceLabel?.startsWith('Qwen:'));
}

/** A URL with contradictory archive provenance must not become an automatic
 * match. Inspect all aliases before model filtering, including role-only takes.
 * Missing legacy metadata is not evidence of a contradiction. */
export function blockedAutomaticAssetUrls(assets: readonly AssignableVoiceAsset[], type: 'audio' | 'image'): Set<string> {
  const blocked = new Set<string>();
  const identities = new Map<string, { text?: string; model?: string; voice?: string }>();
  const foreignAudioUrls = type === 'audio' ? new Set(assets.filter(asset => asset.type !== 'audio').map(asset => asset.url)) : new Set<string>();
  for (const asset of assets) {
    if (asset.type !== type || !asset.url || asset.url.startsWith('blob:') || blocked.has(asset.url)) continue;
    if (type === 'audio' && (invalidInlineAudio(asset.url) || foreignAudioUrls.has(asset.url) || roleBound(asset.modelId, asset.voiceLabel))) {
      blocked.add(asset.url);
      continue;
    }
    const next = { text: asset.sourceText ? normalized(asset.sourceText) || undefined : undefined,
      model: type === 'audio' ? asset.modelId || undefined : undefined,
      voice: type === 'audio' ? asset.voiceLabel || undefined : undefined };
    const previous = identities.get(asset.url);
    if (previous && (['text', 'model', 'voice'] as const).some(key =>
      previous[key] !== undefined && next[key] !== undefined && previous[key] !== next[key])) {
      blocked.add(asset.url);
      continue;
    }
    identities.set(asset.url, { text: previous?.text ?? next.text, model: previous?.model ?? next.model, voice: previous?.voice ?? next.voice });
  }
  return blocked;
}

/** Only unambiguous exact text matches may fill empty voice slots. */
export function assignMatchingVoiceAssets<T extends AssignableVoiceScene>(scenes: readonly T[], assets: readonly AssignableVoiceAsset[], preferredVoice?: VoiceModelPreference): { scenes: T[]; assigned: number } {
  const blocked = blockedAutomaticAssetUrls(assets, 'audio');
  const matches = new Map<string, Map<string, AssignableVoiceAsset>>();
  const attachedIdentities = new Map<string, { text?: string; model?: string }>();
  const aliases = new Map<string, AssignableVoiceAsset[]>();
  for (const asset of assets) {
    if (asset.url) {
      const records = aliases.get(asset.url) ?? [];
      records.push(asset); aliases.set(asset.url, records);
    }
    if (asset.type !== 'audio' || !asset.url || asset.url.startsWith('blob:')) continue;
    // Role recordings must never fill a generic scene slot by text alone.
    if (blocked.has(asset.url)) continue;
    const text = asset.sourceText ? normalized(asset.sourceText) : '';
    const identity = attachedIdentities.get(asset.url);
    attachedIdentities.set(asset.url, { text: identity?.text ?? (text || undefined), model: identity?.model ?? (asset.modelId || undefined) });
    if (preferredVoice && !selectedModelIds[preferredVoice].includes(asset.modelId ?? '')) continue;
    if (!text) continue;
    const urls = matches.get(text) ?? new Map<string, AssignableVoiceAsset>();
    const previous = urls.get(asset.url);
    // Retain a directly attested model over a metadata-poor alias.
    if (!previous || (!previous.modelId && asset.modelId)) urls.set(asset.url, asset);
    matches.set(text, urls);
  }
  let assigned = 0;
  const next = scenes.map(scene => {
    const text = normalized(sceneSpeechText(scene));
    if (scene.speechTurns?.length) {
      const currentCast = scene.audioDataUrl && !invalidInlineAudio(scene.audioDataUrl) &&
        !(aliases.get(scene.audioDataUrl) ?? []).some(asset => asset.type !== 'audio' ||
          (asset.sourceText !== undefined && normalized(asset.sourceText) !== text) ||
          (asset.modelId !== undefined && asset.modelId !== CAST_VOICE_MODEL) || asset.voiceLabel?.startsWith('Qwen:')) &&
        scene.voiceover?.modelId === CAST_VOICE_MODEL &&
        scene.voiceover.castSignature === castSpeechSignature(scene.speechTurns) &&
        normalized(scene.voiceover.sourceText) === text;
      return currentCast || (!scene.audioDataUrl && !scene.voiceover) ? scene : { ...scene, audioDataUrl: undefined, voiceover: undefined, status: scene.imageUrl || scene.videoUrl ? 'Bild bereit' : 'Entwurf' };
    }
    const attached = scene.audioDataUrl ? attachedIdentities.get(scene.audioDataUrl) : undefined;
    // A pre-attached URL is not stronger evidence than contradictory archive metadata.
    const stale = Boolean((scene.audioDataUrl && (invalidInlineAudio(scene.audioDataUrl) || blocked.has(scene.audioDataUrl) ||
      (aliases.get(scene.audioDataUrl) ?? []).some(asset => asset.type !== 'audio'))) ||
      (attached?.text !== undefined && attached.text !== text && Boolean(attached.model || scene.voiceover)) ||
      (attached?.model && scene.voiceover && attached.model !== scene.voiceover.modelId) ||
      (scene.voiceover && (roleBound(scene.voiceover.modelId) || normalized(scene.voiceover.sourceText) !== text)));
    const candidates = matches.get(text);
    // Contradictory attached metadata cannot be repaired by relabelling the same bytes.
    const urls = stale && scene.audioDataUrl && candidates?.has(scene.audioDataUrl)
      ? new Map([...candidates].filter(([url]) => url !== scene.audioDataUrl)) : candidates;
    if (scene.audioDataUrl && !stale) {
      if (!preferredVoice || !text || urls?.has(scene.audioDataUrl)) return scene;
      if (scene.voiceover && selectedModelIds[preferredVoice].includes(scene.voiceover.modelId)
          && normalized(scene.voiceover.sourceText) === text) return scene;
    }
    if (!urls || urls.size !== 1) {
      // Explicit voice selection applies only to the production copy. Keep the
      // original recording in the project assets; never play an unproven voice.
      return scene.audioDataUrl && (stale || (preferredVoice && text))
        ? { ...scene, audioDataUrl: undefined, voiceover: undefined, status: scene.imageUrl || scene.videoUrl ? 'Bild bereit' : 'Entwurf' }
        : scene;
    }
    assigned++;
    const [asset] = urls.values();
    const assignedScene = { ...scene, audioDataUrl: asset.url, status: scene.imageUrl || scene.videoUrl ? 'Szenenbereit' : 'Audio bereit' };
    if (asset.modelId && asset.sourceText) assignedScene.voiceover = { modelId: asset.modelId, sourceText: asset.sourceText };
    else delete assignedScene.voiceover;
    return assignedScene;
  });
  return { scenes: next, assigned };
}
