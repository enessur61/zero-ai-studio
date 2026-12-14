/** Set only by the authenticated ZERO proxy for a GPU request it did not submit. */
export const ZERO_GPU_PRE_SUBMISSION_REJECTION_HEADER = 'x-zero-gpu-pre-submission-rejection';
export type ZeroGpuPreSubmissionRejection = 'quota' | 'unverified';
/** Diagnostic only; never authorizes or releases a submission. */
export const ZERO_GPU_QUOTA_SHORTFALL_HEADER = 'x-zero-gpu-quota-shortfall';
export const ZERO_GPU_FREE_BASE_SECONDS = 300;

export type ZeroGpuQuotaModel = 'ltx23' | 'ltx25' | 'ltx25audio' | 'sadtalker' | 'qwen3tts';

export const ZERO_GPU_QUOTA_REQUIREMENTS: Readonly<Record<ZeroGpuQuotaModel, number>> = {
  ltx23: 75,
  ltx25: 120,
  ltx25audio: 92,
  sadtalker: 115,
  qwen3tts: 60,
};

export function zeroGpuQuotaRequirement(model: string): number | undefined {
  return Object.entries(ZERO_GPU_QUOTA_REQUIREMENTS).find(([name]) => name === model)?.[1];
}

export interface ZeroGpuQuotaShortfall {
  model: string;
  requiredGpuSeconds: number;
  remainingGpuSeconds: number;
  resetAt: string | null;
}

/** Validate bounded, model-specific diagnostics; never infer eligibility. */
export function readZeroGpuQuotaShortfall(value: unknown, model: string): ZeroGpuQuotaShortfall | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const data = value as Record<string, unknown>;
  const required = zeroGpuQuotaRequirement(model);
  const remaining = data.remainingGpuSeconds;
  const reset = data.resetAt;
  if (required === undefined || data.model !== model || data.requiredGpuSeconds !== required ||
      typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0 || remaining >= required ||
      (reset !== null && (typeof reset !== 'string' || reset.length > 32 || !Number.isFinite(Date.parse(reset))))) return;
  return { model, requiredGpuSeconds: required, remainingGpuSeconds: remaining, resetAt: reset === null ? null : new Date(reset).toISOString() };
}

/** Only an explicitly verified free-account shortfall may supply detail. */
export function confirmedZeroGpuShortfall(value: unknown, model: string): ZeroGpuQuotaShortfall | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const data = value as Record<string, unknown>;
  if (data.status !== 'blocked' || data.reason !== 'insufficient_quota' || data.accountType !== 'free' ||
      (data.overquotaUsed !== null && data.overquotaUsed !== 0)) return;
  return readZeroGpuQuotaShortfall(value, model);
}

export function zeroGpuShortfallMessage(detail: ZeroGpuQuotaShortfall): string {
  // Round down for display so a shortfall just below the floor cannot look eligible.
  const remaining = (Math.floor(detail.remainingGpuSeconds * 100) / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 });
  const reset = detail.resetAt ? new Date(detail.resetAt).toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }) : undefined;
  return `Kostenloses ZeroGPU-Kontingent: ${remaining} GPU-Sekunden verfügbar, mindestens ${detail.requiredGpuSeconds} benötigt. ` +
    (reset ? `Gemeldeter Rücksetzzeitpunkt: ${reset}. Kontingent danach erneut prüfen. ` : 'Rücksetzzeitpunkt nicht bestätigt. ') +
    'Kein Auftrag gestartet; kein automatischer Neuversuch.';
}
