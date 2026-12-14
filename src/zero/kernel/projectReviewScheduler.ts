import { MAX_STUDIO_MODEL_IMAGE_BYTES, MAX_STUDIO_MODEL_SPEECH_BYTES } from '../studio/projectModelCommand.ts';
import { isModelJob, modelJobClaimed, unarchivedModelMediaFormat, modelWorkspaceTask, verifiedModelArtifact, historicalModelSource } from './projectModelJob.ts';
import { projectImageSource, readProjectImagePin } from '../studio/projectImageDelivery.ts';
import { isCreativeDeliveryKind, projectCreativeCommand, projectTextSources } from '../studio/projectTextDelivery.ts';
import { createHash } from 'node:crypto';
import { studioScorePlan, STUDIO_SCORE_BYTES, STUDIO_SCORE_BASE64_LENGTH } from '../../../lib/studioScore.ts';
import type { AutomationArtifact, AutomationRun, AutomationStep, MemoryEntry, StudioDelivery, StudioDeliverySummary, StudioProject, StudioWorkflowKind, StudioWorkspaceTask } from '../../types/zero.ts';
import { compileStudioWorkflow, isStudioWorkflowKind, studioWorkflowLabels } from '../compiler/projectReviewWorkflow.ts';
import { executeStudioTool, studioToolAcceptsArtifact, matchesCurrentStudioMediaArtifact, StudioToolFailure } from '../intelligence/studioToolEngine.ts';

import { projectResearchBatchQuery, projectResearchQuery, researchProjectMemory } from '../memory/lexicalSearch.ts';
import { projectKnowledge } from '../memory/knowledgeAccess.ts';

type ReviewState = {
  automationRuns: AutomationRun[];
  projects: StudioProject[];
  memories: MemoryEntry[];
};

const MAX_PENDING = 8;
const WAVE_SIZE = 2;

function sceneSoundDigest(run: AutomationRun, artifact: AutomationArtifact): string {
  const { ownerId, projectId, projectVersion, projectUpdatedAt } = run.execution!;
  return createHash('sha256')
    .update(JSON.stringify(['scene-sfx-v1/recovery-1', run.id, ownerId, projectId, projectVersion, projectUpdatedAt]))
    .update(artifact.text)
    .digest('hex');
}

function confirmedSceneSound(run: AutomationRun, step: AutomationStep): boolean {
  return studioToolAcceptsArtifact('audio.scene-sfx', step.artifact) &&
    step.checkpointDigest === sceneSoundDigest(run, step.artifact);
}

export function hasVerifiedAdaptiveSceneSound(run: AutomationRun): boolean {
  if (run.status !== 'abgeschlossen' || run.execution?.kind !== 'scene-sfx-v1' || run.execution.recoveryVersion !== 1) return false;
  const source = run.steps.find(step => step.id === 'sfx' && step.module === 'audio.scene-sfx' && step.status === 'erfolgreich');
  const review = run.steps.find(step => step.id === 'verify' && step.module === 'evolution.wav-check' && step.status === 'erfolgreich');
  return Boolean(source && review?.checkpointDigest === source.checkpointDigest && confirmedSceneSound(run, source));
}

/** The project version is not sufficient after restoring an older backup:
 * bind the actual bounded, deterministic composition inputs as well. */
function scorePlanDigest(project: StudioProject): string | undefined {
  try { return createHash('sha256').update(JSON.stringify(['studio-score-v1/plan', studioScorePlan(project)])).digest('hex'); }
  catch { return undefined; }
}
function currentScorePlan(run: AutomationRun, project: StudioProject): boolean {
  const digest = run.execution?.scorePlanDigest;
  return typeof digest === 'string' && /^[a-f0-9]{64}$/u.test(digest) && digest === scorePlanDigest(project);
}
function scoreCheckpointDigest(run: AutomationRun, artifact: AutomationArtifact): string {
  const { ownerId, projectId, projectVersion, projectUpdatedAt, scorePlanDigest } = run.execution!;
  return createHash('sha256').update(JSON.stringify(['studio-score-v1/wav', run.id, ownerId, projectId,
    projectVersion, projectUpdatedAt, scorePlanDigest, artifact.format, artifact.text])).digest('hex');
}
function confirmedScore(run: AutomationRun, step: AutomationStep): boolean {
  return step.id === 'score' && step.module === 'music.score' && step.status === 'erfolgreich' &&
    studioToolAcceptsArtifact('music.score', step.artifact) && step.checkpointDigest === scoreCheckpointDigest(run, step.artifact);
}
function hasVerifiedStudioScore(run: AutomationRun, project: StudioProject): boolean {
  const execution = run.execution;
  if (run.status !== 'abgeschlossen' || execution?.kind !== 'studio-score-v1' || execution.ownerId !== project.ownerId ||
      execution.projectId !== project.id || execution.projectVersion !== project.version || execution.projectUpdatedAt !== project.updatedAt ||
      execution.sharedKnowledge !== undefined || execution.query !== undefined || execution.knowledgeDigest !== undefined ||
      execution.recoveryVersion !== undefined || !currentScorePlan(run, project)) return false;
  const workflow = compileStudioWorkflow('studio-score-v1');
  if (!Array.isArray(run.steps) || run.steps.length !== workflow.length || !workflow.every((contract, index) => {
    const step = run.steps[index];
    return step?.id === contract.id && step.module === contract.module && step.modelId === 'repository' &&
      step.status === 'erfolgreich' && step.requiresConfirmation === false && step.failureCode === undefined &&
      step.recoveryAttempts === undefined && (step.id === 'score' ? confirmedScore(run, step) : step.artifact === undefined) &&
      (step.id === 'score' || step.id === 'verify' || step.checkpointDigest === undefined);
  })) return false;
  const source = run.steps.find(step => step.id === 'score');
  return Boolean(source && source.checkpointDigest === run.steps.find(step => step.id === 'verify')?.checkpointDigest);
}

/** Score bytes are delivered only via the fresh authenticated delivery route,
 * never through the automation list or intermediate checkpoints. */
export function presentStudioScore(run: AutomationRun, project?: StudioProject | null): AutomationRun {
  if (run.execution?.kind !== 'studio-score-v1') return run;
  const { scorePlanDigest: _plan, ...execution } = run.execution;
  const valid = Boolean(project && hasVerifiedStudioScore(run, project));
  const invalid = run.status === 'abgeschlossen' && !valid;
  return { ...run, execution, ...(invalid && { status: 'fehler' as const }),
    steps: run.steps.map(({ artifact: _artifact, checkpointDigest: _digest, ...step }) => ({ ...step,
      ...(invalid && step.id === 'verify' && { status: 'fehler' as const, failureCode: 'invalid-checkpoint' as const,
        outputSummary: 'Musikmotiv nicht mehr bestätigt. Neuer Auftrag erforderlich.' }),
      ...(valid && step.id === 'verify' && { outputSummary: 'WAV bestätigt. Im Task Center abrufen und lokal freigeben.' }),
    })) };
}

/** Bound exact project source projection and explicitly confirmed command.
 * Separate from the research corpus: no implicit sharing or memory access. */
function creativePlanDigest(project: StudioProject, kind: StudioWorkflowKind, query: unknown): string | undefined {
  if (!projectCreativeCommand(kind, query)) return undefined;
  try {
    if (kind === 'studio-image-reuse-v1') {
      const source = projectImageSource(project, query);
      return createHash('sha256').update(JSON.stringify([kind + '/plan', query, source.assetId, source.mime, source.byteLength]))
        .update(source.encoded).digest('hex');
    }
    return createHash('sha256').update(JSON.stringify([kind + '/plan', query,
      projectTextSources(project).map(source => [source.name, source.text])])).digest('hex');
  }
  catch { return undefined; }
}
function currentCreativePlan(run: AutomationRun, project: StudioProject): boolean {
  const execution = run.execution;
  return Boolean(execution && typeof execution.creativePlanDigest === 'string' &&
    execution.creativePlanDigest === creativePlanDigest(project, execution.kind, execution.query) && projectCreativeCommand(execution.kind, execution.query) === execution.query);
}
function creativeCheckpointDigest(run: AutomationRun, artifact: AutomationArtifact): string {
  const { ownerId, projectId, projectVersion, projectUpdatedAt, creativePlanDigest, query, kind } = run.execution!;
  return createHash('sha256').update(JSON.stringify([kind + '/result', run.id, ownerId, projectId,
    projectVersion, projectUpdatedAt, creativePlanDigest, query, artifact.format, artifact.text])).digest('hex');
}
function confirmedCreative(run: AutomationRun, step: AutomationStep): boolean {
  const module = run.execution?.kind === 'studio-image-reuse-v1' ? 'image.archive-pin' : 'text.workbench';
  return step.id === 'creative' && step.module === module && step.status === 'erfolgreich' &&
    studioToolAcceptsArtifact(module, step.artifact) && step.checkpointDigest === creativeCheckpointDigest(run, step.artifact);
}
function hasVerifiedStudioCreative(run: AutomationRun, project: StudioProject): boolean {
  const execution = run.execution;
  if (run.status !== 'abgeschlossen' || !execution || !isCreativeDeliveryKind(execution.kind) || execution.ownerId !== project.ownerId ||
      execution.projectId !== project.id || execution.projectVersion !== project.version || execution.projectUpdatedAt !== project.updatedAt ||
      execution.sharedKnowledge !== undefined || execution.knowledgeDigest !== undefined || execution.scorePlanDigest !== undefined ||
      execution.recoveryVersion !== undefined || !currentCreativePlan(run, project)) return false;
  const workflow = compileStudioWorkflow(execution.kind);
  if (!Array.isArray(run.steps) || run.steps.length !== workflow.length || !workflow.every((contract, index) => {
    const step = run.steps[index];
    return step?.id === contract.id && step.module === contract.module && step.modelId === 'repository' &&
      step.status === 'erfolgreich' && step.requiresConfirmation === false && step.failureCode === undefined &&
      step.recoveryAttempts === undefined && (step.id === 'creative' ? confirmedCreative(run, step) : step.artifact === undefined);
  })) return false;
  if (!run.steps[0].checkpointDigest || run.steps[1].checkpointDigest !== run.steps[0].checkpointDigest) return false;
  if (execution.kind === 'studio-image-reuse-v1') {
    try {
      const pin = readProjectImagePin(run.steps[0].artifact!.text), source = projectImageSource(project, execution.query);
      return pin.assetId === source.assetId && pin.mime === source.mime && pin.byteLength === source.byteLength &&
        pin.sha256 === createHash('sha256').update(Buffer.from(source.encoded, 'base64')).digest('hex');
    } catch { return false; }
  }
  return true;
}

/** Never disclose commands, intermediate working copies or stale results in
 * list/submit/cancel responses. Only the authenticated delivery route returns them. */
export function presentStudioCreative(run: AutomationRun, project?: StudioProject | null): AutomationRun {
  if (!run.execution || !isCreativeDeliveryKind(run.execution.kind)) return run;
  const { creativePlanDigest: _plan, query: _command, ...execution } = run.execution;
  const valid = Boolean(project && hasVerifiedStudioCreative(run, project));
  const invalid = run.status === 'abgeschlossen' && !valid;
  return { ...run, execution, ...(invalid && { status: 'fehler' as const }),
    steps: run.steps.map(({ artifact: _artifact, checkpointDigest: _digest, ...step }) => ({ ...step,
      ...(invalid && step.id === 'verify' && { status: 'fehler' as const, failureCode: 'invalid-checkpoint' as const,
        outputSummary: 'Kreativquellen oder Arbeitskopien nicht mehr bestätigt.' }),
      ...(valid && step.id === 'verify' && { outputSummary: 'Resultat bestätigt. Im Task Center abrufen.' }),
    })) };
}

const assetModules = { subtitles: 'video.subtitles', sfx: 'audio.scene-sfx' } as const;
function productionAssetDigest(run: AutomationRun, stepId: string, artifact: AutomationArtifact): string {
  const { ownerId, projectId, projectVersion, projectUpdatedAt } = run.execution!;
  return createHash('sha256').update(JSON.stringify([
    'studio-assets-v1', run.id, ownerId, projectId, projectVersion, projectUpdatedAt,
    stepId, artifact.format, artifact.text,
  ])).digest('hex');
}

function confirmedProductionAsset(run: AutomationRun, step: AutomationStep): boolean {
  if (!Object.hasOwn(assetModules, step.id)) return false;
  const module = assetModules[step.id as keyof typeof assetModules];
  return step.module === module && studioToolAcceptsArtifact(module, step.artifact) &&
    step.checkpointDigest === productionAssetDigest(run, step.id, step.artifact);
}

/** Preserve existing v1 formats. A valid saved artifact that differs from
 * the actual current deterministic source is stale, even when a restore
 * reuses the project's version and timestamp. Corruption remains distinct
 * from source drift, so the existing bounded checkpoint repair still applies. */
function currentProductionMedia(run: AutomationRun, project: StudioProject): boolean {
  const kind = run.execution?.kind;
  if (kind !== 'studio-assets-v1' && kind !== 'scene-sfx-v1') return true;
  return Array.isArray(run.steps) && run.steps.every(step => {
    if (step.status !== 'erfolgreich' || !Object.hasOwn(assetModules, step.id)) return true;
    const confirmed = kind === 'studio-assets-v1' ? confirmedProductionAsset(run, step) :
      step.id === 'sfx' && confirmedSceneSound(run, step);
    return !confirmed || matchesCurrentStudioMediaArtifact(project, step.module, step.artifact);
  });
}

function productionPackageDigest(run: AutomationRun): string | undefined {
  const assets = Object.keys(assetModules).map(id => run.steps.find(step => step.id === id));
  if (assets.some(step => !step || step.status !== 'erfolgreich' || !confirmedProductionAsset(run, step))) return undefined;
  return createHash('sha256').update(JSON.stringify(['studio-assets-v1/verified', ...assets.map(step => step!.checkpointDigest)])).digest('hex');
}

export function hasVerifiedStudioAssets(run: AutomationRun): boolean {
  if (run.status !== 'abgeschlossen' || run.execution?.kind !== 'studio-assets-v1' ||
      run.execution.sharedKnowledge !== undefined || run.execution.query !== undefined ||
      run.execution.recoveryVersion !== undefined || run.execution.knowledgeDigest !== undefined) return false;
  const workflow = compileStudioWorkflow('studio-assets-v1');
  if (run.steps.length !== workflow.length || !workflow.every((contract, index) => {
    const step = run.steps[index];
    return step?.id === contract.id && step.module === contract.module && step.modelId === 'repository' &&
      step.status === 'erfolgreich' && !step.requiresConfirmation && step.recoveryAttempts === undefined && step.failureCode === undefined &&
      (Object.hasOwn(assetModules, step.id) ? confirmedProductionAsset(run, step) : step.artifact === undefined);
  })) return false;
  const digest = productionPackageDigest(run);
  return Boolean(digest && run.steps.find(step => step.id === 'verify')?.checkpointDigest === digest);
}

/** The API must never expose incomplete, invalid or superseded production packages. */
export function presentStudioAssets(run: AutomationRun, project: StudioProject | null | undefined): AutomationRun {
  if (run.execution?.kind !== 'studio-assets-v1') return run;
  const current = project && project.ownerId === run.execution.ownerId && project.id === run.execution.projectId &&
    project.version === run.execution.projectVersion && project.updatedAt === run.execution.projectUpdatedAt && currentProductionMedia(run, project);
  if (current && hasVerifiedStudioAssets(run)) return run;
  const invalid = run.status === 'abgeschlossen';
  return {
    ...run, ...(invalid && { status: 'fehler' as const }),
    steps: run.steps.map(step => ({ ...step, artifact: undefined,
      ...(invalid && step.id === 'verify' && { status: 'fehler' as const,
        failureCode: current ? 'invalid-checkpoint' as const : 'stale-input' as const,
        outputSummary: 'Produktionspaket nicht mehr freigegeben. Neuer Auftrag erforderlich.' }),
    })),
  };
}

const MAX_RESEARCH_CORPUS_ENTRIES = 512;
const MAX_RESEARCH_CORPUS_BYTES = 2 * 1024 * 1024;

export type ProjectResearchScope = {
  ownerId: string; projectId: string; projectVersion: number; projectUpdatedAt: string;
  digest: string; visible: ReadonlyMap<string, number>;
};

/** Server-only, conservative cache identity. Include every currently accessible
 * source, not just hits: new matches, links, conflicts, edits and revocations
 * must invalidate earlier reports (including empty results). Hash canonical
 * arrays, not JSONB object key order. Embeddings/history never enter the digest. */
export function projectResearchScope(project: StudioProject, projects: readonly StudioProject[],
  memories: readonly MemoryEntry[], ownerId: string): ProjectResearchScope | undefined {
  const matches = projects.filter(item => item.id === project.id);
  if (project.ownerId !== ownerId || matches.length !== 1 || matches[0].ownerId !== ownerId ||
      matches[0].version !== project.version || matches[0].updatedAt !== project.updatedAt) return undefined;
  const visible = new Map<string, number>();
  const hash = createHash('sha256').update(JSON.stringify(['project-research-batch-v1/corpus',
    ownerId, project.id, project.version, project.updatedAt]));
  const bounded = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;
  const optional = (value: unknown, limit: number) => value === undefined || bounded(value, limit);
  const stringList = (value: unknown, limit: number, size: number) => Array.isArray(value) &&
    value.length <= limit && value.every(item => bounded(item, size));
  try {
    const entries = projectKnowledge(memories, projects, ownerId, project.id);
    if (entries.length > MAX_RESEARCH_CORPUS_ENTRIES) return undefined;
    entries.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    let bytes = 0;
    for (const entry of entries) {
      const version = entry.version ?? 1;
      if (!entry.id || !bounded(entry.id, 128) || visible.has(entry.id) || !Number.isSafeInteger(version) || version < 1 ||
          !bounded(entry.title, 160) || !bounded(entry.content, 6000) || !bounded(entry.type, 64) ||
          !stringList(entry.tags, 12, 40) || !optional(entry.topic, 120) || !optional(entry.updatedAt, 64) ||
          !optional(entry.ownerId, 128) || !optional(entry.projectId, 128) ||
          (entry.relatedIds !== undefined && !stringList(entry.relatedIds, 8, 128)) ||
          (entry.sharedProjectIds !== undefined && !stringList(entry.sharedProjectIds, 8, 128)) ||
          (entry.source !== undefined && (!entry.source || !bounded(entry.source.label, 160) || !optional(entry.source.url, 1000)))) return undefined;
      const row = JSON.stringify([entry.id, version, entry.ownerId, entry.projectId, entry.type, entry.title, entry.content,
        entry.tags, entry.topic, entry.updatedAt, entry.relatedIds ?? [], entry.sharedProjectIds ?? [], entry.source?.label, entry.source?.url]);
      bytes += Buffer.byteLength(row, 'utf8') + 1;
      if (bytes > MAX_RESEARCH_CORPUS_BYTES) return undefined;
      hash.update(row).update('\n');
      visible.set(entry.id, version);
    }
  } catch { return undefined; }
  return { ownerId, projectId: project.id, projectVersion: project.version, projectUpdatedAt: project.updatedAt,
    digest: hash.digest('hex'), visible };
}

function researchScopeMatches(execution: NonNullable<AutomationRun['execution']>, scope: ProjectResearchScope | undefined) {
  return Boolean(scope && scope.ownerId === execution.ownerId && scope.projectId === execution.projectId &&
    scope.projectVersion === execution.projectVersion && scope.projectUpdatedAt === execution.projectUpdatedAt &&
    scope.digest === execution.knowledgeDigest && /^[a-f0-9]{64}$/u.test(scope.digest));
}

function researchBatchDigest(run: AutomationRun, artifact: AutomationArtifact): string {
  const { ownerId, projectId, projectVersion, projectUpdatedAt, query, knowledgeDigest } = run.execution!;
  return createHash('sha256').update(JSON.stringify(['project-research-batch-v1/report', run.id, ownerId,
    projectId, projectVersion, projectUpdatedAt, query, knowledgeDigest, artifact.text,
    artifact.memoryRefs!.map(ref => [ref.id, ref.version])])).digest('hex');
}

function confirmedResearchBatch(run: AutomationRun, step: AutomationStep, scope: ProjectResearchScope | undefined) {
  return Boolean(scope && step.id === 'research' && step.module === 'memory.research-batch' &&
    step.status === 'erfolgreich' && studioToolAcceptsArtifact('memory.research-batch', step.artifact) &&
    step.artifact.memoryRefs?.every(ref => scope.visible.get(ref.id) === ref.version) &&
    step.checkpointDigest === researchBatchDigest(run, step.artifact));
}

/** Older single-query reports lack the batch corpus digest. Revalidate their
 * exact evidence against the current owned, bounded corpus instead of trusting
 * ID/version pairs alone (restored records can reuse those pairs). No writes or
 * provider calls; the original persisted result remains unchanged. */
export function currentProjectResearchArtifact(run: AutomationRun, project: StudioProject | null | undefined,
  projects: readonly StudioProject[], memories: readonly MemoryEntry[], ownerId: string): AutomationArtifact | undefined {
  const execution = run.execution;
  if (!project || !execution || run.status !== 'abgeschlossen' || execution.kind !== 'project-research-v1' ||
      execution.ownerId !== ownerId || project.ownerId !== ownerId || execution.projectId !== project.id ||
      execution.projectVersion !== project.version || execution.projectUpdatedAt !== project.updatedAt ||
      !execution.query || projectResearchQuery(execution.query) !== execution.query ||
      execution.sharedKnowledge !== undefined || execution.recoveryVersion !== undefined || execution.knowledgeDigest !== undefined ||
      !Array.isArray(run.steps) || run.steps.length !== 1) return undefined;
  const step = run.steps[0];
  if (step.id !== 'research' || step.module !== 'memory.research' || step.modelId !== 'repository' ||
      step.status !== 'erfolgreich' || step.requiresConfirmation !== false || step.failureCode !== undefined ||
      step.recoveryAttempts !== undefined || step.checkpointDigest !== undefined ||
      !studioToolAcceptsArtifact('memory.research', step.artifact) || !Array.isArray(step.artifact.memoryRefs)) return undefined;
  try {
    const scope = projectResearchScope(project, projects, memories, ownerId);
    if (!scope) return undefined;
    const current = researchProjectMemory(projectKnowledge(memories, projects, ownerId, project.id), execution.query);
    const refs = step.artifact.memoryRefs;
    if (step.artifact.text !== current.text || refs.length !== current.memoryRefs.length ||
        !refs.every((ref, index) => ref.id === current.memoryRefs[index].id && ref.version === current.memoryRefs[index].version)) return undefined;
    return step.artifact;
  } catch { return undefined; }
}

/** A list/submission/cancellation response may advertise a verified report,
 * never expose its evidence or an incomplete historical checkpoint. */
export function presentProjectResearch(run: AutomationRun, artifact?: AutomationArtifact): AutomationRun {
  if (run.execution?.kind !== 'project-research-v1') return run;
  const ready = run.status === 'abgeschlossen' && artifact !== undefined;
  const stale = run.status === 'abgeschlossen' && !ready;
  return { ...run, ...(stale && { status: 'fehler' as const }),
    steps: run.steps.map(({ artifact: _artifact, checkpointDigest: _digest, ...step }) => ({ ...step,
      ...(ready && step.id === 'research' && { artifact: { format: 'txt' as const, text: '' } }),
      ...(stale && step.id === 'research' && { status: 'fehler' as const, failureCode: 'stale-input' as const,
        outputSummary: 'Recherchequellen geändert, widerrufen oder ungültig. Neuer Auftrag erforderlich.' }),
    })),
  };
}

/** Only the authenticated report endpoint may return a confirmed batch. */
export function currentResearchBatchArtifact(run: AutomationRun, scope: ProjectResearchScope | undefined): AutomationArtifact | undefined {
  const execution = run.execution;
  if (run.status !== 'abgeschlossen' || execution?.kind !== 'project-research-batch-v1' ||
      !execution.query || projectResearchBatchQuery(execution.query) !== execution.query ||
      execution.sharedKnowledge !== undefined || execution.recoveryVersion !== undefined || !researchScopeMatches(execution, scope)) return undefined;
  const workflow = compileStudioWorkflow('project-research-batch-v1');
  if (run.steps.length !== workflow.length || !workflow.every((contract, index) => {
    const step = run.steps[index];
    return step?.id === contract.id && step.module === contract.module && step.modelId === 'repository' &&
      step.status === 'erfolgreich' && !step.requiresConfirmation && step.recoveryAttempts === undefined &&
      step.failureCode === undefined;
  })) return undefined;
  const [research, verify] = run.steps;
  if (!confirmedResearchBatch(run, research, scope) || verify.artifact !== undefined || verify.checkpointDigest !== research.checkpointDigest) return undefined;
  return research.artifact;
}

/** Project list, submission and cancellation responses only advertise a fresh
 * report; never expose text, source IDs or internal corpus/checkpoint hashes. */
export function presentResearchBatch(run: AutomationRun, scope?: ProjectResearchScope): AutomationRun {
  if (run.execution?.kind !== 'project-research-batch-v1') return run;
  const ready = Boolean(currentResearchBatchArtifact(run, scope));
  const invalid = run.status === 'abgeschlossen' && !ready;
  const { knowledgeDigest: _digest, ...execution } = run.execution;
  return {
    ...run, execution, ...(invalid && { status: 'fehler' as const }),
    steps: run.steps.map(({ artifact: _artifact, checkpointDigest: _checkpoint, ...step }) => ({ ...step,
      ...(ready && step.id === 'research' && { artifact: { format: 'txt' as const, text: '' } }),
      ...(invalid && step.id === 'verify' && { status: 'fehler' as const,
        failureCode: researchScopeMatches(run.execution!, scope) ? 'invalid-checkpoint' as const : 'stale-input' as const,
        outputSummary: 'Recherchequellen geändert, widerrufen oder ungültig. Neuer Auftrag erforderlich.' }),
    })),
  };
}

export function isPendingProjectReview(run: AutomationRun): boolean {
  return !isModelJob(run) && isStudioWorkflowKind(run.execution?.kind) && (run.status === 'geplant' || run.status === 'läuft');
}

/** Resolve only current, owned, completed, verified results. This does not
 * execute a workflow or grant rights to modify a project. */
export function verifiedStudioDelivery(run: AutomationRun, project: StudioProject | undefined | null,
  ownerId: string, scope?: ProjectResearchScope, historical = false): StudioDelivery | undefined {
  if (historical) project = historicalModelSource(run, project);
  const execution = run.execution;
  if (!execution || run.status !== 'abgeschlossen' || !project || !ownerId ||
      project.ownerId !== ownerId || execution.ownerId !== ownerId || project.id !== execution.projectId ||
      project.version !== execution.projectVersion || project.updatedAt !== execution.projectUpdatedAt ||
      typeof run.id !== 'string' || !run.id.trim() || run.id.length > 128 ||
      typeof project.id !== 'string' || !project.id.trim() || project.id.length > 128 ||
      !Number.isSafeInteger(project.version) || project.version < 1 || typeof project.updatedAt !== 'string' ||
      project.updatedAt.length > 64 || !Number.isFinite(Date.parse(project.updatedAt)) || typeof project.title !== 'string') return undefined;
  let artifacts: (AutomationArtifact | undefined)[];
  const kind = execution.kind;
  if (kind !== 'studio-model-v1' && (execution.modelPlanDigest !== undefined || execution.modelClaimToken !== undefined)) return undefined;
  if (kind !== 'studio-score-v1' && execution.scorePlanDigest !== undefined) return undefined;
  if (!isCreativeDeliveryKind(kind) && execution.creativePlanDigest !== undefined) return undefined;
  if (kind === 'studio-model-v1') {
    artifacts = [verifiedModelArtifact(run, project)];
  } else if (isCreativeDeliveryKind(kind) && hasVerifiedStudioCreative(run, project)) {
    artifacts = [run.steps[0].artifact];
  } else if (kind === 'studio-score-v1' && hasVerifiedStudioScore(run, project)) {
    artifacts = [run.steps.find(step => step.id === 'score')?.artifact];
  } else if (kind === 'studio-assets-v1' && hasVerifiedStudioAssets(run) && currentProductionMedia(run, project)) {
    artifacts = ['subtitles', 'sfx'].map(id => run.steps.find(step => step.id === id)?.artifact);
  } else if (kind === 'scene-sfx-v1' && hasVerifiedAdaptiveSceneSound(run) && currentProductionMedia(run, project) &&
      execution.sharedKnowledge === undefined && execution.query === undefined && execution.knowledgeDigest === undefined) {
    const workflow = compileStudioWorkflow(kind);
    if (run.steps.length !== workflow.length || !workflow.every((contract, index) => {
      const step = run.steps[index];
      return step?.id === contract.id && step.module === contract.module && step.modelId === 'repository' &&
        step.status === 'erfolgreich' && !step.requiresConfirmation && step.failureCode === undefined &&
        (step.id === 'sfx' ? step.recoveryAttempts === undefined || step.recoveryAttempts === 1 :
          step.artifact === undefined && step.recoveryAttempts === undefined);
    })) return undefined;
    artifacts = [run.steps.find(step => step.id === 'sfx')?.artifact];
  } else if (kind === 'project-research-batch-v1') {
    artifacts = [currentResearchBatchArtifact(run, scope)];
  } else return undefined;
  if (artifacts.some(artifact => !artifact)) return undefined;
  const files: StudioDelivery['files'] = [];
  for (const artifact of artifacts) {
    if (!artifact) return undefined;
    const binary = artifact.format === 'wav' || artifact.format === 'jpg';
    const bytes = Buffer.from(artifact.text, binary ? 'base64' : 'utf8');
    if (!bytes.length || bytes.length > (artifact.format === 'jpg' ? MAX_STUDIO_MODEL_IMAGE_BYTES : artifact.format === 'wav' ? (kind === 'studio-score-v1' ? STUDIO_SCORE_BYTES : kind === 'studio-model-v1' ? MAX_STUDIO_MODEL_SPEECH_BYTES : 54 * 1024) : 48 * 1024) ||
        (kind === 'studio-score-v1' && bytes.length !== STUDIO_SCORE_BYTES) ||
        (binary && bytes.toString('base64') !== artifact.text)) return undefined;
    files.push({ format: artifact.format, text: artifact.text, byteLength: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  return { runId: run.id, projectId: project.id, projectVersion: project.version,
    projectUpdatedAt: project.updatedAt, projectTitle: project.title.slice(0, 120), kind, files, ...(historical && {historical:true as const}) };
}

/** Adaptive WAVs are not transferable before the final verifier, including
 * a manual recovery which retained a prior source checkpoint. */
export function presentAdaptiveSceneSound(run: AutomationRun, project: StudioProject | null | undefined): AutomationRun {
  if (run.execution?.kind !== 'scene-sfx-v1') return run;
  if (project && verifiedStudioDelivery(run, project, run.execution.ownerId)) return run;
  const completed = run.status === 'abgeschlossen';
  return { ...run, ...(completed && { status: 'fehler' as const }), steps: run.steps.map(step => ({
    ...step, artifact: undefined,
    ...(completed && step.id === 'verify' && { status: 'fehler' as const, failureCode: 'invalid-checkpoint' as const,
      outputSummary: 'Gespeicherte WAV nicht mehr vollständig bestätigt. Neuer Auftrag erforderlich.' }),
  })) };
}

/** No content, memory references, owner IDs, internal checkpoint hashes or
 * query text in the overview. At most the existing 20 retained run slots. */
export function listVerifiedStudioDeliveries(state: ReviewState, ownerId: string, includeHistorical = false): StudioDeliverySummary[] {
  const scopes = new Map<string, ProjectResearchScope | undefined>();
  const summaries: StudioDeliverySummary[] = [];
  for (const run of state.automationRuns.filter(item => item.execution?.ownerId === ownerId && item.status === 'abgeschlossen').slice(0, 20)) {
    const execution = run.execution!;
    const matches = state.projects.filter(item => item.id === execution.projectId);
    const project = matches.length === 1 && matches[0].ownerId === ownerId ? matches[0] : undefined;
    if (!project || state.automationRuns.filter(item=>item.id===run.id).length !== 1) continue;
    const historical = project.version !== execution.projectVersion || project.updatedAt !== execution.projectUpdatedAt;
    if (historical && (!includeHistorical || execution.kind !== 'studio-model-v1')) continue;
    if (execution.kind === 'project-research-batch-v1' && !scopes.has(project.id)) {
      scopes.set(project.id, projectResearchScope(project, state.projects, state.memories, ownerId));
    }
    const delivery = verifiedStudioDelivery(run, project, ownerId, scopes.get(project.id), historical);
    if (delivery) summaries.push({ ...delivery, files: delivery.files.map(({ format, byteLength, sha256 }) => ({ format, byteLength, sha256 })) });
  }
  return summaries;
}

/** Only the three bounded, locally executable delivery contracts participate.
 * Legacy plans, provider calls, permission gates and arbitrary tool IDs are not
 * recovery contracts. New attempts never overwrite the terminal original. */
function workspaceContract(run: AutomationRun) {
  const execution = run.execution;
  const id = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(value);
  if (!execution || execution.modelPlanDigest !== undefined || execution.modelClaimToken !== undefined || execution.sharedKnowledge !== undefined ||
      !id(run.id) || !id(execution.projectId) || !id(execution.ownerId) ||
      !Number.isSafeInteger(execution.projectVersion) || execution.projectVersion < 1 ||
      typeof execution.projectUpdatedAt !== 'string' || execution.projectUpdatedAt.length > 64 || !Number.isFinite(Date.parse(execution.projectUpdatedAt)) ||
      !['studio-assets-v1', 'scene-sfx-v1', 'project-research-batch-v1', 'studio-score-v1', 'studio-text-v1', 'studio-image-reuse-v1'].includes(execution.kind) ||
      (execution.kind === 'studio-score-v1' ? typeof execution.scorePlanDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(execution.scorePlanDigest) : execution.scorePlanDigest !== undefined) ||
      (isCreativeDeliveryKind(execution.kind) ? !execution.query || projectCreativeCommand(execution.kind, execution.query) !== execution.query ||
        typeof execution.creativePlanDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(execution.creativePlanDigest) : execution.creativePlanDigest !== undefined) ||
      (execution.kind === 'scene-sfx-v1' ? execution.recoveryVersion !== 1 : execution.recoveryVersion !== undefined) ||
      (execution.kind === 'project-research-batch-v1'
        ? !execution.query || projectResearchBatchQuery(execution.query) !== execution.query ||
          typeof execution.knowledgeDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(execution.knowledgeDigest)
        : (!isCreativeDeliveryKind(execution.kind) && execution.query !== undefined) || execution.knowledgeDigest !== undefined)) return undefined;
  const workflow = compileStudioWorkflow(execution.kind);
  if ((run.recoverySourceId !== undefined && (!id(run.recoverySourceId) || run.recoverySourceId === run.id ||
        run.recoverySuccessorId !== undefined || !Number.isSafeInteger(run.recoveryRetainedSteps) ||
        run.recoveryRetainedSteps! < 0 || run.recoveryRetainedSteps! >= workflow.length)) ||
      (run.recoverySourceId === undefined && run.recoveryRetainedSteps !== undefined) ||
      (run.recoverySuccessorId !== undefined && (!id(run.recoverySuccessorId) || run.recoverySuccessorId === run.id))) return undefined;
  if (!Array.isArray(run.steps) || run.steps.length !== workflow.length || !workflow.every((contract, index) => {
    const step = run.steps[index];
    const artifact = step?.artifact;
    return step?.id === contract.id && step.module === contract.module && step.modelId === 'repository' &&
      (artifact === undefined || (artifact && typeof artifact.text === 'string' && artifact.text.length <= (execution.kind === 'studio-score-v1' && step.id === 'score' ? STUDIO_SCORE_BASE64_LENGTH : 72 * 1024) &&
        (artifact.memoryRefs === undefined || Array.isArray(artifact.memoryRefs) && artifact.memoryRefs.length <= 20))) &&
      step.requiresConfirmation === false && ['wartend', 'erfolgreich', 'fehler', 'abgebrochen'].includes(step.status) &&
      (step.recoveryAttempts === undefined || (execution.kind === 'scene-sfx-v1' && step.id === 'sfx' && step.recoveryAttempts === 1));
  })) return undefined;
  return workflow;
}

function workspaceRevision(run: AutomationRun): string {
  // JSONB may reorder object keys, so bind canonical field arrays. This is a
  // stale-view token, not a credential or a new source authorization.
  return createHash('sha256').update(JSON.stringify(['workspace-control-v1', run.id, run.status,
    run.createdAt, run.finishedAt, run.recoverySourceId, run.recoverySuccessorId, run.recoveryRetainedSteps,
    run.execution?.ownerId, run.execution?.projectId, run.execution?.projectVersion, run.execution?.projectUpdatedAt,
    run.execution?.kind, run.execution?.query, run.execution?.knowledgeDigest, run.execution?.recoveryVersion, run.execution?.scorePlanDigest, run.execution?.creativePlanDigest,
    run.steps.map(step => [step.id, step.module, step.modelId, step.status, step.requiresConfirmation,
      step.checkpointDigest, step.recoveryAttempts, step.failureCode, step.artifact?.format, step.artifact?.text,
      Array.isArray(step.artifact?.memoryRefs) ? step.artifact.memoryRefs.slice(0, 21).map(ref => [ref?.id, ref?.version]) : step.artifact?.memoryRefs])])).digest('hex');
}

/** Treat duplicate identities as ambiguous across all owners, not just the
 * requesting owner's filtered view. Never mutate or deliver an arbitrary copy. */
function uniqueRecord<T extends { id: string }>(records: readonly T[], id: string): T | undefined {
  const matches = records.filter(record => record.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}
function workspaceProject(state: ReviewState, run: AutomationRun, ownerId: string): StudioProject | undefined {
  if (run.execution?.ownerId !== ownerId) return undefined;
  const project = uniqueRecord(state.projects, run.execution.projectId);
  return project?.ownerId === ownerId ? project : undefined;
}

function currentWorkspaceInput(run: AutomationRun, project: StudioProject, scope?: ProjectResearchScope) {
  const execution = run.execution!;
  return project.version === execution.projectVersion && project.updatedAt === execution.projectUpdatedAt &&
    (execution.kind !== 'project-research-batch-v1' || researchScopeMatches(execution, scope)) &&
    (execution.kind !== 'studio-score-v1' || currentScorePlan(run, project)) &&
    (!isCreativeDeliveryKind(execution.kind) || currentCreativePlan(run, project)) &&
    currentProductionMedia(run, project);
}

function sameWorkspaceRequest(a: AutomationRun, b: AutomationRun) {
  const x = a.execution, y = b.execution;
  return Boolean(x && y && x.ownerId === y.ownerId && x.projectId === y.projectId && x.projectVersion === y.projectVersion &&
    x.projectUpdatedAt === y.projectUpdatedAt && x.kind === y.kind && x.query === y.query && x.knowledgeDigest === y.knowledgeDigest && x.scorePlanDigest === y.scorePlanDigest && x.creativePlanDigest === y.creativePlanDigest &&
    x.sharedKnowledge === undefined && y.sharedKnowledge === undefined);
}

/** Retain only dependency-closed, validated successful checkpoints. A failed
 * joint quality check cannot identify the offending input, so conservatively
 * reset both of its media inputs. A known damaged checkpoint resets only its
 * branch and dependent steps. Never retry a stale or unavailable input. */
function workspaceRecoveryPlan(state: ReviewState, run: AutomationRun, project: StudioProject, scope?: ProjectResearchScope) {
  const workflow = workspaceContract(run);
  if (!workflow || !currentWorkspaceInput(run, project, scope) || !['fehler', 'abgebrochen'].includes(run.status) ||
      !run.finishedAt || run.recoverySourceId !== undefined || run.recoverySuccessorId !== undefined ||
      run.steps.some(step => step.status === 'wartend' || step.failureCode === 'stale-input' || step.failureCode === 'unavailable') ||
      !run.steps.some(step => step.status === 'fehler' || step.status === 'abgebrochen') ||
      state.automationRuns.filter(isPendingProjectReview).length >= MAX_PENDING ||
      state.automationRuns.some(other => other !== run && sameWorkspaceRequest(run, other) &&
        (isPendingProjectReview(other) || (workspaceContract(other) && verifiedStudioDelivery(other, project, project.ownerId!, scope))))) return undefined;
  const kind = run.execution!.kind;
  const resetQualityInputs = run.steps.some(step => step.id === 'verify' && step.status === 'fehler' && step.failureCode === 'quality');
  const retained = new Set<string>();
  for (const [index, contract] of workflow.entries()) {
    const step = run.steps[index];
    if (step.status !== 'erfolgreich' || step.failureCode !== undefined || contract.id === 'verify' ||
        !contract.dependsOn.every(id => retained.has(id))) continue;
    const valid = kind === 'project-research-batch-v1'
      ? !resetQualityInputs && confirmedResearchBatch(run, step, scope)
      : isCreativeDeliveryKind(kind) && step.id === 'creative'
        ? !resetQualityInputs && confirmedCreative(run, step)
      : kind === 'studio-score-v1' && step.id === 'score'
        ? !resetQualityInputs && confirmedScore(run, step)
      : Object.hasOwn(assetModules, step.id)
        ? !resetQualityInputs && (kind === 'studio-assets-v1' ? confirmedProductionAsset(run, step) : confirmedSceneSound(run, step))
        : step.artifact === undefined && step.checkpointDigest === undefined;
    if (valid) retained.add(step.id);
  }
  return { workflow, retained };
}

/** Bounded metadata only. Explicit refresh does not run a tool or poll. */
export function listStudioWorkspaceTasks(state: ReviewState, ownerId: string): StudioWorkspaceTask[] {
  const result: StudioWorkspaceTask[] = [];
  const scopes = new Map<string, ProjectResearchScope | undefined>();
  for (const run of state.automationRuns.filter(item => item.execution?.ownerId === ownerId && uniqueRecord(state.automationRuns, item.id) === item).slice(0, 20)) {
    const project = workspaceProject(state, run, ownerId);
    if (isModelJob(run)) {
      const task = project && modelWorkspaceTask(run, project);
      if (task) result.push(task);
      continue;
    }
    const workflow = workspaceContract(run);
    if (!workflow || !project || !['geplant', 'läuft', 'abgeschlossen', 'fehler', 'abgebrochen'].includes(run.status)) continue;
    const execution = run.execution!;
    if (execution.kind === 'project-research-batch-v1' && !scopes.has(project.id)) {
      scopes.set(project.id, projectResearchScope(project, state.projects, state.memories, ownerId));
    }
    const scope = scopes.get(project.id);
    const current = currentWorkspaceInput(run, project, scope);
    const recovery = workspaceRecoveryPlan(state, run, project, scope);
    result.push({ runId: run.id, projectId: project.id, projectTitle: project.title.slice(0, 120),
      projectVersion: execution.projectVersion, projectUpdatedAt: execution.projectUpdatedAt,
      kind: execution.kind as StudioWorkspaceTask['kind'], status: run.status as StudioWorkspaceTask['status'],
      revision: workspaceRevision(run), current,
      completedSteps: run.steps.filter(step => step.status === 'erfolgreich').length, totalSteps: workflow.length,
      canCancel: isPendingProjectReview(run),
      canResume: isPendingProjectReview(run) && current,
      ...(recovery && { recovery: { retainedSteps: recovery.retained.size, remainingSteps: workflow.length - recovery.retained.size } }),
      ...(run.recoverySourceId && { recoverySourceId: run.recoverySourceId, recoveryRetainedSteps: run.recoveryRetainedSteps }),
      ...(run.recoverySuccessorId && { recoverySuccessorId: run.recoverySuccessorId }),
    });
  }
  return result;
}

/** Server-authoritative mutation, applied with the existing optimistic DB
 * revision. Caller supplies a fresh server-created ID, never a tool name. */
export function controlStudioWorkspaceTask(state: ReviewState, ownerId: string, runId: string, revision: string,
  action: 'cancel' | 'retry' | 'resume', nextId: string, now: string): { automationRuns: AutomationRun[]; runId: string } | undefined {
  const run = uniqueRecord(state.automationRuns, runId);
  if (!run || run.execution?.ownerId !== ownerId || !workspaceContract(run) || workspaceRevision(run) !== revision) return undefined;
  const project = workspaceProject(state, run, ownerId);
  if (!project) return undefined;
  const scope = run.execution!.kind === 'project-research-batch-v1' ? projectResearchScope(project, state.projects, state.memories, ownerId) : undefined;
  if (action === 'cancel') {
    const cancelled = cancelStudioRun(run, ownerId, now, scope);
    return cancelled && { automationRuns: state.automationRuns.map(item => item === run ? cancelled : item), runId };
  }
  if (action === 'resume') return isPendingProjectReview(run) && currentWorkspaceInput(run, project, scope)
    ? { automationRuns: state.automationRuns, runId } : undefined;
  if (action !== 'retry' || !nextId || nextId.length > 128 || state.automationRuns.some(item => item.id === nextId)) return undefined;
  const plan = workspaceRecoveryPlan(state, run, project, scope);
  if (!plan) return undefined;
  const kind = run.execution!.kind;
  const next: AutomationRun = {
    id: nextId, goal: run.goal, status: 'geplant', createdAt: now, execution: { ...run.execution! },
    recoverySourceId: run.id, recoveryRetainedSteps: plan.retained.size,
    steps: plan.workflow.map((contract, index) => {
      const previous = run.steps[index];
      const base = { id: contract.id, title: contract.title, module: contract.module, modelId: 'repository', requiresConfirmation: false };
      if (!plan.retained.has(contract.id)) return { ...base, status: 'wartend', outputSummary: 'Wartet auf ausdrücklich freigegebene Wiederaufnahme.',
        // Do not replenish a consumed automatic WAV repair budget.
        ...(previous.recoveryAttempts === 1 && { recoveryAttempts: 1 as const }) };
      return { ...base, status: 'erfolgreich', outputSummary: 'Bestätigter Prüfpunkt aus dem vorherigen Auftrag übernommen.',
        ...(previous.artifact && { artifact: structuredClone(previous.artifact) }),
        ...(previous.recoveryAttempts === 1 && { recoveryAttempts: 1 as const }) };
    }),
  };
  for (const step of next.steps) if (step.artifact) {
    step.checkpointDigest = isCreativeDeliveryKind(kind) ? creativeCheckpointDigest(next, step.artifact)
      : kind === 'studio-score-v1' ? scoreCheckpointDigest(next, step.artifact)
      : kind === 'studio-assets-v1' ? productionAssetDigest(next, step.id, step.artifact)
      : kind === 'scene-sfx-v1' ? sceneSoundDigest(next, step.artifact) : researchBatchDigest(next, step.artifact);
  }
  // The predecessor remains terminal; mark its one allowed successor even if
  // a later retention pass removes that successor from the visible list.
  return { runId: next.id, automationRuns: appendAutomationRun(state.automationRuns.map(item => item === run ?
    { ...run, recoverySuccessorId: next.id } : item), next) };
}

export function appendAutomationRun(runs: readonly AutomationRun[], run: AutomationRun): AutomationRun[] {
  const latest = [run, ...runs];
  // The rolling history limit must never evict a pending operation or the
  // only retained copy of a generated image/WAV. Existing admission limits
  // bound protected entries: 8 local reviews, 8 model claims, 4 images and
  // 4 speech results globally (media claims share their respective caps).
  const protectedRun = (item: AutomationRun) => isPendingProjectReview(item) || modelJobClaimed(item) || unarchivedModelMediaFormat(item) !== undefined;
  // Retain the newly appended ordinary entry even if protected history
  // already occupies all 20 slots. Rotate only older ordinary history.
  const remaining = Math.max(protectedRun(run) ? 0 : 1, 20 - latest.filter(protectedRun).length);
  let retained = 0;
  return latest.filter(item => protectedRun(item) || retained++ < remaining);
}

export function prepareProjectReview(
  runs: readonly AutomationRun[], project: StudioProject, ownerId: string, id: string, now: string,
  kind: StudioWorkflowKind = 'project-review-v1', sharedProject?: StudioProject, query?: string, adaptive = true,
  researchScope?: ProjectResearchScope,
): AutomationRun | undefined {
  if (project.ownerId !== ownerId || kind === 'studio-model-v1' || !isStudioWorkflowKind(kind) || (sharedProject &&
      (sharedProject.ownerId !== ownerId || sharedProject.id === project.id || kind !== 'film-delivery-v1'))) return undefined;
  const batch = kind === 'project-research-batch-v1';
  const creativeJob = isCreativeDeliveryKind(kind);
  const confirmedQuery = creativeJob ? projectCreativeCommand(kind, query) : batch ? projectResearchBatchQuery(query) : projectResearchQuery(query);
  if ((creativeJob || batch || kind === 'project-research-v1') !== Boolean(confirmedQuery) || (query !== undefined && !confirmedQuery)) return undefined;
  if (batch && (!researchScope || researchScope.ownerId !== ownerId || researchScope.projectId !== project.id ||
      researchScope.projectVersion !== project.version || researchScope.projectUpdatedAt !== project.updatedAt ||
      !/^[a-f0-9]{64}$/u.test(researchScope.digest))) return undefined;
  const knowledgeDigest = batch ? researchScope!.digest : undefined;
  const creativePlan = creativeJob ? creativePlanDigest(project, kind, confirmedQuery) : undefined;
  if (creativeJob && !creativePlan) return undefined;
  const musicPlan = kind === 'studio-score-v1' ? scorePlanDigest(project) : undefined;
  if (kind === 'studio-score-v1' && !musicPlan) return undefined;
  const sharedKnowledge = sharedProject && {
    projectId: sharedProject.id, version: sharedProject.version, updatedAt: sharedProject.updatedAt,
  };
  const sameRequest = (run: AutomationRun) => run.execution?.ownerId === ownerId && run.execution.projectId === project.id &&
    run.execution.projectVersion === project.version && run.execution.projectUpdatedAt === project.updatedAt &&
    run.execution.kind === kind && run.execution.query === confirmedQuery && run.execution.knowledgeDigest === knowledgeDigest &&
    run.execution.scorePlanDigest === musicPlan && run.execution.creativePlanDigest === creativePlan &&
    run.execution.sharedKnowledge?.projectId === sharedKnowledge?.projectId &&
    run.execution.sharedKnowledge?.version === sharedKnowledge?.version &&
    run.execution.sharedKnowledge?.updatedAt === sharedKnowledge?.updatedAt;
  // An ambiguous pending or reusable identity must not spawn a new job or
  // return an acknowledgement for an arbitrary restored copy.
  if (runs.some(run => sameRequest(run) && uniqueRecord(runs, run.id) !== run)) return undefined;
  const existing = runs.find(run => isPendingProjectReview(run) && sameRequest(run));
  if (existing) return currentProductionMedia(existing, project) ? existing : undefined;
  if (adaptive && kind === 'scene-sfx-v1') {
    const reusable = runs.find(run => sameRequest(run) && verifiedStudioDelivery(run, project, ownerId));
    if (reusable) return reusable;
  }
  if (adaptive && (kind === 'studio-assets-v1' || kind === 'studio-score-v1' || creativeJob)) {
    const reusable = runs.find(run => sameRequest(run) && verifiedStudioDelivery(run, project, ownerId));
    if (reusable) return reusable;
  }
  if (adaptive && batch) {
    const reusable = runs.find(run => sameRequest(run) && currentResearchBatchArtifact(run, researchScope));
    if (reusable) return reusable;
  }
  if (runs.some(run => run.id === id) || runs.filter(isPendingProjectReview).length >= MAX_PENDING) return undefined;
  return {
    id,
    goal: `${studioWorkflowLabels[kind]} · ${project.title.slice(0, 120)} · Version ${project.version}`,
    status: 'geplant',
    createdAt: now,
    execution: {
      kind, ownerId, projectId: project.id,
      ...(sharedKnowledge && { sharedKnowledge }),
      ...(confirmedQuery && { query: confirmedQuery }),
      ...(knowledgeDigest && { knowledgeDigest }),
      ...(musicPlan && { scorePlanDigest: musicPlan }),
      ...(creativePlan && { creativePlanDigest: creativePlan }),
      projectVersion: project.version, projectUpdatedAt: project.updatedAt,
      ...(adaptive && kind === 'scene-sfx-v1' && { recoveryVersion: 1 }),
    },
    steps: compileStudioWorkflow(kind, Boolean(sharedKnowledge)).map(step => ({
      id: step.id, title: step.title, module: step.module,
      modelId: 'repository', status: 'wartend', requiresConfirmation: false,
      outputSummary: 'Wartet auf Ausführung.',
    })),
  };
}

export async function advanceProjectReview(state: ReviewState, now: string): Promise<AutomationRun | undefined> {
  // A scheduler write addresses a run by ID. Leave ambiguous restored entries
  // untouched and allow unrelated, uniquely identified work to progress.
  const run = state.automationRuns.filter(item => isPendingProjectReview(item) && uniqueRecord(state.automationRuns, item.id) === item).at(-1);
  if (!run?.execution) return undefined;
  const submitted = run.execution;
  const batch = submitted.kind === 'project-research-batch-v1';
  const singleResearch = submitted.kind === 'project-research-v1';
  const score = submitted.kind === 'studio-score-v1';
  const creativeJob = isCreativeDeliveryKind(submitted.kind);
  const source = workspaceProject(state, run, submitted.ownerId);
  const project = source?.version === submitted.projectVersion && source.updatedAt === submitted.projectUpdatedAt ? source : undefined;
  const grant = submitted.sharedKnowledge;
  const shared = grant && uniqueRecord(state.projects, grant.projectId);
  const sharedProject = grant && shared && shared.id !== submitted.projectId && shared.ownerId === submitted.ownerId &&
    shared.version === grant.version && shared.updatedAt === grant.updatedAt ? shared : undefined;
  const closeWithFailure = (reason: string, failureCode: AutomationStep['failureCode']): AutomationRun => ({
    ...run, status: 'fehler', finishedAt: now,
    steps: run.steps.map(step => batch ? { ...step, status: 'fehler', artifact: undefined, checkpointDigest: undefined,
      outputSummary: reason, failureCode } : step.status === 'erfolgreich' || step.status === 'fehler' ? step :
      { ...step, status: 'fehler', outputSummary: reason, failureCode }),
  });
  if (grant && (submitted.kind !== 'film-delivery-v1' || !sharedProject)) {
    return closeWithFailure('Der freigegebene Wissensstand ist nicht mehr verfügbar.', 'stale-input');
  }
  if (submitted.kind === 'project-research-v1' && (!submitted.query || projectResearchQuery(submitted.query) !== submitted.query)) {
    return closeWithFailure('Der freigegebene Suchbegriff ist ungültig.', 'invalid-checkpoint');
  }
  if (batch && (!submitted.query || projectResearchBatchQuery(submitted.query) !== submitted.query ||
      !submitted.knowledgeDigest || !/^[a-f0-9]{64}$/u.test(submitted.knowledgeDigest))) {
    return closeWithFailure('Kombinierter Rechercheprüfpunkt ist ungültig.', 'invalid-checkpoint');
  }
  if (!batch && submitted.knowledgeDigest !== undefined) return closeWithFailure('Unbekannter Wissensprüfpunkt.', 'invalid-checkpoint');
  const adaptive = submitted.kind === 'scene-sfx-v1' && submitted.recoveryVersion === 1;
  if (submitted.recoveryVersion !== undefined && !adaptive) {
    return closeWithFailure('Die gespeicherte Wiederaufnahmeversion ist unbekannt.', 'invalid-checkpoint');
  }
  const workflow = compileStudioWorkflow(submitted.kind, Boolean(grant));
  const validSteps = run.steps.length === workflow.length &&
    workflow.every((contract, index) => {
      const step = run.steps[index];
      return step?.id === contract.id && step.module === contract.module && !step.requiresConfirmation &&
        (step.status === 'wartend' || step.status === 'erfolgreich') &&
        (step.recoveryAttempts === undefined || (adaptive && contract.id === 'sfx' && step.recoveryAttempts === 1)) &&
        (step.artifact === undefined || (step.status === 'erfolgreich' &&
          ((adaptive && contract.id === 'sfx') || studioToolAcceptsArtifact(contract.module, step.artifact))));
    });
  if (!validSteps) return closeWithFailure('Gespeicherter Prüfablauf ist ungültig.', 'invalid-checkpoint');
  if (!project) return closeWithFailure('Die bestätigte Projektversion ist nicht mehr verfügbar.', 'stale-input');
  if (!currentProductionMedia(run, project)) return closeWithFailure('Bestätigte Untertitel oder Geräuschquelle haben sich geändert. Neuer ausdrücklicher Auftrag erforderlich.', 'stale-input');
  if (creativeJob ? !currentCreativePlan(run, project) : submitted.creativePlanDigest !== undefined) {
    return closeWithFailure('Kreativquellen geändert oder ungültiger Prüfpunkt.', 'stale-input');
  }
  if (creativeJob && (submitted.scorePlanDigest !== undefined || run.steps.some(step => step.modelId !== 'repository' || step.failureCode !== undefined ||
      (step.status === 'wartend' && step.checkpointDigest !== undefined) ||
      (step.id === 'creative' && step.status === 'erfolgreich' && !confirmedCreative(run, step)) ||
      (step.id === 'verify' && (step.status === 'erfolgreich' || step.checkpointDigest !== undefined))))) {
    return closeWithFailure('Kreativauftrag enthält einen ungültigen Prüfpunkt.', 'invalid-checkpoint');
  }
  if (score ? !currentScorePlan(run, project) : submitted.scorePlanDigest !== undefined) {
    return closeWithFailure('Musikplan geändert oder ungültiger Prüfpunkt.', 'stale-input');
  }
  if (score && (submitted.query !== undefined || run.steps.some(step => step.modelId !== 'repository' ||
      step.failureCode !== undefined || (step.status === 'wartend' && step.checkpointDigest !== undefined) ||
      (step.id === 'score' && step.status === 'erfolgreich' && !confirmedScore(run, step)) ||
      (step.id !== 'score' && step.checkpointDigest !== undefined) ||
      (step.id === 'verify' && step.status === 'erfolgreich')))) {
    return closeWithFailure('Musikmotiv enthält einen ungültigen Prüfpunkt.', 'invalid-checkpoint');
  }
  const researchScope = batch || singleResearch ? projectResearchScope(project, state.projects, state.memories, submitted.ownerId) : undefined;
  if (singleResearch && !researchScope) {
    return closeWithFailure('Freigegebener Wissensbestand ist ungültig oder überschreitet die lokale Recherchegrenze.', 'stale-input');
  }
  if (batch && !researchScopeMatches(submitted, researchScope)) {
    return closeWithFailure('Freigegebener Wissensstand geändert oder nicht mehr verfügbar.', 'stale-input');
  }
  if (batch && run.steps.some(step => step.modelId !== 'repository' || step.failureCode !== undefined ||
      (step.id === 'research' && step.status === 'erfolgreich' && !confirmedResearchBatch(run, step, researchScope)) ||
      (step.status === 'wartend' && step.checkpointDigest !== undefined) ||
      (step.id === 'verify' && step.status === 'erfolgreich'))) {
    return closeWithFailure('Rechercheprüfpunkt beschädigt.', 'invalid-checkpoint');
  }

  const completed = new Set(run.steps.filter(step => step.status === 'erfolgreich').map(step => step.id));
  if (workflow.some(step => completed.has(step.id) && step.dependsOn.some(id => !completed.has(id)))) {
    return closeWithFailure('Gespeicherte Prüfergebnisse verletzen die Abhängigkeiten.', 'invalid-checkpoint');
  }
  const sfx = adaptive ? run.steps.find(step => step.id === 'sfx' && step.status === 'erfolgreich') : undefined;
  if (sfx && !confirmedSceneSound(run, sfx)) {
    if (sfx.recoveryAttempts || completed.has('verify')) {
      const failed = closeWithFailure('WAV-Prüfpunkt beschädigt. Keine weitere automatische Reparatur.', 'invalid-checkpoint');
      return { ...failed, steps: failed.steps.map(step => step === sfx ? {
        ...step, status: 'fehler', artifact: undefined, checkpointDigest: undefined, failureCode: 'invalid-checkpoint',
        outputSummary: 'Beschädigter WAV-Prüfpunkt verworfen.',
      } : step) };
    }
    return { ...run, status: 'läuft', steps: run.steps.map(step => step === sfx ? {
      ...step, status: 'wartend', artifact: undefined, checkpointDigest: undefined, durationMs: undefined,
      recoveryAttempts: 1, outputSummary: 'WAV-Prüfpunkt beschädigt. Einmalige lokale Neuerstellung eingeplant.',
    } : step) };
  }
  const productionPackage = submitted.kind === 'studio-assets-v1';
  if (productionPackage && (submitted.query !== undefined || run.steps.some(step =>
      step.status === 'erfolgreich' && Object.hasOwn(assetModules, step.id) && !confirmedProductionAsset(run, step)))) {
    return closeWithFailure('Produktionspaket enthält einen ungültigen Prüfpunkt.', 'invalid-checkpoint');
  }
  const ready = workflow.filter(step => !completed.has(step.id) &&
    step.dependsOn.every(id => completed.has(id))).slice(0, WAVE_SIZE);
  if (!ready.length) return closeWithFailure('Für den Prüfablauf ist kein ausführbarer Schritt verfügbar.', 'invalid-checkpoint');

  const outcomes = await Promise.all(ready.map(async step => {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    try {
      const dependencies = new Map<string, AutomationArtifact>();
      for (const id of step.dependsOn) {
        const artifact = run.steps.find(saved => saved.id === id)?.artifact;
        if (artifact) dependencies.set(id, artifact);
      }
      const result = await executeStudioTool(step.module, {
        principalId: submitted.ownerId, project, sharedProject, memories: state.memories, projects: state.projects,
        query: submitted.query, dependencies,
      });
      if (productionPackage && Object.hasOwn(assetModules, step.id) && !result.artifact) {
        throw new StudioToolFailure('unavailable', 'Für das Produktionspaket fehlt ein benötigtes Ergebnis.');
      }
      if (batch && step.id === 'research' && !studioToolAcceptsArtifact('memory.research-batch', result.artifact)) {
        throw new StudioToolFailure('quality', 'Recherchebericht fehlt.');
      }
      if (score && step.id === 'score' && !studioToolAcceptsArtifact('music.score', result.artifact)) {
        throw new StudioToolFailure('quality', 'Musikmotiv fehlt.');
      }
      if (creativeJob && step.id === 'creative' && !studioToolAcceptsArtifact(step.module, result.artifact)) {
        throw new StudioToolFailure('quality', 'Kreativresultat fehlt.');
      }
      const checkpointDigest = creativeJob
        ? step.id === 'creative' && result.artifact ? creativeCheckpointDigest(run, result.artifact)
          : step.id === 'verify' ? run.steps.find(saved => saved.id === 'creative')?.checkpointDigest : undefined
        : score
        ? step.id === 'score' && result.artifact ? scoreCheckpointDigest(run, result.artifact)
          : step.id === 'verify' ? run.steps.find(saved => saved.id === 'score')?.checkpointDigest : undefined
        : batch
        ? step.id === 'research' && result.artifact ? researchBatchDigest(run, result.artifact)
          : step.id === 'verify' ? run.steps.find(saved => saved.id === 'research')?.checkpointDigest : undefined
        : productionPackage
        ? result.artifact ? productionAssetDigest(run, step.id, result.artifact)
          : step.id === 'verify' ? productionPackageDigest(run) : undefined
        : adaptive && step.id === 'sfx' && result.artifact
          ? sceneSoundDigest(run, result.artifact)
          : step.id === 'verify' ? sfx?.checkpointDigest : undefined;
      if ((productionPackage || batch || score || creativeJob) && step.id === 'verify' && !checkpointDigest) {
        throw new StudioToolFailure('quality', 'Produktionspaket konnte nicht gebunden werden.');
      }
      return { id: step.id, status: 'erfolgreich' as const, outputSummary: result.summary, durationMs: elapsed(),
        ...(checkpointDigest && { checkpointDigest }),
        ...(result.artifact && { artifact: result.artifact }) };
    } catch (error) {
      const failureCode = error instanceof StudioToolFailure ? error.code : 'execution' as const;
      return { id: step.id, status: 'fehler' as const, durationMs: elapsed(), failureCode,
        outputSummary: failureCode === 'unavailable' ? 'Kein freigegebenes lokales Werkzeug oder geeignetes Eingabemedium verfügbar.'
          : failureCode === 'quality' ? 'Werkzeugergebnis hat die Qualitätsprüfung nicht bestanden.'
          : 'Der gespeicherte Projektstand konnte in diesem Schritt nicht geprüft werden.' };
    }
  }));

  const steps: AutomationStep[] = run.steps.map(step => {
    const outcome = outcomes.find(candidate => candidate.id === step.id);
    return outcome ? { ...step, ...outcome } : step;
  });
  if (steps.some(step => step.status === 'fehler')) {
    if (batch) return closeWithFailure('Kombinierte Recherche konnte nicht bestätigt werden.',
      steps.find(step => step.status === 'fehler')?.failureCode ?? 'execution');
    return { ...run, steps: steps.map(step => step.status === 'wartend' ?
      { ...step, status: 'fehler', outputSummary: 'Prüfablauf nach einem Fehler beendet.' } : step),
      status: 'fehler', finishedAt: now };
  }
  return steps.every(step => step.status === 'erfolgreich')
    ? { ...run, steps, status: 'abgeschlossen', finishedAt: now }
    : { ...run, steps, status: 'läuft' };
}

export function cancelStudioRun(run: AutomationRun, principalId: string, now: string,
  scope?: ProjectResearchScope): AutomationRun | undefined {
  if (!isPendingProjectReview(run) || run.execution?.ownerId !== principalId) return undefined;
  const batch = run.execution.kind === 'project-research-batch-v1';
  const keepBatchCheckpoint = batch && researchScopeMatches(run.execution, scope);
  return {
    ...run, status: 'abgebrochen', finishedAt: now,
    steps: run.steps.map(step => {
      if (batch) {
        if (keepBatchCheckpoint && confirmedResearchBatch(run, step, scope)) return step;
        return { ...step, status: 'abgebrochen', artifact: undefined, checkpointDigest: undefined, outputSummary: 'Auftrag abgebrochen.' };
      }
      return step.status === 'wartend' || step.status === 'läuft'
        ? { ...step, status: 'abgebrochen', outputSummary: 'Auftrag abgebrochen.' }
        : step;
    }),
  };
}

/** Run only replay-safe, read-only steps. Save one bounded wave at a time
 * with the existing optimistic revision guard. No idle polling is needed. */
export function createProjectReviewScheduler<T extends ReviewState>(store: {
  load(): Promise<T>;
  save(state: T): Promise<void>;
  isConflict(error: unknown): boolean;
  onError(error: unknown): void;
}) {
  let running = false;
  let wakeRequested = false;

  async function drain() {
    try {
      do {
        wakeRequested = false;
        let conflicts = 0;
        for (let wave = 0; wave < MAX_PENDING * 8; wave++) {
          const state = await store.load();
          const advanced = await advanceProjectReview(state, new Date().toISOString());
          if (!advanced) break;
          state.automationRuns = state.automationRuns.map(run => run.id === advanced.id ? advanced : run);
          try {
            await store.save(state);
            conflicts = 0;
          } catch (error) {
            if (!store.isConflict(error) || ++conflicts === 3) throw error;
          }
        }
      } while (wakeRequested);
    } catch (error) {
      store.onError(error);
    } finally {
      running = false;
    }
  }

  return () => {
    wakeRequested = true;
    if (running) return;
    running = true;
    void drain();
  };
}
