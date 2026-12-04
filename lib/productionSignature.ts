/** Versioned canonical production input; arrays preserve authored order. */
export type ProductionInput = null | boolean | number | string | readonly ProductionInput[] | { readonly [key: string]: ProductionInput };
export function canonicalProductionInput(value: ProductionInput): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite production input');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalProductionInput).join(',') + ']';
  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError('Invalid production input');
  const record = value as { readonly [key: string]: ProductionInput };
  return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + canonicalProductionInput(record[key])).join(',') + '}';
}
export async function productionSignature(input: ProductionInput): Promise<string> {
  const bytes = new TextEncoder().encode('zero-production-v1\n' + canonicalProductionInput(input));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
