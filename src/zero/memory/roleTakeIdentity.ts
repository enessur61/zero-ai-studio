import { hasAudioDataUrl } from '../core/mediaContracts.ts';

/** Role identity is independent of provider availability and audio decoding. */
export const QWEN_ROLE_MODEL = 'Qwen3-TTS 0.6B ZeroGPU';
type RoleTurn = { speakerId: string; text: string; audioAssetId?: string };
type RoleTake = { id: string; type: string; url: string; modelId?: string; sourceText?: string; voiceLabel?: string };
export function isQwenRoleTake(asset: RoleTake): boolean {
  return asset.modelId === QWEN_ROLE_MODEL || Boolean(asset.voiceLabel?.startsWith('Qwen:'));
}
export function matchesQwenRoleTake(asset: RoleTake, turn: RoleTurn, voice?: 'Vivian' | 'Ryan'): boolean {
  return asset.type === 'audio' && asset.modelId === QWEN_ROLE_MODEL &&
    asset.sourceText === turn.text && hasAudioDataUrl(asset.url) && asset.url.startsWith('data:audio/wav;base64,') &&
    (voice ? [voice] : ['Vivian', 'Ryan']).some(candidate => asset.voiceLabel === `Qwen:${candidate}:${turn.speakerId}`);
}
/** Do not guess among distinct takes; identical stored media may have multiple IDs. */
export function findUniqueQwenRoleTake<T extends RoleTake>(assets: readonly T[], turn: RoleTurn, voice: 'Vivian' | 'Ryan'): T | undefined {
  const matches = assets.filter(asset => matchesQwenRoleTake(asset, turn, voice));
  if (new Set(matches.map(asset => asset.url)).size > 1) throw new Error(`Mehrdeutige Rollenaufnahme für ${turn.speakerId}. Bitte eine archivierte Aufnahme zuordnen.`);
  const candidate = matches[0];
  if (candidate && assets.some(asset => asset.url === candidate.url &&
      (asset.type !== 'audio' || (['sourceText', 'modelId', 'voiceLabel'] as const).some(key =>
        asset[key] !== undefined && asset[key] !== candidate[key])))) {
    throw new Error(`Widersprüchliche Archivdaten für ${turn.speakerId}. Keine automatische Rollenaufnahme gewählt.`);
  }
  return candidate;
}
/** Explicit links remain valid for legacy/manual takes without source metadata.
 * Known source text and generated role identity must agree before synthesis. */
export function linkedRoleTakeMatches(asset: RoleTake, turn: RoleTurn): boolean {
  if (asset.id !== turn.audioAssetId || asset.type !== 'audio' || !asset.url || asset.url.startsWith('blob:')) return false;
  if (asset.url.startsWith('data:') && !hasAudioDataUrl(asset.url)) return false;
  return isQwenRoleTake(asset) ? matchesQwenRoleTake(asset, turn)
    : asset.sourceText === undefined || asset.sourceText === turn.text;
}
