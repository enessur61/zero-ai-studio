import { assertPiperText } from '../src/zero/core/mediaContracts.ts';
import { studioFetch } from './studioUpload.ts';
import { GEMINI_CAST_TTS_MODEL, type GeminiCastVoice } from './sceneSpeech.ts';
import type { NarratorDirection } from './narratorDirection.ts';
const DEFAULT_REQUEST_TIMEOUT_MS = 180_000;
const volatileIdempotencyKeys = new Map<string, string>();

type KeyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultKeyStorage(): KeyStorage | undefined {
  try { return typeof window !== 'undefined' ? window.localStorage : undefined; } catch { return undefined; }
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  // This fallback only namespaces local retry records; the actual key remains random.
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export async function getStableIdempotencyKey(
  url: string,
  body: string,
  storage: KeyStorage | undefined = defaultKeyStorage(),
  createKey: () => string = () => globalThis.crypto?.randomUUID?.() ?? `zero-${Date.now()}-${Math.random().toString(36).slice(2)}`,
): Promise<string> {
  const storageKey = `zero:idempotency:${await sha256Hex(`${url}\n${body}`)}`;
  try {
    const existing = storage?.getItem(storageKey);
    if (existing) {
      // A later storage read may fail (for example during iOS suspension).
      // Mirror the same reservation in memory before returning it.
      volatileIdempotencyKeys.set(storageKey, existing);
      return existing;
    }
  } catch { /* private browsing may deny storage; use the page-local retry key */ }
  const pending = volatileIdempotencyKeys.get(storageKey);
  if (pending) return pending;
  const key = createKey();
  volatileIdempotencyKeys.set(storageKey, key);
  try { storage?.setItem(storageKey, key); } catch { /* page-local fallback remains available */ }
  return key;
}

export async function clearStableIdempotencyKey(
  url: string,
  body: string,
  storage: KeyStorage | undefined = defaultKeyStorage(),
  expectedKey?: string,
): Promise<void> {
  const storageKey = `zero:idempotency:${await sha256Hex(`${url}\n${body}`)}`;
  // An older successful response may arrive after a new deliberate request.
  // Release only the reservation acknowledged by that response. If the stored
  // value cannot be read, do not blindly remove a potentially newer key.
  if (expectedKey === undefined || volatileIdempotencyKeys.get(storageKey) === expectedKey) volatileIdempotencyKeys.delete(storageKey);
  try {
    if (expectedKey === undefined || storage?.getItem(storageKey) === expectedKey) storage?.removeItem(storageKey);
  } catch { /* best-effort cleanup */ }
}

export interface ZeroOperationStatus {
  operationId: string;
  status: 'RESERVED' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
  dayUtc: string;
  resourceType: 'text' | 'image' | 'audio' | 'video';
  reservedUnits: number;
  updatedAt: string;
}

export class ApiRequestError extends Error {
  readonly code?: string;
  readonly operation?: { operationId?: string; status?: string };
  readonly recovery?: ZeroOperationStatus;

  constructor(message: string, readonly status: number, readonly payload: unknown, recovery?: ZeroOperationStatus) {
    super(message);
    this.name = 'ApiRequestError';
    const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
    this.code = typeof data.code === 'string' ? data.code : undefined;
    this.operation = data.operation && typeof data.operation === 'object'
      ? data.operation as { operationId?: string; status?: string } : undefined;
    this.recovery = recovery;
  }
}

function readApiError(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const message = (payload as { error?: unknown }).error;
    if (typeof message === 'string' && message.trim()) return message;
  }
  if (typeof payload === 'string' && payload.trim()) return payload;
  return `HTTP Fehler ${status}`;
}

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const callerSignal = options?.signal;
  const timeoutId = setTimeout(
    () => controller.abort(new DOMException('Anfrage hat das Zeitlimit überschritten.', 'TimeoutError')),
    DEFAULT_REQUEST_TIMEOUT_MS,
  );
  const forwardCallerAbort = () => controller.abort(callerSignal?.reason);

  if (callerSignal?.aborted) forwardCallerAbort();
  else callerSignal?.addEventListener('abort', forwardCallerAbort, { once: true });

  const headers = new Headers(options?.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  const method = (options?.method ?? 'GET').toUpperCase();
  const body = typeof options?.body === 'string' ? options.body : undefined;
  // A project deletion can succeed in PostgreSQL before worker cleanup finishes.
  // Preserve the same request key across a 503/retry so the server can safely
  // finish cleanup even though the project is no longer present.
  const requiresDeleteRetryKey = method === 'DELETE' && /^\/api\/projects\/[^/]+$/.test(url);
  const ownsIdempotencyKey = !headers.has('Idempotency-Key') &&
    ((method === 'POST' && url.startsWith('/api/') && Boolean(body)) || requiresDeleteRetryKey);
  const keyBody = body ?? '';
  const { signal: _ignoredSignal, ...requestOptions } = options ?? {};
  try {
    controller.signal.throwIfAborted();
    const key = ownsIdempotencyKey ? await getStableIdempotencyKey(url, keyBody) : undefined;
    if (key) headers.set('Idempotency-Key', key);
    controller.signal.throwIfAborted();
    const response = await studioFetch(url, {
      ...requestOptions,
      headers,
      credentials: requestOptions.credentials ?? 'same-origin',
      signal: controller.signal,
    });

    const responseText = await response.text();
    let payload: unknown = null;
    if (responseText) {
      try { payload = JSON.parse(responseText); } catch { payload = responseText; }
    }

    if (!response.ok) {
      let recovery: ZeroOperationStatus | undefined;
      const errorData = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
      const operation = errorData.operation && typeof errorData.operation === 'object'
        ? errorData.operation as { operationId?: unknown } : undefined;
      if (errorData.code === 'OPERATION_REPLAY' && typeof operation?.operationId === 'string') {
        try {
          const statusResponse = await fetch(`/api/zero/operations/${encodeURIComponent(operation.operationId)}`, {
            credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller.signal,
          });
          if (statusResponse.ok) {
            const statusPayload = await statusResponse.json() as { operation?: ZeroOperationStatus };
            recovery = statusPayload.operation;
          }
        } catch { /* the original replay metadata remains available */ }
      }
      const message = recovery
        ? `${readApiError(payload, response.status)} Aktueller Auftragsstatus: ${recovery.status}.`
        : readApiError(payload, response.status);
      throw new ApiRequestError(message, response.status, payload, recovery);
    }

    if (typeof payload === 'string') throw new Error('Der Server hat keine gültige JSON-Antwort gesendet.');
    // HTTP 202 is not a completed Piper synthesis. Keep the same retry key
    // until the worker returns the final WAV or a definitive released status.
    if (key && !(response.status === 202 && (requiresDeleteRetryKey || url === '/api/audio/tts/piper'))) {
      controller.signal.throwIfAborted();
      await clearStableIdempotencyKey(url, keyBody, undefined, key);
    }
    return payload as T;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      if (callerSignal?.aborted) throw new DOMException('Anfrage wurde abgebrochen.', 'AbortError');
      throw new Error('ZERO hat zu lange auf den Server gewartet (3 Minuten). Bitte denselben Auftrag erneut versuchen.');
    }
    if (controller.signal.aborted && !callerSignal?.aborted) {
      throw new Error('ZERO hat zu lange auf den Server gewartet (3 Minuten). Bitte denselben Auftrag erneut versuchen.');
    }
    if (error instanceof TypeError) {
      throw new TypeError('ZERO konnte den Server nicht erreichen. Prüfe deine Internetverbindung und versuche es erneut.');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    callerSignal?.removeEventListener('abort', forwardCallerAbort);
  }
}

export class PiperUnavailableError extends Error {}

const PIPER_MAX_RETRIES = 3;
const PIPER_INITIAL_BUDGET_MS = 60_000;
const PIPER_RETRY_BUDGET_MS = 30_000;

function throwIfPiperAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Piper-Anfrage wurde abgebrochen.', 'AbortError');
}

function waitForPiperRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  throwIfPiperAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(new DOMException('Piper-Anfrage wurde abgebrochen.', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

/** Only an authenticated ZERO route with the explicit admission contract can
 * attest that it rejected before invoking a provider. Provider 429s and transport failures
 * are not interchangeable with this proof. */
export function zeroPreAdmissionDelay(error: unknown): number | undefined {
  if (!(error instanceof ApiRequestError) || error.status !== 429 || error.code !== 'ZERO_RESOURCE_RATE_LIMITED' ||
      !error.payload || typeof error.payload !== 'object') return undefined;
  const data = error.payload as Record<string, unknown>;
  if (data.providerStarted !== false || data.operation !== undefined || !Number.isSafeInteger(data.retryAfterSeconds) ||
      Number(data.retryAfterSeconds) < 1 || Number(data.retryAfterSeconds) > 61) return undefined;
  return Number(data.retryAfterSeconds) * 1000;
}

export function waitZeroAdmission(delayMs: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, delayMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}


export async function requestGeminiRoleVoice(text: string, voiceName: GeminiCastVoice, signal?: AbortSignal, narratorDirection?: NarratorDirection, idempotencyKey?: string): Promise<string> {
  const url = '/api/audio/tts';
  const body = JSON.stringify({ text, voiceName, roleVoice: true, narratorDirection });
  signal?.throwIfAborted();
  const key = idempotencyKey || await getStableIdempotencyKey(url, body);
  signal?.throwIfAborted();
  // HTTP success alone does not confirm the intended voice or zero cost.
  // Retain the reservation until the response passes the role contract.
  const response = await apiRequest<{ audioDataUrl?: string; modelUsed?: string; voiceName?: string; costEur?: number }>(url, {
    method: 'POST', body, headers: { 'Idempotency-Key': key }, signal,
  });
  signal?.throwIfAborted();
  if (response?.modelUsed !== GEMINI_CAST_TTS_MODEL || response.costEur !== 0 || response.voiceName !== voiceName ||
      typeof response.audioDataUrl !== 'string' || !response.audioDataUrl.startsWith('data:audio/wav;base64,') || response.audioDataUrl.length <= 'data:audio/wav;base64,'.length) {
    throw new Error('Das Studio hat keine bestätigte kostenlose WAV-Aufnahme für die gewählte Rollenstimme erhalten.');
  }
  // An externally provided Director key belongs to its archive/recovery flow.
  if (!idempotencyKey) await clearStableIdempotencyKey(url, body, undefined, key);
  signal?.throwIfAborted();
  return response.audioDataUrl;
}

/** The self-hosted German narrator. Recover only the same pending job; no provider fallback. */
export async function requestPiperVoiceover(text: string, signal?: AbortSignal): Promise<{ audioDataUrl: string; modelUsed: string }> {
  throwIfPiperAborted(signal);
  assertPiperText(text, 'piper');
  const url = '/api/audio/tts/piper';
  const body = JSON.stringify({ text: text.trim(), speed: 0.96 });
  const key = await getStableIdempotencyKey(url, body);
  throwIfPiperAborted(signal);
  const recovery = new AbortController();
  const forwardAbort = () => recovery.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });
  if (signal?.aborted) forwardAbort();
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  const pendingError = () => new PiperUnavailableError('Piper verarbeitet diesen Auftrag noch. Ein erneuter Versuch verwendet denselben Auftrag.');
  try {
    recoveryTimer = setTimeout(() => recovery.abort(), PIPER_INITIAL_BUDGET_MS);
    for (let attempt = 0; attempt <= PIPER_MAX_RETRIES; attempt++) {
      throwIfPiperAborted(signal);
      let result: unknown;
      try {
        result = await apiRequest<unknown>(url, {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body,
          signal: recovery.signal,
        });
      } catch (error) {
        throwIfPiperAborted(signal);
        if (recovery.signal.aborted) throw pendingError();
        // A definitive release permits a later intentional request, not a new automatic synthesis.
        if (error instanceof ApiRequestError && error.status === 409 &&
            error.payload && typeof error.payload === 'object' &&
            (error.payload as { status?: unknown }).status === 'released') {
          await clearStableIdempotencyKey(url, body, undefined, key);
        }
        throw error;
      }
      throwIfPiperAborted(signal);
      if (recovery.signal.aborted) throw pendingError();
      if (!result || typeof result !== 'object') throw new Error('Piper hat keine gültige Antwort geliefert.');
      const payload = result as Record<string, unknown>;
      if (payload.status === 'processing') {
        if (attempt === PIPER_MAX_RETRIES) throw pendingError();
        if (attempt === 0) {
          clearTimeout(recoveryTimer);
          recoveryTimer = setTimeout(() => recovery.abort(), PIPER_RETRY_BUDGET_MS);
        }
        const suggestedDelay = typeof payload.retryAfterSeconds === 'number' && Number.isFinite(payload.retryAfterSeconds)
          ? payload.retryAfterSeconds : 2;
        const delayMs = Math.max(1000, Math.min(5000, suggestedDelay * 1000));
        try { await waitForPiperRetry(delayMs, recovery.signal); }
        catch (error) {
          throwIfPiperAborted(signal);
          if (recovery.signal.aborted) throw pendingError();
          throw error;
        }
        if (recovery.signal.aborted) {
          throwIfPiperAborted(signal);
          throw pendingError();
        }
        continue;
      }
      if (typeof payload.audioDataUrl !== 'string' || !payload.audioDataUrl.startsWith('data:audio/wav;base64,') ||
          payload.audioDataUrl.length <= 'data:audio/wav;base64,'.length ||
          typeof payload.modelUsed !== 'string' || payload.costEur !== 0 || payload.paidFallback !== false) {
        throw new Error('Piper hat kein bestätigtes kostenloses WAV-Ergebnis geliefert.');
      }
      await clearStableIdempotencyKey(url, body, undefined, key);
      return { audioDataUrl: payload.audioDataUrl, modelUsed: payload.modelUsed };
    }
    throw pendingError();
  } finally {
    if (recoveryTimer !== undefined) clearTimeout(recoveryTimer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}
