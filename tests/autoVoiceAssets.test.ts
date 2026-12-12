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

test('invalid inline archived audio is not restored or retained as ready, and a valid different take can replace it', () => {
  const valid = asset('Hallo');
  for (const url of ['data:audio/wav;base64,', 'data:image/png;base64,YQ==', 'data:audio/wav;base64,AAA']) {
    const malformed = asset('Hallo', url);
    const scene = { narrationText: 'Hallo', audioDataUrl: url, status: 'Szenenbereit', videoUrl: 'video' };
    assert.equal(assignMatchingVoiceAssets([{ narrationText: 'Hallo' }], [malformed]).assigned, 0);
    const cleared = assignMatchingVoiceAssets([scene], [malformed]).scenes[0];
    assert.equal(cleared.audioDataUrl, undefined);
    assert.equal(cleared.status, 'Bild bereit');
    const recovered = assignMatchingVoiceAssets([scene], [malformed, valid]);
    assert.equal(recovered.assigned, 1);
    assert.equal(recovered.scenes[0].audioDataUrl, valid.url);
    assert.equal(recovered.scenes[0].status, 'Szenenbereit');
    assert.equal(scene.audioDataUrl, url);
  }
});
test('a URL claimed by different media types cannot be inferred as a voice recording', () => {
  const generic = asset('Hallo');
  for (const assets of [[generic, {...generic, type: 'image'}], [{...generic, type: 'music'}, generic]]) {
    assert.equal(assignMatchingVoiceAssets([{ narrationText: 'Hallo' }], assets).assigned, 0);
    assert.equal(assignMatchingVoiceAssets([{ narrationText: 'Hallo', audioDataUrl: generic.url }], assets).scenes[0].audioDataUrl, undefined);
  }
});
test('restored cast mixes require both exact scene identity and consistent archive provenance', async () => {
  const { CAST_VOICE_MODEL, castSpeechSignature } = await import('../lib/sceneSpeech.ts');
  const turns = [{ speakerId: 'mara', text: 'Hallo' }];
  const url = asset('').url;
  const scene = { narrationText: '', speechTurns: turns, audioDataUrl: url, status: 'Szenenbereit', imageUrl: 'image',
    voiceover: { modelId: CAST_VOICE_MODEL, sourceText: 'Hallo', castSignature: castSpeechSignature(turns) } };
  const mix = { ...asset('Hallo'), modelId: CAST_VOICE_MODEL };
  assert.equal(assignMatchingVoiceAssets([scene], [mix, { type: 'audio', url }], 'piper').scenes[0], scene);
  for (const other of [{ ...mix, modelId: 'Qwen3-TTS 0.6B ZeroGPU' }, { ...mix, sourceText: 'Andere Zeile' }, { ...mix, type: 'image' }, { ...mix, voiceLabel: 'Qwen:Vivian:mara' }]) {
    const result = assignMatchingVoiceAssets([scene], [mix, other]);
    assert.equal(result.scenes[0].audioDataUrl, undefined);
    assert.equal(result.scenes[0].voiceover, undefined);
    assert.equal(result.scenes[0].status, 'Bild bereit');
  }
  assert.equal(assignMatchingVoiceAssets([{ ...scene, audioDataUrl: 'data:audio/wav;base64,' }], []).scenes[0].audioDataUrl, undefined);
});
test('explicit role links cannot select conflicting IDs or contradictory aliases, including metadata-poor aliases', async () => {
  const identity = await import('../src/zero/memory/roleTakeIdentity.ts');
  const turn = { speakerId: 'mara', text: 'Hallo', audioAssetId: 'take' };
  const take = { id: 'take', type: 'audio', url: asset('').url, modelId: identity.QWEN_ROLE_MODEL, sourceText: 'Hallo', voiceLabel: 'Qwen:Vivian:mara' };
  const alias = { id: 'alias', type: 'audio', url: take.url };
  assert.equal(identity.resolveLinkedRoleTake([alias, take], turn), take);
  assert.equal(identity.resolveLinkedRoleTake([take, { ...take }], turn), take);
  for (const conflict of [{...take, url:'other'}, {...take, type:'music'}, {...take, id:'other', voiceLabel:'Qwen:Vivian:elias'}, {...take,id:'other',sourceText:'Alt'}]) {
    for (const records of [[take, conflict], [conflict, take]]) assert.equal(identity.resolveLinkedRoleTake(records, turn), undefined);
  }
  const manual = { ...alias, id: 'take' };
  assert.equal(identity.resolveLinkedRoleTake([manual, { ...take, id: 'known', voiceLabel: 'Qwen:Vivian:elias' }], turn), undefined);
  assert.equal(identity.resolveLinkedRoleTake([manual, { ...take, id: 'known' }], turn), manual);
  assert.equal(identity.resolveLinkedRoleTake([{ ...manual, modelId: 'ZERO Rollenmix' }], turn), undefined);
});
test('automatic Qwen take discovery refuses IDs that would resolve to another recording', async () => {
  const identity = await import('../src/zero/memory/roleTakeIdentity.ts');
  const turn = { speakerId: 'mara', text: 'Hallo' };
  const take = { id: 'take', type: 'audio', url: asset('').url, modelId: identity.QWEN_ROLE_MODEL, sourceText: 'Hallo', voiceLabel: 'Qwen:Vivian:mara' };
  assert.throws(() => identity.findUniqueQwenRoleTake([take, { ...take, url: 'clip:other', modelId: 'manual' }], turn, 'Vivian'), /Widersprüchliche/);
  assert.equal(identity.findUniqueQwenRoleTake([take, { ...take, id: 'alias' }], turn, 'Vivian'), take);
});

test('explicit scene provenance prevents contradictory automatic archive reuse across the entire timeline', () => {
  const url = asset('').url;
  const a = { narrationText: 'Hallo', audioDataUrl: url, voiceover: { modelId: 'model', sourceText: 'Hallo' } };
  const b = { narrationText: 'Andere Zeile', audioDataUrl: url, voiceover: { modelId: 'model', sourceText: 'Andere Zeile' } };
  const empty = { narrationText: 'Hallo' };
  const archived = { ...asset('Hallo'), modelId: 'model' };
  for (const list of [[a, b, empty], [b, a, empty]]) {
    const result = assignMatchingVoiceAssets(list, [archived]);
    assert.equal(result.assigned, 0);
    assert.ok(result.scenes.every(s => !('audioDataUrl' in s) || !s.audioDataUrl));
    assert.equal(a.audioDataUrl, url);
    assert.equal(b.audioDataUrl, url);
  }
  const compatible = assignMatchingVoiceAssets([a, { ...a }, empty], [archived]);
  assert.equal(compatible.assigned, 1);
  assert.equal(compatible.scenes[0], a);
  const contradictoryArchive = assignMatchingVoiceAssets([a, { narrationText: 'Andere Zeile' }], [{ ...archived, sourceText: 'Andere Zeile' }]);
  assert.equal(contradictoryArchive.assigned, 0);
  assert.ok(contradictoryArchive.scenes.every(s => !('audioDataUrl' in s) || !s.audioDataUrl));
});

test('cast mixes with contradictory speaker signatures or timing cannot be reused by other scenes', async () => {
  const { CAST_VOICE_MODEL, castSpeechSignature } = await import('../lib/sceneSpeech.ts');
  const url = asset('').url;
  const make = (speakerId: string) => {
    const speechTurns = [{ speakerId, text: 'Hallo' }];
    return { narrationText: '', speechTurns, audioDataUrl: url, voiceover: { modelId: CAST_VOICE_MODEL, sourceText: 'Hallo', castSignature: castSpeechSignature(speechTurns) } };
  };
  const a = make('mara'), b = make('jonas');
  assert.ok(assignMatchingVoiceAssets([a, b], []).scenes.every(s => !s.audioDataUrl));
  assert.equal(assignMatchingVoiceAssets([a, { ...a }], []).scenes[0], a);
  const clock = { version: 1 as const, sampleRate: 8000, totalSamples: 1000, audioDigest: 'a'.repeat(64), spans: [{ speakerId: 'mara', startSample: 0, endSample: 1000 }] };
  const timed = { ...a, voiceover: { ...a.voiceover, castTimeline: clock } };
  const different = { ...timed, voiceover: { ...timed.voiceover, castTimeline: { ...clock, sampleRate: 16000 } } };
  assert.ok(assignMatchingVoiceAssets([timed, different], []).scenes.every(s => !s.audioDataUrl));
  assert.equal(assignMatchingVoiceAssets([timed, a], []).scenes[0], timed);
});

test('Gemini role archive labels cannot be inferred as generic narration, including metadata-poor aliases; prior explicit narrator attachment stays intact', () => {
  const role = {...asset('Hallo'), modelId:'gemini-3.8-flash-lite-tts', voiceLabel:'GeminiRole:v1:'+'a'.repeat(64)};
  const alias = asset('Hallo');
  for (const assets of [[role,alias],[alias,role]]) {
    const result = assignMatchingVoiceAssets([{narrationText:'Hallo'}],assets,'gemini');
    assert.equal(result.assigned,0);
  }
  const saved = {narrationText:'Hallo',audioDataUrl:role.url,voiceover:{modelId:role.modelId,sourceText:'Hallo'}};
  assert.equal(assignMatchingVoiceAssets([saved], [role], 'gemini').scenes[0], saved);
});
