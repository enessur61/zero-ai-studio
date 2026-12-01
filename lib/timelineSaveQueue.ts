export interface TimelineScene { id: string; durationSec: number; videoUrl?: string; }
export interface TimelineProject<T extends TimelineScene> { id: string; version: number; scenes: T[]; }
export interface TimelineDraft<T extends TimelineScene> { projectId: string; scenes: T[]; expectedVersion: number; queued: boolean; }

/** Transient clip URLs are never stored in the project's JSON timeline. */
export function persistedTimeline<T extends TimelineScene>(scenes: readonly T[]): T[] {
  return scenes.map(scene => {
    const copy = { ...scene };
    delete copy.videoUrl;
    return copy;
  });
}

/** Compare JSON-compatible scene fields without copying large media strings. */
export function samePersistedTimeline<T extends TimelineScene>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((scene, i) => {
    const other = b[i];
    const keys = Object.keys(scene).filter(key => key !== 'videoUrl' && scene[key as keyof T] !== undefined) as (keyof T)[];
    const otherKeys = Object.keys(other).filter(key => key !== 'videoUrl' && other[key as keyof T] !== undefined);
    return keys.length === otherKeys.length && keys.every(key => {
      const left = scene[key], right = other[key];
      return Array.isArray(left) && Array.isArray(right)
        ? left.length === right.length && left.every((value, j) => Object.is(value, right[j]))
        : Object.is(left, right);
    });
  });
}

export class TimelineSaveQueue<T extends TimelineScene, P extends TimelineProject<T>> {
  private tail: Promise<void> = Promise.resolve();
  private drafts = new Map<string, TimelineDraft<T>>();
  private versions = new Map<string, number>();

  pending(projectId: string): T[] | undefined { return this.drafts.get(projectId)?.scenes; }
  hasPending(projectId: string): boolean { return this.drafts.has(projectId); }

  stage(project: P, scenes: readonly T[]): TimelineDraft<T> | null {
    const existing = this.drafts.get(project.id);
    if (existing && samePersistedTimeline(existing.scenes, scenes)) return existing;
    if (!existing && samePersistedTimeline(project.scenes, scenes)) return null;
    const expectedVersion = existing ? (this.versions.get(project.id) ?? existing.expectedVersion) : Math.max(project.version, this.versions.get(project.id) ?? project.version);
    const draft = { projectId: project.id, scenes: persistedTimeline(scenes), expectedVersion, queued: false };
    this.drafts.set(project.id, draft);
    return draft;
  }

  enqueue(draft: TimelineDraft<T>, save: (id: string, scenes: T[], expectedVersion: number) => Promise<P>, onConfirmed: (project: P) => void, onError: (error: unknown) => void): Promise<void> {
    if (draft.queued) return this.tail;
    draft.queued = true;
    const run = async () => {
      if (this.drafts.get(draft.projectId) !== draft) return;
      try {
        const expected = Math.max(draft.expectedVersion, this.versions.get(draft.projectId) ?? draft.expectedVersion);
        const updated = await save(draft.projectId, draft.scenes, expected);
        if (updated.id !== draft.projectId || !Number.isSafeInteger(updated.version) || updated.version <= expected || !Array.isArray(updated.scenes) || !samePersistedTimeline(draft.scenes, updated.scenes)) {
          throw new Error('Serverspeicherung hat die angeforderte Timeline nicht bestätigt. Bitte Projekt prüfen.');
        }
        this.versions.set(draft.projectId, updated.version);
        if (this.drafts.get(draft.projectId) === draft) this.drafts.delete(draft.projectId);
        onConfirmed(updated);
      } catch (error) {
        draft.queued = false;
        if (this.drafts.get(draft.projectId) === draft) onError(error);
      }
    };
    this.tail = this.tail.then(run, run);
    return this.tail;
  }

  canExport(project: P, scenes: readonly T[]): boolean {
    return !this.hasPending(project.id) && samePersistedTimeline(project.scenes, scenes);
  }
}
