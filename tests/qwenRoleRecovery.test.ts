import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { prepareQwenCast, QWEN_ROLE_MODEL, qwenRoleLabel } from '../lib/zeroGpuVoice.ts';
import { createRoleJobJournal } from '../src/zero/memory/roleJobJournal.ts';
import type { FilmScene, ProjectAsset } from '../src/types/zero.ts';

const wav = (text: string) => 'data:audio/wav;base64,' + Buffer.from(text).toString('base64');
const scene = (index: number, text: string, audioAssetId?: string): FilmScene => ({
  id: `s${index}`, index, title: `Szene ${index}`, location: 'Ort', timeOfDay: 'Nacht', durationSec: 8,
  cameraMovement: 'Statisch', characterIds: ['mara'], narrationText: '', dialogueText: text, subtitleText: text,
  speechTurns: [{ speakerId: 'mara', text, ...(audioAssetId && { audioAssetId }) }],
  soundCue: '', imagePrompt: 'Flur', videoPrompt: 'Mara spricht', status: 'Entwurf',
});
function fixture(t: TestContext) {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return { storage, values };
}
const project = (scenes: FilmScene[], assets: ProjectAsset[] = []) => ({ id: 'episode', version: 1, scenes, assets });
const voice = () => 'Vivian' as const;
const archived = (id: string, text: string, url = wav(text)): ProjectAsset => ({
  id, type: 'audio', title: 'Take', url, modelId: QWEN_ROLE_MODEL, sourceText: text,
  voiceLabel: qwenRoleLabel('mara', 'Vivian'), createdAt: '2026-12-06',
});

test('a later accepted role job is recovered and saved before earlier new synthesis, preserving the cut order', async t => {
  const { storage } = fixture(t);
  const later = await createRoleJobJournal('episode', 'mara', 'Zweiter Satz.', 'Vivian', storage);
  later.begin(); later.accepted('accepted'); later.result('/gradio_api/file=/anon/example.wav');
  let saved = project([scene(1, 'Erster Satz.'), scene(2, 'Zweiter Satz.'), scene(3, 'Zweiter Satz.')]);
  const calls: string[] = [];
  const result = await prepareQwenCast(saved, voice, {
    synthesize: async (turn, selected, _signal, journal) => {
      assert.equal(selected, 'Vivian'); assert.ok(journal);
      if (turn.text === 'Zweiter Satz.') {
        assert.equal(journal.read()?.eventId, 'accepted');
        assert.equal(journal.read()?.resultPath, '/gradio_api/file=/anon/example.wav');
        calls.push('resume');
      } else {
        assert.equal(journal.read(), undefined);
        assert.equal(saved.assets[0]?.sourceText, 'Zweiter Satz.');
        journal.begin(); journal.accepted('new'); calls.push('new');
      }
      return wav(turn.text);
    },
    save: async input => {
      calls.push('save:' + input.sourceText);
      const asset = { ...input, id: 'take-' + saved.assets.length, createdAt: '2026-12-06' };
      saved = { ...saved, version: saved.version + 1, assets: [...saved.assets, asset] };
      return { asset, project: saved };
    },
  }, undefined, 1, false, true);
  assert.deepEqual(calls, ['resume', 'save:Zweiter Satz.', 'new', 'save:Erster Satz.']);
  assert.deepEqual(result.scenes.map(s => s.speechTurns![0].audioAssetId), ['take-1', 'take-0', 'take-0']);
  assert.deepEqual(result.scenes.map(s => s.dialogueText), ['Erster Satz.', 'Zweiter Satz.', 'Zweiter Satz.']);
  assert.deepEqual(later.read(), { archived: true });
});

test('a later unknown or corrupt reservation blocks earlier new requests before any writes', async t => {
  const { storage, values } = fixture(t);
  const later = await createRoleJobJournal('episode', 'mara', 'Zweiter Satz.', 'Vivian', storage);
  const input = project([scene(1, 'Erster Satz.'), scene(2, 'Zweiter Satz.')]);
  const io = { synthesize: async () => assert.fail('unexpected synthesis'), save: async () => assert.fail('unexpected save') };
  later.begin();
  await assert.rejects(prepareQwenCast(input, voice, io, undefined, 12, false, true), /unbestätigt/);
  values.set(later.key, '{');
  await assert.rejects(prepareQwenCast(input, voice, io, undefined, 12, false, true), /beschädigt/);
});

test('accepted recovery can finish with zero new-take budget even when an earlier recording is missing', async t => {
  const { storage } = fixture(t);
  const pending = await createRoleJobJournal('episode', 'mara', 'Zweiter Satz.', 'Vivian', storage);
  pending.begin(); pending.accepted('accepted');
  let saved = project([scene(1, 'Erster Satz.'), scene(2, 'Zweiter Satz.')]);
  const calls: string[] = [];
  await assert.rejects(prepareQwenCast(saved, voice, {
    synthesize: async (turn, _voice, _signal, journal) => {
      calls.push(turn.text); assert.equal(journal?.read()?.eventId, 'accepted'); return wav(turn.text);
    },
    save: async input => {
      const asset = { ...input, id: 'recovered', createdAt: '2026-12-06' };
      saved = { ...saved, version: 2, assets: [asset] }; return { project: saved, asset };
    },
  }, undefined, 0, false, true), /Durchlaufs/);
  assert.deepEqual(calls, ['Zweiter Satz.']);
  assert.equal(saved.assets[0]?.id, 'recovered');
});

test('failure while recovering a later accepted job prevents fresh synthesis and leaves the job resumable', async t => {
  const { storage } = fixture(t);
  const pending = await createRoleJobJournal('episode', 'mara', 'Zweiter Satz.', 'Vivian', storage);
  pending.begin(); pending.accepted('accepted');
  const calls: string[] = [];
  await assert.rejects(prepareQwenCast(project([scene(1, 'Erster Satz.'), scene(2, 'Zweiter Satz.')]), voice, {
    synthesize: async turn => { calls.push(turn.text); throw Error('download interrupted'); },
    save: async () => assert.fail('no completed recording'),
  }, undefined, 12, false, true), /download interrupted/);
  assert.deepEqual(calls, ['Zweiter Satz.']); assert.deepEqual(pending.read(), { eventId: 'accepted' });
});

test('exact archive reuse needs no available browser journal or provider', async t => {
  const { storage } = fixture(t);
  const old = await createRoleJobJournal('episode', 'mara', 'Hier.', 'Vivian', storage);
  old.begin();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('unavailable storage'); } });
  const result = await prepareQwenCast(project([scene(1, 'Hier.')], [archived('known', 'Hier.')]), voice, {
    synthesize: async () => assert.fail('archived'), save: async () => assert.fail('archived'),
  }, undefined, 0, false, true);
  assert.equal(result.scenes[0].speechTurns![0].audioAssetId, 'known');
});

test('archive and accepted reservation retain the original performance identity', async t => {
  const { storage } = fixture(t);
  const pending = await createRoleJobJournal('episode', 'mara', 'Komm.', 'Vivian', storage);
  pending.begin();
  pending.accepted('accepted');
  let saved = project([
    scene(1, 'Hier.', 'linked'), scene(2, 'Warte.'), scene(3, 'Komm.'),
  ], [archived('linked', 'Hier.'), archived('unlinked', 'Warte.')]);
  const calls: string[] = [];
  const output = await prepareQwenCast(saved, voice, {
    performanceForTurn: () => 'actor-quiet',
    synthesize: async (turn, _voice, _signal, journal) => {
      assert.equal(turn.performance, undefined);
      assert.equal(journal?.read()?.eventId, 'accepted');
      calls.push(turn.text);
      return wav(turn.text);
    },
    save: async input => {
      const asset = { ...input, id: 'recovered', createdAt: '2026-12-06' };
      saved = { ...saved, version: 2, assets: [...saved.assets, asset] };
      return { project: saved, asset };
    },
  }, undefined, 0, false, true);
  assert.deepEqual(calls, ['Komm.']);
  assert.equal(output.scenes[0].speechTurns![0].audioAssetId, 'linked');
  assert.equal(output.scenes[1].speechTurns![0].audioAssetId, 'unlinked');
  assert.equal(output.scenes[2].speechTurns![0].audioAssetId, 'recovered');
  assert.ok(output.scenes.every(item => item.speechTurns![0].performance === undefined));
  assert.equal(output.assets.at(-1)?.voiceLabel, 'Qwen:Vivian:mara');
});

test('an unconfirmed historical reservation blocks a directed replacement', async t => {
  const { storage } = fixture(t);
  const pending = await createRoleJobJournal('episode', 'mara', 'Komm.', 'Vivian', storage);
  pending.begin();
  await assert.rejects(prepareQwenCast(project([scene(1, 'Komm.')]), voice, {
    performanceForTurn: () => 'actor-quiet',
    synthesize: async () => assert.fail('historical job is unconfirmed'),
    save: async () => assert.fail('historical job is unconfirmed'),
  }, undefined, 12, false, true), /unbestätigt/);
});

test('contradictory explicitly linked archive alias blocks synthesis before an earlier missing turn', async () => {
  const known = archived('known', 'Zweiter Satz.');
  const conflict = { ...known, id: 'alias', sourceText: 'Falscher Satz.' };
  await assert.rejects(prepareQwenCast(project([scene(1, 'Erster Satz.'), scene(2, 'Zweiter Satz.', 'known')], [known, conflict]), voice, {
    synthesize: async () => assert.fail('ambiguous archive'), save: async () => assert.fail('ambiguous archive'),
  }), /Widersprüchliche Archivdaten/);
});

test('invalid audio envelope is not saved and contradictory save acknowledgement does not authorize another take', async () => {
  const input = project([scene(1, 'Erster Satz.'), scene(2, 'Zweiter Satz.')]);
  await assert.rejects(prepareQwenCast(input, voice, {
    synthesize: async () => 'data:audio/wav;base64,invalid', save: async () => assert.fail('invalid audio'),
  }), /Ungültige Qwen-Sprachaufnahme/);
  let calls = 0;
  await assert.rejects(prepareQwenCast(input, voice, {
    synthesize: async turn => { calls++; return wav(turn.text); },
    save: async data => {
      const asset = { ...data, id: 'saved', createdAt: '2026-12-06' };
      return { asset, project: { ...input, assets: [asset, { ...asset, id: 'alias', sourceText: 'Andere Zeile' }] } };
    },
  }), /nicht im Projekt bestätigt/);
  assert.equal(calls, 1);
});

const pinnedInput = {idea:'Fortsetzung',characterId:'mara',offlineOnly:false,generateImages:false,roleDialogue:true,mixProjectMusic:false,rolePerformanceVersion:1 as const,qwenRoleVoices:[{speakerId:'mara',voice:'Vivian' as const}]};
test('a persisted series voice resumes the accepted job even after the character profile changes', async t => {
  const {storage}=fixture(t);
  const pending=await createRoleJobJournal('episode','mara','Hier.','Vivian',storage);
  pending.begin(); pending.accepted('series-event');
  let saved={...project([scene(1,'Hier.')]),directorInput:pinnedInput};
  const result=await prepareQwenCast(saved,()=>assert.fail('profile must not change pinned identity'),{
    synthesize:async (turn,selected,_signal,journal)=>{assert.equal(selected,'Vivian');assert.equal(journal?.read()?.eventId,'series-event');return wav(turn.text);},
    save:async input=>{const asset={...input,id:'series-take',createdAt:'2026-12-06'};saved={...saved,version:2,assets:[asset]};return {asset,project:saved};},
  },undefined,0,false,true);
  assert.equal(result.scenes[0].speechTurns![0].audioAssetId,'series-take');
  assert.deepEqual(result.directorInput.qwenRoleVoices,pinnedInput.qwenRoleVoices);
  assert.deepEqual(pending.read(),{archived:true});
});
test('a contradictory linked Qwen recording or a missing pinned role stops before new synthesis', async () => {
  const wrong={...archived('wrong','Hier.'),voiceLabel:'Qwen:Ryan:mara'};
  const io={synthesize:async()=>assert.fail('no new synthesis'),save:async()=>assert.fail('no save')};
  await assert.rejects(prepareQwenCast({...project([scene(1,'Hier.','wrong')],[wrong]),directorInput:pinnedInput},voice,io),/Stimmenplan/);
  await assert.rejects(prepareQwenCast({...project([scene(1,'Hier.')]),directorInput:{...pinnedInput,qwenRoleVoices:[]}},voice,io),/gespeicherte Qwen-Stimme/i);
});


test('cast preparation rejects a changed take when the original local provider proof survives', async t => {
  const { storage } = fixture(t);
  const journal = await createRoleJobJournal('episode', 'mara', 'Hier.', 'Vivian', storage);
  const original = Buffer.alloc(64, 17); const changed = Buffer.alloc(64, 18);
  const url = (b: Buffer) => 'data:audio/wav;base64,' + b.toString('base64');
  journal.begin(); journal.accepted('accepted'); journal.result('/gradio_api/file=/anon/example.wav');
  // Journal-level identity fixture; actual PCM validation is covered by the adapter tests.
  await journal.confirmBytes(new Blob([original], { type: 'audio/wav' }));
  journal.archived('known');
  const io = { synthesize: async () => assert.fail('no synthesis'), save: async () => assert.fail('no save') };
  const correct = await prepareQwenCast(project([scene(1, 'Hier.')], [archived('known', 'Hier.', url(original))]), voice, io, undefined, 0, false, true);
  assert.equal(correct.scenes[0].speechTurns![0].audioAssetId, 'known');
  await assert.rejects(prepareQwenCast(project([scene(1, 'Hier.')], [archived('known', 'Hier.', url(changed))]), voice, io, undefined, 0, false, true), /Archivbytes stimmen nicht/);
});

test('missing or mismatched explicit role links cannot authorize new synthesis of any earlier or later line', async () => {
  const wrong = {...archived('wrong','Zweiter Satz.'),voiceLabel:'Qwen:Ryan:other'};
  const wrongText = archived('wrong-text','Andere Worte.');
  const invalidCases = [
    {link:'deleted-take',assets:[]},
    {link:'wrong',assets:[wrong]},
    {link:'wrong-text',assets:[wrongText]},
  ];
  for (const {link,assets} of invalidCases) {
    const input=project([scene(1,'Erster Satz.'),scene(2,'Zweiter Satz.',link)],assets);
    await assert.rejects(prepareQwenCast(input,voice,{
      synthesize:async()=>assert.fail('explicit link must not dispatch new synthesis'),
      save:async()=>assert.fail('explicit link must not be overwritten'),
    }),/Rollenaufnahme.*zuordnen/);
    assert.equal(input.scenes[1].speechTurns![0].audioAssetId,link);
  }
});

test('an invalid explicit link can be repaired from exact archived role bytes, including an already directed take',async()=>{
  const wrong={...archived('wrong','Hier.'),voiceLabel:'Qwen:Ryan:other'};
  const exact={...archived('exact','Hier.',wav('exact')),voiceLabel:'Qwen:Vivian:mara:actor-quiet'};
  const input=project([scene(1,'Hier.','wrong')],[wrong,exact]);
  const output=await prepareQwenCast(input,voice,{
    performanceForTurn:()=> 'actor-quiet',
    synthesize:async()=>assert.fail('exact take already exists'),save:async()=>assert.fail('no new asset'),
    validateArchivedTake:async url=>url===exact.url,
  });
  assert.equal(output.scenes[0].speechTurns![0].audioAssetId,'exact');
  assert.equal(output.scenes[0].speechTurns![0].performance,'actor-quiet');
  assert.equal(input.scenes[0].speechTurns![0].audioAssetId,'wrong');
});

test('an exact repair archive disappearing after an earlier successful save does not authorize another role job',async()=>{
  const wrong={...archived('wrong','Zweiter Satz.'),voiceLabel:'Qwen:Ryan:other'};
  const exact=archived('exact','Zweiter Satz.',wav('exact'));
  let saved=project([scene(1,'Erster Satz.'),scene(2,'Zweiter Satz.','wrong')],[wrong,exact]);
  const requested:string[]=[];
  await assert.rejects(prepareQwenCast(saved,voice,{
    synthesize:async turn=>{requested.push(turn.text);return wav(turn.text);},
    save:async input=>{
      const asset={...input,id:'first-take',createdAt:'2026-12-06'};
      saved={...saved,version:2,assets:[wrong,asset]};
      return {asset,project:saved};
    },
    validateArchivedTake:async()=>true,
  }),/Rollenaufnahme.*zuordnen/);
  assert.deepEqual(requested,['Erster Satz.']);
  assert.equal(saved.scenes[1].speechTurns![0].audioAssetId,'wrong');
  assert.ok(saved.assets.some(asset=>asset.id==='first-take'));
});

test('a later line exceeding the exact Qwen scope or directed label limit blocks new earlier synthesis',async()=>{
 const io={synthesize:async()=>assert.fail('no earlier inference before complete role preflight'),save:async()=>assert.fail('no archive write')};
 const whitespace=scene(2,' '.repeat(421)+'Hier.');
 await assert.rejects(prepareQwenCast(project([scene(1,'Erster Satz.'),whitespace]),voice,io),/420 Zeichen/);
 const longId=scene(2,'Hier.');longId.speechTurns![0].speakerId='a'.repeat(85);longId.speechTurns![0].performance='actor-quiet';
 await assert.rejects(prepareQwenCast(project([scene(1,'Erster Satz.'),longId]),voice,io),/Rollen-ID/);
});
