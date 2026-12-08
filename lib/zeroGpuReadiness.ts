import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';
import { ZeroGpuContractUnavailableError, ZeroGpuProductionPausedError, type ZeroGpuProviderLabel } from './zeroGpuDiagnostics.ts';

// Public metadata and job acknowledgement bodies are not media. A malformed
// or truncated response is uncertainty, never proof that a different model
// should be called or that an existing submission can be repeated.
export async function readZeroGpuJson(response: Response, active: AbortSignal, provider: ZeroGpuProviderLabel, maxBytes: number): Promise<unknown> {
  const message = provider + ': ZeroGPU-Metadaten oder Auftragsbestätigung konnten nicht vollständig gelesen werden. Kein automatischer Neuversuch.';
  if (active.aborted) { discardProviderResponse(response); active.throwIfAborted(); }
  if (Number(response.headers.get('content-length')) > maxBytes) {
    discardProviderResponse(response);
    throw new Error(message);
  }
  try {
    const blob = await readProviderMedia(response, active, { maxBytes, mimeType: 'application/json', missingMessage: message, oversizeMessage: message });
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer());
    active.throwIfAborted();
    return JSON.parse(raw);
  } catch (error) {
    active.throwIfAborted();
    throw new Error(message, { cause: error });
  }
}

export function zeroGpuRequest(active: AbortSignal, fetcher: typeof fetch, provider: ZeroGpuProviderLabel = 'ZeroGPU') {
  return async (url: string, init: RequestInit = {}) => {
    active.throwIfAborted();
    let response: Response;
    try { response = await awaitProviderResponse(() => fetcher(url, { ...init, credentials: 'omit', redirect: 'error', signal: active, cache: 'no-store' }), active); }
    catch (error) {
      active.throwIfAborted();
      throw new Error(provider + ': Netzwerk-/Browserzugriff fehlgeschlagen; kein automatischer Neuversuch.', { cause: error });
    }
    if (active.aborted) { discardProviderResponse(response); active.throwIfAborted(); }
    if (!response.ok) {
      discardProviderResponse(response);
      if (init.method === 'POST' && (response.status === 429 || response.status === 402)) {
        throw new ZeroGpuProductionPausedError(provider + ': Hugging Face hat den Auftrag abgelehnt (HTTP ' + response.status + '). Kostenloser Auftrag nicht bestätigt; kein automatischer Neuversuch.', response.status === 429 ? 'busy' : 'unknown', true);
      }
      throw new Error(`${provider}: ZeroGPU-Anfrage fehlgeschlagen (HTTP ${response.status}).`);
    }
    return response;
  };
}

const record = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
interface Contract { space: string; origin: string; endpoint: string; parameters: readonly string[] }
export async function verifyZeroGpuContract(contract: Contract, request: ReturnType<typeof zeroGpuRequest>, audioContract = false, provider: ZeroGpuProviderLabel = 'ZeroGPU', active = AbortSignal.timeout(10000)) {
  const unknown = () => new Error(provider + ': ZeroGPU-Status oder API-Metadaten unbestätigt. Kein Auftrag gestartet.');
  active.throwIfAborted();
  const runtime = record(await readZeroGpuJson(await request(`https://huggingface.co/api/spaces/${contract.space}/runtime`), active, provider, 128 * 1024));
  if (typeof runtime?.stage !== 'string' || !runtime.stage.trim()) throw unknown();
  const unavailable = () => new ZeroGpuContractUnavailableError(provider + ': Öffentlicher ZeroGPU-Betrieb nicht bestätigt. Kein Auftrag gestartet.');
  if (runtime.stage !== 'RUNNING') throw unavailable();
  const hardware = record(runtime.hardware);
  if (typeof hardware?.current !== 'string' || !hardware.current.trim() || typeof hardware.requested !== 'string' || !hardware.requested.trim()) throw unknown();
  if (hardware.current !== 'zero-a10g' || hardware.requested !== 'zero-a10g') throw unavailable();
  active.throwIfAborted();
  const info = record(await readZeroGpuJson(await request(contract.origin + '/gradio_api/info'), active, provider, 2 * 1024 * 1024));
  const endpoints = record(info?.named_endpoints);
  if (!endpoints) throw unknown();
  const expected = contract.parameters;
  function namesFor(endpoint: string): string[] | undefined {
    if (!Object.hasOwn(endpoints!, endpoint)) return undefined;
    const params = record(endpoints![endpoint])?.parameters;
    if (!Array.isArray(params)) throw unknown();
    return params.map(param => {
      const name = record(param)?.parameter_name;
      if (typeof name !== 'string' || !name.trim()) throw unknown();
      return name;
    });
  }
  if (audioContract) {
    // The documented A2V tool uses named parameters. Read their actual order
    // from the pinned host; never upload if the endpoint or input set drifted.
    const candidates = ['/generate', '/ltx25_image_audio_to_video_generate'].flatMap(endpoint => {
      const names = namesFor(endpoint);
      return names && names.length === expected.length && new Set(names).size === names.length &&
        expected.every(name => names.includes(name)) ? [{ endpoint, names }] : [];
    });
    if (candidates.length !== 1) throw new ZeroGpuContractUnavailableError(provider + ': ZeroGPU-Audio-API hat sich geändert oder ist mehrdeutig. Kein Auftrag gestartet.');
    return candidates[0];
  }
  const names = namesFor(contract.endpoint);
  if (!names || names.length !== expected.length || !expected.every((name, i) => names[i] === name)) throw new ZeroGpuContractUnavailableError(provider + ': ZeroGPU-API hat sich geändert. Kein Auftrag gestartet.');
  return { endpoint: contract.endpoint, names: expected };
}

export interface ZeroGpuQuotaSnapshot {
  status: 'available' | 'exhausted' | 'unknown';
  remaining: number | null;
  resetAt: string | null;
}

export function parseZeroGpuQuotaHeaders(headers: Headers): ZeroGpuQuotaSnapshot {
  const remaining = [
    'x-zerogpu-quota-remaining',
    'x-ratelimit-remaining',
    'ratelimit-remaining',
  ].map(name => headers.get(name)).find(value => value !== null);
  const reset = [
    'x-zerogpu-quota-reset',
    'x-ratelimit-reset',
    'ratelimit-reset',
  ].map(name => headers.get(name)).find(value => value !== null);
  const resetAt = reset && /^\d+$/.test(reset)
    ? new Date(Number(reset) * 1000).toISOString()
    : reset?.trim() || null;
  if (remaining === undefined) return { status: 'unknown', remaining: null, resetAt };
  const value = Number(remaining);
  if (!Number.isSafeInteger(value) || value < 0) return { status: 'unknown', remaining: null, resetAt };
  return { status: value > 0 ? 'available' : 'exhausted', remaining: value, resetAt };
}

/** Only explicit response evidence may authorize the next GPU submission.
 * Missing headers are unknown and fail closed; this helper never estimates
 * account quotas or authorizes a paid fallback.
 */
export async function checkPublicZeroGpuRemainingQuota(
  contract: Contract,
  provider: ZeroGpuProviderLabel,
  active: AbortSignal,
  fetcher: typeof fetch,
): Promise<ZeroGpuQuotaSnapshot> {
  active.throwIfAborted();
  let response: Response;
  try {
    response = await awaitProviderResponse(
      () => fetcher(`https://huggingface.co/api/spaces/${contract.space}/runtime`, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        signal: active,
        cache: 'no-store',
      }),
      active,
    );
  } catch (error) {
    active.throwIfAborted();
    throw new Error(provider + ': ZeroGPU-Restkontingent konnte nicht geprüft werden. Kein Auftrag gestartet.', { cause: error });
  }
  if (active.aborted) {
    discardProviderResponse(response);
    active.throwIfAborted();
  }
  if (response.status === 429) {
    discardProviderResponse(response);
    throw new ZeroGpuProductionPausedError(provider + ': ZeroGPU meldet ausgeschöpftes Kontingent. Kein automatischer Neuversuch.', 'quota', false);
  }
  if (!response.ok) {
    discardProviderResponse(response);
    throw new Error(provider + ': ZeroGPU-Restkontingent konnte nicht geprüft werden. Kein Auftrag gestartet.');
  }
  const snapshot = parseZeroGpuQuotaHeaders(response.headers);
  discardProviderResponse(response);
  if (snapshot.status === 'exhausted') {
    throw new ZeroGpuProductionPausedError(provider + ': ZeroGPU-Restkontingent ist erschöpft. Kein Auftrag gestartet.', 'quota', false);
  }
  if (snapshot.status !== 'available') {
    throw new Error(provider + ': ZeroGPU-Restkontingent ist nicht verifizierbar. Kein Auftrag gestartet.');
  }
  return snapshot;
}

/** Metadata-only readiness shared by video and voice; never spends GPU quota. */
export async function checkPublicZeroGpuContract(contract: Contract, provider: ZeroGpuProviderLabel, audioContract: boolean, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<void> {
  const deadline = AbortSignal.timeout(10000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    await verifyZeroGpuContract(contract, zeroGpuRequest(active, fetcher, provider), audioContract, provider, active);
    active.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error(provider + ': Zeitlimit bei der ZeroGPU-Prüfung erreicht.');
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error(provider + ': ZeroGPU-Status konnte im Browser nicht gelesen werden.');
    throw error;
  }
}
