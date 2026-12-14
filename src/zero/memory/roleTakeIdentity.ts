import { hasAudioDataUrl } from '../core/mediaContracts.ts';
import { isLocalRoleTake, matchesLocalRoleTake } from './localCast.ts';
import { isNarratorDirection, type NarratorDirection } from '../../../lib/narratorDirection.ts';

/** Role identity is independent of provider availability and audio decoding. */
export const QWEN_ROLE_MODEL = 'Qwen3-TTS 0.6B ZeroGPU';
type RoleTurn = { speakerId: string; text: string; audioAssetId?: string; performance?: NarratorDirection };
type RoleReceipt = { manualScope?: unknown; kind?: unknown; runId?: unknown; projectId?: unknown; projectVersion?: unknown; projectUpdatedAt?: unknown; sha256?: unknown };
type RoleTake = { id: string; type: string; url: string; modelId?: string; sourceText?: string; voiceLabel?: string; audioDigest?: string; studioDelivery?: RoleReceipt };

/** A role receipt belongs to the actual linked record, not just its URL.
 * A metadata-poor alias must never hide an existing scoped role receipt. */
function directorRoleReceipt(asset: RoleTake): RoleReceipt | undefined {
  const receipt = asset.studioDelivery;
  return receipt && (receipt.manualScope !== undefined ||
    (typeof receipt.runId === 'string' && receipt.runId.startsWith('role-'))) ? receipt : undefined;
}
function receiptIdentity(receipt: RoleReceipt): string {
  const scope = receipt.manualScope as {sceneId?: unknown; turnIndex?: unknown; previousAssetId?: unknown} | null | undefined;
  return JSON.stringify([receipt.kind, receipt.runId, receipt.projectId, receipt.projectVersion, receipt.projectUpdatedAt, receipt.sha256,
    scope === undefined ? 'automatic' : scope === null ? 'invalid' : [scope.sceneId, scope.turnIndex, scope.previousAssetId]]);
}
export function qwenVoiceForRole(asset: RoleTake, speakerId: string): 'Vivian' | 'Ryan' | undefined {
  const match = asset.voiceLabel?.match(/^Qwen:(Vivian|Ryan):([\w-]{1,100})(?::([\w-]{1,40}))?$/u);
  if (!match || match[2] !== speakerId || (match[3] && !isNarratorDirection(match[3]))) return;
  return match[1] as 'Vivian' | 'Ryan';
}
export function isQwenRoleTake(asset: RoleTake): boolean {
  return asset.modelId === QWEN_ROLE_MODEL || Boolean(asset.voiceLabel?.startsWith('Qwen:'));
}
export function matchesQwenRoleTake(asset: RoleTake, turn: RoleTurn, voice?: 'Vivian' | 'Ryan'): boolean {
  return asset.type === 'audio' && asset.modelId === QWEN_ROLE_MODEL &&
    asset.sourceText === turn.text && hasAudioDataUrl(asset.url) && asset.url.startsWith('data:audio/wav;base64,') &&
    (voice ? [voice] : ['Vivian', 'Ryan']).some(candidate =>
      asset.voiceLabel === `Qwen:${candidate}:${turn.speakerId}${turn.performance ? `:${turn.performance}` : ''}`);
}
/** Do not guess among distinct takes; identical stored media may have multiple IDs. */
export function findUniqueQwenRoleTake<T extends RoleTake>(assets: readonly T[], turn: RoleTurn, voice: 'Vivian' | 'Ryan'): T | undefined {
  const matches = assets.filter(asset => asset.studioDelivery?.manualScope === undefined && matchesQwenRoleTake(asset, turn, voice));
  if (new Set(matches.map(asset => asset.url)).size > 1) throw new Error(`Mehrdeutige Rollenaufnahme für ${turn.speakerId}. Bitte eine archivierte Aufnahme zuordnen.`);
  // A verified original outranks a metadata-poor alias with identical bytes.
  const candidate = matches.find(asset => directorRoleReceipt(asset)) ?? matches[0];
  if (candidate && !resolveLinkedRoleTake(assets, { ...turn, audioAssetId: candidate.id })) {
    throw new Error(`Widersprüchliche Archivdaten für ${turn.speakerId}. Keine automatische Rollenaufnahme gewählt.`);
  }
  return candidate;
}
/** Explicit links remain valid for legacy/manual takes without source metadata.
 * Known source text and generated role identity must agree before synthesis. */
export function linkedRoleTakeMatches(asset: RoleTake, turn: RoleTurn): boolean {
  if (asset.id !== turn.audioAssetId || asset.type !== 'audio' || !asset.url || asset.url.startsWith('blob:')) return false;
  if (asset.modelId === 'ZERO Rollenmix' || (/^data:/i.test(asset.url) && !hasAudioDataUrl(asset.url))) return false;
  return isLocalRoleTake(asset) ? matchesLocalRoleTake(asset, turn)
    : isQwenRoleTake(asset) ? matchesQwenRoleTake(asset, turn)
    : asset.sourceText === undefined || asset.sourceText === turn.text;
}

/** Resolve all records for an explicit link, including aliases of the same
 * media. Missing metadata may be supplied by a consistent alias, but a
 * conflicting ID, type, text, model or voice is never silently selected. */
export function resolveLinkedRoleTake<T extends RoleTake>(assets: readonly T[], turn: RoleTurn): T | undefined {
  if (!turn.audioAssetId) return undefined;
  const linked = assets.filter(asset => asset.id === turn.audioAssetId);
  const candidate = linked[0];
  if (!candidate || linked.some(asset => asset.type !== 'audio' || asset.url !== candidate.url)) return undefined;
  const receipt = directorRoleReceipt(candidate);
  const known: Pick<RoleTake, 'sourceText' | 'modelId' | 'voiceLabel' | 'audioDigest'> = {};
  for (const asset of assets) {
    if (asset.url !== candidate.url) continue;
    if (asset.type !== 'audio') return undefined;
    const aliasReceipt = directorRoleReceipt(asset);
    if (aliasReceipt && (!receipt || receiptIdentity(aliasReceipt) !== receiptIdentity(receipt))) return undefined;
    // Duplicate IDs cannot present different levels of provenance. Other IDs
    // may retain old metadata, but cannot be selected in place of the receipt.
    if (asset.id === candidate.id && Boolean(aliasReceipt) !== Boolean(receipt)) return undefined;
    for (const field of ['sourceText', 'modelId', 'voiceLabel', 'audioDigest'] as const) {
      const value = asset[field];
      if (value === undefined) continue;
      if (known[field] !== undefined && known[field] !== value) return undefined;
      known[field] = value;
    }
  }
  return linkedRoleTakeMatches({ ...candidate, ...known }, turn) ? candidate : undefined;
}
