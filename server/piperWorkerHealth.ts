export const PIPER_WORKER_HEALTH_EXPECTED = Object.freeze({
  engine: 'Piper ONNX CPU',
  modelId: 'de_DE-thorsten_cc0-medium',
  engineVersion: '1.8.0',
  modelRevision: '9beb8542b91ec176ad58adbf9f6085f96b6caa17',
  voiceRevision: '9beb8542b91ec176ad58adbf9f6085f96b6caa17',
  engineLicense: 'GPL-3.0-or-later',
  voiceArtifactLicense: 'CC0-1.0',
  voiceDatasetLicense: 'CC0',
  voiceTrainingBase: 'Thorsten-Voice/Piper-Base (Thorsten-Voice CC0 recordings only)',
  modelSha256: '3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f',
});

export function isPiperWorkerHealthPayload(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const health = value as Record<string, unknown>;
  return health.ok === true &&
    health.auth_configured === true &&
    health.engine === PIPER_WORKER_HEALTH_EXPECTED.engine &&
    health.model_id === PIPER_WORKER_HEALTH_EXPECTED.modelId &&
    health.voice === PIPER_WORKER_HEALTH_EXPECTED.modelId &&
    health.engine_version === PIPER_WORKER_HEALTH_EXPECTED.engineVersion &&
    health.model_revision === PIPER_WORKER_HEALTH_EXPECTED.modelRevision &&
    health.voice_revision === PIPER_WORKER_HEALTH_EXPECTED.voiceRevision &&
    health.engine_license === PIPER_WORKER_HEALTH_EXPECTED.engineLicense &&
    health.voice_dataset_license === PIPER_WORKER_HEALTH_EXPECTED.voiceDatasetLicense &&
    health.voice_training_base === PIPER_WORKER_HEALTH_EXPECTED.voiceTrainingBase &&
    health.model_sha256 === PIPER_WORKER_HEALTH_EXPECTED.modelSha256 &&
    health.cost_eur === 0 &&
    health.paid_fallback === false &&
    health.voice_artifact_license === PIPER_WORKER_HEALTH_EXPECTED.voiceArtifactLicense &&
    health.commercial_use_confirmed === true;
}

/** Remote recovery also requires verified persistence across worker restarts. */
export function isPiperWorkerReplayHealthPayload(
  value: unknown, env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ZERO_PIPER_WORKER_REPLAY_PERSISTENCE_CONFIRMED === 'true' &&
    isPiperWorkerHealthPayload(value) &&
    (value as Record<string, unknown>).idempotency_protocol === 'sqlite-v1';
}

/** A compatible identity is not proof of available weights or a safe cold load. */
export function isPiperWorkerCacheOnlyHealthPayload(value: unknown): boolean {
  return isPiperWorkerHealthPayload(value) &&
    (value as Record<string, unknown>).model_download_policy === 'cache-only-v1';
}

export function isPiperWorkerReadyWithoutDownload(value: unknown): boolean {
  if (!isPiperWorkerCacheOnlyHealthPayload(value)) return false;
  const h = value as Record<string, unknown>;
  return h.voice_cache_verified === true &&
    h.execution_provider_policy === 'CPU_ONLY' &&
    Array.isArray(h.execution_providers) && h.execution_providers.length === 1 &&
    h.execution_providers[0] === 'CPUExecutionProvider' &&
    Array.isArray(h.active_execution_providers) &&
    ((h.voice_loaded === false && h.active_execution_providers.length === 0) ||
      (h.voice_loaded === true && h.active_execution_providers.length === 1 &&
        h.active_execution_providers[0] === 'CPUExecutionProvider'));
}
