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

test('a shared archive URL cannot attest two different scripts or voice identities', () => {
  const s = { narrationText: 'Hallo' };
  const candidate = { ...asset('Hallo'), modelId: 'Piper ONNX · de_DE-thorsten_cc0-medium (eigener ZERO-Worker)', voiceLabel: 'Thorsten' };
  const contradictions = [
    { ...candidate, sourceText: 'Andere Zeile' },
    { ...candidate, modelId: 'Lokale deutsche Stimme (eSpeak NG)' },
    { ...candidate, voiceLabel: 'Andere Stimme' },
    { ...candidate, sourceText: undefined, modelId: 'Rollenaufnahme importiert' },
  ];
  for (const other of contradictions) for (const assets of [[candidate, other], [other, candidate]]) {
    assert.equal(assignMatchingVoiceAssets([s], assets).assigned, 0);
    assert.equal(assignMatchingVoiceAssets([s], assets, 'piper').assigned, 0);
  }
});

test('role-bound aliases cannot masquerade as generic narration even without source metadata', () => {
  const generic = asset('Hallo');
  for (const role of [{ ...generic, sourceText: undefined, voiceLabel: 'Qwen:Ryan:elias' }, { ...generic, sourceText: undefined, modelId: 'Rollenaufnahme importiert' }]) {
    assert.equal(assignMatchingVoiceAssets([{ narrationText: 'Hallo' }], [generic, role]).assigned, 0);
  }
});

test('identical legacy aliases retain stronger model provenance independent of archive order', () => {
  const candidate = { ...asset('Hallo'), modelId: 'Piper ONNX · de_DE-thorsten_cc0-medium (eigener ZERO-Worker)' };
  const legacy = asset(' Hallo  ');
  for (const assets of [[candidate, legacy], [legacy, candidate]]) {
    const result = assignMatchingVoiceAssets([{ narrationText: 'Hallo' }], assets);
    assert.equal(result.assigned, 1);
    assert.equal((result.scenes[0] as { voiceover?: { modelId: string } }).voiceover?.modelId, candidate.modelId);
  }
});
