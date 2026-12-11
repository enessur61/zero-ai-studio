import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyVoiceCheckpoint, createVoiceCheckpoint } from '../lib/voiceCheckpoint.ts';
import { completeFilmVoiceovers } from '../lib/filmVoicePreparation.ts';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechIdentity, sceneSpeechText } from '../lib/sceneSpeech.ts';
import type { FilmScene } from '../src/types/zero.ts';
const wav = 'data:audio/wav;base64,YQ==';
const scene = (index: number): FilmScene => ({ id: `s${index}`, index, title: `Szene ${index}`, location: 'Ort', timeOfDay: 'Tag', durationSec: 8, cameraMovement: 'Statisch', characterIds: [], narrationText: `Text ${index}`, dialogueText: '', subtitleText: `Text ${index}`, soundCue: '', imagePrompt: 'Bild', videoPrompt: 'Kamera fährt', imageUrl: 'data:image/png;base64,YQ==', status: 'Entwurf' });
const take = (s: FilmScene) => ({ sceneId: s.id, speechIdentity: sceneSpeechIdentity(s), audioDataUrl: wav, voiceover: { modelId: 'Thorsten', sourceText: sceneSpeechText(s) } });
test('checkpoint adds missing audio without changing existing scene data', () => {
  const s = scene(1);
  const next = applyVoiceCheckpoint(s, take(s));
  assert.deepEqual(next, { ...s, audioDataUrl: wav, voiceover: take(s).voiceover, status: 'Szenenbereit' });
  assert.equal(s.audioDataUrl, undefined);
  assert.deepEqual(createVoiceCheckpoint(next), take(s));
  assert.equal(applyVoiceCheckpoint(next, take(s)), next);
});
test('reject mismatched identity, scene, model or source text', () => {
  const s = scene(1), cp = take(s);
  for (const invalid of [{...cp, sceneId: 's2'}, {...cp, speechIdentity: 'different'}, {...cp, voiceover: {...cp.voiceover, sourceText:'other'}}, {...cp, audioDataUrl:'https://example.invalid/audio'}, {...cp, voiceover: {...cp.voiceover, modelId:''}}]) assert.throws(() => applyVoiceCheckpoint(s, invalid));
  assert.equal(s.audioDataUrl, undefined);
});
test('preserve existing recording rather than overwrite through checkpoint', () => {
  const s = applyVoiceCheckpoint(scene(1), take(scene(1)));
  assert.throws(() => applyVoiceCheckpoint(s, {...take(s), audioDataUrl:'data:audio/wav;base64,Yg=='}), /Vorhandene Aufnahme/);
  assert.equal(s.audioDataUrl, wav);
});
test('cast identity must include exact voice and role binding', () => {
  const s = {...scene(1), speechTurns:[{speakerId:'elias', text:'Hallo', audioAssetId:'a1'}]};
  const cp = {...take(s), voiceover:{modelId:CAST_VOICE_MODEL, sourceText:sceneSpeechText(s), castSignature:castSpeechSignature(s.speechTurns)}};
  assert.equal(applyVoiceCheckpoint(s, cp).audioDataUrl, wav);
  assert.throws(() => applyVoiceCheckpoint(s, {...cp, voiceover:{...cp.voiceover, castSignature:'wrong'}}), /Sprecherrollen/);
  assert.throws(() => applyVoiceCheckpoint({...s, speechTurns:[{...s.speechTurns[0], audioAssetId:'a2'}]}, cp));
});
test('persist first take before second provider call; resume uses prior take', async () => {
  let saved = [scene(1), scene(2), scene(3)];
  const events: string[] = [];
  const checkpoint = async (s: FilmScene) => { events.push('saved'+s.index); saved = saved.map(item => item.id === s.id ? applyVoiceCheckpoint(item, createVoiceCheckpoint(s)) : item); };
  await completeFilmVoiceovers(saved, {generate: async s => { events.push('generate'+s.index); if(s.index===2) throw Error('provider unavailable'); return {audioDataUrl:wav, modelUsed:'Thorsten'}; }, checkpoint, stopAfterError:()=>true});
  assert.deepEqual(events, ['generate1','saved1','generate2']);
  events.length = 0;
  await completeFilmVoiceovers(saved, {generate: async s => {events.push('generate'+s.index);return {audioDataUrl:wav, modelUsed:'Thorsten'};},checkpoint});
  assert.deepEqual(events,['generate2','saved2','generate3','saved3']);
  assert.equal(saved.filter(s=>s.audioDataUrl).length,3);
});
test('checkpoint conflict stops before next synthesis even when provider errors would continue', async () => {
  let calls = 0;
  await assert.rejects(completeFilmVoiceovers([scene(1),scene(2)], {generate:async()=>{calls++;return {audioDataUrl:wav,modelUsed:'Thorsten'};},checkpoint:async()=>{throw Error('version conflict');},stopAfterError:()=>false}), /version conflict/);
  assert.equal(calls,1);
});
test('abort after confirmed checkpoint retains first take and never generates next', async () => {
  const controller = new AbortController(); let durable: FilmScene | undefined; let calls = 0;
  await assert.rejects(completeFilmVoiceovers([scene(1),scene(2)], {signal:controller.signal,generate:async()=>{calls++;return {audioDataUrl:wav,modelUsed:'Thorsten'};},checkpoint:async s=>{durable=applyVoiceCheckpoint(scene(1),createVoiceCheckpoint(s));controller.abort();}}), {name:'AbortError'});
  assert.equal(calls,1); assert.equal(durable?.audioDataUrl,wav);
});
test('invalid or pre-existing audio is never falsely checkpointed as newly generated', async () => {
  const existing = applyVoiceCheckpoint(scene(1),take(scene(1)));
  let saved = 0;
  const result = await completeFilmVoiceovers([existing,scene(2)],{validate:async url=>url===wav,generate:async()=>({audioDataUrl:'data:audio/wav;base64,AA==',modelUsed:'Thorsten'}),checkpoint:async()=>{saved++;}});
  assert.equal(saved,0); assert.equal(result.voiceoversReady,1);
});

test('invalid audio envelopes cannot become durable checkpoints or be created for later restoration', () => {
  const s = scene(1), cp = take(s);
  for (const audioDataUrl of ['data:audio/wav;base64,', 'data:audio/wav;base64,AAA', 'data:audio/wav;base64,AA==\n', 'data:audio/wav,plain text', 'data:audio/wav;base64,==AA']) {
    assert.throws(() => applyVoiceCheckpoint(s, { ...cp, audioDataUrl }), /Sprach-Checkpoint/);
    assert.equal(createVoiceCheckpoint({ ...s, audioDataUrl, voiceover: cp.voiceover }), undefined);
  }
  assert.equal(createVoiceCheckpoint({ ...s, audioDataUrl: wav, voiceover: { ...cp.voiceover, sourceText: 'Alt' } }), undefined);
  assert.equal(createVoiceCheckpoint({ ...s, audioDataUrl: wav, voiceover: { ...cp.voiceover, castSignature: 'wrong' } }), undefined);
});
test('retry of the same checkpoint ignores serialization order without replacing audio', () => {
  const s = applyVoiceCheckpoint(scene(1), take(scene(1)));
  const cp = take(s);
  assert.equal(applyVoiceCheckpoint(s, { ...cp, voiceover: { sourceText: cp.voiceover.sourceText, modelId: cp.voiceover.modelId } }), s);
  assert.throws(() => applyVoiceCheckpoint(s, { ...cp, voiceover: { ...cp.voiceover, modelId: 'other' } }), /Vorhandene Aufnahme/);
});
test('uncheckpointable provider audio stops before spending another synthesis request', async () => {
  let calls = 0, saved = 0;
  await assert.rejects(completeFilmVoiceovers([scene(1), scene(2)], {
    generate: async () => { calls++; return { audioDataUrl: wav }; },
    checkpoint: async () => { saved++; },
  }), /Sprach-Checkpoint/);
  assert.equal(calls, 1);
  assert.equal(saved, 0);
});

test('snapshot-backed replacement preserves original audio and uses the existing checkpoint contract', async () => {
  const { applySnapshotBackedVoiceCheckpoint, findVoiceReplacementSnapshot } = await import('../lib/voiceCheckpoint.ts');
  const prior = applyVoiceCheckpoint(scene(1), take(scene(1)));
  const replacement = { ...take(prior), audioDataUrl: 'data:audio/wav;base64,Yg==' };
  const history = { id: 'snapshot-1', version: 1, state: { scenes: [prior] } } as import('../src/types/zero.ts').ProjectSnapshot;
  const project = { version: 2, snapshots: [history] };
  assert.equal(findVoiceReplacementSnapshot(project, prior), history.id);
  const next = applySnapshotBackedVoiceCheckpoint(project, prior, replacement, history.id);
  assert.deepEqual(next, { ...prior, audioDataUrl: replacement.audioDataUrl });
  assert.equal(history.state!.scenes[0].audioDataUrl, wav);
  assert.equal(prior.audioDataUrl, wav);
  assert.throws(() => applySnapshotBackedVoiceCheckpoint(project, prior, replacement, 'other'), /Sicherungsnachweis/);
  assert.throws(() => applySnapshotBackedVoiceCheckpoint(project, prior, { ...replacement, speechIdentity: 'different' }, history.id), /Sprach-Checkpoint/);
  assert.throws(() => applyVoiceCheckpoint(prior, replacement), /Vorhandene Aufnahme/);
});

test('replacement requires exact prior inline bytes, speaker identity, unique historical snapshot and retained history slot', async () => {
  const { applySnapshotBackedVoiceCheckpoint, findVoiceReplacementSnapshot } = await import('../lib/voiceCheckpoint.ts');
  const prior = applyVoiceCheckpoint(scene(1), take(scene(1)));
  const history = { id: 'snapshot-1', version: 1, state: { scenes: [prior] } } as import('../src/types/zero.ts').ProjectSnapshot;
  const replacement = { ...take(prior), audioDataUrl: 'data:audio/wav;base64,Yg==' };
  for (const snapshots of [[], [history, history], [{ ...history, version: 2 }],
    [{ ...history, state: { ...history.state!, scenes: [prior, prior] } }],
    [{ ...history, state: { ...history.state!, scenes: [{ ...prior, audioDataUrl: 'data:audio/wav;base64,Yw==' }] } }],
    [{ ...history, state: { ...history.state!, scenes: [{ ...prior, voiceover: { ...prior.voiceover!, modelId: 'other' } }] } }],
    [{ ...history, state: { ...history.state!, scenes: [{ ...prior, narrationText: 'other' }] } }],
    [...Array.from({ length: 14 }, (_, i) => ({ ...history, id: 'other-' + i, state: undefined })), history]]) {
    const project = { version: 2, snapshots };
    assert.equal(findVoiceReplacementSnapshot(project, prior), undefined);
    assert.throws(() => applySnapshotBackedVoiceCheckpoint(project, prior, replacement, history.id), /Sicherungsnachweis/);
  }
  const remote = { ...prior, audioDataUrl: 'https://example.invalid/voice.wav' };
  assert.equal(findVoiceReplacementSnapshot({ version: 2, snapshots: [{ ...history, state: { ...history.state!, scenes: [remote] } }] }, remote), undefined);
});
