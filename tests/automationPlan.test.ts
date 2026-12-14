import assert from 'node:assert/strict';
import { confirmAutomationRun, createAutomationRun } from '../server/automationPlan.ts';
import { test } from 'node:test';
import type { AutomationRun, FilmScene, MemoryEntry, ProjectSnapshot, StudioProject } from '../src/types/zero.ts';
import { advanceProjectReview, appendAutomationRun, cancelStudioRun, createProjectReviewScheduler, prepareProjectReview, projectResearchScope, currentResearchBatchArtifact, presentResearchBatch, currentProjectResearchArtifact, presentProjectResearch, verifiedStudioDelivery, listVerifiedStudioDeliveries, listStudioWorkspaceTasks, controlStudioWorkspaceTask } from '../src/zero/kernel/projectReviewScheduler.ts';
import { compileStudioSteps } from '../src/zero/compiler/projectReviewWorkflow.ts';
import { executeStudioTool, isStudioTool, studioToolAcceptsArtifact, validStudioArtifact, type StudioToolId } from '../src/zero/intelligence/studioToolEngine.ts';
import { isCurrentKnowledgeReport, knowledgeView, ownsKnowledge, projectKnowledge, readKnowledgeInput, reusableBrainHistory, reviseKnowledge } from '../src/zero/memory/knowledgeAccess.ts';
import { encodeProjectResearchBatch, projectResearchBatchQuery, knowledgeTopicConflicts, researchProjectMemory, researchProjectBatch } from '../src/zero/memory/lexicalSearch.ts';
import { forkProjectSnapshot } from '../server/projectSnapshotFork.ts';
import { materializeStudioDelivery } from '../src/zero/studio/localArtifactShelf.ts';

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
  const owned: MemoryEntry = { id: 'm1', projectId: reviewProject.id, title: 'Filmmotiv', content: 'Der Zug wartet im Regen.', tags: [], type: 'knowledge', createdAt: reviewTime, updatedAt: reviewTime };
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
    tags: [], version: 3, type: 'knowledge', createdAt: reviewTime, updatedAt: reviewTime } as MemoryEntry;
  const allowed = { id: 'allowed', title: 'Bahnsteig', content: 'Gleis elf', tags: [], version: 2, type: 'knowledge', createdAt: reviewTime, updatedAt: reviewTime } as MemoryEntry;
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

const batchOwner = 'admin:primary';
const batchReceiver = { ...reviewProject, id: 'research-receiver' };
const batchSource = { ...reviewProject, id: 'research-source' };
const batchForeign = { ...reviewProject, id: 'research-foreign', ownerId: 'other-owner' };
const batchProjects = [batchReceiver, batchSource, batchForeign];
const batchNote = (id: string, patch: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id, ownerId: batchOwner, projectId: batchReceiver.id, title: 'Notiz', content: 'Information',
  type: 'knowledge', tags: [], version: 1, createdAt: reviewTime, updatedAt: reviewTime, ...patch,
});
const batchNotes = [
  batchNote('main', { title: 'Zug im Regen', content: 'Zug wartet im Regen.', version: 3, topic: 'Wetter',
    relatedIds: ['linked', 'private', 'foreign', 'revoked'] }),
  batchNote('linked', { projectId: batchSource.id, title: 'Bahnsteig', content: 'Gleis elf.', version: 2,
    source: { label: 'Ortsakte', url: 'https://example.test/track' }, sharedProjectIds: [batchReceiver.id] }),
  batchNote('conflict', { title: 'Wetterwechsel', content: 'Zug bei Sonne.', topic: 'Wetter' }),
  batchNote('private', { projectId: batchSource.id, title: 'Private Akte', content: 'Zug Privat' }),
  batchNote('foreign', { ownerId: 'other-owner', projectId: batchForeign.id, title: 'Fremder Zug',
    sharedProjectIds: [batchReceiver.id] }),
  batchNote('revoked', { projectId: batchSource.id, title: 'Widerrufen', content: 'Zug Widerrufen',
    sharedProjectIds: [batchReceiver.id], revokedAt: reviewTime }),
];
const batchQuery = encodeProjectResearchBatch(['Zug', 'Regen', 'unbekannt'])!;
const batchScope = (memories = batchNotes, project = batchReceiver, projects = batchProjects) =>
  projectResearchScope(project, projects, memories, batchOwner);
const batchStart = (runs: readonly AutomationRun[] = [], memories = batchNotes, id = 'batch', query = batchQuery, adaptive = true) =>
  prepareProjectReview(runs, batchReceiver, batchOwner, id, reviewTime, 'project-research-batch-v1', undefined,
    query, adaptive, batchScope(memories));
const batchAdvance = (run: AutomationRun, memories = batchNotes, projects = batchProjects) =>
  advanceProjectReview({ automationRuns: [run], projects, memories }, reviewTime);
async function finishBatch(memories = batchNotes) {
  const first = (await batchAdvance(batchStart([], memories)!, memories))!;
  const done = (await batchAdvance(JSON.parse(JSON.stringify(first)), memories))!;
  assert.equal(first.status, 'läuft');
  assert.equal(done.status, 'abgeschlossen');
  return { first, done };
}

test('combined research compiler accepts only canonical bounded distinct questions, no arbitrary tool identifiers', () => {
  assert.equal(projectResearchBatchQuery(' ["  Zug  ", "Regen\\t im Norden"] '), '["Zug","Regen im Norden"]');
  assert.equal(encodeProjectResearchBatch(['Zug']), '["Zug"]');
  for (const bad of [[], ['Zug', 'zug'], ['...'], ['x'.repeat(201)], Array(5).fill('a'), [null], Array(1), { query: 'Zug' }]) {
    assert.equal(encodeProjectResearchBatch(bad), undefined);
  }
  for (const bad of [null, 1, 'Zug', '{"module":"remote.publish"}', ' '.repeat(4821)]) assert.equal(projectResearchBatchQuery(bad), undefined);
  assert.equal(prepareProjectReview([], batchReceiver, batchOwner, 'missing-scope', reviewTime,
    'project-research-batch-v1', undefined, batchQuery), undefined);
  assert.equal(batchStart([], batchNotes, 'bad', '["Zug","zug"]'), undefined);
  assert.equal(prepareProjectReview([], batchReceiver, 'other-owner', 'foreign', reviewTime,
    'project-research-batch-v1', undefined, batchQuery, true, batchScope()), undefined);
});

test('combined report binds selected direct and linked evidence to exact revisions and hides unauthorized content', async () => {
  const { first, done } = await finishBatch();
  const scope = batchScope()!;
  assert.equal(first.steps[1].status, 'wartend');
  const report = currentResearchBatchArtifact(done, scope)!;
  assert.ok(report);
  assert.deepEqual(report.memoryRefs, [{ id: 'main', version: 3 }, { id: 'conflict', version: 1 }, { id: 'linked', version: 2 }]);
  assert.match(report.text, /Frage 1: Zug\nAusgewählte direkte Treffer: 2; verknüpfte Quellen: 1\./);
  assert.match(report.text, /Frage 2: Regen\nAusgewählte direkte Treffer: 1; verknüpfte Quellen: 1\./);
  assert.match(report.text, /Frage 3: unbekannt\nAusgewählte direkte Treffer: 0; verknüpfte Quellen: 0\./);
  assert.match(report.text, /\[B3\] \(verknüpft über \[B1\]\)/);
  assert.match(report.text, /ID "linked" · Revision 2\nQuelle laut Notiz: Ortsakte/);
  assert.match(report.text, /Ausschnitt zu Frage\(n\) 1, 2: Zug wartet im Regen\./);
  assert.match(report.text, /Abweichender Eintrag zum gleichen Thema vorhanden/);
  assert.equal(report.text.match(/ID "main"/g)?.length, 1);
  assert.doesNotMatch(report.text, /Private Akte|Fremder Zug|Widerrufen|ID "private"|ID "foreign"|ID "revoked"/);
  assert.equal(currentResearchBatchArtifact(first, scope), undefined);
  assert.ok(presentResearchBatch(first, scope).steps.every(step => !step.artifact && !step.checkpointDigest));
  const projected = presentResearchBatch(done, scope);
  assert.deepEqual(projected.steps[0].artifact, { format: 'txt', text: '' });
  assert.equal(projected.execution?.knowledgeDigest, undefined);
  assert.doesNotMatch(JSON.stringify(projected), /Gleis elf|Ortsakte|"linked"|checkpointDigest|knowledgeDigest/);
  assert.equal(isCurrentKnowledgeReport(report, scope.visible), false, 'new reports cannot bypass corpus checks through legacy downloads');
  assert.equal(studioToolAcceptsArtifact('memory.research', report), false);
  assert.equal(studioToolAcceptsArtifact('memory.research-batch', { format: 'txt', text: 'Lokale Projektrecherche\n\nSuchbegriff: Zug', memoryRefs: [] }), false);
});

test('identical confirmed batch uses the same durable run with no new tool waves; JSONB key/array storage order is irrelevant', async () => {
  const { done } = await finishBatch();
  const reordered = [...batchNotes].reverse().map(note => ({ ...note, ...(note.source && { source: { url: note.source.url, label: note.source.label } }) }));
  assert.equal(batchScope(reordered)?.digest, batchScope()?.digest);
  const saved = JSON.parse(JSON.stringify(done)) as AutomationRun;
  saved.steps[0].artifact!.memoryRefs = saved.steps[0].artifact!.memoryRefs!.map(ref => ({ version: ref.version, id: ref.id }));
  assert.deepEqual(currentResearchBatchArtifact(saved, batchScope(reordered))?.text, done.steps[0].artifact?.text);
  const reused = batchStart([saved], reordered, 'new-id');
  assert.equal(reused, saved);
  assert.equal(await batchAdvance(reused!, reordered), undefined);
  assert.equal(batchStart([saved], reordered, 'new-id', batchQuery, false)?.id, 'new-id');
  assert.equal(batchStart([saved], reordered, 'new-id', '["Zug","Regen"]')?.id, 'new-id');
  const hiddenChange = batchNotes.map(note => note.id === 'private' ? { ...note, content: 'Unfreigegebenes neues Detail', version: 2 } : note);
  assert.equal(batchScope(hiddenChange)?.digest, batchScope()?.digest);
  assert.equal(batchStart([saved], hiddenChange, 'new-id'), saved);
});

test('new or modified visible notes, link edits, revocations and grant withdrawal invalidate reports and force a new authorized request', async () => {
  const { first, done } = await finishBatch();
  for (const variant of [
    [...batchNotes, batchNote('added', { title: 'Neue Zugnotiz' })],
    batchNotes.map(note => note.id === 'main' ? { ...note, content: 'Zug fährt.', version: 4 } : note),
    batchNotes.map(note => note.id === 'main' ? { ...note, content: 'Zug verändert ohne Versionszähler.' } : note),
    batchNotes.map(note => note.id === 'main' ? { ...note, relatedIds: [] } : note),
    batchNotes.map(note => note.id === 'linked' ? { ...note, revokedAt: reviewTime } : note),
    batchNotes.map(note => note.id === 'linked' ? { ...note, sharedProjectIds: [] } : note),
    batchNotes.map(note => note.id === 'private' ? { ...note, sharedProjectIds: [batchReceiver.id] } : note),
  ]) {
    const scope = batchScope(variant)!;
    assert.notEqual(scope.digest, batchScope()?.digest);
    assert.equal(currentResearchBatchArtifact(done, scope), undefined);
    assert.equal(presentResearchBatch(done, scope).status, 'fehler');
    assert.ok(presentResearchBatch(done, scope).steps.every(step => !step.artifact));
    assert.equal(batchStart([done], variant, 'fresh')?.id, 'fresh');
    const interrupted = (await batchAdvance(first, variant))!;
    assert.equal(interrupted.status, 'fehler');
    assert.ok(interrupted.steps.every(step => step.failureCode === 'stale-input' && !step.artifact));
  }
  const changedReceiver = { ...batchReceiver, version: batchReceiver.version + 1 };
  const changedProjects = [changedReceiver, batchSource, batchForeign];
  assert.equal(currentResearchBatchArtifact(done, batchScope(batchNotes, changedReceiver, changedProjects)), undefined);
  assert.equal((await batchAdvance(first, batchNotes, changedProjects))?.status, 'fehler');
  const lostSource = [batchReceiver, { ...batchSource, ownerId: 'other-owner' }, batchForeign];
  assert.equal(currentResearchBatchArtifact(done, batchScope(batchNotes, batchReceiver, lostSource)), undefined);
});

test('no-hit reports bind the entire authorized corpus; a newly matching note cannot reuse the empty report', async () => {
  const empty: MemoryEntry[] = [];
  const { done } = await finishBatch(empty);
  assert.deepEqual(currentResearchBatchArtifact(done, batchScope(empty))?.memoryRefs, []);
  assert.equal(batchStart([done], empty, 'repeat'), done);
  const changed = [batchNote('new-hit', { title: 'Zug' })];
  assert.equal(currentResearchBatchArtifact(done, batchScope(changed)), undefined);
  assert.equal(batchStart([done], changed, 'fresh')?.id, 'fresh');
});

test('damaged checkpoints, altered query/run identity, stale grants and cancellation fail closed without report bytes', async () => {
  const { first, done } = await finishBatch();
  const badRuns = [
    { ...first, id: 'copied' },
    { ...first, execution: { ...first.execution!, query: '["Regen"]' } },
    { ...first, steps: first.steps.map(step => step.id === 'research' ? { ...step, artifact: undefined } : step) },
    { ...first, steps: first.steps.map(step => step.id === 'research' ? { ...step, artifact: { ...step.artifact!, text: step.artifact!.text + '\nManipuliert' } } : step) },
    { ...first, steps: first.steps.map(step => step.id === 'research' ? { ...step, artifact: { ...step.artifact!, memoryRefs: [] } } : step) },
    { ...first, steps: first.steps.map(step => step.id === 'verify' ? { ...step, module: 'memory.research' } : step) },
  ];
  for (const damaged of badRuns) {
    const result = (await batchAdvance(damaged))!;
    assert.equal(result.status, 'fehler');
    assert.ok(result.steps.every(step => !step.artifact));
  }
  const forged = { ...done, steps: done.steps.map(step => step.id === 'verify' ? { ...step, checkpointDigest: 'a'.repeat(64) } : step) };
  assert.equal(currentResearchBatchArtifact(forged, batchScope()), undefined);
  assert.equal(batchStart([forged], batchNotes, 'fresh')?.id, 'fresh');
  assert.equal(cancelStudioRun(first, 'other-owner', reviewTime), undefined);
  const cancelled = cancelStudioRun(first, batchOwner, reviewTime)!;
  assert.equal(cancelled.status, 'abgebrochen');
  assert.ok(cancelled.steps.every(step => !step.artifact && !step.checkpointDigest));
  assert.equal(await batchAdvance(cancelled), undefined);

  const state = { automationRuns: [first], projects: batchProjects, memories: batchNotes };
  const task = listStudioWorkspaceTasks(state, batchOwner)[0];
  const stopped = controlStudioWorkspaceTask(state, batchOwner, first.id, task.revision, 'cancel', 'unused', reviewTime)!;
  const stoppedRun = stopped.automationRuns[0];
  assert.deepEqual(stoppedRun.steps[0].artifact, first.steps[0].artifact);
  assert.ok(presentResearchBatch(stoppedRun, batchScope()).steps.every(step => !step.artifact && !step.checkpointDigest));
  const stoppedState = { ...state, automationRuns: stopped.automationRuns };
  const stoppedTask = listStudioWorkspaceTasks(stoppedState, batchOwner)[0];
  const resumed = controlStudioWorkspaceTask(stoppedState, batchOwner, first.id, stoppedTask.revision, 'retry', 'retained-batch', reviewTime)!;
  assert.equal(resumed.automationRuns[0].recoveryRetainedSteps, 1);
  assert.deepEqual(currentResearchBatchArtifact((await batchAdvance(resumed.automationRuns[0]))!, batchScope()), done.steps[0].artifact);

  const revokedScope = batchScope(batchNotes.filter(note => !first.steps[0].artifact?.memoryRefs?.some(ref => ref.id === note.id)));
  const revokedCancel = cancelStudioRun(first, batchOwner, reviewTime, revokedScope)!;
  assert.ok(revokedCancel.steps.every(step => !step.artifact && !step.checkpointDigest));
});

test('revision conflict caused by revocation during a research wave cannot publish its stale report', { timeout: 3000 }, async () => {
  const submitted = batchStart()!;
  const conflict = new Error('revision conflict');
  let durable = { automationRuns: [submitted], projects: batchProjects, memories: batchNotes };
  let saves = 0;
  let complete!: () => void;
  let fail!: (error: unknown) => void;
  const finished = new Promise<void>((resolve, reject) => { complete = resolve; fail = reject; });
  createProjectReviewScheduler({
    load: async () => structuredClone(durable),
    save: async state => {
      if (++saves === 1) {
        durable = { ...durable, memories: batchNotes.map(note => note.id === 'linked' ? { ...note, revokedAt: reviewTime } : note) };
        throw conflict;
      }
      durable = structuredClone(state);
      if (durable.automationRuns[0].status === 'fehler') complete();
    },
    isConflict: error => error === conflict,
    onError: fail,
  })();
  await finished;
  assert.equal(saves, 2);
  assert.ok(durable.automationRuns[0].steps.every(step => !step.artifact && step.failureCode === 'stale-input'));
});

test('research corpus and report have hard limits, duplicate IDs and malformed evidence cannot be admitted', async () => {
  assert.equal(batchScope([batchNote('duplicate'), batchNote('duplicate')]), undefined);
  assert.equal(batchScope(Array.from({ length: 513 }, (_, i) => batchNote(`note-${i}`))), undefined);
  assert.equal(batchScope(Array.from({ length: 400 }, (_, i) => batchNote(`note-${i}`, { content: 'a'.repeat(6000) }))), undefined);
  assert.equal(batchScope([batchNote('bad', { version: 0 })]), undefined);
  const entries = Array.from({ length: 20 }, (_, i) => batchNote(`note-${i}`, { title: `Frage${Math.floor(i / 5)} Eintrag ${i}`, content: `Detail ${i}` }));
  const query = encodeProjectResearchBatch(['Frage0', 'Frage1', 'Frage2', 'Frage3'])!;
  const submitted = batchStart([], entries, 'max', query)!;
  const partial = (await batchAdvance(submitted, entries))!;
  const done = (await batchAdvance(partial, entries))!;
  const artifact = currentResearchBatchArtifact(done, batchScope(entries))!;
  assert.equal(artifact.memoryRefs?.length, 20);
  assert.equal(validStudioArtifact(artifact), true);
  assert.equal(validStudioArtifact({ ...artifact, memoryRefs: [...artifact.memoryRefs!, { id: 'extra', version: 1 }] }), false);
  assert.equal(validStudioArtifact({ ...artifact, memoryRefs: [artifact.memoryRefs![0], artifact.memoryRefs![0]] }), false);
  assert.equal(validStudioArtifact({ ...artifact, memoryRefs: Array(1) }), false);
});


test('task-center research delivery lists only metadata and requires current corpus at each file request', async () => {
  const { done, first } = await finishBatch();
  // A scheduler advance replaces a persisted run, not appends another copy.
  // Duplicate durable IDs must fail closed even if one copy looks complete.
  assert.equal(first.id, done.id);
  const duplicateState = { automationRuns: [done, first], projects: batchProjects, memories: batchNotes };
  assert.deepEqual(listVerifiedStudioDeliveries(duplicateState, batchOwner), []);
  const pending = (await batchAdvance(batchStart([], batchNotes, 'independent-pending')!))!;
  const state = { ...duplicateState, automationRuns: [done, pending] };
  const list = listVerifiedStudioDeliveries(state, batchOwner);
  assert.equal(list.length, 1);
  assert.equal(list[0].files[0].format, 'txt');
  assert.doesNotMatch(JSON.stringify(list), /Gleis elf|Ortsakte|Zug wartet|knowledgeDigest|memoryRefs|checkpointDigest|"text"|"query"/);
  const delivery = verifiedStudioDelivery(done, batchReceiver, batchOwner, batchScope())!;
  assert.match(delivery.files[0].text, /Gleis elf/);
  const [file] = await materializeStudioDelivery(list[0], delivery);
  assert.equal(await file.blob.text(), delivery.files[0].text);
  assert.equal(file.blob.type, 'text/plain;charset=utf-8');
  assert.deepEqual(Object.keys(delivery.files[0]).sort(), ['byteLength','format','sha256','text']);
  assert.equal(verifiedStudioDelivery(done, batchReceiver, batchOwner), undefined);
  assert.equal(verifiedStudioDelivery(first, batchReceiver, batchOwner, batchScope()), undefined);
  for (const memories of [[...batchNotes, batchNote('added', { title: 'Neuer Zug' })], batchNotes.map(note => note.id === 'linked' ? { ...note, sharedProjectIds: [] } : note)]) {
    assert.deepEqual(listVerifiedStudioDeliveries({ ...state, memories }, batchOwner), []);
    assert.equal(verifiedStudioDelivery(done, batchReceiver, batchOwner, batchScope(memories)), undefined);
  }
  assert.deepEqual(listVerifiedStudioDeliveries(state, 'other-owner'), []);
});

test('workspace batch recovery respects the exact current authorized corpus and never carries revoked report bytes', async () => {
  const first = (await batchAdvance(batchStart()!))!;
  const stopped = cancelStudioRun(first, batchOwner, reviewTime)!;
  assert.ok(stopped.steps.every(step => !step.artifact));
  const state = { automationRuns: [stopped], projects: batchProjects, memories: batchNotes };
  const view = listStudioWorkspaceTasks(state, batchOwner)[0];
  assert.deepEqual(view.recovery, { retainedSteps: 0, remainingSteps: 2 });
  assert.doesNotMatch(JSON.stringify(view), /Gleis elf|Ortsakte|knowledgeDigest|"query"|"memoryRefs"/);
  const revoked = batchNotes.map(note => note.id === 'linked' ? { ...note, revokedAt: reviewTime } : note);
  assert.equal(listStudioWorkspaceTasks({ ...state, memories: revoked }, batchOwner)[0].current, false);
  assert.equal(controlStudioWorkspaceTask({ ...state, memories: revoked }, batchOwner, stopped.id, view.revision, 'retry', 'denied', reviewTime), undefined);
  const recovery = controlStudioWorkspaceTask(state, batchOwner, stopped.id, view.revision, 'retry', 'batch-retry', reviewTime)!;
  assert.ok(recovery.automationRuns[0].steps.every(step => !step.artifact));
  const report = (await batchAdvance(recovery.automationRuns[0]))!;
  const done = (await batchAdvance(report))!;
  assert.ok(currentResearchBatchArtifact(done, batchScope()));
  assert.equal(currentResearchBatchArtifact(done, batchScope(revoked)), undefined);
  assert.equal(listStudioWorkspaceTasks({ ...state, automationRuns: [done, recovery.automationRuns[1]], memories: revoked }, batchOwner).every(task => !task.recovery), true);
});

// Recovery: retain V9's ambiguity guard without replacing Work's newer research runtime.
test('duplicate knowledge IDs cannot select direct or linked evidence', () => {
  const origin = batchNote('origin', { title: 'Kameraplan', content: 'Kameraplan', relatedIds: ['ambiguous', 'foreign-link'] });
  const same = batchNote('ambiguous', { title: 'Budget', content: 'Fassung A' });
  const other = batchNote('ambiguous', { title: 'Budget', content: 'Fassung B', ownerId: 'foreign-user' });
  const foreign = batchNote('foreign-link', { title: 'Fremder Link', content: 'Privater Inhalt', ownerId: 'foreign-user' });
  const notes = [origin, same, other, foreign];
  for (const result of [researchProjectMemory(notes, 'Kameraplan'), researchProjectBatch(notes, encodeProjectResearchBatch(['Kameraplan'])!)]) {
    assert.deepEqual(result.memoryRefs.map(ref => ref.id), ['origin']);
    assert.doesNotMatch(result.text, /Fassung A|Fassung B|Privater Inhalt/);
  }
  for (const result of [researchProjectMemory(notes, 'Budget'), researchProjectBatch(notes, encodeProjectResearchBatch(['Budget'])!)]) {
    assert.deepEqual(result.memoryRefs, []);
    assert.doesNotMatch(result.text, /Fassung A|Fassung B/);
  }
});

test('legacy single-query delivery revalidates exact evidence and current project without exposing text in projections', async () => {
  const project = batchReceiver;
  const owner = batchOwner;
  const first = prepareProjectReview([], project, owner, 'single-evidence', reviewTime, 'project-research-v1', undefined, 'Zug')!;
  const done = (await advanceProjectReview({ automationRuns: [first], projects: batchProjects, memories: batchNotes }, reviewTime))!;
  assert.equal(done.status, 'abgeschlossen');
  const current = (run = done, memories = batchNotes, target = project, principal = owner) =>
    currentProjectResearchArtifact(run, target, batchProjects, memories, principal);
  assert.equal(current(), done.steps[0].artifact);
  const projection = presentProjectResearch(done, current());
  assert.deepEqual(projection.steps[0].artifact, { format: 'txt', text: '' });
  assert.doesNotMatch(JSON.stringify(projection), /Gleis elf|Ortsakte|memoryRefs|Zug wartet/);
  assert.equal(current(first), undefined);
  assert.equal(current(done, batchNotes, {...project, version: project.version + 1}), undefined);
  assert.equal(current(done, batchNotes, project, 'foreign'), undefined);
  assert.equal(current(done, [...batchNotes, {...batchNotes[0]}]), undefined);
  assert.equal(current(done, batchNotes.map(note => note.id === 'main' ? {...note, content: 'Zug faehrt ohne Revisionswechsel.'} : note)), undefined);
  assert.equal(current(done, batchNotes.map(note => note.id === 'linked' ? {...note, sharedProjectIds: []} : note)), undefined);
  const damaged = structuredClone(done);
  damaged.steps[0].artifact!.text += '\nManipulation';
  assert.equal(current(damaged), undefined);
  assert.equal(presentProjectResearch(damaged, current(damaged)).status, 'fehler');
  assert.ok(presentProjectResearch(damaged).steps.every(step => !step.artifact));
  assert.ok(done.steps[0].artifact?.text.includes('Gleis elf'));
});

test('single-query scheduler refuses ambiguous or oversized input after submission, without publishing an artifact', async () => {
  const run = prepareProjectReview([], batchReceiver, batchOwner, 'single-bound', reviewTime, 'project-research-v1', undefined, 'Zug')!;
  for (const memories of [[...batchNotes, {...batchNotes[0]}], Array.from({length: 513}, (_, i) => batchNote(`note-${i}`))]) {
    const result = await advanceProjectReview({ automationRuns: [run], projects: batchProjects, memories }, reviewTime);
    assert.equal(result?.status, 'fehler');
    assert.equal(result?.steps[0].failureCode, 'stale-input');
    assert.ok(result?.steps.every(step => !step.artifact));
  }
});

test('ambiguous project identities cannot grant knowledge ownership, sharing or research authority', () => {
  const receiver = batchReceiver;
  const source = batchSource;
  const owner = batchOwner;
  const legacy = batchNote('legacy-ambiguous', {ownerId:undefined,projectId:source.id,sharedProjectIds:[receiver.id]});
  const valid = [receiver,source];
  const ambiguousSource = [...valid,{...source,ownerId:'foreign'}];
  const ambiguousReceiver = [...valid,{...receiver,ownerId:'foreign'}];
  assert.equal(ownsKnowledge(legacy,owner,valid),true);
  assert.equal(ownsKnowledge(legacy,owner,ambiguousSource),false);
  assert.deepEqual(projectKnowledge([legacy],ambiguousSource,owner,receiver.id),[]);
  assert.deepEqual(projectKnowledge([legacy],ambiguousReceiver,owner,receiver.id),[]);
  const draft={title:'Plan',content:'Lokale Freigabe',type:'knowledge',tags:[],sharedProjectIds:[receiver.id]};
  assert.ok(readKnowledgeInput(draft,[],valid,owner,source.id));
  assert.equal(readKnowledgeInput(draft,[],ambiguousReceiver,owner,source.id),undefined);
  assert.equal(readKnowledgeInput(draft,[],ambiguousSource,owner,source.id),undefined);
  assert.equal(projectResearchScope(receiver,ambiguousReceiver,[legacy],owner),undefined);
  const linked={...draft,relatedIds:[legacy.id]};
  assert.ok(readKnowledgeInput(linked,[legacy],valid,owner,source.id));
  assert.equal(readKnowledgeInput(linked,[legacy,{...legacy,ownerId:'foreign'}],valid,owner,source.id),undefined);
});
