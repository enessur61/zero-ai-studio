import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownedCharacters } from '../lib/characterOwnership.ts';
import type { CharacterProfile } from '../src/types/zero.ts';
const profiles = [{id:'a',ownerId:'alice'}, {id:'b',ownerId:'bob'}, {id:'legacy'}] as CharacterProfile[];
test('only explicitly owned profiles are visible; legacy records remain intact', () => {
  assert.deepEqual(ownedCharacters(profiles,'alice').map(c=>c.id), ['a']);
  assert.deepEqual(ownedCharacters(profiles,'bob').map(c=>c.id), ['b']);
  assert.deepEqual(ownedCharacters(profiles,''), []);
  assert.equal(profiles.length,3);
});
