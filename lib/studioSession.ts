export const STUDIO_SESSION_PREFIX = 'zero:studio-session:v1:';
export type StudioTask = { state: 'running' | 'interrupted' | 'ready'; label: string; percent: number; projectId?: string; cancel?: () => void };
type DraftValue = string | number | boolean;
export function readStudioDraft<T extends DraftValue>(storage: Pick<Storage, 'getItem'> | undefined, key: string, fallback: T): T {
  try {
    const raw = storage?.getItem(STUDIO_SESSION_PREFIX + key);
    if (!raw) return fallback;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== typeof fallback || (typeof value === 'string' && value.length > 30000) || (typeof value === 'number' && !Number.isFinite(value))) return fallback;
    return value as T;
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
