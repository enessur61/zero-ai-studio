import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareLocalVoiceFallbackScenes, canSynthesizeUnboundTurn, isLocalVoiceSwitch } from '../lib/localVoiceFallback.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
const turns = [{ speakerId: 'narrator', text: 'Nacht.', geminiVoice: 'Charon' as const }, { speakerId: 'mara', text: 'Hallo?', geminiVoice: 'Kore' as const }, { speakerId: 'elias', text: 'Warte!', audioAssetId: 'saved-take' }];
const scene = { id: 's1', speechTurns: turns, durationSec: 8, videoUrl: '/archive/clip', imageUrl: '/assets/images/actor.png' };
test('only two explicitly local alternatives are accepted', () => {
  for (const mode of ['device','local']) assert.equal(isLocalVoiceSwitch(mode), true);
  for (const mode of ['gemini','qwen','piper','none','paid',true,null]) assert.equal(isLocalVoiceSwitch(mode), false);
});
test('incomplete scene switches unbound cloud voices and preserves roles, timing, media and linked takes', () => {
  const [next] = prepareLocalVoiceFallbackScenes([scene]);
  assert.deepEqual(next.speechTurns, [{ speakerId: 'narrator', text: 'Nacht.' }, { speakerId: 'mara', text: 'Hallo?' }, turns[2]]);
  assert.equal(next.durationSec, scene.durationSec);
  assert.equal(next.videoUrl, scene.videoUrl);
  assert.equal(next.imageUrl, scene.imageUrl);
  assert.equal(scene.speechTurns[0].geminiVoice, 'Charon');
  assert.equal(prepareLocalVoiceFallbackScenes([next])[0], next);
});
test('a completed verified mix is reused and unchanged', () => {
  const complete = { ...scene, audioDataUrl: 'data:audio/wav;base64,abc', voiceover: { modelId: CAST_VOICE_MODEL, sourceText: sceneSpeechText(scene), castSignature: castSpeechSignature(turns) } };
  assert.equal(prepareLocalVoiceFallbackScenes([complete])[0], complete);
  const stale = { ...complete, voiceover: { ...complete.voiceover, castSignature: 'old' } };
  const [next] = prepareLocalVoiceFallbackScenes([stale]);
  assert.equal(next.audioDataUrl, undefined);
  assert.equal(next.voiceover, undefined);
});
test('local missing-role synthesis requires explicit opt-in and does not replace explicit recordings', () => {
  assert.equal(canSynthesizeUnboundTurn(turns[1], false, false), false);
  assert.equal(canSynthesizeUnboundTurn(turns[1], false, true), true);
  assert.equal(canSynthesizeUnboundTurn(turns[1], true, false), true);
  assert.equal(canSynthesizeUnboundTurn(turns[2], true, true), false);
  assert.equal(canSynthesizeUnboundTurn({ speakerId: 'narrator' }, false, false), true);
  assert.equal(canSynthesizeUnboundTurn({ speakerId: 'mara' }, false, false), false);
});
