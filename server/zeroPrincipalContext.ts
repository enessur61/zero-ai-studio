import { AsyncLocalStorage } from 'node:async_hooks';
import { ZERO_ADMIN_PRINCIPAL_ID } from './projectIdentity.ts';
import { createHash } from 'node:crypto';

export interface ZeroPrincipalContext {
  principal: string;
  requestIdempotencyKey: string;
}

const zeroPrincipalStorage = new AsyncLocalStorage<ZeroPrincipalContext>();

/** Establish a trusted principal and request retry key for one authenticated API request. */
export function runWithZeroPrincipal<T>(
  principal: string,
  requestIdempotencyKey: string,
  callback: () => T,
): T {
  if (!principal.trim() || !requestIdempotencyKey.trim()) {
    throw new Error('ZERO principal context is incomplete.');
  }
  return zeroPrincipalStorage.run({ principal, requestIdempotencyKey }, callback);
}

export function getZeroPrincipalContext(): ZeroPrincipalContext | undefined {
  return zeroPrincipalStorage.getStore();
}

export function requireZeroPrincipal(): string {
  const context = zeroPrincipalStorage.getStore();
  if (!context?.principal) throw new Error('Authenticated ZERO principal context is required.');
  return context.principal;
}

/**
 * Derive an operation-scoped key from the authenticated request key.
 * Supplying the same scope on a retry yields the same key; distinct operations
 * in one request receive distinct keys. Only the digest is persisted.
 */
export function createZeroIdempotencyKey(operationScope?: string): string {
  const context = zeroPrincipalStorage.getStore();
  if (!context?.requestIdempotencyKey) throw new Error('ZERO Idempotency-Key context is required.');
  if (operationScope !== undefined && !operationScope.trim()) {
    throw new Error('ZERO operation idempotency scope is incomplete.');
  }
  const hash = createHash('sha256').update(context.requestIdempotencyKey);
  if (operationScope !== undefined) hash.update('\0').update(operationScope);
  return hash.digest('hex');
}


/** Return a stable, non-reversible identifier for forwarding principal scope to trusted workers. */
export function createZeroPrincipalHash(): string {
  const context = zeroPrincipalStorage.getStore();
  if (!context?.principal) throw new Error('Authenticated ZERO principal context is required.');
  return createHash('sha256').update(context.principal).digest('hex');
}

// The worker and ZIP signature identity must stay stable across a database
// cutover. Only the restricted media policy hashes the verified SQL principal.
export function projectVideoPrincipalHash(restricted: boolean): string {
  if (!restricted) return createZeroPrincipalHash();
  if (requireZeroPrincipal() !== 'zero-admin') throw new Error('Nicht bestätigter Projektvideo-Eigentümer.');
  return createHash('sha256').update(ZERO_ADMIN_PRINCIPAL_ID).digest('hex');
}

/** Cloudflare calls in one authenticated request can be different operations.
 * Include the old unscoped key as a read-only replay fence for earlier releases. */
export function cloudflareOperationKeys(modelId: string, action: string, url: string, body: string) {
  return {
    idempotencyKey: createZeroIdempotencyKey(JSON.stringify(['cloudflare', modelId, action, url, body])),
    legacyIdempotencyKey: createZeroIdempotencyKey(),
  };
}
