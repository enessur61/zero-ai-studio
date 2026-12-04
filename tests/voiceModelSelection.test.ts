import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { completeFilmVoiceovers } from '../lib/filmVoicePreparation.ts';
import { DEVICE_PIPER_MODEL } from '../lib/devicePiperContract.ts';
import type { FilmScene } from '../src/types/zero.ts';
const piper = 'Piper ONNX · de_DE-thorsten_cc0-medium (eigener ZERO-Worker)';
const local = 'Lokale deutsche Stimme (eSpeak NG)';
const oldAudio = 'data:audio/wav;base64,YQ==';
const newAudio = 'data:audio/wav;base64,Yg==';
const text = '02:13 Uhr. Die Nachricht.';
const scene: FilmScene = { id: 's1', index: 1, title: 'Nachricht', narrationText: text, dialogueText: '', subtitleText: text, location: 'Wohnung', timeOfDay: 'Nacht', durationSec: 10, cameraMovement: 'Statisch', characterIds: [], soundCue: '', imagePrompt: 'Wohnung', videoPrompt: 'Handy', audioDataUrl: oldAudio, imageUrl: 'image', status: 'Szenenbereit' };
const asset = (modelId: string | undefined, url: string, sourceText = text) => ({type:'audio', sourceText, url, modelId});
test('Piper selection replaces a previously attached eSpeak voice with the exact Piper asset', () => {
  const result = assignMatchingVoiceAssets([scene], [asset(local, oldAudio), asset(piper, newAudio)], 'piper');
  assert.equal(result.assigned, 1);
  assert.equal(result.scenes[0].audioDataUrl, newAudio);
  assert.equal(scene.audioDataUrl, oldAudio);
  assert.equal(result.scenes[0].imageUrl, scene.imageUrl);
});
test('unproven or wrong-model recording does not bypass selected voice generation', async () => {
  const result = assignMatchingVoiceAssets([scene], [asset(undefined, oldAudio), asset(local, oldAudio), asset(piper, newAudio, 'other text')], 'piper');
  assert.equal(result.scenes[0].audioDataUrl, undefined);
  assert.equal(result.scenes[0].status, 'Bild bereit');
  const calls: string[] = [];
  const prepared = await completeFilmVoiceovers(result.scenes, { generate: async s => { calls.push(s.narrationText); return {audioDataUrl:newAudio,modelUsed:piper}; } });
  assert.deepEqual(calls, [text]);
  assert.equal(prepared.scenes[0].audioDataUrl, newAudio);
  const resumed = assignMatchingVoiceAssets(prepared.scenes, [], 'piper');
  assert.equal(resumed.scenes[0].audioDataUrl, newAudio);
  const revised = { ...resumed.scenes[0], narrationText: 'Elias legt das Handy weg.' };
  assert.equal(assignMatchingVoiceAssets([revised], [], 'piper').scenes[0].audioDataUrl, undefined);
});
test('matching attached recording is kept, even with multiple valid recordings', () => {
  const result = assignMatchingVoiceAssets([scene], [asset(piper, oldAudio), asset(piper, newAudio)], 'piper');
  assert.equal(result.scenes[0], scene);
  assert.equal(result.assigned, 0);
});
test('natural voice selection reuses a saved local Thorsten recording only for its original text', () => {
  const recorded = { ...scene, audioDataUrl: newAudio, voiceover: { modelId: DEVICE_PIPER_MODEL, sourceText: text } };
  assert.equal(assignMatchingVoiceAssets([recorded], [], 'piper').scenes[0].audioDataUrl, newAudio);
  assert.equal(assignMatchingVoiceAssets([{ ...recorded, dialogueText: 'Wer ist da?' }], [], 'piper').scenes[0].audioDataUrl, undefined);
});
test('ambiguous matches, foreign model and wrong script do not fill an empty scene', () => {
  const empty = {...scene, audioDataUrl:undefined};
  for (const assets of [[asset(piper, oldAudio),asset(piper,newAudio)], [asset(local,oldAudio)], [asset(piper,oldAudio,'different')]]) {
    assert.equal(assignMatchingVoiceAssets([empty],assets,'piper').scenes[0].audioDataUrl,undefined);
  }
  assert.equal(assignMatchingVoiceAssets([empty],[asset('piper-tts-de-worker',newAudio)],'piper').scenes[0].audioDataUrl,undefined);
  assert.equal(assignMatchingVoiceAssets([empty],[asset(local,oldAudio),asset(piper,newAudio)],'local').scenes[0].audioDataUrl,oldAudio);
});
test('default editor policy and silent non-speech scenes retain existing recordings', () => {
  assert.equal(assignMatchingVoiceAssets([scene], [asset(piper,newAudio)]).scenes[0], scene);
  const nonSpeech = {...scene, narrationText:''};
  assert.equal(assignMatchingVoiceAssets([nonSpeech], [], 'piper').scenes[0], nonSpeech);
});
test('required regeneration propagates provider failure without falling back to the old recording', async () => {
  const result = assignMatchingVoiceAssets([scene], [asset(local,oldAudio)],'piper');
  const prepared = await completeFilmVoiceovers(result.scenes, { generate: async () => { throw Error('Piper unavailable'); } });
  assert.equal(prepared.voiceoversReady,0);
  assert.ok(prepared.warnings.some(w=>w.includes('Piper unavailable')));
});
