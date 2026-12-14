import assert from 'node:assert/strict';
import {
  generateOpenCodeText,
  getOpenCodeStatus,
  parseOpenCodeModelId,
  OPENCODE_FREE_MODEL_IDS,
  OpenCodeBridgeError,
  OPENCODE_BRAIN_MODEL_ID,
  OPENCODE_FREE_MODEL_ID,
} from '../server/opencodeBridge.ts';

const env = {
  ZERO_OPENCODE_ENABLED: 'true',
  ZERO_OPENCODE_SERVER_URL: 'http://127.0.0.1:4096',
  ZERO_OPENCODE_SERVER_PASSWORD: 'a-test-password-that-is-long-enough',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const freeModel = {
  id: 'opencode/mimo-v2.6-flash-free',
  modelID: OPENCODE_FREE_MODEL_ID,
  providerID: 'opencode',
  enabled: true,
  status: 'active',
  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
};

let paths: string[] = [];
const fetcher: typeof fetch = async (input, init) => {
  const url = String(input);
  paths.push(url);
  assert.equal(new Headers(init?.headers).get('authorization')?.startsWith('Basic '), true);
  if (url.endsWith('/api/info')) return jsonResponse({ version: '2.4.2' });
  if (url.includes('/api/model?types=chat')) return jsonResponse({ data: [freeModel] });
  if (url.endsWith('/api/experimental/generate/text')) {
    return jsonResponse({ data: { text: 'BEREIT' } });
  }
  return jsonResponse({ error: 'not found' }, 404);
};

const status = await getOpenCodeStatus(env, fetcher);
assert.equal(status.configured, true);
assert.equal(status.reachable, true);
assert.equal(status.modelReady, true);
assert.deepEqual(status.availableModels, [OPENCODE_FREE_MODEL_ID]);
assert.match(status.message, /0 USD/);

paths = [];
const generated = await generateOpenCodeText('Antworte BEREIT.', undefined, env, fetcher);
assert.equal(generated.text, 'BEREIT');
assert.equal(generated.costUsd, 0);
assert.equal(generated.modelId, OPENCODE_FREE_MODEL_ID);
assert.equal(paths.some((path) => path.endsWith('/api/experimental/generate/text')), true);

// ZERO AUTO must select another verified free model when MiMo is not available.
const alternateModelId = 'deepseek-v4.1-flash-free';
const alternateModelFetcher: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.endsWith('/api/info')) return jsonResponse({ version: '2.4.2' });
  if (url.includes('/api/model?types=chat')) {
    return jsonResponse({ data: [{ ...freeModel, id: `opencode/${alternateModelId}`, modelID: alternateModelId }] });
  }
  if (url.endsWith('/api/experimental/generate/text')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as { model?: { providerID?: string; id?: string } };
    assert.deepEqual(body.model, { providerID: 'opencode', id: alternateModelId });
    return jsonResponse({ data: { text: 'ALTERNATIVE FREE MODEL' } });
  }
  return jsonResponse({ error: 'not found' }, 404);
};
const alternateGenerated = await generateOpenCodeText('Use the available free model.', undefined, env, alternateModelFetcher);
assert.equal(alternateGenerated.modelId, alternateModelId);
assert.equal(alternateGenerated.text, 'ALTERNATIVE FREE MODEL');
assert.equal(parseOpenCodeModelId('opencode-deepseek-v4.1-flash-free'), 'deepseek-v4.1-flash-free');
assert.equal(OPENCODE_FREE_MODEL_IDS.includes('big-pickle'), true);
// Syntax acceptance is not supplier approval; the live catalogue must also
// contain an explicitly approved ZERO free-model ID.
assert.equal(parseOpenCodeModelId('opencode-new-community-free-model'), 'new-community-free-model');
assert.throws(() => parseOpenCodeModelId('opencode-invalid/model'), OpenCodeBridgeError);

const newlyPublishedFreeModel = {
  ...freeModel,
  id: 'opencode/new-community-free-model',
  modelID: 'new-community-free-model',
};
let unapprovedGenerationAttempted = false;
const dynamicCatalogFetcher: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith('/api/info')) return jsonResponse({ version: '2.4.2' });
  if (url.includes('/api/model?types=chat')) return jsonResponse({ data: [freeModel, newlyPublishedFreeModel] });
  if (url.endsWith('/api/experimental/generate/text')) {
    unapprovedGenerationAttempted = true;
    return jsonResponse({ data: { text: 'MUST NOT BE USED' } });
  }
  throw new Error('Unexpected OpenCode request in allowlist test.');
};
const dynamicCatalogStatus = await getOpenCodeStatus(env, dynamicCatalogFetcher);
assert.deepEqual(dynamicCatalogStatus.availableModels, [OPENCODE_FREE_MODEL_ID]);
assert.equal(dynamicCatalogStatus.availableModels.includes('new-community-free-model'), false);
assert.equal((OPENCODE_FREE_MODEL_IDS as readonly string[]).includes('new-community-free-model'), false, 'new catalog models are not approved automatically');
await assert.rejects(
  () => generateOpenCodeText('Do not call an unapproved endpoint.', 'new-community-free-model', env, dynamicCatalogFetcher),
  (error: unknown) => error instanceof OpenCodeBridgeError,
);
assert.equal(unapprovedGenerationAttempted, false, 'unapproved free-priced models must be rejected before the generation endpoint is called');

const paidModelFetcher: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith('/api/info')) return jsonResponse({});
  if (url.includes('/api/model?types=chat')) {
    return jsonResponse({ data: [{ ...freeModel, cost: [{ input: 0.1, output: 0.1, cache: { read: 0, write: 0 } }] }] });
  }
  throw new Error('Generation must not run for a non-free model.');
};
const paidStatus = await getOpenCodeStatus(env, paidModelFetcher);
assert.equal(paidStatus.modelReady, false);
assert.deepEqual(paidStatus.availableModels, []);
await assert.rejects(
  () => generateOpenCodeText('Do not run.', undefined, env, paidModelFetcher),
  (error: unknown) => error instanceof OpenCodeBridgeError,
);

const disabled = await getOpenCodeStatus({ ...env, ZERO_OPENCODE_ENABLED: 'false' }, fetcher);
assert.equal(disabled.configured, false);
assert.equal(disabled.modelReady, false);

const insecureRemote = await getOpenCodeStatus({
  ...env,
  ZERO_OPENCODE_SERVER_URL: 'http://example.com:4096',
}, fetcher);
assert.equal(insecureRemote.configured, false);

assert.equal(OPENCODE_BRAIN_MODEL_ID, 'opencode-mimo-v2.6-flash-free');
const oauthFetcher: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.endsWith('/api/integration') && !init?.method) {
    return jsonResponse({ data: [{ id: 'opencode', name: 'OpenCode', methods: [{ id: 'oauth-login', type: 'oauth', label: 'Sign in' }], connections: [] }] });
  }
  if (url.endsWith('/api/integration/opencode/connect/oauth')) {
    return jsonResponse({ data: { attemptID: 'attempt_123', url: 'https://auth.opencode.ai/login', instructions: 'Authorize ZERO', mode: 'auto' } });
  }
  if (url.endsWith('/api/integration/opencode/connect/oauth/attempt_123') && !init?.method) {
    return jsonResponse({ data: { status: 'pending', time: { created: 1, expires: 2 } } });
  }
  if (url.endsWith('/api/integration/opencode/connect/oauth/attempt_123/complete')) {
    return new Response(null, { status: 204 });
  }
  return jsonResponse({ error: 'not found' }, 404);
};
const options = await (await import('../server/opencodeBridge.ts')).listOpenCodeAuthOptions(env, oauthFetcher);
assert.equal(options.length, 1);
assert.equal(options[0].methods[0].id, 'oauth-login');
const oauth = await (await import('../server/opencodeBridge.ts')).startOpenCodeOAuth('opencode', 'oauth-login', env, oauthFetcher);
assert.equal(oauth.attemptID, 'attempt_123');
assert.equal(oauth.url, 'https://auth.opencode.ai/login');
const oauthStatus = await (await import('../server/opencodeBridge.ts')).getOpenCodeOAuthStatus('opencode', 'attempt_123', env, oauthFetcher) as { data?: { status?: string } };
assert.equal(oauthStatus.data?.status, 'pending');
await (await import('../server/opencodeBridge.ts')).completeOpenCodeOAuth('opencode', 'attempt_123', 'https://auth.opencode.ai/callback?code=123', env, oauthFetcher);

console.log('OpenCode bridge and OAuth tests passed.');

const noCacheWriteFetcher: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith('/api/info')) return jsonResponse({ version: '2.4.2' });
  if (url.includes('/api/model?types=chat')) {
    return jsonResponse({ data: [{ ...freeModel, cost: [{ input: 0, output: 0, cache: { read: 0 } }] }] });
  }
  throw new Error('Generation must not run in this pricing metadata test.');
};
const noCacheWriteStatus = await getOpenCodeStatus(env, noCacheWriteFetcher);
assert.equal(noCacheWriteStatus.modelReady, true);

import { test } from 'node:test';
test('conflicting live prices for one OpenCode identity cannot authorize inference', async () => {
  let generated = 0;
  const alternate = { ...freeModel, modelID: alternateModelId, id: `opencode/${alternateModelId}` };
  for (const conflict of [{ ...freeModel, cost: [{ input: 1, output: 0 }] }, { ...freeModel, enabled: false }, { ...freeModel, cost: [] }]) {
    for (const catalog of [[freeModel, conflict], [conflict, freeModel], [freeModel, conflict, alternate]]) {
      const ambiguous: typeof fetch = async input => {
        const url = String(input);
        if (url.endsWith('/api/info')) return jsonResponse({ version: 'fixture' });
        if (url.includes('/api/model?types=chat')) return jsonResponse({ data: catalog });
        generated++; return jsonResponse({ data: { text: 'unexpected' } });
      };
      const status = await getOpenCodeStatus(env, ambiguous);
      assert.deepEqual(status.availableModels, catalog.length === 3 ? [alternateModelId] : []);
      await assert.rejects(generateOpenCodeText('Do not dispatch ambiguous model.', OPENCODE_FREE_MODEL_ID, env, ambiguous));
    }
  }
  assert.equal(generated, 0);
});
