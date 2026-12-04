import assert from 'node:assert/strict';
import { test } from 'node:test';
import { providerStreamFailure, ZeroGpuProductionPausedError } from '../lib/zeroGpuDiagnostics.ts';

test('empty provider errors identify the actual speech or video adapter without inventing a cause', () => {
  for (const model of ['Qwen3-TTS (Sprache)', 'LTX 2.3 (Video)', 'LTX 2.5 Audio (Lippenanimation)'] as const) {
    const error = providerStreamFailure('null', model);
    assert.ok(error instanceof ZeroGpuProductionPausedError);
    assert.ok(error.message.startsWith(model + ':'));
    assert.match(error.message, /Grund ist unbestätigt/);
    assert.equal(error.reason, 'unknown');
  }
});
test('explicit GPU quota evidence is distinct from queue overload', () => {
  assert.equal(providerStreamFailure('{"message":"You have exceeded your GPU quota"}', 'Qwen3-TTS (Sprache)').reason, 'quota');
  assert.equal(providerStreamFailure('{"error":"Queue is full"}', 'LTX 2.3 (Video)').reason, 'busy');
  assert.equal(providerStreamFailure('GPU unavailable').reason, 'unknown');
});
test('provider messages cannot expose raw prompts, credentials or other input', () => {
  const secret = 'private-input-12345';
  for (const payload of [secret, JSON.stringify({ detail: 'GPU quota exhausted ' + secret }), JSON.stringify({ error: 'Queue is full ' + secret })]) {
    assert.ok(!providerStreamFailure(payload).message.includes(secret));
  }
});
