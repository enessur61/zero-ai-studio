import assert from 'node:assert/strict';
import { isPiperWorkerHealthPayload, isPiperWorkerCacheOnlyHealthPayload, isPiperWorkerReadyWithoutDownload, PIPER_WORKER_HEALTH_EXPECTED } from '../server/piperWorkerHealth.ts';

const valid = {
  ok: true,
  auth_configured: true,
  engine: PIPER_WORKER_HEALTH_EXPECTED.engine,
  model_id: PIPER_WORKER_HEALTH_EXPECTED.modelId,
  voice: PIPER_WORKER_HEALTH_EXPECTED.modelId,
  engine_version: PIPER_WORKER_HEALTH_EXPECTED.engineVersion,
  model_revision: PIPER_WORKER_HEALTH_EXPECTED.modelRevision,
  voice_revision: PIPER_WORKER_HEALTH_EXPECTED.voiceRevision,
  engine_license: PIPER_WORKER_HEALTH_EXPECTED.engineLicense,
  voice_dataset_license: PIPER_WORKER_HEALTH_EXPECTED.voiceDatasetLicense,
  voice_training_base: PIPER_WORKER_HEALTH_EXPECTED.voiceTrainingBase,
  model_sha256: PIPER_WORKER_HEALTH_EXPECTED.modelSha256,
  cost_eur: 0,
  paid_fallback: false,
  voice_artifact_license: 'CC0-1.0', commercial_use_confirmed: true,
  voice_loaded: false,
};

assert.equal(isPiperWorkerHealthPayload(valid), true);
assert.equal(isPiperWorkerHealthPayload(null), false);
assert.equal(isPiperWorkerHealthPayload([]), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, model_sha256: 'wrong' }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, voice_revision: 'un-pinned-revision' }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, engine_version: '1.3.0' }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, engine_license: 'MIT' }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, voice_dataset_license: 'unknown' }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, cost_eur: 0.01 }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, paid_fallback: true }), false);
assert.equal(isPiperWorkerHealthPayload({ ...valid, commercial_use_confirmed: false }), false);

console.log('Piper worker health metadata gate tests passed.');

const cold = {...valid,model_download_policy:'cache-only-v1',voice_cache_verified:true,execution_provider_policy:'CPU_ONLY',execution_providers:['CPUExecutionProvider'],active_execution_providers:[]};
assert.equal(isPiperWorkerCacheOnlyHealthPayload(valid),false);
assert.equal(isPiperWorkerReadyWithoutDownload(valid),false);
assert.equal(isPiperWorkerReadyWithoutDownload(cold),true);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,voice_cache_verified:false}),false);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,voice_loaded:true,active_execution_providers:['CPUExecutionProvider']}),true);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,voice_loaded:true,active_execution_providers:['CUDAExecutionProvider']}),false);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,voice_loaded:undefined}),false);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,cost_eur:1}),false);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,execution_providers:['CUDAExecutionProvider']}),false);
assert.equal(isPiperWorkerReadyWithoutDownload({...cold,active_execution_providers:['CPUExecutionProvider']}),false);
