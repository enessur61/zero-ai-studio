import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmProviderReadiness, filterFilmTextModels } from '../server/filmProviderReadiness.ts';

const models = [{ id: 'gemini-3.8-flash' }, { id: 'cloudflare-glm-4.7-flash' }, { id: 'unknown-model' }];
const gemini = { ZERO_GEMINI_FREE_TIER_ONLY: 'true', ZERO_GEMINI_FREE_USE_PERMITTED: 'true', GEMINI_API_KEY: 'test-key' };
const cf = { ZERO_CLOUDFLARE_AI_ENABLED: 'true', ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED: 'true', CLOUDFLARE_ACCOUNT_ID: 'test-account', CLOUDFLARE_API_TOKEN: 'test-token' };

test('no configured provider means no cloud model candidates', () => {
  assert.deepEqual(filterFilmTextModels(models, {}), []);
});
test('missing or blank Gemini credentials cannot shadow configured Cloudflare', () => {
  for (const key of [undefined, '', '  ']) {
    assert.deepEqual(filterFilmTextModels(models, { ...cf, ...gemini, GEMINI_API_KEY: key }), [models[1]]);
  }
});
test('missing Gemini free-tier attestation cannot shadow Cloudflare', () => {
  assert.deepEqual(filterFilmTextModels(models, { ...cf, GEMINI_API_KEY: 'test-key' }), [models[1]]);
});
test('Cloudflare needs both free-plan flags and both nonblank credentials', () => {
  for (const key of Object.keys(cf)) {
    assert.equal(filmProviderReadiness({ ...cf, [key]: ' ' }).cloudflare, false);
    assert.deepEqual(filterFilmTextModels(models, { ...gemini, ...cf, [key]: undefined }), [models[0]]);
  }
});
test('both configured providers remain candidates in original order', () => {
  assert.deepEqual(filterFilmTextModels(models, { ...gemini, ...cf }), models.slice(0, 2));
});
test('readiness does not alter model metadata or add unknown providers', () => {
  const disabled = { id: 'gemini-3.8-flash', enabled: false, testPassed: false, costEur: 1 };
  assert.equal(filterFilmTextModels([disabled], gemini)[0], disabled);
  assert.deepEqual(filterFilmTextModels([models[2]], { ...gemini, ...cf }), []);
});
