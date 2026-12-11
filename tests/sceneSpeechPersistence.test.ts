import assert from 'node:assert/strict';
import { test } from 'node:test';
import { castSpeechSignature, readSpeechTurns, sceneSpeechIdentity, sceneSpeechText } from '../lib/sceneSpeech.ts';

const original = { speechTurns: [{ speakerId: 'narrator', text: 'Es war dunkel.' }, { speakerId: 'mara', text: 'Wer ist da?', geminiVoice: 'Kore' as const, audioAssetId: 'take-1' }] };
test('role identity rejects reassigned speakers, voices and recordings even if spoken text matches', () => {
  for (const change of [{ speakerId: 'elias' }, { geminiVoice: 'Puck' as const }, { audioAssetId: 'take-2' }, { audioAssetId: undefined }]) {
    const altered = { speechTurns: [original.speechTurns[0], { ...original.speechTurns[1], ...change }] };
    assert.equal(sceneSpeechText(altered), sceneSpeechText(original));
    assert.notEqual(sceneSpeechIdentity(altered), sceneSpeechIdentity(original));
  }
});
test('unchanged persisted casts have the same identity', () => {
  assert.equal(sceneSpeechIdentity(JSON.parse(JSON.stringify(original))), sceneSpeechIdentity(original));
});
test('emotional performance is validated and persisted in role-take identity', () => {
  const directed = readSpeechTurns([{ speakerId: 'mara', text: 'Ich bin hier.', performance: 'actor-sad' }]);
  assert.deepEqual(directed?.[0], { speakerId: 'mara', text: 'Ich bin hier.', performance: 'actor-sad' });
  assert.notEqual(castSpeechSignature(directed!), castSpeechSignature(readSpeechTurns([
    { speakerId: 'mara', text: 'Ich bin hier.', performance: 'actor-joyful' },
  ])!));
  assert.equal(readSpeechTurns([{ speakerId: 'mara', text: 'Ich bin hier.', performance: 'unreviewed' }]), undefined);
});
test('speaker turn order and boundaries cannot be lost', () => {
  const split = { speechTurns: [{ speakerId: 'narrator', text: 'Es war' }, { speakerId: 'narrator', text: 'dunkel.' }, original.speechTurns[1]] };
  assert.equal(sceneSpeechText(split), sceneSpeechText(original));
  assert.notEqual(sceneSpeechIdentity(split), sceneSpeechIdentity(original));
  assert.notEqual(sceneSpeechIdentity({ speechTurns: [...original.speechTurns].reverse() }), sceneSpeechIdentity(original));
});
test('legacy narrator and dialogue cannot silently be exchanged or substituted for a cast', () => {
  const legacy = { narrationText: 'Es war dunkel.', dialogueText: 'Wer ist da?' };
  assert.equal(sceneSpeechText(legacy), sceneSpeechText(original));
  assert.notEqual(sceneSpeechIdentity(legacy), sceneSpeechIdentity(original));
  assert.notEqual(sceneSpeechIdentity(legacy), sceneSpeechIdentity({ narrationText: '', dialogueText: sceneSpeechText(legacy) }));
  assert.equal(sceneSpeechIdentity({ narrationText: ' Text. ', dialogueText: '' }), sceneSpeechIdentity({ narrationText: 'Text.' }));
});
