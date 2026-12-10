import type { ProjectSnapshot, ProjectSnapshotState, StudioProject } from '../src/types/zero.ts';
import { clampScenesToMaxDuration } from './filmLimits.ts';
import { sanitizeProjectScenes } from './safeProjectAssetUrl.ts';

export function forkProjectSnapshot(project: StudioProject, snapshot: ProjectSnapshot, ownerId: string,
  newProjectId: string, newSnapshotId: string, now: string,
): StudioProject | undefined {
  if (!snapshot.state || project.ownerId !== ownerId || newProjectId === project.id) return undefined;
  const source = snapshot.state;
  const scenes = sanitizeProjectScenes(clampScenesToMaxDuration(source.scenes)).map(scene => {
    const { audioDataUrl: _audio, imageUrl: _image, videoUrl: _video, voiceover: _voice, ...plan } = scene;
    const speechTurns = plan.speechTurns?.map(({ audioAssetId: _asset, ...turn }) => turn);
    return { ...plan, ...(speechTurns && { speechTurns }), status: 'Entwurf' as const };
  });
  const sceneDuration = scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
  const targetDurationSec = Math.min(1200, sceneDuration ||
    (Number.isFinite(source.targetDurationSec) ? Math.max(1, source.targetDurationSec) : 80));
  const state: ProjectSnapshotState = {
    title: `${source.title.slice(0, 120)} · Alternative v${snapshot.version}`,
    logline: source.logline, genre: source.genre, targetDurationSec,
    productionSpecification: source.productionSpecification && structuredClone(source.productionSpecification),
    concept: source.concept, story: source.story, screenplay: source.screenplay,
    characterIds: [...source.characterIds], scenes, assets: [], status: 'Konzept',
  };
  return {
    ...state, id: newProjectId, ownerId, createdAt: now, updatedAt: now, version: 1,
    forkedFrom: { projectId: project.id, snapshotId: snapshot.id, version: snapshot.version },
    snapshots: [{
      id: newSnapshotId, version: 1, note: `Plan aus Version ${snapshot.version}`, createdAt: now,
      sceneCount: scenes.length, totalDurationSec: targetDurationSec, state,
    }],
  };
}
