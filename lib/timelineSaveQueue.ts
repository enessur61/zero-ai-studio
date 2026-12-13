export interface TimelineScene { id: string; durationSec: number; videoUrl?: string; }
export interface TimelineProject<T extends TimelineScene> { id: string; version: number; scenes: T[]; }
export interface TimelineDraft<T extends TimelineScene> { projectId: string; scenes: T[]; expectedVersion: number; queued: boolean; }

/** Transient clip URLs are never stored in the project's JSON timeline. */
export function persistedTimeline<T extends TimelineScene>(scenes: readonly T[]): T[] {
  return scenes.map(scene => {
    const copy = structuredClone(scene);
    delete copy.videoUrl;
    return copy;
  });
}

/** Compare JSON-compatible nested fields without serializing media strings. */
function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, i) => sameJsonValue(value, right[i]));
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  const isPlain = (value: object) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null;
  if (!isPlain(left) || !isPlain(right)) return false;
  return sameJsonFields(left as Record<string, unknown>, right as Record<string, unknown>);
}

function sameJsonFields(left: Record<string, unknown>, right: Record<string, unknown>, ignoreVideoUrl = false): boolean {
  const keys = (value: Record<string, unknown>) => Object.keys(value).filter(key =>
    (!ignoreVideoUrl || key !== 'videoUrl') && value[key] !== undefined);
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]));
}

/** Ignore only the transient top-level clip URL; nested speech metadata must match by value. */
export function samePersistedTimeline<T extends TimelineScene>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((scene, i) =>
    sameJsonFields(scene as unknown as Record<string, unknown>, b[i] as unknown as Record<string, unknown>, true));
}

export class TimelineSaveQueue<T extends TimelineScene, P extends TimelineProject<T>> {
  private tail: Promise<void> = Promise.resolve();
  private drafts = new Map<string, TimelineDraft<T>>();
  private versions = new Map<string, number>();

  pending(projectId: string): T[] | undefined {
    const draft = this.drafts.get(projectId);
    return draft ? persistedTimeline(draft.scenes) : undefined;
  }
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
        // Keep the confirmed intent independent of mutable transport DTOs.
        const updated = await save(draft.projectId, persistedTimeline(draft.scenes), expected);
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
    return !this.hasPending(project.id) && project.version >= (this.versions.get(project.id) ?? project.version) &&
      samePersistedTimeline(project.scenes, scenes);
  }
}
