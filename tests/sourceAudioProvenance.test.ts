import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSourceAudioReview, confirmSourceAudio, readProductionAudio, MAX_SOURCE_AUDIO_BYTES } from '../lib/sourceAudioProvenance.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
import { castAudioDigest } from '../lib/castTimeline.mjs';
import type { FilmScene } from '../src/types/zero.ts';
const wav = 'data:audio/wav;base64,AAECAwQ=';
const other = 'data:audio/wav;base64,AAECAwU=';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const scene = (id = 's1'): FilmScene => ({ id, index: 1, title: 'Scene', location: 'Ort', timeOfDay: 'Tag', durationSec: 8,
  cameraMovement: 'Statisch', characterIds: [], narrationText: 'Hallo', dialogueText: '', subtitleText: 'Hallo', soundCue: '',
  imagePrompt: 'Bild', videoPrompt: 'Kamera', status: 'Szenenbereit', audioDataUrl: wav,
  voiceover: {modelId: 'Thorsten', sourceText: 'Hallo'} });
const neverFetch: typeof fetch = async () => { throw Error('unexpected network request'); };
async function record(scenes: FilmScene[], music?: string, fetcher = neverFetch) {
  const review = createSourceAudioReview('p', scenes, true, music);
  if (music) review.acceptMusic((await review.readMusic(undefined, fetcher)).identity);
  for (const s of scenes) if (s.audioDataUrl) review.acceptVoice((await review.readVoice(s, undefined, fetcher)).identity);
  const result = review.finish(); assert.ok(result); return result;
}
test('embedded voice proof hashes the actual compressed bytes without a fetch, not the URL or PCM', async () => {
  const source = await readProductionAudio(wav, undefined, neverFetch);
  assert.deepEqual(source.bytes, new Uint8Array([0,1,2,3,4]));
  assert.deepEqual(source.identity, { sha256: hash(source.bytes), sizeBytes: 5 });
  const proof = await record([scene()]);
  assert.equal(proof.voices[0].sha256, source.identity.sha256);
  assert.match(proof.voices[0].speechSha256, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(proof).includes('Hallo'), false);
  assert.equal(JSON.stringify(proof).includes('base64'), false);
  assert.deepEqual(await confirmSourceAudio('p', [scene()], true, undefined, proof, undefined, neverFetch), proof);
  await assert.rejects(confirmSourceAudio('p', [{...scene(), audioDataUrl: other}], true, undefined, proof, undefined, neverFetch), /Neuauftrag/);
});
test('same mutable music URL with changed bytes is rejected and no second fetch supplies decoder input', async () => {
  let calls = 0, bytes = new Uint8Array([8,9,10]);
  const fetcher: typeof fetch = async () => { calls++; return new Response(bytes); };
  const url = '/api/music/selected';
  const proof = await record([scene()], url, fetcher);
  assert.equal(calls, 1); assert.deepEqual(proof.music, {sha256:hash(bytes), sizeBytes:3});
  assert.deepEqual(await confirmSourceAudio('p',[scene()],true,url,proof,undefined,fetcher),proof);
  bytes = new Uint8Array([8,9,11]);
  await assert.rejects(confirmSourceAudio('p',[scene()],true,url,proof,undefined,fetcher), /Neuauftrag/);
  assert.equal(calls, 3);
});
test('identical speech bytes cannot substitute changed speaker, order, model or role timeline', async () => {
  const speechTurns = [{speakerId:'a',text:'Hallo'}, {speakerId:'b',text:'Welt'}];
  const digest = await castAudioDigest(wav); assert.ok(digest);
  const voiceover = {modelId:CAST_VOICE_MODEL,sourceText:sceneSpeechText({speechTurns}),castSignature:castSpeechSignature(speechTurns),castTimeline:{version:1 as const,sampleRate:8000,totalSamples:80,audioDigest:digest,spans:[{speakerId:'a',startSample:0,endSample:40},{speakerId:'b',startSample:40,endSample:80}]}};
  const original = {...scene(),speechTurns,voiceover};
  const proof = await record([original]);
  // Reordered JSON keys must not change canonical valid metadata.
  const t = voiceover.castTimeline;
  const same = {...original,voiceover:{...voiceover,castTimeline:{spans:t.spans,totalSamples:t.totalSamples,audioDigest:t.audioDigest,version:t.version,sampleRate:t.sampleRate}}};
  assert.deepEqual(await confirmSourceAudio('p',[same],true,undefined,proof,undefined,neverFetch),proof);
  for (const changed of [
    {...original,speechTurns:[...speechTurns].reverse()},
    {...original,voiceover:{...voiceover,modelId:'other'}},
    {...original,voiceover:{...voiceover,castTimeline:{...t,spans:[{speakerId:'a',startSample:0,endSample:41},{speakerId:'b',startSample:41,endSample:80}]}}},
  ]) await assert.rejects(confirmSourceAudio('p',[changed],true,undefined,proof,undefined,neverFetch), /Neuauftrag/);
});
test('source plan cannot omit, add or reorder voices or silently select music', async () => {
  const scenes = [scene(),scene('s2')], proof = await record(scenes);
  for (const changed of [[...scenes].reverse(), [scene()], [...scenes,scene('s3')]]) {
    await assert.rejects(confirmSourceAudio('p',changed,true,undefined,proof,undefined,neverFetch), /Neuauftrag/);
  }
  await assert.rejects(confirmSourceAudio('p',scenes,false,undefined,proof,undefined,neverFetch), /Neuauftrag/);
  await assert.rejects(confirmSourceAudio('p',scenes,true,'/added-music',proof,undefined,neverFetch), /Neuauftrag/);
  await assert.rejects(confirmSourceAudio('other',scenes,true,undefined,proof,undefined,neverFetch), /Neuauftrag/);
  assert.throws(()=>createSourceAudioReview('p',[scene(),scene()],true), /Neuauftrag/);
});
test('optional failed decode cannot be presented as complete source proof; explicit silence is distinct', async () => {
  const scenes = [scene(),scene('s2')];
  const review = createSourceAudioReview('p',scenes,true);
  review.acceptVoice((await review.readVoice(scenes[0])).identity);
  assert.equal(review.finish(),undefined);
  const proof = await record(scenes);
  const exact = createSourceAudioReview('p',scenes,true,undefined,proof);
  exact.acceptVoice((await exact.readVoice(scenes[0])).identity);
  assert.throws(()=>exact.finish(), /Neuauftrag/);
  assert.deepEqual(createSourceAudioReview('p',scenes,false).finish(), {format:1,projectId:'p',includeVoices:false,voices:[],music:null});
});
test('bounded stream read, missing response and abort fail without retry or replacement', async () => {
  let calls=0;
  const fetcher:typeof fetch = async()=> {calls++;return new Response('too large',{headers:{'content-length':String(MAX_SOURCE_AUDIO_BYTES+1)}});};
  await assert.rejects(readProductionAudio('/large',undefined,fetcher),/32 MiB/); assert.equal(calls,1);
  await assert.rejects(readProductionAudio('/missing',undefined,async()=>new Response('',{status:404})),/Neuauftrag/);
  await assert.rejects(readProductionAudio('data:audio/wav;base64,',undefined,neverFetch),/Neuauftrag/);
  const controller=new AbortController(); controller.abort();
  await assert.rejects(readProductionAudio('/never',controller.signal,neverFetch),{name:'AbortError'});
  const pending=new AbortController();
  const load=readProductionAudio('/hang',pending.signal,async()=>new Promise(()=>{}));
  pending.abort(); await assert.rejects(load,{name:'AbortError'});
});
test('unreviewed or modified identities cannot be accepted as decoder inputs', async()=>{
  const s=scene(),review=createSourceAudioReview('p',[s],true,wav);
  assert.throws(()=>review.acceptMusic({sha256:'a'.repeat(64),sizeBytes:5}), /Neuauftrag/);
  const source=await review.readVoice(s);
  assert.throws(()=>review.acceptVoice({...source.identity,sha256:'b'.repeat(64)}), /Neuauftrag/);
  review.acceptVoice(source.identity);
  assert.throws(()=>review.acceptVoice(source.identity), /Neuauftrag/);
  const music=await review.readMusic(); review.acceptMusic(music.identity);
  assert.ok(review.finish());
});
