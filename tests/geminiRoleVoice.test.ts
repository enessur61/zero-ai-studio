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
