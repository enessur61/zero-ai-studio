import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareLocalVoiceFallbackScenes, canSynthesizeUnboundTurn, isLocalVoiceSwitch } from '../lib/localVoiceFallback.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
import { resolveCachedThorstenRuntime, chooseAutomaticFilmVoice } from '../lib/intelligentModelRouter.ts';
import { QWEN_ROLE_MODEL } from '../src/zero/memory/roleTakeIdentity.ts';
import type { FilmSpeechTurn } from '../src/types/zero.ts';
const turns = [{ speakerId: 'narrator', text: 'Nacht.', geminiVoice: 'Charon' as const }, { speakerId: 'mara', text: 'Hallo?', geminiVoice: 'Kore' as const }, { speakerId: 'elias', text: 'Warte!', audioAssetId: 'saved-take' }];
const scene = { id: 's1', speechTurns: turns, durationSec: 8, videoUrl: '/archive/clip', imageUrl: '/assets/images/actor.png' };
test('only explicitly authorized device or first-party worker alternatives are accepted', () => {
  for (const mode of ['device','local','piper']) assert.equal(isLocalVoiceSwitch(mode), true);
  for (const mode of ['gemini','qwen','none','paid','auto',true,null]) assert.equal(isLocalVoiceSwitch(mode), false);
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

test('verified worker is chosen without reading or loading the device cache', async () => {
  for (const status of ['loaded', 'cached']) {
    assert.deepEqual(await resolveCachedThorstenRuntime({worker: async () => status, device: async () => assert.fail('unnecessary device probe')}), { engine: 'piper', workerStatus: status });
  }
});
test('missing, corrupt or unverified worker only permits a verified device', async () => {
  for (const status of [undefined, 'unloaded', 'cache-unavailable', 'cache-unverified', 'paid', 'unreachable', 'incompatible']) {
    assert.equal((await resolveCachedThorstenRuntime({worker: async () => status, device: async () => true})).engine, 'device');
    assert.equal((await resolveCachedThorstenRuntime({worker: async () => status, device: async () => false})).engine, null);
  }
  assert.equal(chooseAutomaticFilmVoice('cached', false, 'x'.repeat(1601)), 'piper');
  assert.equal(chooseAutomaticFilmVoice('cached', true, 'x'.repeat(5001)), null);
});
test('readiness timeouts fail closed and never defeat cancellation', async () => {
  const unavailable = async () => { throw new DOMException('timeout', 'TimeoutError'); };
  assert.equal((await resolveCachedThorstenRuntime({worker: unavailable, device: async () => true})).engine, 'device');
  assert.equal((await resolveCachedThorstenRuntime({worker: unavailable, device: unavailable})).engine, null);
  const abort = new AbortController();
  await assert.rejects(resolveCachedThorstenRuntime({worker: async () => { abort.abort(); return 'loaded'; }, device: async () => assert.fail('cancelled')}, abort.signal), {name:'AbortError'});
  await assert.rejects(resolveCachedThorstenRuntime({worker: async () => assert.fail('cancelled'), device: async () => false}, abort.signal), {name:'AbortError'});
});
const wav = 'data:audio/wav;base64,YQ==';
const take = {id:'saved',type:'audio',url:wav,modelId:QWEN_ROLE_MODEL,sourceText:'Hallo!',voiceLabel:'Qwen:Ryan:elias'};
const recoveryScene: {id:string;durationSec:number;videoUrl:string;speechTurns:FilmSpeechTurn[]} = {id:'s',durationSec:8.25,videoUrl:'/archive/exact',speechTurns:[{speakerId:'elias',text:'Hallo!'},{speakerId:'mara',text:'Fehlt.'}]};
test('switch binds only exact previously saved Qwen roles and leaves missing work, timing and video unchanged', () => {
  const [next] = prepareLocalVoiceFallbackScenes([recoveryScene],[take]);
  assert.equal(next.speechTurns[0].audioAssetId,'saved');
  assert.equal(next.speechTurns[1],recoveryScene.speechTurns[1]);
  assert.equal(next.durationSec,recoveryScene.durationSec);
  assert.equal(next.videoUrl,recoveryScene.videoUrl);
  assert.equal('audioAssetId' in recoveryScene.speechTurns[0],false);
  assert.equal(canSynthesizeUnboundTurn(next.speechTurns[0],false,true),false);
  assert.equal(canSynthesizeUnboundTurn(next.speechTurns[1],false,true),true);
  assert.equal(prepareLocalVoiceFallbackScenes([next],[take])[0],next);
});
test('wrong role or text never binds, explicit links and Gemini selection are not silently replaced', () => {
  for(const wrong of [{...take,sourceText:'Anders.'},{...take,voiceLabel:'Qwen:Ryan:mara'}]) assert.equal(prepareLocalVoiceFallbackScenes([recoveryScene],[wrong])[0],recoveryScene);
  const linked={...recoveryScene,speechTurns:[{...recoveryScene.speechTurns[0],audioAssetId:'manual'}]};
  assert.equal(prepareLocalVoiceFallbackScenes([linked],[take])[0],linked);
  const gemini={...recoveryScene,speechTurns:[{...recoveryScene.speechTurns[0],geminiVoice:'Charon' as const}]};
  assert.deepEqual(prepareLocalVoiceFallbackScenes([gemini],[take])[0].speechTurns,[recoveryScene.speechTurns[0]]);
});
test('ambiguous or contradictory role archives prevent synthesis or mutation', () => {
  for(const alternate of [{...take,id:'second',url:'data:audio/wav;base64,Yg=='},{...take,id:'second',url:'data:audio/wav;base64,Yg==',voiceLabel:'Qwen:Vivian:elias'},{...take,id:'second',voiceLabel:'Qwen:Vivian:elias'}]) {
    assert.throws(()=>prepareLocalVoiceFallbackScenes([recoveryScene],[take,alternate]),/Mehrdeutige|Widersprüchliche/);
    assert.equal('audioAssetId' in recoveryScene.speechTurns[0],false);
  }
});
test('exact completed cast is never invalidated by an unbound archival candidate', () => {
  const complete={...recoveryScene,audioDataUrl:wav,voiceover:{modelId:CAST_VOICE_MODEL,sourceText:sceneSpeechText(recoveryScene),castSignature:castSpeechSignature(recoveryScene.speechTurns)}};
  assert.equal(prepareLocalVoiceFallbackScenes([complete],[take])[0],complete);
});
