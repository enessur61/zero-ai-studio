import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preflightNewDirectorMedia, requiresFilmSpeech, selectAutomaticCloudCast } from '../src/zero/intelligence/filmMediaRouter.ts';
const base = { strictClips:true, audioAnimationPossible:false, automaticVoice:true, allowCloudCast:false };
function fixture(overrides = {}) {
  const calls = [];
  const defaults = { video:async()=>{}, thorsten:async()=> 'piper', gemini:async()=> 'eligible', qwen:async()=>{} };
  const probes = Object.fromEntries(Object.entries({...defaults,...overrides}).map(([name,fn])=>[name,async signal=>{calls.push(name);return fn(signal);} ]));
  return {calls,probes};
}
test('new strict film checks the required video route before any voice probe',async()=>{
  const f=fixture();assert.equal(await preflightNewDirectorMedia(base,f.probes),'piper');
  assert.deepEqual(f.calls,['video','thorsten']);
});
test('unavailable mandatory video stops before any text/media work or voice checks',async()=>{
  const f=fixture({video:async()=>{throw Error('video unavailable');}});
  await assert.rejects(preflightNewDirectorMedia({...base,allowCloudCast:true},f.probes),/video unavailable/);
  assert.deepEqual(f.calls,['video']);
});
test('fresh full cast permission selects eligible Gemini without local cache or Qwen probe',async()=>{
  const f=fixture();assert.equal(await preflightNewDirectorMedia({...base,allowCloudCast:true},f.probes),'gemini');
  assert.deepEqual(f.calls,['video','gemini']);
});
test('Qwen contract is checked only as a pre-submission alternative; no Thorsten downgrade',async()=>{
  for(const status of ['missing-key','unconfigured','quota-exhausted',undefined,true]){
    const f=fixture({gemini:async()=>status});
    assert.equal(await preflightNewDirectorMedia({...base,allowCloudCast:true},f.probes),'qwen');
    assert.deepEqual(f.calls,['video','gemini','qwen']);
  }
  const f=fixture({gemini:async()=>{throw Error('metadata failed');},qwen:async()=>{throw Error('contract failed');}});
  await assert.rejects(preflightNewDirectorMedia({...base,allowCloudCast:true},f.probes),/keine Ein-Stimmen-Ersetzung/);
  assert.deepEqual(f.calls,['video','gemini','qwen']);
});
test('no cloud cast consent never probes cloud services, even when local cache is missing',async()=>{
  const f=fixture({thorsten:async()=>{throw Error('cache missing');}});
  await assert.rejects(preflightNewDirectorMedia(base,f.probes),/cache missing/);
  assert.deepEqual(f.calls,['video','thorsten']);
});
test('local storyboards and audio-eligible shots defer video model selection',async()=>{
  for(const patch of [{strictClips:false},{audioAnimationPossible:true}]){
    const f=fixture({thorsten:async()=> 'device'});
    assert.equal(await preflightNewDirectorMedia({...base,...patch},f.probes),'device');
    assert.deepEqual(f.calls,['thorsten']);
  }
});
test('explicit and silent voice settings are not automatically changed',async()=>{
  const f=fixture();assert.equal(await preflightNewDirectorMedia({...base,automaticVoice:false,allowCloudCast:true},f.probes),undefined);
  assert.deepEqual(f.calls,['video']);
  const g=fixture();assert.equal(await preflightNewDirectorMedia({...base,strictClips:false,automaticVoice:false},g.probes),undefined);
  assert.deepEqual(g.calls,[]);
});
test('speech is the default unless an explicit silent request wins',()=>{
  assert.equal(requiresFilmSpeech('Erstelle einen Mysteryfilm über eine Nachtfahrt.'),true);
  assert.equal(requiresFilmSpeech('Film ohne Sprecherstimme.'),false);
  assert.equal(requiresFilmSpeech('Stummfilm mit Dialog.'),true);
  assert.equal(requiresFilmSpeech('Stummfilm mit mehreren Stimmen.'),true);
});
test('cancellation before and between metadata probes never chooses another model',async()=>{
  const already=fixture();await assert.rejects(preflightNewDirectorMedia(base,already.probes,AbortSignal.abort()),{name:'AbortError'});assert.deepEqual(already.calls,[]);
  for(const stage of ['video','gemini','qwen','thorsten']){
    const c=new AbortController();const f=fixture({gemini:async()=> 'unconfigured',[stage]:async()=>{c.abort();throw Error('interrupted');}});
    await assert.rejects(preflightNewDirectorMedia({...base,allowCloudCast:stage!=='thorsten'},f.probes,c.signal));
    assert.equal(f.calls.at(-1),stage);
  }
  const f=fixture({gemini:async()=>{throw new DOMException('aborted','AbortError');}});
  await assert.rejects(selectAutomaticCloudCast(f.probes),{name:'AbortError'});assert.deepEqual(f.calls,['gemini']);
});
