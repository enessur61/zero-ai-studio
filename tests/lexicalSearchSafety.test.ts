import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lexicalMemoryScore, rankKnowledge, knowledgeTopicConflicts, researchProjectMemory } from '../src/zero/memory/lexicalSearch.ts';
import type { MemoryEntry } from '../src/types/zero.ts';

function memory(id: string, title: string, content = '', extras: Partial<MemoryEntry> = {}): MemoryEntry {
  return { id, title, content, type: 'knowledge', tags: [], createdAt: '2026-12-10', updatedAt: '2026-12-10', ...extras } as MemoryEntry;
}
const ids = (results: ReturnType<typeof rankKnowledge>) => results.map(({ entry }) => entry.id);

test('short German keywords are matched as words, not arbitrary substrings', () => {
  const notes = [memory('kino', 'Kino'), memory('ki', 'KI Diagnose'), memory('email', 'Email')];
  assert.deepEqual(ids(rankKnowledge(notes, 'KI')), ['ki']);
  assert.deepEqual(ids(rankKnowledge(notes, 'mail')), []);
  assert.deepEqual(ids(rankKnowledge(notes, 'Email')), ['email']);
});
test('German inflection, transliteration and punctuation remain searchable', () => {
  assert.deepEqual(ids(rankKnowledge([memory('a', 'Maedchen Referenz')], 'M\u00e4dchen')), ['a']);
  assert.deepEqual(ids(rankKnowledge([memory('b', 'Filmproduktion', 'Export')], 'Filmproduktion, Export!')), ['b']);
  assert.deepEqual(ids(rankKnowledge([memory('c', 'Erinnerungen')], 'Erinnerung')), ['c']);
});
test('C++ and C# remain distinguishable', () => {
  const notes = [memory('cpp', 'C++'), memory('csharp', 'C#')];
  assert.deepEqual(ids(rankKnowledge(notes, 'C++')), ['cpp']);
  assert.deepEqual(ids(rankKnowledge(notes, 'C#')), ['csharp']);
});
test('exact title beats tag, partial title and content hits', () => {
  const notes = [
    memory('text', 'Misc', 'Kamera'), memory('tag', 'Misc', '', { tags: ['Kamera'] }),
    memory('prefix', 'Kameraeinstellungen'), memory('title', 'Kamera'),
  ];
  assert.deepEqual(ids(rankKnowledge(notes, 'Kamera')), ['title', 'tag', 'prefix', 'text']);
  assert.ok(lexicalMemoryScore(notes[3], ['Kamera']) <= 1);
});
test('revoked memory is absent from both empty and nonempty search', () => {
  const notes = [memory('revoked', 'Kamera', '', { revokedAt: '2026-12-11' }), memory('active', 'Kamera')];
  assert.deepEqual(ids(rankKnowledge(notes, 'Kamera')), ['active']);
  assert.deepEqual(ids(rankKnowledge(notes, '')), ['active']);
});
test('revoked linked memory is not copied into a restored research result', () => {
  const notes = [
    memory('a', 'Filmplan', 'Szenenliste', { relatedIds: ['b', 'c'], version: 2 }),
    memory('b', 'Veraltet', 'Nicht mehr freigegeben', { revokedAt: '2026-12-11' }),
    memory('c', 'Freigabe', 'Best\u00e4tigte Details', { version: 3 }),
  ];
  const result = researchProjectMemory(notes, 'Filmplan');
  assert.deepEqual(result.memoryRefs, [{ id: 'a', version: 2 }, { id: 'c', version: 3 }]);
  assert.doesNotMatch(result.text, /Nicht mehr freigegeben/);
});
test('linked knowledge outside selected project inputs stays inaccessible', () => {
  const a = memory('a', 'Filmplan', 'Szenen', { relatedIds: ['external'] });
  assert.deepEqual(researchProjectMemory([a], 'Filmplan').memoryRefs, [{ id: 'a', version: 1 }]);
});
test('revocation cannot generate false knowledge-conflict warnings', () => {
  const notes = [
    memory('a', 'Status', 'A', { topic: 'release' }),
    memory('b', 'Status', 'B', { topic: 'release', revokedAt: '2026-12-11' }),
  ];
  assert.deepEqual([...knowledgeTopicConflicts(notes)], []);
  assert.deepEqual([...knowledgeTopicConflicts([notes[0], { ...notes[1], revokedAt: undefined }])].sort(), ['a','b']);
});
test('research refs remain bounded to five for current knowledge version gate', () => {
  const notes = Array.from({ length: 10 }, (_, i) => memory(String(i), `Filmplan ${i}`));
  assert.equal(researchProjectMemory(notes, 'Filmplan', 100).memoryRefs.length, 5);
  assert.equal(researchProjectMemory(notes, 'Filmplan', Infinity).memoryRefs.length, 0);
  assert.equal(researchProjectMemory(notes, 'Filmplan', -2).memoryRefs.length, 0);
});
test('source-aware deduplication retains distinct provenance', () => {
  const notes = [
    memory('old', 'Film', 'A', { source: { label: 'S', url: 'https://example.test/a' }, updatedAt: '2026-12-01' }),
    memory('new', 'Film', 'A', { source: { label: 'S', url: 'https://example.test/a' }, updatedAt: '2026-12-02' }),
    memory('other', 'Film', 'A', { source: { label: 'S', url: 'https://example.test/b' }, updatedAt: '2026-11-30' }),
  ];
  assert.deepEqual(ids(rankKnowledge(notes, 'Film')), ['new', 'other']);
});
