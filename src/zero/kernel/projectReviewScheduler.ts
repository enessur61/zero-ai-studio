import { createHash } from 'node:crypto';
import type { AutomationArtifact, AutomationRun, AutomationStep, MemoryEntry, StudioProject, StudioWorkflowKind } from '../../types/zero.ts';
import { compileStudioWorkflow, isStudioWorkflowKind, studioWorkflowLabels } from '../compiler/projectReviewWorkflow.ts';
import { executeStudioTool, studioToolAcceptsArtifact, StudioToolFailure } from '../intelligence/studioToolEngine.ts';

import { projectResearchQuery } from '../memory/lexicalSearch.ts';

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

export function isPendingProjectReview(run: AutomationRun): boolean {
  return isStudioWorkflowKind(run.execution?.kind) && (run.status === 'geplant' || run.status === 'läuft');
}

export function appendAutomationRun(runs: readonly AutomationRun[], run: AutomationRun): AutomationRun[] {
  const latest = [run, ...runs];
  const remaining = Math.max(0, 20 - latest.filter(isPendingProjectReview).length);
  let retained = 0;
  return latest.filter(item => isPendingProjectReview(item) || retained++ < remaining);
}

export function prepareProjectReview(
  runs: readonly AutomationRun[], project: StudioProject, ownerId: string, id: string, now: string,
  kind: StudioWorkflowKind = 'project-review-v1', sharedProject?: StudioProject, query?: string, adaptive = true,
): AutomationRun | undefined {
  if (project.ownerId !== ownerId || !isStudioWorkflowKind(kind) || (sharedProject &&
      (sharedProject.ownerId !== ownerId || sharedProject.id === project.id || kind !== 'film-delivery-v1'))) return undefined;
  const confirmedQuery = projectResearchQuery(query);
  if ((kind === 'project-research-v1') !== Boolean(confirmedQuery) || (query !== undefined && !confirmedQuery)) return undefined;
  const sharedKnowledge = sharedProject && {
    projectId: sharedProject.id, version: sharedProject.version, updatedAt: sharedProject.updatedAt,
  };
  const sameRequest = (run: AutomationRun) => run.execution?.ownerId === ownerId && run.execution.projectId === project.id &&
    run.execution.projectVersion === project.version && run.execution.projectUpdatedAt === project.updatedAt &&
    run.execution.kind === kind && run.execution.query === confirmedQuery && run.execution.sharedKnowledge?.projectId === sharedKnowledge?.projectId &&
    run.execution.sharedKnowledge?.version === sharedKnowledge?.version &&
    run.execution.sharedKnowledge?.updatedAt === sharedKnowledge?.updatedAt;
  const existing = runs.find(run => isPendingProjectReview(run) && sameRequest(run));
  if (existing) return existing;
  if (adaptive && kind === 'scene-sfx-v1') {
    const reusable = runs.find(run => sameRequest(run) && hasVerifiedAdaptiveSceneSound(run));
    if (reusable) return reusable;
  }
  if (runs.filter(isPendingProjectReview).length >= MAX_PENDING) return undefined;
  return {
    id,
    goal: `${studioWorkflowLabels[kind]} · ${project.title.slice(0, 120)} · Version ${project.version}`,
    status: 'geplant',
    createdAt: now,
    execution: {
      kind, ownerId, projectId: project.id,
      ...(sharedKnowledge && { sharedKnowledge }),
      ...(confirmedQuery && { query: confirmedQuery }),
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
  const run = state.automationRuns.filter(isPendingProjectReview).at(-1);
  if (!run?.execution) return undefined;
  const submitted = run.execution;
  const project = state.projects.find(candidate => candidate.id === submitted.projectId &&
    candidate.ownerId === submitted.ownerId && candidate.version === submitted.projectVersion &&
    candidate.updatedAt === submitted.projectUpdatedAt);
  const grant = submitted.sharedKnowledge;
  const sharedProject = grant && state.projects.find(candidate => candidate.id === grant.projectId &&
    candidate.id !== submitted.projectId && candidate.ownerId === submitted.ownerId &&
    candidate.version === grant.version && candidate.updatedAt === grant.updatedAt);
  const closeWithFailure = (reason: string, failureCode: AutomationStep['failureCode']): AutomationRun => ({
    ...run, status: 'fehler', finishedAt: now,
    steps: run.steps.map(step => step.status === 'erfolgreich' || step.status === 'fehler' ? step :
      { ...step, status: 'fehler', outputSummary: reason, failureCode }),
  });
  if (grant && (submitted.kind !== 'film-delivery-v1' || !sharedProject)) {
    return closeWithFailure('Der freigegebene Wissensstand ist nicht mehr verfügbar.', 'stale-input');
  }
  if (submitted.kind === 'project-research-v1' && (!submitted.query || projectResearchQuery(submitted.query) !== submitted.query)) {
    return closeWithFailure('Der freigegebene Suchbegriff ist ungültig.', 'invalid-checkpoint');
  }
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
      const checkpointDigest = adaptive && step.id === 'sfx' && result.artifact
        ? sceneSoundDigest(run, result.artifact)
        : step.id === 'verify' ? sfx?.checkpointDigest : undefined;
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

  const steps = run.steps.map(step => ({ ...step, ...outcomes.find(outcome => outcome.id === step.id) }));
  if (steps.some(step => step.status === 'fehler')) {
    return { ...run, steps: steps.map(step => step.status === 'wartend' ?
      { ...step, status: 'fehler', outputSummary: 'Prüfablauf nach einem Fehler beendet.' } : step),
      status: 'fehler', finishedAt: now };
  }
  return steps.every(step => step.status === 'erfolgreich')
    ? { ...run, steps, status: 'abgeschlossen', finishedAt: now }
    : { ...run, steps, status: 'läuft' };
}

export function cancelStudioRun(run: AutomationRun, principalId: string, now: string): AutomationRun | undefined {
  if (!isPendingProjectReview(run) || run.execution?.ownerId !== principalId) return undefined;
  return {
    ...run, status: 'abgebrochen', finishedAt: now,
    steps: run.steps.map(step => step.status === 'wartend' || step.status === 'läuft' ?
      { ...step, status: 'abgebrochen', outputSummary: 'Auftrag abgebrochen.' } : step),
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
