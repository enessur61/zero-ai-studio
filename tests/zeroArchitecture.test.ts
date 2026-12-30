import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectLocalFilmIntent, prepareWorkspaceGoal, suggestGoalDestination, GOAL_MAX_LENGTH } from '../src/zero/intelligence/goalRouter.ts';
import { createKernelTasks, reduceKernelTasks, taskProgress, taskRows } from '../src/zero/kernel/taskRegistry.ts';

test('Japanese anime requests can reach the director without the noun film or series',()=>{
  for(const [text,where] of [
    ['Produziere einen hochwertigen eigenen Anime','director'],
    ['Erstelle hochwertige selbstgemachte japanische Animes','director'],
    ['Ein japanischer Anime mit zwei Stimmen und Musik','director'],
    ['Animefolge in 16:9','director'], ['Plakat für meinen japanischen Anime','image'],
    ['Zeichne eine Figur im Anime-Stil','image'], ['Anime-Soundtrack','music'],
    ['Kein japanischer Anime','brain'], ['Wie mache ich einen japanischen Anime?','brain'],
  ] as const)assert.equal(suggestGoalDestination(text),where,text);
});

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

test('workspace recognizes additional real studio inputs in German and English', () => {
  for (const [goal, target] of [
    ['Erstelle ein Logo', 'image'],
    ['Erzeuge eine Grafik', 'image'],
    ['Generate a photo of a mountain', 'image'],
    ['Create a video thumbnail', 'image'],
    ['Create a movie poster', 'image'],
    ['Create a poster for my movie', 'image'],
    ['Compose music for my film', 'music'],
    ['Produce a movie with music and voices', 'director'],
    ['Create a voice-over', 'audio'],
    ['Create a film with a voice-over', 'director'],
  ] as const) assert.equal(suggestGoalDestination(goal), target, goal);
});

test('explicit automation goals open the planner without changing media or explanation routing', () => {
  for (const [goal, target] of [
    ['Automatisiere die Audio- und Exportprüfung', 'automation'],
    ['Erstelle mir einen Workflow für Bild und Stimme', 'automation'],
    ['Please plan a workflow for an episode', 'automation'],
    ['Create an automation plan for music', 'automation'],
    ['Wie automatisiere ich einen Film?', 'brain'],
    ['Erstelle einen Film mit Musik', 'director'],
  ] as const) assert.equal(suggestGoalDestination(goal), target, goal);
});

test('negative media instructions and explanation requests do not start film routing', () => {
  for (const [goal, target] of [
    ['Kein Film, sondern ein Bild', 'image'],
    ['Kein Video, nur ein Logo', 'image'],
    ['Erstelle ein Bild ohne Musik', 'image'],
    ['Kein Film und keine Musik', 'brain'],
    ['Not a movie, just a photo', 'image'],
    ['Bitte erkläre mir Filmproduktion', 'brain'],
    ['Wie erstelle ich ein Video?', 'brain'],
    ['How do I create a video?', 'brain'],
    ['Explain how a movie is produced', 'brain'],
    ['Vergleiche Bild und Musik', 'brain'],
  ] as const) assert.equal(suggestGoalDestination(goal), target, goal);
  assert.deepEqual(prepareWorkspaceGoal('Kein Film, nur ein Bild', 'director'), { text: 'Kein Film, nur ein Bild', destination: 'director' });
});

// An expanded language vocabulary must not enable an external provider path
// for requests that explicitly require offline execution.
test('English local-only requests preserve the existing no-public-media fence', () => {
  for (const prompt of [
    'Create an offline-only movie', 'Produce a movie without any external AI',
    'Make a video with no cloud services', 'Create a movie locally only',
    'Create a local storyboard', 'Make a film, only local',
  ]) assert.equal(detectLocalFilmIntent(prompt), 'local-only', prompt);
  assert.equal(detectLocalFilmIntent('Lokales Storyboard: ein Film'), 'storyboard');
  assert.equal(detectLocalFilmIntent('Create a movie with music'), undefined);
});

// Local Workspace tools are independent of project memory and provider inference.
import "./localTextWorkbench.test.ts";


import { mergeStudioProjectCreation, mergeStudioProjectUpdate, nextProjectUpdatedAt, sceneCorrectionConsent, readSceneCorrectionProject } from '../lib/projectRevision.ts';
const originalProjectRevision = {id:'p',ownerId:'owner',version:3,updatedAt:'2026-12-13T12:00:00.001Z',assets:['latest']};
test('studio result acknowledgements never rewind or resurrect a project revision', () => {
  const latest = originalProjectRevision;
  const projects = [latest];
  for (const patch of [{updatedAt:'2026-12-13T12:00:00.000Z'}, {updatedAt:latest.updatedAt}, {ownerId:'other'}, {version:2}, {updatedAt:'invalid'}, {id:'missing'}]) {
    assert.equal(mergeStudioProjectUpdate(projects,{...latest,...patch,assets:['stale']}),projects);
  }
  const newer = {...latest,updatedAt:'2026-12-13T12:00:00.002Z',assets:['latest','new']};
  assert.deepEqual(mergeStudioProjectUpdate(projects,newer),[newer]);
  assert.deepEqual(mergeStudioProjectUpdate([],newer),[]);
  assert.equal(mergeStudioProjectCreation(projects,latest),projects);
  assert.deepEqual(mergeStudioProjectCreation(projects,newer),[newer]);
  assert.deepEqual(mergeStudioProjectCreation([],{...newer,ownerId:''}),[]);
  const duplicate = [latest,latest];
  assert.equal(mergeStudioProjectUpdate(duplicate,newer),duplicate);
  assert.deepEqual(mergeStudioProjectUpdate(projects,{...newer,version:4}),[{...newer,version:4}]);
});
test('project media revisions advance even under equal timestamps or clock rollback', () => {
  const current = originalProjectRevision.updatedAt;
  assert.equal(nextProjectUpdatedAt(current,current),'2026-12-13T12:00:00.002Z');
  assert.equal(nextProjectUpdatedAt(current,'2020-01-01T00:00:00Z'),'2026-12-13T12:00:00.002Z');
  assert.equal(nextProjectUpdatedAt(current,'2026-12-13T12:00:00.100Z'),'2026-12-13T12:00:00.100Z');
  assert.throws(()=>nextProjectUpdatedAt('invalid',current));
});

test('approved corrections use the exact preview revision and saved server result', () => {
  const previous = {...originalProjectRevision,scenes:[{id:'s',dialogueText:'before'}]};
  const key = sceneCorrectionConsent(previous,'s','dialogueText','before','after');
  assert.notEqual(key,sceneCorrectionConsent({...previous,updatedAt:nextProjectUpdatedAt(previous.updatedAt,previous.updatedAt)},'s','dialogueText','before','after'));
  assert.notEqual(key,sceneCorrectionConsent(previous,'s','dialogueText','changed','after'));
  const saved = {...previous,version:4,updatedAt:nextProjectUpdatedAt(previous.updatedAt,previous.updatedAt),assets:['latest','server-media'],scenes:[{id:'s',dialogueText:'after'}]};
  const receipt = {applied:true,field:'dialogueText',replacementText:'after',project:saved};
  assert.equal(readSceneCorrectionProject(receipt,previous,'s','dialogueText',' after '),saved);
  for(const project of [undefined,{...saved,ownerId:'other'},{...saved,updatedAt:previous.updatedAt},{...saved,version:5},{...saved,scenes:previous.scenes}]) assert.equal(readSceneCorrectionProject({...receipt,project},previous,'s','dialogueText','after'),undefined);
});
