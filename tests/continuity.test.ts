import assert from 'node:assert/strict';
import { assertNoFutureKnowledge, createSceneVersion, eventKnowledgeConflicts, findSeriesSourceEvent, validateContinuityState } from '../server/continuity.ts';
const state=validateContinuityState({});
assert.deepEqual(state.series,[]);
const event={id:'e1',seriesId:'s',title:'E',description:'',occurredAt:'2026-01-02T00:00:00.000Z',characterIds:[],createdAt:'',updatedAt:''};
assert.throws(()=>assertNoFutureKnowledge(event,'2026-01-01T00:00:00.000Z'),/vor dem auslösenden Ereignis/);
assert.doesNotThrow(()=>assertNoFutureKnowledge(event,'2026-01-03T00:00:00.000Z'));
const versions=createSceneVersion({seriesId:'s',projectId:'p',sceneId:'sc',snapshot:{title:'A'},note:''},[]);
assert.equal(versions.version,1);
const next=createSceneVersion({seriesId:'s',projectId:'p',sceneId:'sc',snapshot:{title:'B'},note:''},[versions]);
assert.equal(next.version,2);
assert.equal(versions.snapshot.title,'A');
assert.equal(eventKnowledgeConflicts([event],[{id:'k',seriesId:'s',characterId:'c',fact:'x',sourceEventId:'e1',learnedAt:'2026-01-01T00:00:00.000Z',createdAt:'',updatedAt:''}]).length,1);
console.log('Continuity engine tests passed.');

import { test } from 'node:test';
const fact = {id:'linked-knowledge',seriesId:'s',characterId:'c',fact:'x',sourceEventId:'e1',learnedAt:'2026-01-03T00:00:00.000Z',createdAt:'',updatedAt:''};
test('knowledge source is resolved within its own series, regardless of record ordering', () => {
  const foreign = {...event,seriesId:'other',occurredAt:'2026-01-04T00:00:00.000Z'};
  assert.equal(eventKnowledgeConflicts([foreign],[fact]).length,1);
  assert.deepEqual(eventKnowledgeConflicts([event,foreign],[fact]),[]);
  assert.deepEqual(eventKnowledgeConflicts([foreign,event],[fact]),[]);
  assert.equal(findSeriesSourceEvent([foreign,event],'s','e1'),event);
  assert.equal(findSeriesSourceEvent([event,{...event}],'s','e1'),undefined);
});
test('ambiguous source and invalid chronology are not valid canonical knowledge', () => {
  assert.equal(eventKnowledgeConflicts([event,{...event}],[fact]).length,1);
  assert.equal(eventKnowledgeConflicts([{...event,occurredAt:'invalid'}],[fact]).length,1);
  assert.equal(eventKnowledgeConflicts([event],[{...fact,learnedAt:'invalid'}]).length,1);
  assert.deepEqual(eventKnowledgeConflicts([event],[fact]),[]);
});
