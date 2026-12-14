import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankKnowledge, knowledgeTopicConflicts, researchProjectMemory, researchProjectBatch, encodeProjectResearchBatch } from '../src/zero/memory/lexicalSearch.ts';
import type { MemoryEntry } from '../src/types/zero.ts';

const record = (id: string, title: string, content = '', scope: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id, title, content, type: 'knowledge', tags: [], createdAt: '2026-12-10', updatedAt: '2026-12-11', ...scope,
} as MemoryEntry);
const found = (notes: MemoryEntry[], q: string): string[] => rankKnowledge(notes, q).map(x => x.entry.id);

test('global memory search preserves identical notes in different projects', () => {
  assert.deepEqual(found([
    record('alpha', 'Projektplan', 'Kamera', { ownerId: 'owner', projectId: 'a' }),
    record('beta', 'Projektplan', 'Kamera', { ownerId: 'owner', projectId: 'b' }),
  ], 'Projektplan'), ['alpha', 'beta']);
});
test('global search preserves identical notes from different owners', () => {
  assert.deepEqual(found([
    record('owner-a', 'Film', 'Bild', { ownerId: 'a' }),
    record('owner-b', 'Film', 'Bild', { ownerId: 'b' }),
  ], 'Film'), ['owner-a', 'owner-b']);
});
test('global search distinguishes knowledge types with identical body', () => {
  assert.deepEqual(found([
    record('knowledge', 'Film', 'Bild', { type: 'knowledge' }),
    record('production', 'Film', 'Bild', { type: 'production' }),
  ], 'Film'), ['knowledge', 'production']);
});
test('deduplication inside the same scope still retains only most recent exact source', () => {
  const same = { ownerId: 'owner', projectId: 'a', source: { label: 'L', url: 'https://example.test/x' } };
  assert.deepEqual(found([
    record('old', 'Film', 'Bild', { ...same, updatedAt: '2026-12-01' }),
    record('new', 'Film', 'Bild', { ...same, updatedAt: '2026-12-11' }),
  ], 'Film'), ['new']);
});
test('different sources remain separate in the same scope', () => {
  assert.deepEqual(found([
    record('a', 'Film', 'Bild', { ownerId: 'o', projectId: 'p', source: { label: 'A', url: 'https://example.test/a' } }),
    record('b', 'Film', 'Bild', { ownerId: 'o', projectId: 'p', source: { label: 'B', url: 'https://example.test/b' } }),
  ], 'Film'), ['a','b']);
});
test('topic conflicts are scoped to owner and project', () => {
  const notes = [
    record('a','Plan','A',{ownerId:'one',projectId:'p',topic:'status'}),
    record('b','Plan','B',{ownerId:'two',projectId:'p',topic:'status'}),
  ];
  assert.deepEqual([...knowledgeTopicConflicts(notes)], []);
  assert.deepEqual([...knowledgeTopicConflicts([notes[0], {...notes[1], ownerId:'one'}])].sort(),['a','b']);
});
test('revoked items never cause global search duplicates or conflicts', () => {
  const base = {ownerId:'one',projectId:'p',topic:'status'};
  const notes = [record('active','Film','A',base),record('gone','Film','B',{...base,revokedAt:'2026-12-11'})];
  assert.deepEqual(found(notes,'Film'),['active']);
  assert.deepEqual([...knowledgeTopicConflicts(notes)], []);
});
test('excerpt with many German umlauts before a term still includes the match', () => {
  const text = 'Übergröße '.repeat(130) + 'Schnittfreigabe und Export';
  const result = researchProjectMemory([record('x','Untersuchung',text)],'Schnittfreigabe');
  assert.deepEqual(result.memoryRefs,[{id:'x',version:1}]);
  const segment = result.text.split('Untersuchung [x]\n')[1] ?? '';
  assert.match(segment,/Schnittfreigabe/);
});
test('original offsets preserve a term following decomposed diacritics', () => {
  const text = 'Cafe\u0301 '.repeat(200) + 'Schlüsselszene';
  const result=researchProjectMemory([record('x','Sprachregie',text)],'Schluesselszene');
  const segment = result.text.split('Sprachregie [x]\n')[1] ?? '';
  assert.match(segment,/Schlüsselszene/);
});
test('snippet offsets select a genuine word match, not an earlier substring', () => {
  const text='Kino '.repeat(90) + 'KI Qualitätskontrolle';
  const result=researchProjectMemory([record('x','Technische Analyse',text)],'KI');
  const segment = result.text.split('Technische Analyse [x]\n')[1] ?? '';
  assert.match(segment,/KI Qualitätskontrolle/);
});
test('content-only hit and empty query keep the established result contract', () => {
  const note=record('n','Titel','Kamera');
  assert.deepEqual(researchProjectMemory([note],'Kamera').memoryRefs,[{id:'n',version:1}]);
  assert.deepEqual(researchProjectMemory([note],'').memoryRefs,[{id:'n',version:1}]);
});
test('limit and linked-source guards are still enforced', () => {
  const notes = Array.from({length:10},(_,i)=>record(String(i),'Filmplan','Szenenliste',{relatedIds:[String(i+1)]}));
  assert.equal(researchProjectMemory(notes,'Filmplan',1000).memoryRefs.length,5);
  assert.equal(researchProjectMemory(notes,'Filmplan',Infinity).memoryRefs.length,0);
});

test('a content-only match near the end of a valid 6000-character note appears in the actual evidence excerpt', () => {
  const text = 'Umgebung '.repeat(590) + 'Schnittfreigabe nach Sichtpruefung.';
  assert.ok(text.length > 4096 && text.length <= 6000);
  const note = record('late','Produktionsnotiz',text);
  const report = researchProjectMemory([note],'Schnittfreigabe');
  assert.deepEqual(report.memoryRefs,[{id:'late',version:1}]);
  assert.match(report.text.split('Produktionsnotiz [late]\n')[1] ?? '', /Schnittfreigabe nach Sichtpruefung/);
  const batch = researchProjectBatch([note],encodeProjectResearchBatch(['Schnittfreigabe'])!);
  assert.deepEqual(batch.memoryRefs,report.memoryRefs);
  assert.match(batch.text,/Ausschnitt zu Frage\(n\) 1: .*Schnittfreigabe nach Sichtpruefung/);
});

test('canonical decomposed German spellings are searchable and the original evidence keeps the spelling', () => {
  const text = 'Umgebung '.repeat(490) + 'Schlu\u0308sselszene mit U\u0308berga\u0308ngen';
  const note=record('nfc','Notiz',text);
  assert.deepEqual(found([note],'Schlüsselszene'),['nfc']);
  assert.deepEqual(found([note],'Schluesselszene'),['nfc']);
  assert.match(researchProjectMemory([note],'Schluesselszene').text.split('Notiz [nfc]\n')[1]??'', /Schlu\u0308sselszene/);
});
