import assert from 'node:assert/strict';
import { confirmAutomationRun, createAutomationRun } from '../server/automationPlan.ts';
import { test } from 'node:test';
import type { FilmScene, MemoryEntry, ProjectSnapshot, StudioProject } from '../src/types/zero.ts';
import { advanceProjectReview, appendAutomationRun, cancelStudioRun, createProjectReviewScheduler, prepareProjectReview } from '../src/zero/kernel/projectReviewScheduler.ts';
import { compileStudioSteps } from '../src/zero/compiler/projectReviewWorkflow.ts';
import { executeStudioTool, isStudioTool, type StudioToolId } from '../src/zero/intelligence/studioToolEngine.ts';
import { isCurrentKnowledgeReport, knowledgeView, ownsKnowledge, projectKnowledge, readKnowledgeInput, reusableBrainHistory, reviseKnowledge } from '../src/zero/memory/knowledgeAccess.ts';
import { knowledgeTopicConflicts, researchProjectMemory } from '../src/zero/memory/lexicalSearch.ts';
import { forkProjectSnapshot } from '../server/projectSnapshotFork.ts';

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

test('film delivery executes registered tools and saves an SRT that resumes with its exact text', async () => {
  const film = { ...reviewProject, scenes: [{
    ...reviewProject.scenes[0], soundCue: 'Regen', speechTurns: [{ speakerId: 'mara', text: 'Der letzte Zug wartet.' }],
  }] };
  const shared = { ...reviewProject, id: 'notes', title: 'Freigegeben' };
  const unrelated = { ...reviewProject, id: 'foreign', ownerId: 'user:foreign' };
  assert.equal(prepareProjectReview([], film, 'admin:primary', 'invalid', reviewTime, 'film-delivery-v1', unrelated), undefined);
  const submitted = prepareProjectReview([], film, 'admin:primary', 'film', reviewTime, 'film-delivery-v1', shared)!;
  const withoutGrant = prepareProjectReview([submitted], film, 'admin:primary', 'no-share', reviewTime, 'film-delivery-v1')!;
  assert.notEqual(withoutGrant.id, submitted.id);
  assert.ok(withoutGrant.steps.every(step => step.module !== 'memory.shared'));
  const state = {
    automationRuns: [submitted], projects: [film, shared, unrelated],
    memories: [
      ...reviewMemory,
      { projectId: 'notes', type: 'production', title: 'Private Ganztextnotiz', content: 'Geheimes Detail' } as MemoryEntry,
      { projectId: 'foreign', type: 'production', title: 'Fremder Eintrag' } as MemoryEntry,
    ],
  };
  let advanced = submitted;
  for (let i = 0; i < 5 && advanced.status !== 'abgeschlossen'; i++) {
    state.automationRuns = JSON.parse(JSON.stringify([advanced]));
    advanced = (await advanceProjectReview(state, reviewTime))!;
  }
  assert.equal(advanced.status, 'abgeschlossen');
  assert.match(advanced.steps.find(step => step.id === 'sound')?.outputSummary ?? '', /1 erkannte Einsätze/);
  assert.match(advanced.steps.find(step => step.id === 'speech')?.outputSummary ?? '', /1 zugeordnete Rollen/);
  assert.equal(advanced.steps.find(step => step.id === 'shared')?.outputSummary, 'Freigegebener Kontext · Wissenseinträge 1 · Wissensarten 1.');
  assert.equal(advanced.steps.find(step => step.id === 'subtitles')?.artifact?.text,
    '1\n00:00:00,000 --> 00:00:08,000\nDer letzte Zug wartet.');
  assert.doesNotMatch(JSON.stringify(advanced), /Geheimes Detail|Fremder Eintrag|Private Ganztextnotiz/);
  const changedSource = { ...shared, version: shared.version + 1 };
  const stale = await advanceProjectReview({ ...state, automationRuns: [submitted], projects: [film, changedSource] }, reviewTime);
  assert.equal(stale?.status, 'fehler');
  assert.ok(stale?.steps.every(step => step.artifact === undefined));
});

test('studio dispatcher rejects unregistered and unavailable tools, cyclic graphs and foreign projects', async () => {
  const input = { principalId: 'admin:primary', project: reviewProject, memories: [] };
  assert.equal(isStudioTool('__proto__'), false);
  await assert.rejects(executeStudioTool('remote.publish' as StudioToolId, input), /gesperrt/);
  await assert.rejects(executeStudioTool('memory.shared', input), /gesperrt/);
  await assert.rejects(executeStudioTool('video.timeline', { ...input, principalId: 'other' }), /gesperrt/);
  assert.throws(() => compileStudioSteps([{ id: 'cycle', title: 'Zyklus', module: 'video.timeline', dependsOn: ['cycle'] }]), /Werkzeuggraph/);
  const speech = prepareProjectReview([], reviewProject, 'admin:primary', 'speech', reviewTime, 'speech-review-v1')!;
  assert.ok(speech.steps.some(step => step.module === 'audio.speech'));
  assert.ok(speech.steps.every(step => step.module !== 'video.subtitles'));
});

test('cancelled durable run remains cancelled when an older wave loses the save revision', async () => {
  const submitted = prepareProjectReview([], reviewProject, 'admin:primary', 'cancel', reviewTime, 'film-delivery-v1')!;
  let durable = { automationRuns: [submitted], projects: [reviewProject], memories: reviewMemory };
  const cancellation = cancelStudioRun(submitted, 'admin:primary', reviewTime)!;
  assert.equal(cancelStudioRun(submitted, 'other', reviewTime), undefined);
  const conflict = new Error('stale wave');
  let loadCount = 0;
  let observed!: () => void;
  let failed!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => { observed = resolve; failed = reject; });
  createProjectReviewScheduler({
    load: async () => {
      if (++loadCount === 2) observed();
      return structuredClone(durable);
    },
    save: async () => { durable = { ...durable, automationRuns: [cancellation] }; throw conflict; },
    isConflict: error => error === conflict,
    onError: failed,
  })();
  await done;
  assert.equal(durable.automationRuns[0].status, 'abgebrochen');
  assert.ok(durable.automationRuns[0].steps.every(step => step.status === 'abgebrochen'));
  assert.equal(await advanceProjectReview(durable, reviewTime), undefined);
});

test('scene cue workflow renders real PCM, then verifies the saved artifact after a restart', async () => {
  const film = { ...reviewProject, scenes: [{ ...reviewProject.scenes[0], soundCue: 'Regen. Schritte.' }] };
  const submit = prepareProjectReview([], film, 'admin:primary', 'sfx', reviewTime, 'scene-sfx-v1')!;
  const state = { automationRuns: [submit], projects: [film], memories: [] };
  for (let i = 0; i < 3; i++) state.automationRuns = [(await advanceProjectReview(state, reviewTime))!];
  const saved = state.automationRuns[0];
  const artifact = saved.steps.find(step => step.id === 'sfx')?.artifact;
  assert.equal(artifact?.format, 'wav');
  const bytes = Buffer.from(artifact!.text, 'base64');
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.equal(bytes.readUInt32LE(40), 51200);
  assert.ok(bytes.subarray(44).some(value => value !== 0));
  assert.equal(saved.steps.find(step => step.id === 'verify')?.status, 'wartend');
  const restarted = (await advanceProjectReview(JSON.parse(JSON.stringify(state)), reviewTime))!;
  assert.equal(restarted.status, 'abgeschlossen');
  assert.match(restarted.steps.at(-1)?.outputSummary ?? '', /PCM-Zeitgrenze/);
  assert.equal(prepareProjectReview([restarted], film, 'admin:primary', 'repeat', reviewTime, 'scene-sfx-v1'), restarted);
  assert.equal(prepareProjectReview([restarted], film, 'admin:primary', 'opt-out', reviewTime, 'scene-sfx-v1', undefined, undefined, false)?.id, 'opt-out');
  assert.equal(prepareProjectReview([restarted], { ...film, version: film.version + 1 }, 'admin:primary', 'new-version', reviewTime, 'scene-sfx-v1')?.id, 'new-version');
  assert.equal(prepareProjectReview([restarted], { ...film, ownerId: 'new-owner' }, 'new-owner', 'new-owner', reviewTime, 'scene-sfx-v1')?.id, 'new-owner');
  assert.equal(prepareProjectReview([{ ...restarted, id: 'foreign-copy' }], film, 'admin:primary', 'not-reused', reviewTime, 'scene-sfx-v1')?.id, 'not-reused');

  const tampered = JSON.parse(JSON.stringify(state));
  const silent = Buffer.from(bytes);
  silent.fill(0, 44);
  tampered.automationRuns[0].steps.find((step: { id: string }) => step.id === 'sfx').artifact.text = silent.toString('base64');
  const planned = (await advanceProjectReview(tampered, reviewTime))!;
  assert.equal(planned.status, 'läuft');
  assert.deepEqual(planned.steps.slice(0, 2), saved.steps.slice(0, 2));
  assert.equal(planned.steps[2].status, 'wartend');
  assert.equal(planned.steps[2].recoveryAttempts, 1);
  assert.equal(planned.steps[2].artifact, undefined);
  const rendered = (await advanceProjectReview({ ...state, automationRuns: [planned] }, reviewTime))!;
  assert.deepEqual(rendered.steps[2].artifact, artifact);
  const recovered = (await advanceProjectReview({ ...state, automationRuns: [rendered] }, reviewTime))!;
  assert.equal(recovered.status, 'abgeschlossen');
  assert.equal(recovered.steps[3].checkpointDigest, recovered.steps[2].checkpointDigest);

  const damagedAgain = { ...rendered, steps: rendered.steps.map(step => step.id === 'sfx' ? { ...step, artifact: undefined } : step) };
  const failed = await advanceProjectReview({ ...state, automationRuns: [damagedAgain] }, reviewTime);
  assert.equal(failed?.status, 'fehler');
  assert.equal(failed?.steps[3].failureCode, 'invalid-checkpoint');

  const legacy = { ...saved, execution: { ...saved.execution!, recoveryVersion: undefined }, steps: tampered.automationRuns[0].steps };
  const rejected = await advanceProjectReview({ ...state, automationRuns: [legacy] }, reviewTime);
  assert.equal(rejected?.status, 'fehler');
  assert.equal(rejected?.steps[3].failureCode, 'quality');
});

test('project research persists only grounded excerpts of the owned project and binds the exact search', async () => {
  const owned = { id: 'm1', projectId: reviewProject.id, title: 'Filmmotiv', content: 'Der Zug wartet im Regen.', tags: [] } as unknown as MemoryEntry;
  const foreign = { ...owned, id: 'm2', projectId: 'other', title: 'Fremder Zug' };
  const unscoped = { ...owned, id: 'm3', projectId: undefined, title: 'Globale Zugnotiz' };
  const first = prepareProjectReview([], reviewProject, 'admin:primary', 'search', reviewTime, 'project-research-v1', undefined, '  Zug  ')!;
  assert.equal(first.execution?.query, 'Zug');
  assert.equal(prepareProjectReview([first], reviewProject, 'admin:primary', 'again', reviewTime, 'project-research-v1', undefined, 'Zug'), first);
  const other = prepareProjectReview([first], reviewProject, 'admin:primary', 'other', reviewTime, 'project-research-v1', undefined, 'Regen')!;
  assert.notEqual(other.id, first.id);
  assert.equal(prepareProjectReview([], reviewProject, 'admin:primary', 'invalid', reviewTime, 'project-research-v1', undefined, '...'), undefined);
  const done = (await advanceProjectReview({ automationRuns: [first], projects: [reviewProject], memories: [owned, foreign, unscoped] }, reviewTime))!;
  assert.equal(done.status, 'abgeschlossen');
  assert.equal(done.steps[0].artifact?.format, 'txt');
  assert.match(done.steps[0].artifact?.text ?? '', /Filmmotiv \[m1\]\nDer Zug wartet im Regen/);
  assert.doesNotMatch(done.steps[0].artifact?.text ?? '', /Fremder Zug|Globale Zugnotiz/);
});

test('owned knowledge supports bounded version history, safe revision restore and explicit project access', () => {
  const owner = 'admin:primary';
  const source = { ...reviewProject, id: 'source' };
  const receiver = { ...reviewProject, id: 'receiver' };
  const foreign = { ...reviewProject, id: 'foreign', ownerId: 'other-owner' };
  const projects = [source, receiver, foreign];
  const base = { id: 'note', ownerId: owner, title: 'Mantel', content: 'Der Mantel ist blau.',
    type: 'style' as const, tags: ['farbe'], projectId: source.id, version: 1, createdAt: reviewTime, updatedAt: reviewTime };
  const draft = { ...base, topic: 'mantel', source: { label: 'Kostümakte', url: 'https://example.test/wardrobe' }, sharedProjectIds: [receiver.id] };
  assert.equal(ownsKnowledge(base, 'other-owner', projects), false);
  assert.equal(readKnowledgeInput({ ...draft, sharedProjectIds: [foreign.id] }, [], projects, owner, source.id), undefined);
  assert.equal(readKnowledgeInput({ ...draft, source: { label: 'No', url: 'javascript:alert(1)' } }, [], projects, owner, source.id), undefined);
  const fields = readKnowledgeInput(draft, [], projects, owner, source.id)!;
  const newer = reviseKnowledge(base, fields, owner, reviewTime);
  assert.equal(newer.version, 2);
  assert.equal(newer.revisions?.[0].version, 1);
  assert.deepEqual(knowledgeView(newer).revisionHistory?.map(item => item.version), [1]);
  assert.equal(knowledgeView(newer).revisions, undefined);
  assert.deepEqual(projectKnowledge([newer], projects, owner, receiver.id), [newer]);
  assert.deepEqual(projectKnowledge([newer], projects, owner, foreign.id), []);
  const report = { format: 'txt' as const, text: 'owned', memoryRefs: [{ id: base.id, version: 2 }] };
  assert.equal(isCurrentKnowledgeReport(report, new Map([[base.id, 2]])), true);
  assert.equal(isCurrentKnowledgeReport(report, new Map([[base.id, 3]])), false);
  assert.equal(isCurrentKnowledgeReport({ format: 'txt', text: 'legacy' }, new Map()), false);
  const next = reviseKnowledge(newer, { ...fields, content: 'Der Mantel ist rot.', sharedProjectIds: [] }, owner, reviewTime);
  assert.deepEqual(projectKnowledge([next], projects, owner, receiver.id), []);
  assert.deepEqual(projectKnowledge([{ ...newer, revokedAt: reviewTime }], projects, owner, receiver.id), []);
  assert.deepEqual([...knowledgeTopicConflicts([newer, { ...next, id: 'red' }])], ['note', 'red']);
});

test('one-hop research reuses only links that are in the approved context and cites each revision', () => {
  const direct = { id: 'origin', title: 'Zugnotiz', content: 'Zug', relatedIds: ['allowed', 'private'],
    tags: [], version: 3 } as MemoryEntry;
  const allowed = { id: 'allowed', title: 'Bahnsteig', content: 'Gleis elf', tags: [], version: 2 } as MemoryEntry;
  const duplicate = { ...direct, id: 'older', version: 1 };
  const report = researchProjectMemory([direct, duplicate, allowed], 'Zug', 3);
  assert.match(report.text, /Gleis elf\nRevision 2\nVerknüpft über \[origin\]/);
  assert.doesNotMatch(report.text, /\[private\]|\[older\]/);
  assert.deepEqual(report.memoryRefs, [{ id: 'origin', version: 3 }, { id: 'allowed', version: 2 }]);
});

test('Time Machine forks the prior plan without modifying the original or copying execution consent and media', () => {
  const original = {
    ...reviewProject, directorMode: 'ltx-full', directorVoice: 'gemini', snapshots: [],
  } as StudioProject;
  const scene = {
    ...reviewProject.scenes[0], imageUrl: 'data:image/png;base64,AAAA',
    audioDataUrl: 'data:audio/wav;base64,AAAA', videoUrl: 'blob:example',
    speechTurns: [{ speakerId: 'mara', text: 'Los.', audioAssetId: 'prior-take' }],
  };
  const snapshot = {
    id: 'before', version: 2, state: { title: 'Älterer Schnitt', scenes: [scene], assets: [], characterIds: ['mara'], targetDurationSec: 8 },
  } as unknown as ProjectSnapshot;
  assert.equal(forkProjectSnapshot(original, snapshot, 'other-owner', 'new', 'initial', reviewTime), undefined);
  const alternative = forkProjectSnapshot(original, snapshot, 'admin:primary', 'new', 'initial', reviewTime)!;
  assert.equal(alternative.id, 'new');
  assert.equal(alternative.version, 1);
  assert.equal(alternative.directorInput, undefined);
  assert.equal(alternative.directorVoice, undefined);
  assert.equal(alternative.scenes[0].imageUrl, undefined);
  assert.equal(alternative.scenes[0].audioDataUrl, undefined);
  assert.equal(alternative.scenes[0].speechTurns?.[0].audioAssetId, undefined);
  assert.equal(alternative.forkedFrom?.version, 2);
  assert.equal(snapshot.state?.scenes[0].imageUrl, scene.imageUrl);
  assert.equal(original.version, 3);
});


test('chat context excludes old unscoped transcripts and prior answers derived from revocable notes', () => {
  const older = { id: 'legacy', role: 'assistant' as const, content: 'legacy', timestamp: reviewTime };
  const safe = { ...older, id: 'own', ownerId: 'admin:primary', projectId: reviewProject.id };
  const derived = { ...safe, id: 'derived', memoryContextUsed: true as const };
  const foreign = { ...safe, id: 'foreign', ownerId: 'other-owner' };
  const unrelated = { ...safe, id: 'no-project', projectId: undefined };
  assert.deepEqual(reusableBrainHistory([older, safe, derived, foreign, unrelated],
    [reviewProject], 'admin:primary', reviewProject.id), [safe]);
});
