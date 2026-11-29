import assert from 'node:assert/strict';
import { confirmAutomationRun, createAutomationRun } from '../server/automationPlan.ts';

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
