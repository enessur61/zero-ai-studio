import assert from 'node:assert/strict';
import {
  generateOpenCodeText,
  getOpenCodeStatus,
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
    return jsonResponse({ data: { text: 'BEREIT', cost: 0 } });
  }
  return jsonResponse({ error: 'not found' }, 404);
};

const status = await getOpenCodeStatus(env, fetcher);
assert.equal(status.configured, true);
assert.equal(status.reachable, true);
assert.equal(status.modelReady, true);
assert.match(status.message, /0 USD/);

paths = [];
const generated = await generateOpenCodeText('Antworte BEREIT.', env, fetcher);
assert.equal(generated.text, 'BEREIT');
assert.equal(generated.costUsd, 0);
assert.equal(generated.modelId, OPENCODE_FREE_MODEL_ID);
assert.equal(paths.some((path) => path.endsWith('/api/experimental/generate/text')), true);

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
await assert.rejects(
  () => generateOpenCodeText('Do not run.', env, paidModelFetcher),
  (error: unknown) => error instanceof OpenCodeBridgeError,
);

const badResponseFetcher: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith('/api/info')) return jsonResponse({});
  if (url.includes('/api/model?types=chat')) return jsonResponse({ data: [freeModel] });
  return jsonResponse({ data: { text: 'BEREIT', cost: 0.01 } });
};
await assert.rejects(
  () => generateOpenCodeText('Reject paid response.', env, badResponseFetcher),
  (error: unknown) => error instanceof OpenCodeBridgeError && error.statusCode === 402,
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
console.log('OpenCode bridge tests passed.');
