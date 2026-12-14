export type ZeroGpuProviderLabel = 'ZeroGPU' | 'Qwen3-TTS (Sprache)' | 'LTX 2.3 (Video)' | 'LTX 2.5 (Video)' | 'LTX 2.5 Audio (Lippenanimation)' | 'SadTalker (Porträt)';

export class ZeroGpuProductionPausedError extends Error {
  constructor(message: string, readonly reason: 'quota' | 'busy' | 'unknown' = 'unknown', readonly submissionRejected = false) { super(message); }
}

/** Public runtime/contract metadata rejected the adapter before any upload or job. */
export class ZeroGpuContractUnavailableError extends Error {}

/** A local policy rejection for this exact adapter, before any provider job.
 * Distinct from quota, connectivity, timeouts and ambiguous submissions. */
export class ZeroGpuModelUseUnavailableError extends ZeroGpuContractUnavailableError {}

/** Only classified evidence may reach the UI; never relay raw provider data. */
export function providerStreamFailure(payload: string, provider: ZeroGpuProviderLabel = 'ZeroGPU'): ZeroGpuProductionPausedError {
  let message: unknown;
  try { message = JSON.parse(payload); } catch { message = payload; }
  if (message && typeof message === 'object') {
    const fields = message as Record<string, unknown>;
    message = [fields.message, fields.error, fields.detail].find(value => typeof value === 'string');
  }
  const quota = typeof message === 'string' &&
    /(?:\b(?:zerogpu|gpu)\s+quota\b.{0,30}\b(?:exceeded|exhausted)\b|\b(?:exceeded|exhausted)\b.{0,35}\b(?:zerogpu|gpu)\s+quota\b)/i.test(message);
  if (quota) return new ZeroGpuProductionPausedError(provider + ': Hugging Face meldet ein ausgeschöpftes ZeroGPU-Kontingent. Episode kann später fortgesetzt werden.', 'quota');
  const busy = typeof message === 'string' && /\b(?:queue\s+(?:is\s+)?full|server\s+(?:is\s+)?overloaded|too many requests)\b/i.test(message);
  if (busy) return new ZeroGpuProductionPausedError(provider + ': Hugging Face meldet eine Auslastungsgrenze. Kein automatischer Neuversuch.', 'busy');
  return new ZeroGpuProductionPausedError(provider + ': Hugging Face hat die Erzeugung abgebrochen. Der genaue Grund ist unbestätigt.');
}
