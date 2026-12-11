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

test('specific production assets are routed to their existing studios rather than the full film pipeline', () => {
  for (const [goal, target] of [
    ['Erstelle ein Filmplakat für meine Serie', 'image'],
    ['Erstelle ein Thumbnail für mein Video', 'image'],
    ['Erzeuge eine Stimme für die nächste Episode', 'audio'],
    ['Komponiere einen Soundtrack für meinen Film', 'music'],
    ['Erstelle Filmmusik für eine Serie', 'music'],
    ['Erstelle eine Serie mit Musik und Stimmen', 'director'],
    ['Erstelle einen Film mit Filmplakat und Soundtrack', 'director'],
    ['Erstelle einen Film aus Bildern und Musik', 'director'],
    ['Programmiere eine Funktion für Filmplakate', 'brain'],
    ['Analysiere einen Soundtrack für einen Film', 'brain'],
    ['Bild und Musik für einen Film', 'brain'],
  ] as const) assert.equal(suggestGoalDestination(goal), target, goal);
  assert.deepEqual(prepareWorkspaceGoal('Filmplakat', 'director'), {text:'Filmplakat', destination:'director'});
});

test('checkpoint observations preserve the active film owner’s interruption details', () => {
  const interruption = { state: 'interrupted', label: 'Szenenclip archiviert · Provider-Auftrag wird geprüft', percent: 73, projectId: 'film-a' } as const;
  const paused = reduceKernelTasks(createKernelTasks(), { type: 'report', source: 'director', task: interruption });
  assert.equal(reduceKernelTasks(paused, { type: 'recover-film', projectId: 'film-a' }), paused);
  assert.equal(reduceKernelTasks(paused, { type: 'recover-film', projectId: 'film-b' }), paused);
  const cleared = reduceKernelTasks(paused, { type: 'report', source: 'director', task: null });
  assert.equal(reduceKernelTasks(cleared, { type: 'recover-film', projectId: 'film-b' }).director?.projectId, 'film-b');
});

test('repeated pending-model observations preserve the current task projection', () => {
  const initial = createKernelTasks(2);
  assert.equal(reduceKernelTasks(initial, { type: 'pending-models', count: 2 }), initial);
  assert.match(reduceKernelTasks(initial, { type: 'pending-models', count: 3 }).models?.label ?? '', /^3 /);
  const ready = reduceKernelTasks(initial, { type: 'report', source: 'models', task: { state: 'ready', label: 'Modell geladen', percent: 100 } });
  assert.equal(reduceKernelTasks(ready, { type: 'pending-models', count: 0 }), ready);
});
