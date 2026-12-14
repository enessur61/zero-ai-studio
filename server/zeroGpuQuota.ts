import { zeroGpuQuotaRequirement, ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER, ZERO_GPU_QUOTA_SHORTFALL_HEADER, ZERO_GPU_FREE_BASE_SECONDS, confirmedZeroGpuShortfall, readZeroGpuQuotaShortfall, type ZeroGpuQuotaShortfall, type ZeroGpuPreSubmissionRejection } from '../lib/zeroGpuQuotaPolicy.ts';
import { awaitProviderResponse, discardProviderResponse, readProviderChunk } from '../src/zero/core/providerStream.ts';

const QUOTA_URL = 'https://huggingface.co/api/spaces/zero-gpu/quota';
const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_PROXY_BODY_BYTES = 8 * 1024 * 1024;
const ACCOUNT_QUOTAS = new Map<number, 'free' | 'pro-or-team' | 'enterprise'>([
  [ZERO_GPU_FREE_BASE_SECONDS, 'free'],
  [2400, 'pro-or-team'],
  [3600, 'enterprise'],
]);
const PROVIDERS = {
  ltx23: { space: 'Lightricks/LTX-2-3', origin: 'https://lightricks-ltx-2-3.hf.space', endpoints: ['/generate_video'] },
  ltx25: { space: 'Lightricks/LTX-2.5', origin: 'https://lightricks-ltx-2-5.hf.space', endpoints: ['/run'] },
  ltx25audio: { space: 'naicoi/ltx25-image-audio-to-video', origin: 'https://naicoi-ltx25-image-audio-to-video.hf.space', endpoints: ['/generate', '/ltx25_image_audio_to_video_generate'] },
  sadtalker: { space: 'henrybit/SadTalker-Demo', origin: 'https://henrybit-sadtalker-demo.hf.space', endpoints: ['/generate'] },
  qwen3tts: { space: 'Qwen/Qwen3-TTS', origin: 'https://qwen-qwen3-tts.hf.space', endpoints: ['/generate_custom_voice'] },
} as const;

export type ZeroGpuAccountType = 'free' | 'pro-or-team' | 'enterprise' | 'unknown';
export interface ZeroGpuQuotaResult {
  status: 'available' | 'blocked' | 'unknown';
  model: string;
  requiredGpuSeconds: number | null;
  remainingGpuSeconds: number | null;
  accountType: ZeroGpuAccountType;
  overquotaUsed: number | null;
  resetAt: string | null;
  reason: 'available' | 'unsupported_model' | 'credentials_missing' | 'credential_conflict' |
    'provider_auth' | 'provider_unavailable' | 'invalid_quota' | 'paid_overquota' |
    'paid_account' | 'insufficient_quota' | 'usage_unconfirmed';
}

function result(
  status: ZeroGpuQuotaResult['status'],
  model: string,
  requiredGpuSeconds: number | null,
  reason: ZeroGpuQuotaResult['reason'],
  values: Partial<Pick<ZeroGpuQuotaResult, 'remainingGpuSeconds' | 'accountType' | 'overquotaUsed' | 'resetAt'>> = {},
): ZeroGpuQuotaResult {
  return {
    status,
    model,
    requiredGpuSeconds,
    remainingGpuSeconds: values.remainingGpuSeconds ?? null,
    accountType: values.accountType ?? 'unknown',
    overquotaUsed: values.overquotaUsed ?? null,
    resetAt: values.resetAt ?? null,
    reason,
  };
}

async function readBoundedJson(response: Response, signal: AbortSignal): Promise<Record<string, unknown> | undefined> {
  const declaredSize = response.headers.get('content-length');
  if (declaredSize !== null && (!/^\d+$/.test(declaredSize) || Number(declaredSize) > MAX_RESPONSE_BYTES)) {
    discardProviderResponse(response);
    return undefined;
  }
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await readProviderChunk(reader, signal);
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        return undefined;
      }
      chunks.push(value);
    }
  } catch {
    return undefined;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

type ServerToken =
  | { token: string; reason?: never }
  | { token?: never; reason: 'credentials_missing' | 'credential_conflict' };

function serverToken(env: NodeJS.ProcessEnv): ServerToken {
  const primary = env.HF_TOKEN?.trim();
  const alternate = env.HUGGINGFACE_HUB_TOKEN?.trim();
  if (primary && alternate && primary !== alternate) return { reason: 'credential_conflict' };
  const token = primary || alternate;
  return token ? { token } : { reason: 'credentials_missing' };
}

export class ZeroGpuProxyError extends Error {
  constructor(readonly status: number, message: string, readonly preSubmissionRejection?: ZeroGpuPreSubmissionRejection, readonly quotaShortfall?: ZeroGpuQuotaShortfall) { super(message); }
}

/** Only a locally established non-submission is marked. Never copy this
 * header from a provider response or classify an ambiguous network failure. */
export function serializeZeroGpuProxyError(error: ZeroGpuProxyError) {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if ((error.status === 403 && error.preSubmissionRejection === 'quota') ||
      ((error.status === 403 || error.status === 503) && error.preSubmissionRejection === 'unverified')) {
    headers[ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER] = error.preSubmissionRejection;
    if (error.preSubmissionRejection === 'quota' && error.quotaShortfall) {
      const detail = readZeroGpuQuotaShortfall(error.quotaShortfall, error.quotaShortfall.model);
      if (detail) headers[ZERO_GPU_QUOTA_SHORTFALL_HEADER] = JSON.stringify(detail);
    }
  }
  return { status: error.status, headers, body: { error: error.message } };
}

export interface ZeroGpuProxyInput {
  model: string;
  target: string;
  method: 'GET' | 'POST';
  contentType: string | null;
  bodyBase64: string | null;
}

function isGpuSubmission(model: keyof typeof PROVIDERS, target: URL, method: 'GET' | 'POST'): boolean {
  const provider = PROVIDERS[model];
  return method === 'POST' && provider.endpoints.some(endpoint =>
    target.pathname === `/gradio_api/call${endpoint}`);
}

function isAllowedTarget(model: keyof typeof PROVIDERS, target: URL, method: 'GET' | 'POST'): boolean {
  const provider = PROVIDERS[model];
  if (target.protocol !== 'https:' || target.username || target.password || target.hash) return false;
  if (target.origin === 'https://huggingface.co') {
    return method === 'GET' && target.pathname === `/api/spaces/${provider.space}/runtime` && !target.search;
  }
  if (target.origin !== provider.origin) return false;
  if (method === 'GET' && target.pathname === '/gradio_api/info' && !target.search) return true;
  if (method === 'POST' && target.pathname === '/gradio_api/upload' && !target.search) return true;
  if (provider.endpoints.some(endpoint => target.pathname === `/gradio_api/call${endpoint}`)) {
    return method === 'POST' && !target.search;
  }
  if (method === 'GET' && provider.endpoints.some(endpoint =>
    new RegExp(`^/gradio_api/call${endpoint}/[A-Za-z0-9_-]+$`).test(target.pathname)) && !target.search) return true;
  return method === 'GET' && /^\/gradio_api\/file=\/[A-Za-z0-9._~%/-]+$/.test(target.pathname);
}

export async function proxyZeroGpuProviderRequest(
  input: ZeroGpuProxyInput,
  fetcher: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
  signal?: AbortSignal,
): Promise<Response> {
  signal?.throwIfAborted();
  if (!Object.hasOwn(PROVIDERS, input.model)) throw new ZeroGpuProxyError(400, 'Unbekanntes ZeroGPU-Modell.');
  const model = input.model as keyof typeof PROVIDERS;
  let target: URL;
  try {
    target = new URL(input.target);
  } catch {
    throw new ZeroGpuProxyError(400, 'Ungültiges ZeroGPU-Ziel.');
  }
  if (!isAllowedTarget(model, target, input.method)) {
    throw new ZeroGpuProxyError(403, 'ZeroGPU-Ziel oder Aktion ist nicht freigegeben.');
  }

  let body: Buffer | undefined;
  if (input.method === 'POST') {
    if (typeof input.contentType !== 'string' ||
        !(/^(?:application\/json(?:;\s*charset=utf-8)?|multipart\/form-data;\s*boundary=[A-Za-z0-9'()+_,./:=?-]+)$/i).test(input.contentType) ||
        typeof input.bodyBase64 !== 'string' ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.bodyBase64)) {
      throw new ZeroGpuProxyError(400, 'Ungültiger ZeroGPU-Auftragsinhalt.');
    }
    body = Buffer.from(input.bodyBase64, 'base64');
    if (body.length > MAX_PROXY_BODY_BYTES || body.toString('base64') !== input.bodyBase64) {
      throw new ZeroGpuProxyError(413, 'ZeroGPU-Auftrag ist zu groß.');
    }
  } else if (input.contentType !== null || input.bodyBase64 !== null) {
    throw new ZeroGpuProxyError(400, 'GET-Anfragen dürfen keinen Auftragsinhalt enthalten.');
  }

  const submitting = isGpuSubmission(model, target, input.method);
  const credential = serverToken(env);
  if ('reason' in credential) throw new ZeroGpuProxyError(503, 'Serverseitige Hugging-Face-Zugangsdaten fehlen oder sind widersprüchlich.', submitting ? 'unverified' : undefined);
  // Uploads can disclose frames and audio before the inference call. Check
  // both independently. GET recovery never starts a job or sends new media.
  if (input.method === 'POST') {
    const quota = await checkZeroGpuQuota(model, fetcher, env, signal);
    signal?.throwIfAborted();
    if (quota.status !== 'available') {
      const unconfirmed = quota.reason === 'usage_unconfirmed';
      const reason = quota.status === 'blocked' && !unconfirmed ? 'quota' : 'unverified';
      throw new ZeroGpuProxyError(403, unconfirmed
        ? 'Kostenlose Nutzungsrechte für dieses Modell sind nicht bestätigt.'
        : 'ZeroGPU-Auftrag durch die kostenlose Kontingentprüfung gesperrt.', submitting ? reason : undefined,
        submitting && reason === 'quota' ? confirmedZeroGpuShortfall(quota, model) : undefined);
    }
  }

  signal?.throwIfAborted();
  try {
    return await fetcher(target.href, {
      method: input.method,
      headers: {
        authorization: `Bearer ${credential.token}`,
        accept: 'application/json, text/event-stream, video/mp4, audio/wav, */*',
        ...(input.contentType ? { 'content-type': input.contentType } : {}),
      },
      ...(body ? { body: new Uint8Array(body) } : {}),
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(240_000)]) : AbortSignal.timeout(240_000),
    });
  } catch {
    throw new ZeroGpuProxyError(502, 'Hugging-Face-Anfrage fehlgeschlagen. Kein automatischer Neuversuch.');
  }
}

export async function checkZeroGpuQuota(
  model: string,
  fetcher: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
  signal?: AbortSignal,
): Promise<ZeroGpuQuotaResult> {
  signal?.throwIfAborted();
  const requiredGpuSeconds = zeroGpuQuotaRequirement(model);
  if (requiredGpuSeconds === undefined) {
    return result('blocked', model, null, 'unsupported_model');
  }
  const credential = serverToken(env);
  if ('reason' in credential) {
    return result('unknown', model, requiredGpuSeconds, credential.reason ?? 'credentials_missing');
  }

  // A free HF account alone establishes no model or Space usage rights.
  // Only an exact server-side approval for this adapter can allow new work.
  if (!env.ZERO_GPU_FREE_USE_MODELS?.split(',').some(entry => entry.trim() === model)) {
    return result('blocked', model, requiredGpuSeconds, 'usage_unconfirmed');
  }

  const deadline = AbortSignal.timeout(10_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response: Response;
  try {
    response = await awaitProviderResponse(() => fetcher(QUOTA_URL, {
      method: 'GET',
      headers: { authorization: `Bearer ${credential.token}`, accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: active,
    }), active);
  } catch {
    signal?.throwIfAborted();
    return result('unknown', model, requiredGpuSeconds, 'provider_unavailable');
  }
  if (active.aborted) {
    discardProviderResponse(response);
    signal?.throwIfAborted();
    return result('unknown', model, requiredGpuSeconds, 'provider_unavailable');
  }
  if (response.status === 401 || response.status === 403) {
    discardProviderResponse(response);
    return result('unknown', model, requiredGpuSeconds, 'provider_auth');
  }
  if (!response.ok) {
    discardProviderResponse(response);
    return result('unknown', model, requiredGpuSeconds, 'provider_unavailable');
  }

  const payload = await readBoundedJson(response, active);
  signal?.throwIfAborted();
  if (active.aborted) return result('unknown', model, requiredGpuSeconds, 'provider_unavailable');
  const base = payload?.base;
  const remaining = payload?.current;
  const rawOverquota = payload?.overquotaUsed;
  const rawResetAt = payload?.resetsAt;
  if (
    typeof base !== 'number' || !Number.isFinite(base) || base <= 0 ||
    typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0 || remaining > base ||
    (rawOverquota !== undefined && rawOverquota !== null &&
      (typeof rawOverquota !== 'number' || !Number.isFinite(rawOverquota) || rawOverquota < 0)) ||
    (rawResetAt !== undefined && rawResetAt !== null &&
      (typeof rawResetAt !== 'string' || !Number.isFinite(Date.parse(rawResetAt))))
  ) {
    return result('unknown', model, requiredGpuSeconds, 'invalid_quota');
  }

  const accountType: ZeroGpuAccountType = ACCOUNT_QUOTAS.get(base) ?? 'unknown';
  const overquotaUsed = typeof rawOverquota === 'number' ? rawOverquota : null;
  const resetDate = typeof rawResetAt === 'string' ? new Date(rawResetAt) : null;
  const values = {
    remainingGpuSeconds: remaining,
    accountType,
    overquotaUsed,
    resetAt: resetDate?.toISOString() ?? null,
  };

  if (overquotaUsed !== null && overquotaUsed > 0) {
    return result('blocked', model, requiredGpuSeconds, 'paid_overquota', values);
  }
  if (accountType !== 'free') {
    return result('blocked', model, requiredGpuSeconds, 'paid_account', values);
  }
  if (remaining < requiredGpuSeconds) {
    return result('blocked', model, requiredGpuSeconds, 'insufficient_quota', values);
  }
  return result('available', model, requiredGpuSeconds, 'available', values);
}
