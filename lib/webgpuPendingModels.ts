export const WEBGPU_PENDING_KEY = 'zero.webgpu.pending-models.v1';
export const WEBGPU_PENDING_EVENT = 'zero:webgpu-pending-models';

export function readPendingModels<T extends string>(storage: Pick<Storage, 'getItem'> | undefined, allowed: readonly T[]): T[] {
  try {
    const raw = storage?.getItem(WEBGPU_PENDING_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((id): id is T => typeof id === 'string' && allowed.includes(id as T)))];
  } catch { return []; }
}

/** Persist the requested IDs, not a claim that the bytes or GPU model are ready. */
export function updatePendingModels<T extends string>(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, allowed: readonly T[],
  add: readonly T[] = [], remove: readonly T[] = [],
): T[] {
  const ids = [...new Set([...readPendingModels(storage, allowed), ...add])]
    .filter(id => allowed.includes(id) && !remove.includes(id));
  try { storage?.setItem(WEBGPU_PENDING_KEY, JSON.stringify(ids)); } catch { /* Device may deny storage. */ }
  return ids;
}
