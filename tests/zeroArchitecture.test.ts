import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareWorkspaceGoal, suggestGoalDestination, GOAL_MAX_LENGTH } from '../src/zero/intelligence/goalRouter.ts';
import { createKernelTasks, reduceKernelTasks, taskProgress, taskRows } from '../src/zero/kernel/taskRegistry.ts';

test('local goal suggestions cover the five existing studio destinations', () => {
  for (const [text, destination] of [
    ['Erstelle eine Serie mit Musik und Stimmen', 'director'],
    ['Erzeuge ein Bild einer Stadt', 'image'],
    ['Eine deutsche Sprachaufnahme erstellen', 'audio'],
    ['Komponiere einen Soundtrack', 'music'],
    ['Programmiere einen Videoplayer in TypeScript', 'brain'],
    ['Recherchiere ein Filmthema', 'brain'],
    ['Hallo', 'brain'],
    ['Bild und Musik', 'brain'],
  ] as const) assert.equal(suggestGoalDestination(text), destination);
});

test('explicit destination wins and invalid or oversized drafts are rejected', () => {
  assert.deepEqual(prepareWorkspaceGoal(' Film ', 'image'), { text: 'Film', destination: 'image' });
  assert.equal(prepareWorkspaceGoal('  ', 'auto'), null);
  assert.equal(prepareWorkspaceGoal('a'.repeat(GOAL_MAX_LENGTH + 1), 'auto'), null);
  assert.equal(prepareWorkspaceGoal('hello', 'unknown' as never), null);
  assert.equal(prepareWorkspaceGoal('a'.repeat(GOAL_MAX_LENGTH), 'auto')?.text.length, GOAL_MAX_LENGTH);
});

test('kernel preserves independent task owners and live model progress', () => {
  const initial = createKernelTasks(2);
  assert.equal(initial.models?.state, 'interrupted');
  const cancel = () => {};
  const active = reduceKernelTasks(initial, { type: 'report', source: 'models', task: { state: 'running', label: 'loading', percent: 42, cancel } });
  assert.equal(reduceKernelTasks(active, { type: 'pending-models', count: 0 }), active);
  const film = reduceKernelTasks(active, { type: 'report', source: 'director', task: { state: 'running', label: 'film', percent: 5 } });
  assert.equal(film.models?.cancel, cancel);
  assert.deepEqual(taskRows(film).map(row => row.id), ['director', 'models']);
  const cleared = reduceKernelTasks(film, { type: 'report', source: 'director', task: null });
  assert.equal(cleared.director, null);
  assert.equal(cleared.models, active.models);
  assert.deepEqual(reduceKernelTasks(cleared, { type: 'reset' }), createKernelTasks());
  assert.equal(initial.models?.state, 'interrupted');
});

test('recovery only projects known pending work and progress stays bounded', () => {
  assert.equal(createKernelTasks(-1).models, null);
  assert.equal(createKernelTasks(Infinity).models, null);
  assert.equal(reduceKernelTasks(createKernelTasks(2), { type: 'pending-models', count: 0 }).models, null);
  const progress = (percent: number) => taskProgress({ state: 'running', label: '', percent });
  assert.equal(progress(NaN), undefined);
  assert.equal(progress(-1), undefined);
  assert.equal(progress(0), undefined);
  assert.equal(progress(250), 100);
  assert.equal(progress(42), 42);
});
