import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignMatchingVoiceAssets } from '../lib/autoVoiceAssets.ts';
import { CAST_VOICE_MODEL, castSpeechSignature } from '../lib/sceneSpeech.ts';
import { chooseAutomaticFilmVoice, synthesizeAutomaticThorsten } from '../lib/intelligentModelRouter.ts';
import { DevicePiperPreparationError, DEVICE_PIPER_MODEL } from '../lib/devicePiperContract.ts';
const url = 'data:audio/wav;base64,YQ==';
const correct = {type:'audio',url,sourceText:'Hallo',modelId:DEVICE_PIPER_MODEL};
const scene = {narrationText:'Hallo',audioDataUrl:url,voiceover:{modelId:DEVICE_PIPER_MODEL,sourceText:'Hallo'}};
test('attached generic audio cannot bypass conflicting archive aliases, even with matching scene metadata', () => {
  for (const bad of [{...correct,sourceText:'Anders'}, {...correct,modelId:'Rollenaufnahme importiert'}, {...correct,voiceLabel:'Other'}, {...correct,modelId:'gemini-3.8-flash-lite-tts'}]) {
    const first = {...correct,voiceLabel:'Thorsten'};
    for (const assets of [[first,bad],[bad,first]]) {
      for (const preference of [undefined,'piper'] as const) {
        const result = assignMatchingVoiceAssets([scene],assets,preference);
        assert.equal(result.scenes[0].audioDataUrl,undefined);
        assert.equal(result.assigned,0);
      }
    }
  }
  assert.equal(scene.audioDataUrl,url);
});
test('attached audio with known different text or model is replaced only by a different unique URL', () => {
  const replacement = {...correct,url:'different'};
  for (const bad of [{...correct,sourceText:'Andere Zeile'}, {...correct,modelId:'gemini-3.8-flash-lite-tts'}]) {
    const result = assignMatchingVoiceAssets([scene],[bad,replacement]);
    assert.equal(result.scenes[0].audioDataUrl,'different');
    assert.equal(result.assigned,1);
  }
  assert.equal(assignMatchingVoiceAssets([{narrationText:'Hallo',audioDataUrl:url}],[{...correct,sourceText:'Andere Zeile'}]).scenes[0].audioDataUrl,undefined);
});
test('consistent attached takes, legacy data without contradictions and exact cast mix remain usable', () => {
  assert.equal(assignMatchingVoiceAssets([scene],[correct],'piper').scenes[0],scene);
  assert.equal(assignMatchingVoiceAssets([scene],[]).scenes[0],scene);
  const legacy = {narrationText:'Hallo',audioDataUrl:url};
  assert.equal(assignMatchingVoiceAssets([legacy],[{type:'audio',url,sourceText:'Unbestätigter Alttext'}]).scenes[0],legacy);
  const turns = [{speakerId:'elias',text:'Hallo'}];
  const cast = {...scene,speechTurns:turns,voiceover:{modelId:CAST_VOICE_MODEL,sourceText:'Hallo',castSignature:castSpeechSignature(turns)}};
  assert.equal(assignMatchingVoiceAssets([cast],[{...correct,modelId:CAST_VOICE_MODEL}]).scenes[0],cast);
});
test('AUTO chooses same Thorsten runtime based on full text length, including boundaries', () => {
  for (const n of [1,1600]) {
    assert.equal(chooseAutomaticFilmVoice('unloaded',true,'a'.repeat(n)),'device');
    assert.equal(chooseAutomaticFilmVoice('cached',true,'a'.repeat(n)),'piper');
  }
  for (const n of [1601,5000]) {
    assert.equal(chooseAutomaticFilmVoice('unloaded',true,'a'.repeat(n)),null);
    assert.equal(chooseAutomaticFilmVoice('cached',true,'a'.repeat(n)),'piper');
  }
  for (const n of [0,5001]) assert.equal(chooseAutomaticFilmVoice('loaded',true,'a'.repeat(n)),null);
  assert.equal(chooseAutomaticFilmVoice('unreachable',true,'a'.repeat(1601)),null);
  assert.equal(chooseAutomaticFilmVoice('loaded',true),'piper');
  assert.equal(chooseAutomaticFilmVoice('unloaded',true),'device');
});
test('AUTO makes no calls for oversized inputs, routes long inputs directly and never retries ambiguous failures', async () => {
  const calls:string[]=[];
  const adapters={device:async (text:string)=>{calls.push('device:'+text.length);throw new DevicePiperPreparationError('prepare');},piper:async (text:string)=>{calls.push('piper:'+text.length);return text;}};
  await assert.rejects(synthesizeAutomaticThorsten('loaded',true,'a'.repeat(5001),adapters));
  assert.deepEqual(calls,[]);
  const long='a'.repeat(1601);
  await assert.rejects(synthesizeAutomaticThorsten('unloaded',true,long,adapters));
  assert.deepEqual(calls,[]);
  assert.equal((await synthesizeAutomaticThorsten('cached',true,long,adapters)).recording,long);
  assert.deepEqual(calls,['piper:1601']);
  const short=await synthesizeAutomaticThorsten('cached',true,'Hallo',adapters);
  assert.equal(short.switched,false);
  assert.deepEqual(calls,['piper:1601','piper:5']);
  await assert.rejects(synthesizeAutomaticThorsten('unloaded',true,'Hallo',adapters), DevicePiperPreparationError);
  assert.deepEqual(calls,['piper:1601','piper:5','device:5']);
  await assert.rejects(synthesizeAutomaticThorsten('unloaded',true,'Hallo',{...adapters,device:async()=>{throw new Error('inference');}}));
  assert.deepEqual(calls,['piper:1601','piper:5','device:5']);
});
