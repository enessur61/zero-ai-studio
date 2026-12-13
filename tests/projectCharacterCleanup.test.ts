import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CharacterProfile, MemoryEntry, StudioProject } from '../src/types/zero.ts';
import { characterUsedByAnyProject, charactersToRemoveWithProject, projectReferencedCharacterIds, removeDeletedCharacterMemories } from '../lib/projectCharacterCleanup.ts';

const character = (id: string, sourceProjectId?: string) => ({ id, ownerId: "owner", name: id, role: 'Role', consistencyPrompt: 'visual', ...(sourceProjectId && { sourceProjectId }) }) as CharacterProfile;
const project = (id: string, characterIds: string[] = []) => ({ id, ownerId: "owner", characterIds, scenes: [], snapshots: [] }) as StudioProject;

test('last project leaves an empty project list and removes its exclusive cast', () => {
  const last = project('last', ['elias']);
  assert.deepEqual(charactersToRemoveWithProject(last, [], [character('elias', 'last'), character('elena')]).map((c) => c.id), ['elias']);
});

test('cast used by a second project stays safe', () => {
  const removed = project('old', ['shared', 'exclusive']);
  const kept = project('new', ['shared']);
  assert.deepEqual(charactersToRemoveWithProject(removed, [kept], [character('shared', 'old'), character('exclusive', 'old')]).map((c) => c.id), ['exclusive']);
});

test('last project deletion preserves a library figure borrowed only once', () => {
  const last = project('last', ['borrowed', 'generated', 'owned-elsewhere']);
  const figures = [
    character('borrowed'),
    character('generated', 'last'),
    character('owned-elsewhere', 'older'),
  ];
  assert.deepEqual(charactersToRemoveWithProject(last, [], figures).map(c => c.id), ['generated']);
});

test('auto-generated unreferenced cast is still associated with its source project', () => {
  const removed = project('director');
  assert.deepEqual(charactersToRemoveWithProject(removed, [], [character('generated', 'director'), character('independent')]).map(c => c.id), ['generated']);
  assert.equal(characterUsedByAnyProject(character('generated', 'director'), [removed]), true);
});

test('scene, snapshot, dialogue and director references all protect shared cast', () => {
  const removed = project('old', ['sceneRole', 'snapshotRole', 'directorRole', 'dialogRole']);
  const kept = project('new');
  kept.scenes = [{ characterIds: ['sceneRole'], speechTurns: [{ speakerId: 'narrator', text: '' }, { speakerId: 'dialogRole', text: 'Hallo' }] }] as StudioProject['scenes'];
  kept.snapshots = [{ state: { characterIds: ['snapshotRole'], scenes: [] } }] as StudioProject['snapshots'];
  kept.directorInput = { characterId: 'directorRole' } as StudioProject['directorInput'];
  assert.equal(projectReferencedCharacterIds(kept).has('narrator'), false);
  assert.deepEqual(charactersToRemoveWithProject(removed, [kept], removed.characterIds.map(id => character(id, 'old'))), []);
});

test('saved dialogue turns are tracked even in historical snapshots', () => {
  const kept = project('new');
  kept.snapshots = [{ state: { characterIds: [], scenes: [{ characterIds: [], speechTurns: [{ speakerId: 'voiceCast', text: 'Hallo' }] }] } }] as StudioProject['snapshots'];
  assert.equal(characterUsedByAnyProject('voiceCast', [kept]), true);
});

test('project and exact character memories are cleaned, unrelated history is preserved', () => {
  const memory = (id: string, fields: Record<string, unknown> = {}) => ({ id, ownerId: "owner", title: 'Unrelated', type: 'production', content: '', tags: [], ...fields }) as MemoryEntry;
  const records = [
    memory('project', { projectId: 'last' }),
    memory('new', { sourceCharacterId: 'elias', type: 'character' }),
    memory('legacy', { type: 'character', title: 'Charakterprofil: elias', content: 'Role — visual', tags: ['charakter'] }),
    memory('unrelated', { type: 'character', title: 'Charakterprofil: other', content: 'Role — visual', tags: ['charakter'] }),
  ];
  assert.deepEqual(removeDeletedCharacterMemories(records, [character('elias')], [], 'last', 'owner').map(m => m.id), ['legacy', 'unrelated']);
  assert.deepEqual(removeDeletedCharacterMemories([records[2]], [character('elias')], [character('elias')], undefined, 'owner').map(m => m.id), ['legacy']);
});

test('manual deletion is allowed for independent cast only', () => {
  assert.equal(characterUsedByAnyProject('orphan', []), false);
  assert.equal(characterUsedByAnyProject('used', [project('keep', ['used'])]), true);
});

test('legacy cast without creation provenance and foreign-created cast are never cascaded', () => {
  const removed = project('old', ['historic', 'foreign', 'manual']);
  const profiles = [character('historic'), character('foreign', 'other-project'), character('manual')];
  assert.deepEqual(charactersToRemoveWithProject(removed, [], profiles), []);
});

test('same name and prompt cannot authorize deleting an unlinked legacy memory', () => {
  const auto = character('role', 'old');
  const memories = [
    { id: 'legacy', type: 'character', title: 'Charakterprofil: role', content: 'Role — visual', tags: ['charakter'] },
    { id: 'exact', ownerId: 'owner', type: 'character', sourceCharacterId: 'role' },
    { id: 'other', type: 'knowledge', projectId: 'other' },
  ] as MemoryEntry[];
  assert.deepEqual(removeDeletedCharacterMemories(memories, [auto], [], 'old', 'owner').map(m => m.id), ['legacy', 'other']);
});

 test('foreign and legacy ownership cannot authorize cascade', () => {
 const p = project('old');
 const owned = character('owned', 'old');
 assert.deepEqual(charactersToRemoveWithProject(p, [], [owned, {...owned, id: 'foreign', ownerId: 'other'}, {...owned, id: 'legacy', ownerId: undefined}]).map(c => c.id), ['owned']);
 assert.deepEqual(charactersToRemoveWithProject({...p, ownerId: undefined}, [], [owned]), []);
 });
 test('shared, foreign, unowned and retained-character memories survive cleanup', () => {
 const c = character('cast', 'old');
 const base = {ownerId: 'owner', projectId: 'old', sourceCharacterId: 'cast'};
 const records = [{...base,id:'remove'}, {...base,id:'foreign',ownerId:'other'}, {...base,id:'legacy',ownerId:undefined}, {...base,id:'shared',sharedProjectIds:['new']} ] as MemoryEntry[];
 assert.deepEqual(removeDeletedCharacterMemories(records,[c],[],'old','owner').map(m=>m.id), ['foreign','legacy','shared']);
 assert.deepEqual(removeDeletedCharacterMemories(records,[c],[c],'old','owner'), records);
 assert.deepEqual(removeDeletedCharacterMemories(records,[c],[],'old'), records);
 });
