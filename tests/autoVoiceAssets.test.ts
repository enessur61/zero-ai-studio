import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
const asset = (text: string, url = 'data:audio/wav;base64,YQ==', type = 'audio') => ({ sourceText: text, url, type });
test('unique complete text assigns voice while retaining scene data', () => {
  const s = { id: 'a', narrationText: 'Hallo  Welt', imageUrl: 'image', durationSec: 8 };
  const result = assignMatchingVoiceAssets([s], [asset('Hallo Welt')]);
  assert.equal(result.assigned, 1);
  assert.deepEqual(result.scenes[0], {...s,audioDataUrl:asset('').url,status:'Szenenbereit'});
});
test('existing voice, partial match, wrong media and transient URL are not overwritten or assigned', () => {
  const scenes = [{narrationText:'Hallo Welt',audioDataUrl:'existing'}, {narrationText:'Hallo Welt!'}, {narrationText:'Musik'}, {narrationText:'Blob'}];
  const result = assignMatchingVoiceAssets(scenes,[asset('Hallo Welt'),asset('Musik','url','music'),asset('Blob','blob:test')]);
  assert.equal(result.assigned,0); assert.deepEqual(result.scenes,scenes);
});
test('ambiguous different voices are not guessed; repeated records of same URL are safe', () => {
  const scenes = [{narrationText:'Hallo'}];
  assert.equal(assignMatchingVoiceAssets(scenes,[asset('Hallo','url1'),asset('Hallo','url2')]).assigned,0);
  assert.equal(assignMatchingVoiceAssets(scenes,[asset('Hallo'),asset('Hallo')]).assigned,1);
});

test('role-bound Qwen takes cannot fill generic narration even without a voice preference', () => {
  const scenes = [{ narrationText: 'Hallo' }];
  const role = { ...asset('Hallo'), modelId: 'Qwen3-TTS 0.6B ZeroGPU' };
  assert.equal(assignMatchingVoiceAssets(scenes, [role]).assigned, 0);
  assert.equal(assignMatchingVoiceAssets(scenes, [{ ...asset('Hallo'), voiceLabel: 'Qwen:Ryan:elias' }]).assigned, 0);
  assert.equal(assignMatchingVoiceAssets(scenes, [role, asset('Hallo', 'generic')]).assigned, 1);
});
