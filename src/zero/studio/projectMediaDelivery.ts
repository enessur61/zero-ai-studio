import { STUDIO_SCORE_SECONDS } from '../../../lib/studioScore.ts';
import { SCENE_SOUND_DURATION_SEC } from '../../../lib/sceneSound.ts';
import type { ProjectAsset, StudioDeliverySummary, StudioProject } from '../../types/zero.ts';

/** Existing local audio contracts share the SFX renderer; music has a distinct
 * media type and provenance. A byte match alone is not a production receipt. */
export function localAudioDeliveryModel(kind: StudioDeliverySummary['kind']) {
  return kind === 'studio-score-v1' ? 'zero-studio-score-local' :
    kind === 'scene-sfx-v1' || kind === 'studio-assets-v1' ? 'zero-studio-scene-sfx-local' : undefined;
}
export function hasLocalAudioDeliveryOrigin(asset: ProjectAsset, kind: StudioDeliverySummary['kind'], sha256: string): boolean {
  const model = localAudioDeliveryModel(kind), receipt = asset.studioDelivery;
  const validId = (id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(id);
  return Boolean(model && asset.modelId === model && asset.type === (kind === 'studio-score-v1' ? 'music' : 'audio') &&
    asset.durationSec === (kind === 'studio-score-v1' ? STUDIO_SCORE_SECONDS : SCENE_SOUND_DURATION_SEC) &&
    receipt && receipt.manualScope === undefined && localAudioDeliveryModel(receipt.kind) === model && receipt.sha256 === sha256 && /^[a-f0-9]{64}$/u.test(sha256) &&
    validId(receipt.runId) && validId(receipt.projectId) && Number.isSafeInteger(receipt.projectVersion) && receipt.projectVersion >= 1 &&
    typeof receipt.projectUpdatedAt === 'string' && receipt.projectUpdatedAt.length <= 64 && Number.isFinite(Date.parse(receipt.projectUpdatedAt)));
}

/** Compare JSON-compatible project data by value, without serializing large
 * media strings or depending on object property order. Undefined optional
 * object fields are omitted by the existing JSON transport. */
function equalJson(a: unknown, b: unknown): boolean {
  if (Object.is(a,b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value,i)=>equalJson(value,b[i]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const left=a as Record<string,unknown>, right=b as Record<string,unknown>;
  const keys=Object.keys(left).filter(key=>left[key]!==undefined);
  return keys.length===Object.keys(right).filter(key=>right[key]!==undefined).length && keys.every(key=>Object.hasOwn(right,key)&&equalJson(left[key],right[key]));
}

/** An asset-only acknowledgement may prepend the selected new media, or
 * acknowledge a previous write. No original media, snapshot, scene, or other
 * project field may be removed or changed. Ambiguous asset IDs fail closed. */
export function assertStudioMediaProjectUpdate(target: StudioProject, project: StudioProject, selectedAssetIds: readonly string[]): void {
  const invalid=()=>new Error('Medienübernahme hat den Projektbestand nicht vollständig bestätigt. Projekt neu laden.');
  if (!target?.ownerId || !project || !Array.isArray(target.assets) || !Array.isArray(project.assets) || project.assets.length>200 ||
    !Number.isFinite(Date.parse(target.updatedAt)) || !Number.isFinite(Date.parse(project.updatedAt)) || Date.parse(project.updatedAt)<Date.parse(target.updatedAt)) throw invalid();
  const {assets: before, updatedAt: _beforeTime, ...beforeFields}=target;
  const {assets: after, updatedAt: _afterTime, ...afterFields}=project;
  if (!equalJson(beforeFields,afterFields)) throw invalid();
  const index=(assets: readonly ProjectAsset[])=>{
    const result=new Map<string,ProjectAsset>();
    for(const asset of assets) {
      if(!asset || typeof asset.id!=='string' || !asset.id || result.has(asset.id)) throw invalid();
      result.set(asset.id,asset);
    }
    return result;
  };
  const originals=index(before), returned=index(after), allowed=new Set(selectedAssetIds);
  if (!allowed.size || [...allowed].some(id=>!returned.has(id))) throw invalid();
  for(const [id,asset] of originals) if(!equalJson(asset,returned.get(id))) throw invalid();
  let added=0;
  for(const id of returned.keys()) if(!originals.has(id)) { if(!allowed.has(id)) throw invalid(); added++; }
  // The actual server uses one monotonic revision increment for any new media.
  // A replay marks an already committed new asset as reused; its older target
  // snapshot must still see that exact addition and a newer revision.
  if(added && Date.parse(project.updatedAt)<=Date.parse(target.updatedAt)) throw invalid();
}
