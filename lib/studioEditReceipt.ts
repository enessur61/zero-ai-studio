import type { ProjectAsset, StudioProject } from '../src/types/zero.ts';

export const PCM_EDITOR = 'zero-local-pcm-editor-v1';
export const CANVAS_EDITOR = 'zero-local-canvas';

export type StudioEdit = Pick<ProjectAsset, 'type' | 'url' | 'title' | 'modelId' | 'sourceText' | 'durationSec'>;

/** These copies are not recordings or provider receipts. Never infer an
 * identical edit from its title, scene, encoded length or filename alone. */
export function sameStudioEdit(stored: ProjectAsset, edit: StudioEdit): boolean {
  return Boolean(stored?.id) && stored.type === edit.type && stored.modelId === edit.modelId &&
    stored.title === edit.title && stored.sourceText === edit.sourceText && stored.durationSec === edit.durationSec &&
    stored.voiceLabel === undefined && stored.studioDelivery === undefined && stored.audioDigest === undefined &&
    stored.url === edit.url;
}

export function readStudioEditReceipt(value: unknown, before: StudioProject, edit: StudioEdit) {
  const { project, asset, reused } = (value ?? {}) as { project?: StudioProject; asset?: ProjectAsset; reused?: unknown };
  if (!project || !asset || project.id !== before.id || !before.ownerId || project.ownerId !== before.ownerId ||
      project.version !== before.version || !Number.isSafeInteger(project.version) || project.version < 1 ||
      !Array.isArray(project.assets) || typeof reused !== 'boolean' || !sameStudioEdit(asset, edit)) return;
  const stamp = Date.parse(project.updatedAt);
  const old = Date.parse(before.updatedAt);
  if (!Number.isFinite(stamp) || !Number.isFinite(old) || stamp < old || (!reused && stamp === old)) return;
  const matches = project.assets.filter(item => item?.id === asset.id);
  if (matches.length !== 1 || !sameStudioEdit(matches[0], edit) || matches[0].createdAt !== asset.createdAt) return;
  if (stamp === old && !before.assets.some(item => item.id === asset.id && sameStudioEdit(item, edit))) return;
  return { project, asset, reused };
}
