import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { completeFilmVoiceovers } from '../lib/filmVoicePreparation.ts';
import { CAST_VOICE_MODEL } from '../lib/sceneSpeech.ts';
import type { FilmScene } from '../src/types/zero.ts';

const old = 'data:audio/wav;base64,YQ==';
const fresh = 'data:audio/wav;base64,Yg==';
const modelId = 'Piper ONNX · de_DE-thorsten_cc0-medium (eigener ZERO-Worker)';
const scene: FilmScene = { id: 's1', index: 1, title: 'Flur', narrationText: 'Die Tür ist offen.', dialogueText: '', subtitleText: 'Die Tür ist offen.', location: 'Haus', timeOfDay: 'Nacht', durationSec: 8, cameraMovement: 'Statisch', characterIds: [], soundCue: '', imagePrompt: 'Flur', videoPrompt: 'Tür', audioDataUrl: old, voiceover: { modelId, sourceText: 'Die Tür ist zu.' }, status: 'Szenenbereit' };
const asset = { type: 'audio', url: fresh, modelId, sourceText: 'Die Tür ist offen.' };
test('stale recording is replaced by the unique matching archive before synthesis', async () => {
  const assigned = assignMatchingVoiceAssets([scene], [asset]);
  assert.equal(assigned.assigned, 1);
  assert.equal(scene.audioDataUrl, old);
  const result = await completeFilmVoiceovers(assigned.scenes, { validate: async url => url === fresh, generate: async () => assert.fail('archive should avoid synthesis') });
  assert.equal(result.voiceoversReady, 1);
  assert.equal(result.scenes[0].audioDataUrl, fresh);
});
test('whitespace-equivalent archived text survives the subsequent voice validation', async () => {
  const assigned = assignMatchingVoiceAssets([scene], [{ ...asset, sourceText: 'Die  Tür ist\n offen.' }], 'piper');
  assert.equal(assigned.assigned, 1);
  const result = await completeFilmVoiceovers(assigned.scenes, { validate: async () => true, generate: async () => assert.fail('same text should not be regenerated') });
  assert.equal(result.voiceoversReady, 1);
});
test('contradictory attached audio cannot be relabelled, and ambiguous replacements remain unresolved', () => {
  for (const assets of [[{ ...asset, url: old }], [asset, { ...asset, url: 'third' }], []]) {
    const result = assignMatchingVoiceAssets([scene], assets);
    assert.equal(result.assigned, 0);
    assert.equal(result.scenes[0].audioDataUrl, undefined);
  }
  assert.equal(assignMatchingVoiceAssets([scene], [{ ...asset, url: old }, asset]).scenes[0].audioDataUrl, fresh);
});
test('role imports and cast mixes are never automatically assigned as generic narration', () => {
  for (const model of ['Rollenaufnahme importiert', CAST_VOICE_MODEL, 'Qwen3-TTS 0.6B ZeroGPU']) {
    assert.equal(assignMatchingVoiceAssets([{ ...scene, audioDataUrl: undefined }], [{ ...asset, modelId: model }]).assigned, 0);
  }
});

test('PCM validation rejects nonfinite samples anywhere and does not swallow host errors', async () => {
  const { hasValidVoicePcm } = await import('../lib/voicePcmQuality.ts');
  const pcm = Float32Array.of(0.1, -0.1, 0.2, -0.2);
  const buffer = { numberOfChannels: 1, length: pcm.length, getChannelData: () => pcm };
  assert.equal(hasValidVoicePcm(buffer), true);
  pcm[3] = NaN;
  assert.equal(hasValidVoicePcm(buffer), false);
  pcm[3] = Infinity;
  assert.equal(hasValidVoicePcm(buffer), false);
  assert.equal(hasValidVoicePcm({ ...buffer, numberOfChannels: 0 }), false);
  assert.throws(() => hasValidVoicePcm({ ...buffer, getChannelData: () => { throw Error('host failed'); } }), /host failed/);
});
