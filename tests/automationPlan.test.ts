import assert from 'node:assert/strict';
import { confirmAutomationRun, createAutomationRun } from '../server/automationPlan.ts';
import { test } from 'node:test';
import type { FilmScene, MemoryEntry, StudioProject } from '../src/types/zero.ts';
import { advanceProjectReview, appendAutomationRun, createProjectReviewScheduler, prepareProjectReview } from '../src/zero/kernel/projectReviewScheduler.ts';

const reviewTime = '2026-12-10T10:00:00Z';
const reviewProject = {
  id: 'project-owned', ownerId: 'admin:primary', title: 'Prüfung', version: 3, updatedAt: reviewTime,
  scenes: [{ id: 's1', durationSec: 8 } as FilmScene], assets: [{ type: 'video' }],
} as StudioProject;
const reviewMemory = [
  { projectId: reviewProject.id, title: 'Eigene' }, { projectId: 'other-project', title: 'Fremde' },
] as MemoryEntry[];

const planned = createAutomationRun({
  id: 'auto-test-1',
  goal: '  Erstelle einen lokalen Projektplan  ',
  createdAt: '2026-11-29T12:00:00.000Z',
  includeExternalPublishGate: true,
  steps: [
    { title: ' Projekt anlegen ', module: 'project.create', outputSummary: 'Lokaler Entwurf' },
    { title: '   ', module: 'ignored', outputSummary: 'Ungültiger Titel' },
    { title: 'Mehr als nötig', module: 'memory.search', outputSummary: 'Dritter Schritt' },
    { title: 'Schritt vier', module: 'local.export', outputSummary: 'Vierter Schritt' },
    { title: 'Schritt fünf', module: 'untrusted.module', outputSummary: 'Wird nicht übernommen' },
  ],
});

assert.equal(planned.goal, 'Erstelle einen lokalen Projektplan');
assert.equal(planned.status, 'pausiert_bestätigung');
assert.equal(planned.steps.length, 4, 'planner accepts at most four proposed steps including the gate');
assert.equal(planned.steps[0].status, 'wartend');
assert.equal(planned.steps[0].requiresConfirmation, false);
assert.match(planned.steps[0].outputSummary ?? '', /noch nicht ausgeführt/);
assert.equal(planned.steps[3].status, 'bestätigung_erforderlich');
assert.equal(planned.steps[3].requiresConfirmation, true);

const approved = confirmAutomationRun(planned);
assert.equal(approved.status, 'geplant', 'approval must not claim execution or completion');
assert.equal(approved.finishedAt, undefined);
assert.equal(approved.steps[0].status, 'wartend');
assert.equal(approved.steps[3].status, 'freigegeben');
assert.equal(approved.steps[3].requiresConfirmation, false);
assert.match(approved.steps[3].outputSummary ?? '', /noch nicht ausgeführt/);
assert.equal(planned.steps[3].status, 'bestätigung_erforderlich', 'confirmation returns a copy and preserves original plan');

const localOnly = createAutomationRun({
  id: 'auto-test-2',
  goal: 'Local only',
  createdAt: '2026-11-29T12:00:00.000Z',
  includeExternalPublishGate: false,
  steps: [{ title: 'Local step', module: 'project.create', outputSummary: 'Plan only' }],
});
assert.equal(localOnly.status, 'geplant');
assert.throws(() => confirmAutomationRun(localOnly), /keine ausstehende Freigabe/);

const unknownModule = createAutomationRun({
  id: 'auto-test-4',
  goal: 'Unknown module must be gated',
  createdAt: '2026-11-29T12:00:00.000Z',
  includeExternalPublishGate: false,
  steps: [{ title: 'Unknown', module: 'external.publish', outputSummary: 'Not allowlisted' }],
});
assert.equal(unknownModule.status, 'pausiert_bestätigung', 'unknown and external modules always require an explicit gate');
assert.throws(() => createAutomationRun({
  id: 'auto-test-3',
  goal: 'No valid steps',
  createdAt: '2026-11-29T12:00:00.000Z',
  includeExternalPublishGate: false,
  steps: [{ title: '', module: '', outputSummary: '' }],
}), /keine gültigen Arbeitsschritte/);

console.log('ZERO automation planning and approval-gate tests passed: approval never executes work.');


test('project workflow persists independent steps before completing its dependent review', async () => {
  const submitted = prepareProjectReview([], reviewProject, 'admin:primary', 'review-1', reviewTime)!;
  assert.ok(submitted);
  assert.equal(prepareProjectReview([submitted], reviewProject, 'admin:primary', 'unused', reviewTime), submitted);
  assert.equal(prepareProjectReview([], reviewProject, 'other-owner', 'foreign', reviewTime), undefined);
  const state = { automationRuns: [submitted], projects: [reviewProject], memories: reviewMemory };
  const first = (await advanceProjectReview(state, reviewTime))!;
  assert.equal(first.status, 'läuft');
  assert.deepEqual(first.steps.map(step => step.status), ['erfolgreich', 'erfolgreich', 'wartend', 'wartend']);
  const restarted = JSON.parse(JSON.stringify({ ...state, automationRuns: [first] }));
  const second = (await advanceProjectReview(restarted, reviewTime))!;
  assert.equal(second.steps[2].outputSummary, '1 Wissenseinträge zu diesem Projekt.');
  assert.equal(second.steps[3].status, 'wartend');
  const final = (await advanceProjectReview({ ...state, automationRuns: [second] }, reviewTime))!;
  assert.equal(final.status, 'abgeschlossen');
  assert.equal(final.finishedAt, reviewTime);
  assert.equal(await advanceProjectReview({ ...state, automationRuns: [final] }, reviewTime), undefined);
});

test('project changes, invalid strict scenes, and forged workflow modules stop further work', async () => {
  const submitted = prepareProjectReview([], reviewProject, 'admin:primary', 'review-2', reviewTime)!;
  for (const project of [
    { ...reviewProject, updatedAt: '2026-12-10T12:00:00Z' },
    { ...reviewProject, ownerId: 'other-owner' },
    { ...reviewProject, directorMode: 'ltx-full' as const, scenes: [{ id: 's1', durationSec: 11 } as FilmScene] },
  ]) {
    const run = await advanceProjectReview({ automationRuns: [submitted], projects: [project], memories: [] }, reviewTime);
    assert.equal(run?.status, 'fehler');
    assert.equal(run?.steps[3].status, 'fehler');
  }
  const forged = { ...submitted, steps: submitted.steps.map(step => ({ ...step, module: 'external.publish' })) };
  const run = await advanceProjectReview({ automationRuns: [forged], projects: [reviewProject], memories: [] }, reviewTime);
  assert.equal(run?.status, 'fehler');
  assert.ok(run?.steps.every(step => step.status === 'fehler'));
});

test('scheduler reloads a conflicting revision and coalesces concurrent wake requests', async () => {
  const submitted = prepareProjectReview([], reviewProject, 'admin:primary', 'review-3', reviewTime)!;
  let durable = { automationRuns: [submitted], projects: [reviewProject], memories: reviewMemory };
  let saves = 0;
  let complete!: () => void;
  let failed!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => { complete = resolve; failed = reject; });
  const conflict = new Error('conflicting revision');
  const wake = createProjectReviewScheduler({
    load: async () => structuredClone(durable),
    save: async state => {
      if (++saves === 1) throw conflict;
      durable = structuredClone(state);
      if (state.automationRuns[0].status === 'abgeschlossen') complete();
    },
    isConflict: error => error === conflict,
    onError: failed,
  });
  wake();
  wake();
  await done;
  assert.equal(durable.automationRuns[0].status, 'abgeschlossen');
  assert.equal(saves, 4);
  const otherRuns = Array.from({ length: 20 }, (_, i) => ({ ...durable.automationRuns[0], id: `legacy-${i}`, execution: undefined }));
  const retained = appendAutomationRun([ ...otherRuns, submitted ], otherRuns[0]);
  assert.equal(retained.length, 20);
  assert.ok(retained.includes(submitted));
});
