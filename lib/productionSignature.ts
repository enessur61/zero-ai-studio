import { awaitVideoRead } from './videoValidation.ts';

/** Versioned canonical production input; arrays preserve authored order. */
export type ProductionInput = null | boolean | number | string | readonly ProductionInput[] | { readonly [key: string]: ProductionInput };
export function canonicalProductionInput(value: ProductionInput): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite production input');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) throw new TypeError('Sparse production input');
      items.push(canonicalProductionInput(value[index]));
    }
    return '[' + items.join(',') + ']';
  }
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError('Invalid production input');
  const record = value as { readonly [key: string]: ProductionInput };
  return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + canonicalProductionInput(record[key])).join(',') + '}';
}
export async function productionSignature(input: ProductionInput, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const bytes = new TextEncoder().encode('zero-production-v1\n' + canonicalProductionInput(input));
  const digest = await awaitVideoRead(() => crypto.subtle.digest('SHA-256', bytes), signal);
  signal?.throwIfAborted();
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Content-addressed archive key in the existing UUID column (RFC 9562 v8). */
export async function productionArchiveId(projectId: string, sceneId: string, signature: string): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(signature)) throw new TypeError('Ungültige Produktionssignatur.');
  const hash = await productionSignature({ projectId, sceneId, signature });
  const variant = ((parseInt(hash[16], 16) & 3) | 8).toString(16);
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-8${hash.slice(13,16)}-${variant}${hash.slice(17,20)}-${hash.slice(20,32)}`;
}

export async function productionMediaDigest(blob?: Blob, signal?: AbortSignal): Promise<string | null> {
  signal?.throwIfAborted();
  if (!blob) return null;
  const bytes = await awaitVideoRead(() => blob.arrayBuffer(), signal);
  const digest = await awaitVideoRead(() => crypto.subtle.digest('SHA-256', bytes), signal);
  signal?.throwIfAborted();
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
