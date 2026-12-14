import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testedModel, routeChat as chooseZeroChatModel, routeMedia as chooseZeroMediaModel, routingBudget, routingEnvironment } from './modelRoutingFixture.ts';
import { assertRequiredLipSyncPlan } from '../src/zero/compiler/lipSyncPlan.ts';
import { hasVerifiedCloudAdapter, hasLocalRuntimeEvidence, hasCurrentFreeQuota } from '../src/zero/core/modelEligibility.ts';
import { filterConfiguredMediaModels } from '../server/filmProviderReadiness.ts';
import { createKernelTasks, reduceKernelTasks, KernelSessionEpoch, reportOwnedTask, taskRows } from '../src/zero/kernel/taskRegistry.ts';
import type { BudgetGuardState, ModelDefinition } from '../src/types/zero.ts';

const model = {
  id: 'flux-1-schnell-free', enabled: true, requiresPaidKey: false, requiresExternalGpu: false,
  costEur: 0, executionMode: 'FREE CLOUD', status: 'FUNKTIONIERT', hasRealAdapter: true, testPassed: true,
} as ModelDefinition;
test('cloud evidence fails closed for missing or non-boolean safety flags', () => {
  assert.equal(hasVerifiedCloudAdapter(model), true);
  for (const patch of [
    { requiresPaidKey: undefined }, { requiresExternalGpu: undefined }, { enabled: 'true' },
    { testPassed: 'true' }, { hasRealAdapter: 1 }, { costEur: '0' },
    { freeTierType: 'GESPERRT (KOSTENPFLICHTIG)' }, { status: 'LOKAL INSTALLIERT' },
  ]) assert.equal(hasVerifiedCloudAdapter({ ...model, ...patch } as ModelDefinition), false);
});
test('local runtime reports cannot certify a cloud adapter or revive a blocked model', () => {
  const local = { ...model, executionMode: 'LOCAL ON-DEVICE', status: 'BROWSER TEST ERFORDERLICH', hasRealAdapter: false, testPassed: false } as ModelDefinition;
  assert.equal(hasLocalRuntimeEvidence(local, [local.id]), true);
  assert.equal(hasVerifiedCloudAdapter(local), false);
  assert.equal(hasLocalRuntimeEvidence(local, []), false);
  assert.equal(hasLocalRuntimeEvidence({ ...local, status: 'GESPERRT' }, [local.id]), false);
});
test('quota evidence must be current, complete and finite', () => {
  const quota = { requestsToday: 0, dailySoftLimit: 1, exhausted: false, lastResetDate: '2026-12-05' };
  const eligible = (patch: object) => hasCurrentFreeQuota({ freeQuotaUsage: { [model.id]: { ...quota, ...patch } } } as BudgetGuardState, model.id, '2026-12-05');
  assert.equal(eligible({}), true);
  for (const patch of [{ lastResetDate: '2026-12-04' }, { lastResetDate: '2026-12-06' }, { exhausted: 'false' }, { requestsToday: 1 }, { requestsToday: -1 }, { dailySoftLimit: Infinity }]) assert.equal(eligible(patch), false);
});
test('media configuration excludes unconfigured providers and unknown IDs', () => {
  const models = ['flux-1-schnell-free', 'cloudflare-whisper-large-v3-turbo', 'gemini-3.8-flash-tts', 'gemini-3.5-transcribe', 'gemini-unknown'].map(id => ({ id }));
  const cf = { ZERO_CLOUDFLARE_AI_ENABLED: 'true', ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED: 'true', CLOUDFLARE_ACCOUNT_ID: 'test', CLOUDFLARE_API_TOKEN: 'test' };
  const gemini = { ZERO_GEMINI_FREE_TIER_ONLY: 'true', ZERO_GEMINI_FREE_USE_PERMITTED: 'true', GEMINI_API_KEY: 'test' };
  assert.deepEqual(filterConfiguredMediaModels(models, {}), []);
  assert.deepEqual(filterConfiguredMediaModels(models, cf), models.slice(0, 2));
  assert.deepEqual(filterConfiguredMediaModels(models, gemini), models.slice(2, 4));
  assert.deepEqual(filterConfiguredMediaModels(models, { ...cf, ...gemini }), models.slice(0, 4));
});
test('session reset invalidates old studio reporters and protects live film tasks from recovery', () => {
  const epoch = new KernelSessionEpoch();
  const old = epoch.capture();
  let state = createKernelTasks();
  const dispatch = (event: Parameters<typeof reduceKernelTasks>[1]) => { state = reduceKernelTasks(state, event); };
  assert.equal(reportOwnedTask(epoch, old, dispatch, 'director', { state: 'running', label: 'film', percent: 5 }), true);
  const live = state;
  dispatch({ type: 'recover-film', projectId: 'old-project' });
  assert.equal(state, live);
  epoch.invalidate();
  dispatch({ type: 'reset' });
  assert.equal(reportOwnedTask(epoch, old, dispatch, 'director', { state: 'ready', label: 'stale', percent: 100 }), false);
  assert.equal(state.director, null);
  const current = epoch.capture();
  dispatch({ type: 'recover-film', projectId: 'confirmed-project' });
  assert.equal(taskRows(state).find(row => row.id === 'director')?.task.projectId, 'confirmed-project');
  assert.equal(reportOwnedTask(epoch, current, dispatch, 'director', null), true);
  assert.equal(state.director, null);
});

test('required lip sync rejects a later impossible shot before clip work begins', () => {
  const valid = { title: 'Elias', hasCharacterDialogue: true, singleActorDialogue: true, hasVoiceAudio: true };
  const input = { required: true, sendClipReferences: true, sendAudioReferences: true, useVoice: true, scenes: [valid] };
  assert.doesNotThrow(() => assertRequiredLipSyncPlan(input));
  assert.throws(() => assertRequiredLipSyncPlan({ ...input, scenes: [valid, { ...valid, title: 'Mehrpersonenszene', singleActorDialogue: false }] }), /Mehrpersonenszene/);
  for (const patch of [{ sendClipReferences: false }, { sendAudioReferences: false }, { useVoice: false }]) {
    assert.throws(() => assertRequiredLipSyncPlan({ ...input, ...patch }), /Keine neuen Clips/);
  }
  assert.throws(() => assertRequiredLipSyncPlan({ ...input, scenes: [{ ...valid, hasVoiceAudio: false }] }), /Sprecheraufnahme/);
});
test('optional lipsync and non-speaking shots do not impose new consent or voice requirements', () => {
  const input = { required: false, sendClipReferences: false, sendAudioReferences: false, useVoice: false,
    scenes: [{ title: 'Szene', hasCharacterDialogue: true, singleActorDialogue: false, hasVoiceAudio: false }] };
  assert.doesNotThrow(() => assertRequiredLipSyncPlan(input));
  assert.doesNotThrow(() => assertRequiredLipSyncPlan({ ...input, required: true, scenes: [{ ...input.scenes[0], hasCharacterDialogue: false }] }));
});

test('actual text and media routes honor common evidence and retain task allowlists', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  const text = testedModel('gemini-3.8-flash', now);
  const image = testedModel(model.id, now);
  const budget = { ...routingBudget, freeQuotaUsage: { [text.id]: { requestsToday: 0, dailySoftLimit: 1, exhausted: false, lastResetDate: '2026-12-05' } } } as BudgetGuardState;
  assert.equal(chooseZeroChatModel([text], budget, undefined, now)?.modelId, text.id);
  assert.equal(chooseZeroChatModel([{ ...text, requiresPaidKey: undefined } as unknown as ModelDefinition], budget, undefined, now), null);
  assert.equal(chooseZeroMediaModel([image], budget, 'image', [], now)?.modelId, image.id);
  assert.equal(chooseZeroMediaModel([{ ...image, testPassed: 'true' } as unknown as ModelDefinition], budget, 'image', [], now), null);
  assert.equal(chooseZeroMediaModel([image], budget, 'video', [], now), null);
  assert.equal(chooseZeroMediaModel([{ ...image, id: 'unknown-cloud-model' }], budget, 'image', [], now), null);
});

test('explicit contradictory or unknown cost classifications cannot enter automatic cloud or device routing', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  const budget = structuredClone(routingBudget);
  const image = testedModel(model.id, now);
  const local = { ...model, id: 'zero-timeline-video-60s', category: 'Videogenerierung', executionMode: 'LOCAL ON-DEVICE', status: 'BROWSER TEST ERFORDERLICH' } as ModelDefinition;
  for (const freeTierType of ['unbekannt', null, 'DAUERHAFT KOSTENLOS (LOKAL)']) {
    assert.equal(chooseZeroMediaModel([{ ...image, freeTierType } as ModelDefinition], budget, 'image', [], now), null);
  }
  for (const freeTierType of ['unbekannt', null, 'EINGESCHRÄNKT KOSTENLOS (FREE TIER)', 'DAUERHAFT KOSTENLOS (OPEN CLOUD)']) {
    assert.equal(chooseZeroMediaModel([{ ...local, freeTierType } as ModelDefinition], budget, 'video', [local.id], now), null);
  }
  const open = { ...image, freeTierType: 'DAUERHAFT KOSTENLOS (OPEN CLOUD)' as const };
  assert.equal(hasVerifiedCloudAdapter(open), true, 'generic evidence accepts open cloud');
  assert.equal(chooseZeroMediaModel([open], budget, 'image', [], now), null, 'FLUX requires its own Free Tier classification');
  assert.equal(chooseZeroMediaModel([image], budget, 'image', [], now, undefined,
    { ...routingEnvironment, ZERO_COST_RESOURCE_GUARD_ENABLED: 'false' }), null);
  assert.equal(chooseZeroMediaModel([{ ...local, freeTierType: 'DAUERHAFT KOSTENLOS (LOKAL)' }], budget, 'video', [local.id], now)?.modelId, local.id);
  assert.equal(chooseZeroMediaModel([local], budget, 'video', [local.id], now)?.modelId, local.id, 'legacy optional classification remains compatible');
});
test('device probe cannot revive unavailable adapters or unrecognized statuses', () => {
  const local = { ...model, executionMode: 'LOCAL ON-DEVICE' } as ModelDefinition;
  for (const status of ['ADAPTER FEHLT', 'FREE-TIER AUSGESCHÖPFT', 'RATE LIMIT', 'VORÜBERGEHEND AUSGELASTET', 'GESPERRT', 'NICHT KOMPATIBEL', 'unbekannt', undefined]) {
    assert.equal(hasLocalRuntimeEvidence({ ...local, status } as ModelDefinition, [local.id]), false, String(status));
  }
  for (const status of ['FUNKTIONIERT', 'LOKAL INSTALLIERT', 'BROWSER TEST ERFORDERLICH', 'INSTALLATION ERFORDERLICH'] as const) {
    assert.equal(hasLocalRuntimeEvidence({ ...local, status }, [local.id]), true);
  }
});
