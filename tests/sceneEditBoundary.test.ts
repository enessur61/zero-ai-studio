import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILM_STYLES, hasExplicitShotBoundary, planSceneEdit } from '../lib/filmStyleIntent.ts';

const anime = FILM_STYLES.find(s => s.id === 'anime')!.direction;
const previous = { location: 'Flur', timeOfDay: 'Nacht', characterIds: ['elias', 'mara'], videoPrompt: anime + ' Elias walks.' };
const current = { ...previous, videoPrompt: anime + ' Mara looks around.' };

test('edit director hard-cuts known set, time and visible cast changes without consuming scene frames', () => {
  for (const changed of [{ location: 'Straße' }, { timeOfDay: 'Tag' }, { characterIds: ['elias'] }, { characterIds: [] }]) {
    const shot = { ...current, ...changed };
    assert.equal(hasExplicitShotBoundary(previous, shot), true);
    assert.deepEqual(planSceneEdit(previous, shot, 120, 24), { transitionFrames: 0, introFadeFrames: 0 });
  }
});

test('matching normalized sets and reordered or repeated cast IDs retain the original dissolve', () => {
  const shot = { ...current, location: ' FLUR ', timeOfDay: 'nacht', characterIds: ['mara', 'elias', 'elias'] };
  assert.equal(hasExplicitShotBoundary(previous, shot), false);
  assert.deepEqual(planSceneEdit(previous, shot, 120, 24), { transitionFrames: 13, introFadeFrames: 0 });
});

test('unknown legacy context does not invent a cut; an explicit empty visible cast is known', () => {
  for (const shot of [{ videoPrompt: current.videoPrompt }, { ...current, characterIds: undefined }, { ...current, characterIds: [''] }, { ...current, location: '' }]) {
    assert.equal(hasExplicitShotBoundary(previous, shot), false);
    assert.equal(planSceneEdit(previous, shot, 120, 24).transitionFrames, 13);
  }
  assert.equal(hasExplicitShotBoundary({ characterIds: [] }, { characterIds: ['elias'] }), true);
  assert.equal(hasExplicitShotBoundary({ characterIds: [] }, { characterIds: [] }), false);
});

test('style boundaries and explicit edit commands remain authoritative, and short shots remain bounded', () => {
  const realistic = FILM_STYLES.find(s => s.id === 'live-action')!.direction;
  for (const videoPrompt of [anime + ' New shot: face.', realistic + ' Elias walks.']) {
    assert.deepEqual(planSceneEdit(previous, { ...current, videoPrompt }, 120, 24), { transitionFrames: 0, introFadeFrames: 0 });
  }
  for (const count of [1, 2, 5, 10, 120]) {
    assert.ok(planSceneEdit(previous, current, count, 24).transitionFrames <= Math.floor(count / 2));
    assert.ok(planSceneEdit(undefined, current, count, 24).introFadeFrames <= Math.floor(count / 2));
  }
  assert.equal(planSceneEdit(undefined, current, 120, 24).introFadeFrames, 10);
});
