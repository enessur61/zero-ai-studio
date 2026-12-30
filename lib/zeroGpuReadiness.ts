import type { DirectorRoleScope } from './directorRoleScope.ts';
import type { DirectorClipScope } from './directorClipScope.ts';
import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';
import { ZeroGpuContractUnavailableError, ZeroGpuModelUseUnavailableError, ZeroGpuProductionPausedError, type ZeroGpuProviderLabel } from './zeroGpuDiagnostics.ts';
import { zeroGpuQuotaRequirement, ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER, ZERO_GPU_QUOTA_SHORTFALL_HEADER, ZERO_GPU_FREE_BASE_SECONDS, confirmedZeroGpuShortfall, readZeroGpuQuotaShortfall, zeroGpuShortfallMessage, type ZeroGpuQuotaModel } from './zeroGpuQuotaPolicy.ts';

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
      if (error instanceof ZeroGpuProductionPausedError && error.submissionRejected) throw error;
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

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function zeroGpuServerFetcher(model: ZeroGpuQuotaModel, fetcher: typeof fetch, directorClip?: DirectorClipScope, directorRole?: DirectorRoleScope): typeof fetch {
  return async (target, init: RequestInit = {}) => {
    init.signal?.throwIfAborted();
    const headers = new Headers(init.headers);
    if (headers.has('authorization')) throw new Error('ZeroGPU-Zugangsdaten dürfen nicht vom Browser übergeben werden.');
    const method = (init.method ?? 'GET').toUpperCase();
    const request = new Request(String(target), {
      method,
      headers,
      ...(init.body === undefined || init.body === null ? {} : { body: init.body }),
    });
    const scopedRequest=(method === 'POST' && /^\/gradio_api\/call\/[A-Za-z0-9_]+$/.test(new URL(request.url).pathname)) ||
      (method === 'GET' && (/^\/gradio_api\/call\/[A-Za-z0-9_]+\/[A-Za-z0-9_-]+$/.test(new URL(request.url).pathname) || /^\/(?:gradio_api\/)?file=/.test(new URL(request.url).pathname)));
    const payload = {
      model,
      target: String(target),
      method,
      contentType: method === 'POST' ? request.headers.get('content-type') : null,
      bodyBase64: method === 'POST' ? encodeBase64(new Uint8Array(await request.arrayBuffer())) : null,
      ...(directorClip&&scopedRequest&&{directorClip}),
      ...(directorRole&&scopedRequest&&{directorRole}),
    };
    init.signal?.throwIfAborted();
    const response = await fetcher('/api/zero-gpu/provider', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: init.signal,
      cache: 'no-store',
    });
    if (init.signal?.aborted) { discardProviderResponse(response); init.signal.throwIfAborted(); }
    // This marker is authoritative only on the same-origin proxy response for
    // a generation POST. Unknown upstream failures keep their journals intact.
    const rejection = response.headers.get(ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER);
    if (method === 'POST' && /^\/gradio_api\/call\/[A-Za-z0-9_]+$/.test(new URL(request.url).pathname) &&
        ((response.status === 403 && rejection === 'quota') ||
         ((response.status === 403 || response.status === 503) && rejection === 'unverified'))) {
      // Optional local diagnostics never affect the authoritative marker.
      // Do not wait on an error body or trust an upstream diagnostic header.
      let detail;
      if (rejection === 'quota') {
        const raw = response.headers.get(ZERO_GPU_QUOTA_SHORTFALL_HEADER);
        if (raw && raw.length <= 512) {
          try { detail = readZeroGpuQuotaShortfall(JSON.parse(raw), model); } catch { /* retain the generic refusal */ }
        }
      }
      discardProviderResponse(response);
      throw new ZeroGpuProductionPausedError(
        detail ? zeroGpuShortfallMessage(detail) : rejection === 'quota'
          ? 'ZERO hat den Auftrag vor der Übermittlung durch die kostenlose Kontingentprüfung gesperrt. Episode kann nach erneuter Prüfung fortgesetzt werden.'
          : 'ZERO konnte das kostenlose Kontingent vor der Übermittlung nicht verifizieren. Kein Auftrag gestartet.',
        rejection === 'quota' ? 'quota' : 'unknown', true,
      );
    }
    return response;
  };
}

const record = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
interface Contract { space: string; origin: string; endpoint: string; parameters: readonly string[] }
export async function verifyZeroGpuContract(contract: Contract, request: ReturnType<typeof zeroGpuRequest>, audioContract = false, provider: ZeroGpuProviderLabel = 'ZeroGPU', active = AbortSignal.timeout(10000), layout?: 'wide-v1') {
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
  // The new Director path requires a compatible declared control, not
  // just a familiar parameter name. Never infer support from the default.
  function checkLayout(endpoint: string) {
    if (layout === undefined) return;
    const params = record(endpoints![endpoint])?.parameters;
    const supports = (name:string, required:string | number) => {
      if (!Array.isArray(params)) return false;
      const param = record(params.find(item => record(item)?.parameter_name === name));
      const schema = record(param?.type);
      if (typeof required === 'string') return schema?.type === 'string' &&
        Array.isArray(schema.enum) && schema.enum.includes(required);
      if (schema?.type !== 'integer' || param?.component !== 'Number') return false;
      return (schema.minimum === undefined || typeof schema.minimum === 'number' && schema.minimum <= required) &&
        (schema.maximum === undefined || typeof schema.maximum === 'number' && schema.maximum >= required) &&
        (schema.enum === undefined || Array.isArray(schema.enum) && schema.enum.includes(required));
    };
    if (layout !== 'wide-v1' || !(audioContract ?
      supports('aspect_ratio','16:9') && supports('resolution','512p') :
      supports('width',768) && supports('height',512))) {
      throw new ZeroGpuContractUnavailableError(provider + ' hat die Vorgaben für das Querformat nicht bestätigt. Kein Auftrag gestartet.');
    }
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
    checkLayout(candidates[0].endpoint);
    return candidates[0];
  }
  const names = namesFor(contract.endpoint);
  if (!names || names.length !== expected.length || !expected.every((name, i) => names[i] === name)) throw new ZeroGpuContractUnavailableError(provider + ': ZeroGPU-API hat sich geändert. Kein Auftrag gestartet.');
  checkLayout(contract.endpoint);
  return { endpoint: contract.endpoint, names: expected };
}

export interface ZeroGpuQuotaSnapshot {
  status: 'available' | 'blocked' | 'unknown';
  model: ZeroGpuQuotaModel;
  requiredGpuSeconds: number | null;
  remainingGpuSeconds: number | null;
  accountType: 'free' | 'pro-or-team' | 'enterprise' | 'unknown';
  overquotaUsed: number | null;
  resetAt: string | null;
  reason: string;
}

function isZeroGpuQuotaSnapshot(value: unknown, model: ZeroGpuQuotaModel, required: number | undefined): value is ZeroGpuQuotaSnapshot {
  const snapshot = record(value);
  return required !== undefined &&
    snapshot?.model === model &&
    snapshot.requiredGpuSeconds === required &&
    (snapshot.status === 'available' || snapshot.status === 'blocked' || snapshot.status === 'unknown') &&
    typeof snapshot.reason === 'string' &&
    (snapshot.remainingGpuSeconds === null ||
      (typeof snapshot.remainingGpuSeconds === 'number' && Number.isFinite(snapshot.remainingGpuSeconds) && snapshot.remainingGpuSeconds >= 0)) &&
    ['free', 'pro-or-team', 'enterprise', 'unknown'].includes(String(snapshot.accountType)) &&
    (snapshot.overquotaUsed === null ||
      (typeof snapshot.overquotaUsed === 'number' && Number.isFinite(snapshot.overquotaUsed) && snapshot.overquotaUsed >= 0)) &&
    (snapshot.resetAt === null || (typeof snapshot.resetAt === 'string' && Number.isFinite(Date.parse(snapshot.resetAt))));
}

export async function checkServerZeroGpuQuota(
  model: ZeroGpuQuotaModel,
  provider: ZeroGpuProviderLabel,
  active: AbortSignal,
  fetcher: typeof fetch,
): Promise<ZeroGpuQuotaSnapshot> {
  active.throwIfAborted();
  const required = zeroGpuQuotaRequirement(model);
  if (required === undefined) throw new Error(provider + ': ZeroGPU-Kontingent für dieses Modell ist nicht verifiziert. Kein Auftrag gestartet.');
  let response: Response;
  try {
    response = await awaitProviderResponse(
      () => fetcher('/api/zero-gpu/quota?model=' + encodeURIComponent(model), {
        method: 'GET',
        credentials: 'same-origin',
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
  const raw = await readZeroGpuJson(response, active, provider, 16 * 1024);
  if (!isZeroGpuQuotaSnapshot(raw, model, required)) {
    throw new Error(provider + ': ZeroGPU-Restkontingent ist nicht verifizierbar. Kein Auftrag gestartet.');
  }
  const snapshot = raw;
  if (snapshot.status === 'unknown') {
    // Surface configuration issues without exposing secrets or provider text.
    if (snapshot.reason === 'credentials_missing') throw new Error(provider + ': Serverseitiger Hugging-Face-Zugang fehlt. Kein Auftrag gestartet.');
    if (snapshot.reason === 'credential_conflict') throw new Error(provider + ': Serverseitige Hugging-Face-Zugänge sind widersprüchlich. Kein Auftrag gestartet.');
    if (snapshot.reason === 'provider_auth') throw new Error(provider + ': Hugging Face hat den Zugang abgelehnt. Kein Auftrag gestartet.');
  }
  if (snapshot.reason === 'usage_unconfirmed') {
    if (snapshot.status !== 'blocked' || snapshot.accountType !== 'unknown' || snapshot.remainingGpuSeconds !== null ||
        snapshot.overquotaUsed !== null || snapshot.resetAt !== null) {
      throw new Error(provider + ': Widersprüchliche Modellfreigabe. Kein Auftrag gestartet.');
    }
    throw new ZeroGpuModelUseUnavailableError(provider + ': Kostenlose Nutzungsrechte für dieses Modell sind nicht bestätigt. Kein Auftrag gestartet.');
  }
  if (snapshot.status === 'blocked') {
    const detail = confirmedZeroGpuShortfall(snapshot, model);
    throw new ZeroGpuProductionPausedError(provider + ': ' + (detail ? zeroGpuShortfallMessage(detail) : 'Konto oder Kontingent ist für eine garantiert kostenlose Ausführung nicht ausreichend. Kein Auftrag gestartet.'), 'quota', false);
  }
  if (snapshot.status !== 'available' || snapshot.reason !== 'available' || snapshot.accountType !== 'free' ||
      snapshot.overquotaUsed !== 0 ||
      snapshot.remainingGpuSeconds === null || snapshot.remainingGpuSeconds < required || snapshot.remainingGpuSeconds > ZERO_GPU_FREE_BASE_SECONDS) {
    throw new Error(provider + ': ZeroGPU-Restkontingent ist nicht verifizierbar. Kein Auftrag gestartet.');
  }
  return snapshot;
}

/** An authenticated, read-only observation for early routing. The execution
 * adapter and server must still check again before uploading or submitting. */
export async function observeZeroGpuQuota(model: ZeroGpuQuotaModel, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<number> {
  const deadline = AbortSignal.timeout(10_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const snapshot = await checkServerZeroGpuQuota(model, 'ZeroGPU', active, fetcher);
    active.throwIfAborted();
    if (snapshot.remainingGpuSeconds === null) throw new Error('Das ZeroGPU-Restkontingent ist unbekannt.');
    return snapshot.remainingGpuSeconds;
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error('Zeitlimit bei der Prüfung des kostenlosen ZeroGPU-Kontingents. Kein Auftrag gestartet.', { cause: error });
    throw error;
  }
}

export async function checkEarlyZeroGpuQuota(model: ZeroGpuQuotaModel, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<void> {
  await observeZeroGpuQuota(model, signal, fetcher);
}

/** Metadata-only readiness shared by video and voice; never spends GPU quota. */
export async function checkPublicZeroGpuContract(contract: Contract, provider: ZeroGpuProviderLabel, audioContract: boolean, signal?: AbortSignal, fetcher: typeof fetch = fetch, layout?: 'wide-v1'): Promise<void> {
  const deadline = AbortSignal.timeout(10000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    await verifyZeroGpuContract(contract, zeroGpuRequest(active, fetcher, provider), audioContract, provider, active, layout);
    active.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error(provider + ': Zeitlimit bei der ZeroGPU-Prüfung erreicht.');
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error(provider + ': ZeroGPU-Status konnte im Browser nicht gelesen werden.');
    throw error;
  }
}
