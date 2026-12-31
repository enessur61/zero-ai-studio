import test from 'node:test';
import { MAX_VIDEO_EXPORT_BYTES } from '../lib/videoValidation.ts';
import assert from 'node:assert/strict';
import {
  changeDirectorDrafts, emptyDirectorDrafts, isDirectorDraftBook, isDirectorDraftInput, isExampleContinuation,
  directorDraftFile, readDirectorDraftFile, MAX_DIRECTOR_FILE_BYTES,
  parseDraftOperation, MAX_DIRECTOR_DRAFTS, safeDraftForm, type DirectorDraftInput,
} from '../src/zero/memory/directorDrafts.ts';

const film: DirectorDraftInput = {
  idea: 'Die Uhr am Hafen\nSzene 1 – Das Licht flackert 🕰️', genre: 'Mystery', durationSec: 80,
  characterId: 'char-mira', seriesId: 'serie-delta', narration: 'local-cast',
};
const now = '2026-12-29T19:11:27.000Z';
const save = (revision: number, draft = film) => ({action: 'save' as const, revision, draft});

test('a private sequel is local-only, cannot inject a media URL and accepts full-size video', () => {
  const draft={...film,seriesId:'',characterId:''};
  const sample={draft,videoBytes:14_649_223};
  assert.ok(isExampleContinuation(sample));
  for(const videoBytes of [19_999_999,20_000_000,20_000_001,54_000_000,MAX_VIDEO_EXPORT_BYTES]){
    assert.ok(isExampleContinuation({...sample,videoBytes}));
  }
  for (const n of [0,-1,1.5,NaN,Infinity,'240',MAX_VIDEO_EXPORT_BYTES+1]) {
    assert.equal(isExampleContinuation({...sample,videoBytes:n}),false);
  }
  for (const change of [{characterId:'other'},{seriesId:'other'},{narration:'choose'},{sendAudioReferences:true}]) {
    assert.equal(isExampleContinuation({...sample,draft:{...draft,...change}}),false);
  }
  assert.equal(isExampleContinuation({...sample,url:'https://example.invalid/clip'}),false);
});

test('portable files round-trip the exact Unicode brief with no jobs, credentials or write operation', async () => {
  const file=directorDraftFile(film);
  assert.equal(file.type,'application/json');
  assert.deepEqual(await readDirectorDraftFile(file),film);
  const {format}=JSON.parse(await file.text());
  assert.deepEqual(JSON.parse(await file.text()),{format,draft:film});
  const largest={...film,idea:'\u0001'.repeat(30000),genre:'Ü'.repeat(240)};
  const big=directorDraftFile(largest);
  assert.ok(big.size <= MAX_DIRECTOR_FILE_BYTES);
  assert.deepEqual(await readDirectorDraftFile(big),largest);
  for (const bad of [null,film,save(0),{format:'later',draft:film},{format,draft:film,revision:0},
    {format,draft:{...film,owner:'admin:primary'}},{format,draft:{...film,autoCloudCastConsent:true}},
    {format,draft:{...film,narration:'qwen'}},{format,draft:{...film,idea:'\ud800'}}]) {
    await assert.rejects(readDirectorDraftFile(new Blob([JSON.stringify(bad)])));
  }
  assert.throws(()=>directorDraftFile({...film,owner:'other'} as DirectorDraftInput));
  await assert.rejects(readDirectorDraftFile(new Blob([new Uint8Array([0xff])])),TypeError);
  await assert.rejects(readDirectorDraftFile(new Blob([])));
  let bytesRead=false;
  const over={size:MAX_DIRECTOR_FILE_BYTES+1,arrayBuffer:async()=>{bytesRead=true;return new ArrayBuffer(0)}};
  await assert.rejects(readDirectorDraftFile(over as Blob));
  assert.equal(bytesRead,false);
});

test('manual film briefs preserve authored text, never authority or third-party calls', () => {
  assert.ok(isDirectorDraftInput(film));
  for (const extra of [{ownerId:'another'}, {allowOwnServerCpuMp4:true}, {autoCloudCastConsent:true},
    {sendAudioReferences:true}, {media:['url']}, {narration:'qwen'}, {seriesId:[]}, {genre:'a'.repeat(241)},
    {durationSec:19}, {durationSec:1201}, {durationSec:20.1}, {durationSec:'80'}, {idea:'\n\t'},
    {idea:'oops\0'}, {idea:'\ud800'}, {idea:'x'.repeat(30001)}, {characterId:'x'.repeat(129)}]) {
    assert.equal(isDirectorDraftInput({...film,...extra}), false);
  }
  assert.ok(isDirectorDraftInput({...film, durationSec:1200, idea:'x'.repeat(30000)}));
  assert.ok(isDirectorDraftInput({...film, durationSec:20, genre:''}));
  assert.deepEqual(parseDraftOperation(save(0)), save(0));
  for (const bad of [null, 1, [], {...save(0),owner:'admin:primary'}, {...save(0),action:'run'},
    save(-1), save(1.25), save(Number.MAX_SAFE_INTEGER), {action:'remove',revision:2,id:0}]) {
    assert.equal(parseDraftOperation(bad), null);
  }
});

test('immutable saves deduplicate lost responses and reject stale edits and removals', () => {
  const empty = emptyDirectorDrafts();
  const first = changeDirectorDrafts(empty, save(0), now);
  assert.equal(first.status,'changed');
  assert.equal(empty.entries.length,0);
  assert.equal(first.book.revision,1);
  assert.deepEqual(first.book.entries[0],{id:1,savedAt:now,draft:film});
  assert.equal(changeDirectorDrafts(first.book,save(0),now).status,'same');
  const secondFilm = {...film, genre:'Abenteuer'};
  assert.equal(changeDirectorDrafts(first.book,save(0,secondFilm),now).status,'conflict');
  const second = changeDirectorDrafts(first.book,save(1,secondFilm),now);
  assert.deepEqual(second.book.entries.map(item=>item.id),[2,1]);
  assert.equal(changeDirectorDrafts(second.book,{action:'remove',revision:1,id:1},now).status,'conflict');
  assert.equal(changeDirectorDrafts(second.book,{action:'remove',revision:2,id:19},now).status,'conflict');
  const removed = changeDirectorDrafts(second.book,{action:'remove',revision:2,id:1},now);
  assert.equal(removed.book.revision,3);
  assert.deepEqual(removed.book.entries.map(item=>item.id),[2]);
  assert.equal(changeDirectorDrafts(removed.book,save(0),now).status,'conflict');
  assert.equal(changeDirectorDrafts(removed.book,save(3),now).book.entries[0].id,4);
});

test('a full or damaged book never silently replaces an older entry', () => {
  let book = emptyDirectorDrafts();
  for(let n=0;n<MAX_DIRECTOR_DRAFTS;n++) {
    book=changeDirectorDrafts(book,save(n,{...film,idea:'Aufnahme '+n}),now).book;
  }
  assert.equal(isDirectorDraftBook(book),true);
  assert.equal(changeDirectorDrafts(book,save(book.revision),now).status,'full');
  const first=book.entries[0];
  for (const bad of [{entries:[]}, {...book,revision:-1},{...book,revision:0},
    {...book,entries:[first, first]}, {...book,entries:[{...first,savedAt:'12'}]},
    {...book,entries:[{...first,draft:{...film,run:true}}]}, {...book,entries:[...book.entries].reverse()}]) {
    assert.equal(isDirectorDraftBook(bad),false);
  }
});

test('opening a draft cannot select a different character or series, or carry a cloud grant', () => {
  const exact = safeDraftForm(film,['char-mira'],['serie-delta']);
  assert.equal(exact.localCast,true);
  assert.equal(exact.voiceMode,'local');
  assert.equal(exact.seriesId,film.seriesId);
  assert.equal(exact.characterId,film.characterId);
  assert.equal(exact.idea,film.idea);
  const missing = safeDraftForm({...film,narration:'choose'},['another'],[]);
  assert.equal(missing.characterId,'');
  assert.equal(missing.seriesId,'');
  assert.equal(missing.missingReference,true);
  assert.equal(missing.voiceMode,'none');
  assert.equal(missing.localCast,false);
  assert.equal(missing.reselectVoice,true);
  assert.equal(safeDraftForm({...film,narration:'none'},[],[]).reselectVoice,false);
});
