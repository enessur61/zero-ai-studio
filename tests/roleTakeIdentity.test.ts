import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QWEN_ROLE_MODEL, linkedRoleTakeMatches, matchesQwenRoleTake, findUniqueQwenRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';

const turn = { speakerId: 'mara', text: 'Wer ist da?', audioAssetId: 'take' };
const take = { id: 'take', type: 'audio', modelId: QWEN_ROLE_MODEL, sourceText: turn.text, voiceLabel: 'Qwen:Vivian:mara', url: 'data:audio/wav;base64,YQ==' };
test('linked role identity rejects a different actor, edited text, wrong ID and transient URL', () => {
  assert.equal(linkedRoleTakeMatches(take, turn), true);
  assert.equal(linkedRoleTakeMatches({ ...take, voiceLabel: 'Qwen:Vivian:elias' }, turn), false);
  assert.equal(linkedRoleTakeMatches({ ...take, sourceText: 'Alter Satz' }, turn), false);
  assert.equal(linkedRoleTakeMatches({ ...take, id: 'other' }, turn), false);
  assert.equal(linkedRoleTakeMatches({ ...take, url: 'blob:temp' }, turn), false);
  assert.equal(linkedRoleTakeMatches({ ...take, modelId: 'manual' }, turn), false);
  assert.equal(matchesQwenRoleTake(take, turn, 'Ryan'), false);
});
test('unlinked archive reuse never guesses between different takes', () => {
  assert.equal(findUniqueQwenRoleTake([take, { ...take, id: 'duplicate' }], turn, 'Vivian'), take);
  assert.throws(() => findUniqueQwenRoleTake([take, { ...take, id: 'different', url: 'data:audio/wav;base64,Yg==' }], turn, 'Vivian'), /Mehrdeutige/);
  assert.equal(findUniqueQwenRoleTake([{ ...take, sourceText: 'Alt' }], turn, 'Vivian'), undefined);
});
test('manual legacy recording without source metadata remains usable but known stale text does not', () => {
  const manual = { id: 'take', type: 'audio', modelId: 'Aufnahme', url: 'clip:take' };
  assert.equal(linkedRoleTakeMatches(manual, turn), true);
  assert.equal(linkedRoleTakeMatches({ ...manual, sourceText: 'Alt' }, turn), false);
  assert.equal(linkedRoleTakeMatches({ ...manual, sourceText: turn.text }, turn), true);
});
