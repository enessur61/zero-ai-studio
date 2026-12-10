import type { AutomationArtifact, AutomationRun, MemoryEntry, StudioProject, StudioWorkflowKind } from '../../types/zero.ts';
import { compileStudioWorkflow, isStudioWorkflowKind, studioWorkflowLabels } from '../compiler/projectReviewWorkflow.ts';
import { executeStudioTool, studioToolAcceptsArtifact } from '../intelligence/studioToolEngine.ts';

import { projectResearchQuery } from '../memory/lexicalSearch.ts';

type ReviewState = {
  automationRuns: AutomationRun[];
  projects: StudioProject[];
  memories: MemoryEntry[];
};

const MAX_PENDING = 8;
const WAVE_SIZE = 2;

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
  kind: StudioWorkflowKind = 'project-review-v1', sharedProject?: StudioProject, query?: string,
): AutomationRun | undefined {
  if (project.ownerId !== ownerId || !isStudioWorkflowKind(kind) || (sharedProject &&
      (sharedProject.ownerId !== ownerId || sharedProject.id === project.id || kind !== 'film-delivery-v1'))) return undefined;
  const confirmedQuery = projectResearchQuery(query);
  if ((kind === 'project-research-v1') !== Boolean(confirmedQuery) || (query !== undefined && !confirmedQuery)) return undefined;
  const sharedKnowledge = sharedProject && {
    projectId: sharedProject.id, version: sharedProject.version, updatedAt: sharedProject.updatedAt,
  };
  const existing = runs.find(run => isPendingProjectReview(run) &&
    run.execution?.ownerId === ownerId && run.execution.projectId === project.id &&
    run.execution.projectVersion === project.version && run.execution.projectUpdatedAt === project.updatedAt &&
    run.execution.kind === kind && run.execution.query === confirmedQuery && run.execution.sharedKnowledge?.projectId === sharedKnowledge?.projectId &&
    run.execution.sharedKnowledge?.version === sharedKnowledge?.version &&
    run.execution.sharedKnowledge?.updatedAt === sharedKnowledge?.updatedAt);
  if (existing) return existing;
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
  const closeWithFailure = (reason: string): AutomationRun => ({
    ...run, status: 'fehler', finishedAt: now,
    steps: run.steps.map(step => step.status === 'erfolgreich' || step.status === 'fehler' ? step :
      { ...step, status: 'fehler', outputSummary: reason }),
  });
  if (grant && (submitted.kind !== 'film-delivery-v1' || !sharedProject)) {
    return closeWithFailure('Der freigegebene Wissensstand ist nicht mehr verfügbar.');
  }
  if (submitted.kind === 'project-research-v1' && (!submitted.query || projectResearchQuery(submitted.query) !== submitted.query)) {
    return closeWithFailure('Der freigegebene Suchbegriff ist ungültig.');
  }
  const workflow = compileStudioWorkflow(submitted.kind, Boolean(grant));
  const validSteps = run.steps.length === workflow.length &&
    workflow.every((contract, index) => {
      const step = run.steps[index];
      return step?.id === contract.id && step.module === contract.module && !step.requiresConfirmation &&
        (step.status === 'wartend' || step.status === 'erfolgreich') &&
        (step.artifact === undefined || (step.status === 'erfolgreich' && studioToolAcceptsArtifact(contract.module, step.artifact)));
    });
  if (!validSteps) return closeWithFailure('Gespeicherter Prüfablauf ist ungültig.');
  if (!project) return closeWithFailure('Die bestätigte Projektversion ist nicht mehr verfügbar.');

  const completed = new Set(run.steps.filter(step => step.status === 'erfolgreich').map(step => step.id));
  if (workflow.some(step => completed.has(step.id) && step.dependsOn.some(id => !completed.has(id)))) {
    return closeWithFailure('Gespeicherte Prüfergebnisse verletzen die Abhängigkeiten.');
  }
  const ready = workflow.filter(step => !completed.has(step.id) &&
    step.dependsOn.every(id => completed.has(id))).slice(0, WAVE_SIZE);
  if (!ready.length) return closeWithFailure('Für den Prüfablauf ist kein ausführbarer Schritt verfügbar.');

  const outcomes = await Promise.all(ready.map(async step => {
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
      return { id: step.id, status: 'erfolgreich' as const, outputSummary: result.summary,
        ...(result.artifact && { artifact: result.artifact }) };
    } catch {
      return { id: step.id, status: 'fehler' as const, outputSummary: 'Der gespeicherte Projektstand konnte in diesem Schritt nicht geprüft werden.' };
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
