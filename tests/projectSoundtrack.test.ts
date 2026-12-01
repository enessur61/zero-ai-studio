import assert from 'node:assert/strict';
import { test } from 'node:test';
import { soundtrackForProject, resolveProjectAudioSelection, describeBorrowedAudioSource } from '../lib/videoStudioAudioSource.ts';

const track = { projectId: 'A', url: 'blob:music-a', title: 'Music A' };
const assetsB = [{ type: 'music', url: 'data:audio/wav;base64,Qg==' }];

test('direct handoff is available only in the selected project', () => {
  assert.equal(soundtrackForProject('A', track), track);
  assert.equal(soundtrackForProject('B', track), null);
  assert.equal(resolveProjectAudioSelection('A', track, new Map(), []), track.url);
  assert.equal(resolveProjectAudioSelection('B', track, new Map(), []), '');
  assert.equal(resolveProjectAudioSelection(undefined, track, new Map(), []), '');
});
test('A to B to A preserves independent explicit choices, including silence', () => {
  const selections = new Map<string, string>();
  assert.equal(resolveProjectAudioSelection('A', track, selections, []), track.url);
  selections.set('B', assetsB[0].url);
  assert.equal(resolveProjectAudioSelection('B', track, selections, assetsB), assetsB[0].url);
  assert.equal(resolveProjectAudioSelection('A', track, selections, []), track.url);
  selections.set('A', '');
  assert.equal(resolveProjectAudioSelection('A', track, selections, []), '');
  assert.equal(resolveProjectAudioSelection('B', track, selections, assetsB), assetsB[0].url);
});
test('foreign, removed and non-audio URLs cannot enter export', () => {
  assert.equal(resolveProjectAudioSelection('B', track, new Map([['B', track.url]]), []), '');
  assert.equal(resolveProjectAudioSelection('B', track, new Map([['B', assetsB[0].url]]), []), '');
  assert.equal(resolveProjectAudioSelection('A', track, new Map([['A', 'image']]), [{ type:'image', url:'image' }]), '');
  assert.equal(resolveProjectAudioSelection('A', {...track,url:'blob:new'}, new Map([['A',track.url]]), []), '');
});
test('export receives borrowed audio without assuming ownership', () => {
  assert.deepEqual(describeBorrowedAudioSource(resolveProjectAudioSelection('A', track, new Map(), [])), {url:track.url,kind:'blob',ownedByVideoStudio:false});
});
