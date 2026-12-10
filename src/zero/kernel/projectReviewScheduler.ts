import type { AutomationRun, MemoryEntry, StudioProject } from '../../types/zero.ts';
import { executeProjectReviewStep, projectReviewWorkflow } from '../compiler/projectReviewWorkflow.ts';

type ReviewState = {
  automationRuns: AutomationRun[];
  projects: StudioProject[];
  memories: MemoryEntry[];
};

const MAX_PENDING = 8;
const WAVE_SIZE = 2;

export function isPendingProjectReview(run: AutomationRun): boolean {
  return run.execution?.kind === 'project-review-v1' && (run.status === 'geplant' || run.status === 'läuft');
}

export function appendAutomationRun(runs: readonly AutomationRun[], run: AutomationRun): AutomationRun[] {
  const latest = [run, ...runs];
  const remaining = Math.max(0, 20 - latest.filter(isPendingProjectReview).length);
  let retained = 0;
  return latest.filter(item => isPendingProjectReview(item) || retained++ < remaining);
}

export function prepareProjectReview(
  runs: readonly AutomationRun[], project: StudioProject, ownerId: string, id: string, now: string,
): AutomationRun | undefined {
  if (project.ownerId !== ownerId) return undefined;
  const existing = runs.find(run => isPendingProjectReview(run) &&
    run.execution?.ownerId === ownerId && run.execution.projectId === project.id &&
    run.execution.projectVersion === project.version && run.execution.projectUpdatedAt === project.updatedAt);
  if (existing) return existing;
  if (runs.filter(isPendingProjectReview).length >= MAX_PENDING) return undefined;
  return {
    id,
    goal: `Projektprüfung · ${project.title.slice(0, 120)} · Version ${project.version}`,
    status: 'geplant',
    createdAt: now,
    execution: {
      kind: 'project-review-v1', ownerId, projectId: project.id,
      projectVersion: project.version, projectUpdatedAt: project.updatedAt,
    },
    steps: projectReviewWorkflow.map(step => ({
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
  const closeWithFailure = (reason: string): AutomationRun => ({
    ...run, status: 'fehler', finishedAt: now,
    steps: run.steps.map(step => step.status === 'erfolgreich' || step.status === 'fehler' ? step :
      { ...step, status: 'fehler', outputSummary: reason }),
  });
  const validSteps = run.steps.length === projectReviewWorkflow.length &&
    projectReviewWorkflow.every((contract, index) => {
      const step = run.steps[index];
      return step?.id === contract.id && step.module === contract.module && !step.requiresConfirmation &&
        (step.status === 'wartend' || step.status === 'erfolgreich');
    });
  if (!validSteps) return closeWithFailure('Gespeicherter Prüfablauf ist ungültig.');
  if (!project) return closeWithFailure('Die bestätigte Projektversion ist nicht mehr verfügbar.');

  const completed = new Set(run.steps.filter(step => step.status === 'erfolgreich').map(step => step.id));
  if (projectReviewWorkflow.some(step => completed.has(step.id) && step.dependsOn.some(id => !completed.has(id)))) {
    return closeWithFailure('Gespeicherte Prüfergebnisse verletzen die Abhängigkeiten.');
  }
  const ready = projectReviewWorkflow.filter(step => !completed.has(step.id) &&
    step.dependsOn.every(id => completed.has(id))).slice(0, WAVE_SIZE);
  if (!ready.length) return closeWithFailure('Für den Prüfablauf ist kein ausführbarer Schritt verfügbar.');

  const outcomes = await Promise.all(ready.map(async step => {
    try {
      return { id: step.id, status: 'erfolgreich' as const, outputSummary: executeProjectReviewStep(step.id, project, state.memories) };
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
        for (let wave = 0; wave < MAX_PENDING * projectReviewWorkflow.length; wave++) {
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
