import { clearFilmProgressObservation } from './filmProgressCheckpoint.ts';
export const STUDIO_SESSION_PREFIX = 'zero:studio-session:v1:';

/** Display hint from the isolated preview shell only. Never used for API permissions. */
export function localPreviewVersion(): string | undefined {
  const revision = typeof document === 'undefined' ? null :
    document.querySelector('meta[name="zero-local-preview"]')?.getAttribute('content');
  return revision && /^[\da-f]{8,40}$/.test(revision) ? revision.slice(0, 8) : undefined;
}
export type StudioTask = { state: 'running' | 'interrupted' | 'ready'; label: string; percent: number; projectId?: string; cancel?: () => void; history?: readonly { percent: number; label: string; stage?: string }[]; checkpoint?: { projectId: string; ownerId: string } };
type DraftValue = string | number | boolean;
export function readStudioDraft<T extends DraftValue>(storage: Pick<Storage, 'getItem'> | undefined, key: string, fallback: T, valid?: (value: T) => boolean): T {
  try {
    const raw = storage?.getItem(STUDIO_SESSION_PREFIX + key);
    if (!raw) return fallback;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== typeof fallback || (typeof value === 'string' && value.length > 30000) || (typeof value === 'number' && !Number.isFinite(value))) return fallback;
    return valid && !valid(value as T) ? fallback : value as T;
  } catch { return fallback; }
}
export function writeStudioDraft(storage: Pick<Storage, 'setItem'> | undefined, key: string, value: DraftValue): boolean {
  try { if (!storage) return false; storage.setItem(STUDIO_SESSION_PREFIX + key, JSON.stringify(value)); return true; } catch { return false; }
}
export function sessionStorageOrUndefined(): Storage | undefined {
  try { return typeof window === 'undefined' ? undefined : window.sessionStorage; } catch { return undefined; }
}
export function clearStudioSession(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(STUDIO_SESSION_PREFIX)) storage.removeItem(key);
    }
  } catch { /* Browser storage is best effort. */ }
}
export function readFilmCheckpoint(storage: Pick<Storage, 'getItem'> | undefined): string {
  return readStudioDraft(storage, 'film-checkpoint', '');
}
export function saveFilmCheckpoint(storage: Pick<Storage, 'setItem'> | undefined, projectId: string): boolean {
  return writeStudioDraft(storage, 'film-checkpoint', projectId);
}
/** Only restore an existing server-confirmed project, never launch a new job on reload. */
export function recoverFilmCheckpoint(storage: Pick<Storage, 'getItem'> | undefined, projectIds: readonly string[]): string {
  const id = readFilmCheckpoint(storage);
  return id && projectIds.includes(id) ? id : '';
}

/** A workspace survives navigation only after an explicit first visit. */
export function retainVisitedStudio<T extends string>(previous: T[], next: T): T[] {
  return previous.includes(next) ? previous : [...previous, next];
}
export function shouldKeepStudioMounted<T extends string>(current: T, visited: readonly T[], tabs: readonly T[]): boolean {
  return tabs.includes(current) || tabs.some(tab => visited.includes(tab));
}

function localFilmStorage(): Storage | undefined {
  try { return typeof window === 'undefined' ? undefined : window.localStorage; } catch { return undefined; }
}

/** Persist only the existing project pointer across browser restarts. Store
 * permission checkboxes and transient authentication data elsewhere. */
export function rememberFilmProject(projectId: string): void {
  saveFilmCheckpoint(localFilmStorage(), projectId);
  saveFilmCheckpoint(sessionStorageOrUndefined(), projectId);
}

export function restoreRememberedFilmProject(projectIds: readonly string[]): string {
  return recoverFilmCheckpoint(localFilmStorage(), projectIds) ||
    recoverFilmCheckpoint(sessionStorageOrUndefined(), projectIds);
}

export function clearRememberedFilmProject(): void {
  clearFilmProgressObservation(localFilmStorage());
  try { localFilmStorage()?.removeItem(STUDIO_SESSION_PREFIX + 'film-checkpoint'); }
  catch { /* Browser storage is best effort. */ }
}
