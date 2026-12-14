import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNewFilmQuotaProbe, preflightNewDirectorMedia, requiresFilmSpeech, selectAutomaticCloudCast } from '../src/zero/intelligence/filmMediaRouter.ts';
const base = { strictClips:true, audioAnimationPossible:false, automaticVoice:true, allowCloudCast:false };
function fixture(overrides = {}) {
  const calls = [];
  const defaults = { video:async()=>{}, videoQuotaFloor:async()=>{}, thorsten:async()=> 'piper', gemini:async()=> 'eligible', qwen:async()=>{} };
  const probes = Object.fromEntries(Object.entries({...defaults,...overrides}).map(([name,fn])=>[name,async (...args)=>{calls.push(name);return fn(...args);} ]));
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
test('local storyboards skip video entirely and audio-eligible films confirm the floor without choosing a model',async()=>{
  const local=fixture({thorsten:async()=> 'device'});
  assert.equal(await preflightNewDirectorMedia({...base,strictClips:false},local.probes),'device');
  assert.deepEqual(local.calls,['thorsten']);
  const strict=fixture({videoQuotaFloor:async model=>assert.equal(model,'ltx23')});
  assert.equal(await preflightNewDirectorMedia({...base,audioAnimationPossible:true},strict.probes),'piper');
  assert.deepEqual(strict.calls,['videoQuotaFloor','thorsten']);
});
test('insufficient or unconfirmed quota floor stops strict production before any cloud or local voice routing',async()=>{
  const f=fixture({videoQuotaFloor:async()=>{throw Error('free quota not confirmed');}});
  await assert.rejects(preflightNewDirectorMedia({...base,audioAnimationPossible:true,allowCloudCast:true},f.probes),/free quota not confirmed/);
  assert.deepEqual(f.calls,['videoQuotaFloor']);
});
test('quota snapshots are shared for the same route during new-film planning and re-read for a new production',async()=>{
  const calls=[];
  const observe=async model=>{calls.push(model);if(model==='ltx25audio')throw Error('audio quota not confirmed');};
  const first=createNewFilmQuotaProbe(observe);
  const second=createNewFilmQuotaProbe(observe);
  await Promise.all([first('ltx23'),first('ltx23')]);
  await assert.rejects(first('ltx25audio'),/not confirmed/);
  await assert.rejects(first('ltx25audio'),/not confirmed/);
  await first('qwen3tts');
  await second('ltx23');
  assert.throws(()=>first('qwen3tts',AbortSignal.abort()),{name:'AbortError'});
  assert.deepEqual(calls,['ltx23','ltx25audio','qwen3tts','ltx23']);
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
  assert.equal(requiresFilmSpeech('Ohne Erzähler, nur Dialog.'),true);
  assert.equal(requiresFilmSpeech('Ohne Erzählerstimme, nur Dialoge.'),true);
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

test('explicit silence and negated speech wishes never trigger an automatic cloud cast',()=>{
  for(const prompt of [
    '80 Sekunden Film, keine Sprecherstimme, nur Musik.',
    'Film ohne gesprochene Sprache, mit Untertiteln.',
    'Stummfilm, keine Mehrstimmen und ohne Dialog.',
    'Stummfilm, nicht mit Dialogen.',
    'Film ohne Erzähler, keine verschiedenen Stimmen.',
    'Film ohne Voice-over.',
  ]) assert.equal(requiresFilmSpeech(prompt),false,prompt);
});
test('negated silence and explicit directed dialogue retain the voice route',()=>{
  for(const prompt of [
    'Kein Stummfilm, sondern ein Mysteryfilm.',
    'Kein Stummfilm.',
    'Nicht als Stummfilm.',
    'Nicht ohne Sprecherstimme.',
    'Ohne Erzähler, aber mit emotionalen Dialogen.',
    'Ohne Erzähler, mit zwei getrennten Rollenstimmen.',
    'Film ohne Erzählerstimme, mit einer tiefen Sprecherstimme.',
  ]) assert.equal(requiresFilmSpeech(prompt),true,prompt);
});

test('a project eligible only for LTX Audio can clear the early floor without permitting ordinary clips', async () => {
  const {checkEarlyZeroGpuQuota} = await import('../lib/zeroGpuReadiness.ts');
  const {reviewNewFilmVideoRoutes} = await import('../src/zero/intelligence/filmMediaRouter.ts');
  const calls = [];
  const quota = createNewFilmQuotaProbe((model,signal) => checkEarlyZeroGpuQuota(model,signal,async (url,init) => {
    assert.equal(url,'/api/zero-gpu/quota?model='+model);
    assert.ok(!init.method || init.method==='GET');
    calls.push(model);
    return Response.json(model==='ltx23'
      ? {model,status:'blocked',reason:'usage_unconfirmed',requiredGpuSeconds:75,remainingGpuSeconds:null,accountType:'unknown',overquotaUsed:null,resetAt:null}
      : {model,status:'available',reason:'available',requiredGpuSeconds:92,remainingGpuSeconds:100,accountType:'free',overquotaUsed:0,resetAt:null});
  }));
  const f=fixture({videoQuotaFloor:quota});
  assert.equal(await preflightNewDirectorMedia({...base,audioAnimationPossible:true},f.probes),'piper');
  const probes={review:async models=>{for(const m of models)await quota(m);},optionalAudio:()=>assert.fail()};
  await reviewNewFilmVideoRoutes({required:['ltx25audio'],optionalAudio:false},probes);
  await assert.rejects(reviewNewFilmVideoRoutes({required:['ltx25audio','ltx23'],optionalAudio:false},probes),/Nutzungsrechte/);
  assert.deepEqual(calls,['ltx23','ltx25audio']);
});

test('explicit lip sync checks the audio route before voice planning, even when ordinary video would fit',async()=>{
  const models=[];
  const f=fixture({videoQuotaFloor:async model=>{models.push(model);if(model==='ltx25audio')throw Error('audio not eligible');}});
  await assert.rejects(preflightNewDirectorMedia({...base,audioAnimationPossible:true,requireAudioAnimation:true},f.probes),/audio not eligible/);
  assert.deepEqual(models,['ltx25audio']);
  assert.deepEqual(f.calls,['videoQuotaFloor']);
});

test('only an explicit model use denial permits optional audio to use an independently verified separate track',async()=>{
  const {checkEarlyZeroGpuQuota} = await import('../lib/zeroGpuReadiness.ts');
  const {resolveDirectorAudioContract} = await import('../lib/directorModelRouter.ts');
  const check=(reason,status='blocked')=>()=>checkEarlyZeroGpuQuota('ltx25audio',undefined,async()=>Response.json({
    model:'ltx25audio',status,reason,requiredGpuSeconds:92,remainingGpuSeconds:null,accountType:'unknown',overquotaUsed:null,resetAt:null}));
  assert.equal(await resolveDirectorAudioContract(check('usage_unconfirmed'),true),'separate-track');
  await assert.rejects(resolveDirectorAudioContract(check('usage_unconfirmed'),false),/Nutzungsrechte/);
  for(const reason of ['insufficient_quota','paid_account','paid_overquota']) {
    await assert.rejects(resolveDirectorAudioContract(check(reason),true));
  }
  await assert.rejects(resolveDirectorAudioContract(check('usage_unconfirmed','unknown'),true));
});
