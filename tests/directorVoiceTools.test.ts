import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProductionVoiceDecoder, directorAudioAllowed, audioDrivenSceneFormat, reviewDirectorVoiceTimeline } from '../lib/directorVoiceTools.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from '../lib/videoFramePlan.ts';
const url = (key: string) => 'data:audio/wav;base64,' + Buffer.from(key).toString('base64');
function pcm(seconds = 2, sampleRate = 8000, channels = 1, silent = false): AudioBuffer {
  const length = Math.round(seconds * sampleRate);
  const samples = Float32Array.from({ length }, (_, i) => silent ? 0 : 0.1 * Math.sin(i * 0.1));
  return { duration: length / sampleRate, length, sampleRate, numberOfChannels: channels, getChannelData: () => samples } as unknown as AudioBuffer;
}
const scene = (title: string, audioDataUrl: string) => ({ title, narrationText: title, audioDataUrl });
const plan = (...duration: number[]) => createVideoFramePlan(duration, VIDEO_EXPORT_FPS);

test('executive reuses inline decoded PCM across review and audio preparation without changing samples', async () => {
  const a = url('a'), b = url('b'), samples = pcm(), original = samples.getChannelData(0).slice();
  const calls: string[] = [];
  const tool = createProductionVoiceDecoder(async key => { calls.push(key); return samples; });
  const scenes = Array.from({ length: 8 }, (_, i) => scene('s' + i, i % 2 ? a : b));
  await reviewDirectorVoiceTimeline(scenes, plan(...Array(8).fill(10)), tool.decode, () => 10);
  assert.deepEqual(calls, [b, a]);
  for (const s of scenes) assert.equal(await tool.decode(s.audioDataUrl), samples);
  assert.deepEqual(calls, [b, a]);
  assert.deepEqual(samples.getChannelData(0), original);
  tool.clear(); await tool.decode(a); assert.deepEqual(calls, [b, a, a]);
});

test('each scene still needs a complete audible voice fit even with the same decoded recording', async () => {
  const a = url('a'); let calls = 0;
  const tool = createProductionVoiceDecoder(async () => { calls++; return pcm(5); });
  await assert.rejects(reviewDirectorVoiceTimeline([scene('long', a), scene('short', a)], plan(8, 2), tool.decode, () => undefined), /passt nicht vollständig/);
  assert.equal(calls, 1);
});

test('only successful inline decodes are reused; mutable URLs, oversize, eviction and independent sessions stay separate', async () => {
  let calls = 0;
  const decoder = async (key: string) => { calls++; if (key === url('big')) return pcm(50, 48000, 2); return pcm(); };
  const tool = createProductionVoiceDecoder(decoder);
  for (const key of ['/archive/voice', '/archive/voice', url('big'), url('big')]) await tool.decode(key);
  assert.equal(calls, 4);
  for (const key of ['a','b','c','d','e','a']) await tool.decode(url(key));
  assert.equal(calls, 10);
  await createProductionVoiceDecoder(decoder).decode(url('a')); assert.equal(calls, 11);
});

test('aborted, failed and cleared in-flight decodes cannot become reusable evidence', async () => {
  const a = url('a'); let attempts = 0;
  const c = new AbortController();
  const tool = createProductionVoiceDecoder(async () => {
    if (++attempts === 1) throw Error('network');
    if (attempts === 2) c.abort();
    return pcm();
  });
  await assert.rejects(tool.decode(a), /network/);
  await assert.rejects(tool.decode(a, c.signal), { name: 'AbortError' });
  await tool.decode(a); await tool.decode(a); assert.equal(attempts, 3);
  await assert.rejects(tool.decode(a, c.signal), { name: 'AbortError' });
  let finish!: (value: AudioBuffer) => void; let pending = 0;
  const deferred = createProductionVoiceDecoder(async () => { pending++; return new Promise(resolve => { finish = resolve; }); });
  const first = deferred.decode(a); deferred.clear(); finish(pcm()); await first;
  const second = deferred.decode(a); finish(pcm()); await second; assert.equal(pending, 2);
});

test('same audio format and consent predicate are used for planning and WAV construction', () => {
  const allowed = { sendClipReferences: true, sendAudioReferences: true, useVoice: true };
  assert.equal(directorAudioAllowed(allowed), true);
  for (const key of Object.keys(allowed) as (keyof typeof allowed)[]) assert.equal(directorAudioAllowed({ ...allowed, [key]: false }), false);
  assert.equal(directorAudioAllowed({ ...allowed, audioAnimationExcluded: true }), false);
  assert.deepEqual(audioDrivenSceneFormat(pcm(2, 48000, 2), 9.95, 10), { rate: 48000, channels: 2, length: 480000 });
  for (const [rate, channels, seconds] of [[96000,1,10],[48000,3,10],[48000,1,10.01]]) {
    assert.throws(() => audioDrivenSceneFormat({ sampleRate: rate, numberOfChannels: channels }, seconds, seconds), /PCM-Format/);
  }
});

test('a later audio-driven shot fails preflight before video phase; normal separate-track shots are unaffected', async () => {
  const scenes = [scene('a', url('a')), scene('b', url('b'))];
  const decode = async (key: string) => pcm(2, key === url('b') ? 96000 : 48000);
  let videoRequests = 0;
  await assert.rejects(async () => {
    await reviewDirectorVoiceTimeline(scenes, plan(10, 10), decode, s => s.title === 'b' ? 10 : undefined);
    videoRequests++;
  }, /PCM-Format/);
  assert.equal(videoRequests, 0);
  await reviewDirectorVoiceTimeline(scenes, plan(10, 10), decode, () => undefined);
});

test('missing, silent or corrupt speech is still terminal; cancellation is respected', async () => {
  const a = url('a');
  await assert.rejects(reviewDirectorVoiceTimeline([{ title: 'a', narrationText: 'text' }], plan(8), async () => assert.fail('no recording'), () => undefined), /fehlt/);
  await assert.rejects(reviewDirectorVoiceTimeline([scene('a', a)], plan(8), async () => pcm(2, 8000, 1, true), () => undefined), /kein hörbares/);
  const broken = pcm(); broken.getChannelData(0)[12] = NaN;
  await assert.rejects(reviewDirectorVoiceTimeline([scene('a', a)], plan(8), async () => broken, () => undefined), /ungültige PCM-Werte/);
  const controller = new AbortController();
  await assert.rejects(reviewDirectorVoiceTimeline([scene('a', a)], plan(8), async () => { controller.abort(); return pcm(); }, () => undefined, controller.signal), { name: 'AbortError' });
});

import { reviewVerifiedRoleMix } from '../lib/directorVoiceTools.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText } from '../lib/sceneSpeech.ts';
import { castAudioDigest } from '../lib/castTimeline.mjs';
import { audioBufferToWavBlob } from '../lib/localAudioSynth.ts';

async function roleFixture() {
  const sampleRate = 8000, length = 4000;
  const samples = Float32Array.from({ length }, (_, i) => i >= 1600 && i < 2400 ? 0 : .18 * Math.sin(i * .15));
  const decoded = { sampleRate, length, duration: length / sampleRate, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer;
  const audioDataUrl = 'data:audio/wav;base64,' + Buffer.from(await audioBufferToWavBlob(decoded).arrayBuffer()).toString('base64');
  const speechTurns = [{ speakerId: 'mara', text: 'Warte.' }, { speakerId: 'elias', text: 'Ja.' }];
  const voiceover = { modelId: CAST_VOICE_MODEL, sourceText: sceneSpeechText({speechTurns}), castSignature: castSpeechSignature(speechTurns), castTimeline: {
    version: 1, sampleRate, totalSamples: length, audioDigest: (await castAudioDigest(audioDataUrl))!,
    spans: [{speakerId:'mara',startSample:0,endSample:1600},{speakerId:'elias',startSample:2400,endSample:length}],
  }};
  return { scene: { title: 'Rollenwechsel', audioDataUrl, speechTurns, voiceover }, decoded, samples };
}

test('verified multi-role mix checks each actual PCM interval and accepts inward-rounded resampled windows', async () => {
  const {scene, decoded, samples} = await roleFixture();
  const before = samples.slice();
  assert.deepEqual(await reviewVerifiedRoleMix(scene, decoded), scene.voiceover.castTimeline);
  const doubled = Float32Array.from({length: samples.length * 2}, (_, i) => samples[Math.floor(i/2)]);
  const resampled = { ...decoded, sampleRate: 16000, length: doubled.length, getChannelData: () => doubled } as unknown as AudioBuffer;
  assert.deepEqual(await reviewVerifiedRoleMix(scene, resampled), scene.voiceover.castTimeline);
  assert.deepEqual(samples, before);
});

test('a silent individual role blocks the full director preflight before video work, even though the scene is audible', async () => {
  const {scene, decoded, samples} = await roleFixture();
  samples.fill(0, 2400);
  let requests = 0;
  await assert.rejects(async () => {
    await reviewDirectorVoiceTimeline([scene], plan(2), async () => decoded, () => undefined);
    requests++;
  }, /Rollenaufnahme 2 \(elias\)/);
  assert.equal(requests, 0);
  // The explicitly absent historical clock is not silently rewritten.
  const legacy = {...scene, voiceover: {...scene.voiceover, castTimeline: undefined}};
  assert.equal(await reviewVerifiedRoleMix(legacy, decoded), undefined);
  await reviewDirectorVoiceTimeline([legacy], plan(2), async () => decoded, () => undefined);
});

test('conflicting role identity, digest, source clock and cancellation cannot grant verified animation', async () => {
  const {scene, decoded} = await roleFixture();
  for (const voiceover of [{...scene.voiceover, castSignature:'wrong'}, {...scene.voiceover, castTimeline:{...scene.voiceover.castTimeline,audioDigest:'0'.repeat(64)}}]) {
    await assert.rejects(reviewVerifiedRoleMix({...scene, voiceover}, decoded), /nicht bestätigt/);
  }
  await assert.rejects(reviewVerifiedRoleMix(scene, {...decoded, length:decoded.length-10} as AudioBuffer), /nicht bestätigt/);
  await assert.rejects(reviewVerifiedRoleMix(scene, decoded, AbortSignal.abort()), {name:'AbortError'});
});

test('production preflight returns verified clocks for exact scene objects only',async()=>{
  const {scene,decoded}=await roleFixture();
  const legacy={...scene,title:'Historisch',voiceover:{...scene.voiceover,castTimeline:undefined}};
  const clocks=await reviewDirectorVoiceTimeline([scene,legacy],plan(2,2),async()=>decoded,()=>undefined);
  assert.equal(clocks.size,1);
  assert.deepEqual(clocks.get(scene),scene.voiceover.castTimeline);
  assert.equal(clocks.has(legacy),false);
  assert.equal(clocks.has({...scene}),false);
});

test('audio-driven preflight rejects a contradictory decoded clock before clip preparation', async () => {
  const scenes = [scene('a', url('a')), scene('b', url('b'))];
  const valid = pcm(2, 16000);
  const invalid = { ...valid, length: 16000 } as AudioBuffer;
  const reviewed: string[] = [];
  await assert.rejects(reviewDirectorVoiceTimeline(scenes, plan(2, 2), async key => key === scenes[0].audioDataUrl ? valid : invalid, () => 2, undefined,
    async shot => { reviewed.push(shot.title); }), /Sampletakt/);
  assert.deepEqual(reviewed, ['a']);
});

test('exact cast clock rejects an audible signal in a declared inter-role silence interval', async () => {
  const {scene, decoded, samples} = await roleFixture();
  // Recreate actual WAV bytes and their digest: a valid hash alone cannot
  // establish that the declared gap really is a silence interval.
  for (let i=1600;i<2400;i++) samples[i]=.18*Math.sin(i*.15);
  scene.audioDataUrl='data:audio/wav;base64,'+Buffer.from(await audioBufferToWavBlob(decoded).arrayBuffer()).toString('base64');
  scene.voiceover.castTimeline.audioDigest=(await castAudioDigest(scene.audioDataUrl))!;
  await assert.rejects(reviewVerifiedRoleMix(scene, decoded), /Rollenpause/);
});

test('non-finite PCM in a gap cannot grant a verified speaker clock after resampling', async () => {
  const {scene, decoded, samples} = await roleFixture();
  const doubled = Float32Array.from({length:samples.length*2},(_,i)=>samples[Math.floor(i/2)]);
  doubled[4000] = NaN;
  const resampled = {...decoded,sampleRate:16000,length:doubled.length,getChannelData:()=>doubled} as AudioBuffer;
  await assert.rejects(reviewVerifiedRoleMix(scene,resampled), /PCM-Werte/);
});
