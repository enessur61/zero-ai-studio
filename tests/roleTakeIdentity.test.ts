import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorDirectionForLine, actorMotionDirection } from '../lib/narratorDirection.ts';
import { QWEN_ROLE_MODEL, linkedRoleTakeMatches, matchesQwenRoleTake, findUniqueQwenRoleTake, qwenVoiceForRole } from '../src/zero/memory/roleTakeIdentity.ts';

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

test('individual dialogue emotion overrides the scene mood without changing speech or voice', () => {
  const scene = { title: 'Alarm im Flur' };
  const line = 'Sei still. Ich muss dir etwas sagen.';
  assert.equal(actorDirectionForLine(scene, line), 'actor-quiet');
  assert.match(actorMotionDirection(actorDirectionForLine(scene, line)) ?? '', /restrained facial motion/);
  assert.equal(actorDirectionForLine(scene, 'Es tut mir leid.'), 'actor-sad');
  assert.equal(actorDirectionForLine({ title: 'Abschied' }, 'Wir haben es geschafft.'), 'actor-joyful');
  assert.equal(actorDirectionForLine(scene, 'Ich bin hier.'), 'actor-urgent');
  assert.equal(actorDirectionForLine({ title: 'Flur' }, 'Ich bin hier.'), undefined);
});
test('emotional Qwen takes preserve speaker voice while making performance part of archive identity', () => {
  const directed = { ...take, voiceLabel: 'Qwen:Vivian:mara:actor-sad' };
  assert.equal(qwenVoiceForRole(directed, 'mara'), 'Vivian');
  assert.equal(matchesQwenRoleTake(directed, { ...turn, performance: 'actor-sad' }, 'Vivian'), true);
  assert.equal(matchesQwenRoleTake(directed, turn, 'Vivian'), false);
  assert.equal(matchesQwenRoleTake(directed, { ...turn, performance: 'actor-joyful' }, 'Vivian'), false);
  assert.equal(qwenVoiceForRole({ ...directed, voiceLabel: 'Qwen:Vivian:mara:invalid-style' }, 'mara'), undefined);
});

test('malformed stored audio cannot satisfy an archived role take', () => {
  for (const url of ['data:audio/wav;base64,', 'data:audio/wav;base64,AAA', 'data:audio/wav;base64,AA==\n', 'data:audio/wav;base64,==AA']) {
    const invalid = { ...take, url };
    assert.equal(matchesQwenRoleTake(invalid, turn, 'Vivian'), false);
    assert.equal(linkedRoleTakeMatches(invalid, turn), false);
    assert.equal(linkedRoleTakeMatches({ ...invalid, modelId: 'manual', voiceLabel: undefined }, turn), false);
  }
});
test('automatic reuse refuses contradictory provenance aliases even for identical bytes', () => {
  for (const conflict of [{ ...take, voiceLabel: 'Qwen:Ryan:mara' }, { ...take, voiceLabel: 'Qwen:Vivian:elias' }, { ...take, sourceText: 'Anderer Text' }, { ...take, modelId: 'manual' }]) {
    assert.throws(() => findUniqueQwenRoleTake([take, { ...conflict, id: 'alias' }], turn, 'Vivian'), /Widersprüchliche/);
  }
  const legacy = { id: 'alias', type: 'audio', url: take.url };
  assert.equal(findUniqueQwenRoleTake([legacy, take], turn, 'Vivian'), take);
});
