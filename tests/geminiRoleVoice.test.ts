import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestGeminiRoleVoice } from '../lib/api.ts';
import { GEMINI_CAST_TTS_MODEL } from '../lib/sceneSpeech.ts';

test('a Gemini role request sends the assigned voice and accepts only its confirmed free WAV', async () => {
  const previous = globalThis.fetch;
  const wav = 'data:audio/wav;base64,YQ==';
  let response = { audioDataUrl: wav, modelUsed: GEMINI_CAST_TTS_MODEL, voiceName: 'Kore', costEur: 0 };
  let narratorDirection: 'quiet' | undefined;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), '/api/audio/tts');
    assert.deepEqual(JSON.parse(String(init?.body)), { text: 'Ich bin hier.', voiceName: 'Kore', roleVoice: true, ...(narratorDirection && { narratorDirection }) });
    return Response.json(response);
  };
  try {
    assert.equal(await requestGeminiRoleVoice('Ich bin hier.', 'Kore'), wav);
    narratorDirection = 'quiet';
    assert.equal(await requestGeminiRoleVoice('Ich bin hier.', 'Kore', undefined, narratorDirection), wav);
    narratorDirection = undefined;
    response = { ...response, voiceName: 'Charon' };
    await assert.rejects(requestGeminiRoleVoice('Ich bin hier.', 'Kore'), /gewählte Rollenstimme/);
    response = { ...response, voiceName: 'Kore', costEur: 0.01 };
    await assert.rejects(requestGeminiRoleVoice('Ich bin hier.', 'Kore'), /kostenlose WAV/);
  } finally { globalThis.fetch = previous; }
});


test('unconfirmed Gemini role responses retain the same retry key until a valid assigned WAV arrives', async () => {
  const previous = globalThis.fetch;
  const keys: (string | null)[] = [];
  const wav = 'data:audio/wav;base64,YQ==';
  const good = {audioDataUrl: wav, modelUsed: GEMINI_CAST_TTS_MODEL, voiceName: 'Kore', costEur: 0};
  const responses = [{...good, voiceName: 'Charon'}, {...good, costEur: 1}, good, good];
  try {
    globalThis.fetch = async (_input, init) => {
      keys.push(new Headers(init?.headers).get('Idempotency-Key'));
      return Response.json(responses.shift());
    };
    const request = () => requestGeminiRoleVoice('Bitte dieselbe Rollenaufnahme wiederherstellen.', 'Kore');
    await assert.rejects(request, /gewählte Rollenstimme/);
    await assert.rejects(request, /kostenlose WAV/);
    assert.equal(await request(), wav);
    assert.equal(await request(), wav);
    assert.ok(keys[0]);
    assert.equal(keys[1], keys[0]);
    assert.equal(keys[2], keys[0]);
    assert.notEqual(keys[3], keys[0]);
  } finally { globalThis.fetch = previous; }
});
