import { MAX_VIDEO_DURATION_SEC, MAX_VIDEO_SCENES } from '../server/filmLimits.ts';
import { confirmPersistedVideoFramePlan } from './videoFramePlan.ts';
import { samePersistedTimeline, type TimelineScene } from './timelineSaveQueue.ts';

/** A revision change must invalidate an export even if React reuses the
 * identical scene array (e.g. asset metadata or permissions changed). */
export function videoStudioExportProjectKey(project: { id: string; ownerId?: string; version: number; updatedAt?: string } | undefined): string {
  return JSON.stringify(project ? [project.id, project.ownerId ?? null, project.version, project.updatedAt ?? null] : null);
}

/** The editor has already confirmed its exact cut. Do not normalize its
 * fractional durations again; bind the encoder to the same CFR boundaries. */
export function prepareVideoStudioExportCut<T extends TimelineScene>(saved: readonly T[], scenes: readonly T[]): {
  scenes: T[]; preserveSceneTiming: true; expectedDurationSec: number;
} {
  if (!scenes.length || scenes.length > MAX_VIDEO_SCENES || !samePersistedTimeline(saved, scenes) ||
      scenes.some(scene => !Number.isFinite(scene.durationSec) || scene.durationSec <= 0) ||
      scenes.reduce((sum, scene) => sum + scene.durationSec, 0) > MAX_VIDEO_DURATION_SEC) {
    throw new Error('Bestätigter Videoschnitt fehlt oder überschreitet das Zeit-/Szenenlimit. Kein Export gestartet.');
  }
  const expectedDurationSec = confirmPersistedVideoFramePlan(scenes.map(scene => scene.durationSec), saved.map(scene => scene.durationSec));
  return { scenes: structuredClone([...scenes]), preserveSceneTiming: true, expectedDurationSec };
}

export function isCurrentVideoStudioProjectOperation(operationProjectId: string, currentProjectId: string, operationGeneration: number, currentGeneration: number, active = true): boolean {
  return active && operationProjectId === currentProjectId && operationGeneration === currentGeneration;
}

/** A Video Studio render may publish only while its exact controller and project generation remain current. */
export function isCurrentVideoStudioExportOperation(
  operationProjectId: string,
  currentProjectId: string,
  operationGeneration: number,
  currentGeneration: number,
  controller: AbortController,
  activeController: AbortController | null,
  mounted: boolean,
): boolean {
  return mounted &&
    !controller.signal.aborted &&
    activeController === controller &&
    operationProjectId === currentProjectId &&
    operationGeneration === currentGeneration;
}

/** The explicit deletion of one archive asset never authorizes clearing a
 * different project's scene. Re-read the archive only after a confirmed DELETE;
 * if the selection changed, leave reconciliation to its next fresh read. */
export async function confirmVideoStudioArchiveDeletion<T extends { id: string; projectId: string; sceneId: string }>(
  projectId: string, asset: T, isCurrent: () => boolean,
  remove: () => Promise<boolean>, readRemaining: () => Promise<readonly T[] | undefined>,
): Promise<{ remainingForScene: T[] } | undefined> {
  if (!projectId || asset.projectId !== projectId || !asset.id || !asset.sceneId || !isCurrent()) return;
  const removed = await remove();
  if (!isCurrent()) return;
  if (!removed) throw new Error('Clip-Löschung konnte nicht bestätigt werden.');
  const remaining = await readRemaining();
  if (!isCurrent()) return;
  if (!Array.isArray(remaining) || remaining.some(item => !item || item.projectId !== projectId ||
      !item.id || !item.sceneId || item.id === asset.id)) {
    throw new Error('Clip-Löschung konnte nicht im Archiv bestätigt werden.');
  }
  return { remainingForScene: remaining.filter(item => item.sceneId === asset.sceneId) };
}
