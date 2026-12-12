import type { AutomationRun, StudioProject } from '../src/types/zero.ts';
import { modelJobInput, makeModelClaim, validModelClaim, completeModelJob, failModelJob, modelJobClaimed, type ModelJobInput } from '../src/zero/kernel/projectModelJob.ts';
import { appendAutomationRun } from '../src/zero/kernel/projectReviewScheduler.ts';

/** Raised only before the provider dispatch, never to reinterpret a timeout. */
export class StudioModelDispatchBlocked extends Error {}

type State = { projects: StudioProject[]; automationRuns: AutomationRun[] };
type Request = { ownerId: string; projectId: string; projectVersion: number; projectUpdatedAt: string; query: unknown; confirmed: unknown };
type Result = { status: 200 | 202; run: AutomationRun; project?: StudioProject } | { status: 400 | 404 | 409 | 429 | 503; error: string };
/** Persist the single dispatch claim before inference. Only CAS writes are
 * retried; neither provider exceptions nor process restarts replay inference. */
export async function executePersistentStudioModel<T extends State>(request: Request, deps: {
  load: () => Promise<T>; save: (state: T) => Promise<void>; isConflict: (error: unknown) => boolean;
  select: (state: T, input: ModelJobInput) => Promise<string | undefined>;
  invoke: (state: T, input: ModelJobInput, modelId: string, runId: string) => Promise<{ modelId: string; text: string }>;
  now: () => string;
}): Promise<Result> {
  if (request.confirmed !== true || typeof request.query !== 'string') return { status: 400, error: 'Ausdrückliche Modellfreigabe erforderlich.' };
  const owned = (state: T) => (() => { const matches = state.projects.filter(p => p.id === request.projectId && p.ownerId === request.ownerId); return matches.length === 1 ? matches[0] : undefined; })();
  let claim: AutomationRun | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await deps.load(), project = owned(state);
    if (!project) return { status: 404, error: 'Projekt nicht gefunden.' };
    if (project.version !== request.projectVersion || project.updatedAt !== request.projectUpdatedAt) return { status: 409, error: 'Projektstand geändert.' };
    const input = modelJobInput(project, request.query);
    if (!input) return { status: 400, error: 'Modellbefehl oder Bildquelle ungültig.' };
    const matches = state.automationRuns.filter(run => run.id === `model-${input.planDigest}`);
    if (matches.length > 1) return { status: 409, error: 'Auftragskennung nicht eindeutig.' };
    const existing = matches[0];
    if (existing) {
      if (existing.execution?.ownerId !== request.ownerId || existing.execution?.kind !== 'studio-model-v1' || existing.execution.modelPlanDigest !== input.planDigest) return { status: 409, error: 'Auftragskennung nicht eindeutig.' };
      return { status: existing.status === 'läuft' ? 202 : 200, run: existing, project };
    }
    const claimed = state.automationRuns.filter(modelJobClaimed);
    if (claimed.length >= 8 || claimed.filter(run => run.execution?.ownerId === request.ownerId).length >= 2) return { status: 429, error: 'Zu viele unaufgelöste Modellaufträge. Keine neue Inferenz.' };
    const modelId = await deps.select(state, input);
    if (!modelId) return { status: 503, error: 'Kein bestätigtes kostenloses Modell verfügbar. Kein Provider-Aufruf.' };
    const next = makeModelClaim(project, input, request.query, modelId, deps.now());
    if (!next) return { status: 503, error: 'Modellvertrag ungültig.' };
    state.automationRuns = appendAutomationRun(state.automationRuns, next);
    try { await deps.save(state); claim = next; break; }
    catch (error) { if (!deps.isConflict(error) || attempt === 3) throw error; }
  }
  if (!claim) return { status: 409, error: 'Auftrag konnte nicht reserviert werden.' };
  const state = await deps.load(), project = owned(state);
  const matching = state.automationRuns.filter(run => run.id === claim!.id);
  const stored = matching.length === 1 ? matching[0] : undefined;
  const input = stored && stored.execution?.modelClaimToken === claim.execution?.modelClaimToken && stored.steps?.[0]?.modelId === claim.steps[0].modelId && validModelClaim(stored, project);
  // Even an ambiguous adapter exception preserves the durable claim. A GET or
  // repeated POST can inspect it, but never start a second request.
  let result: { modelId: string; text: string } | undefined;
  if (input) {
    try { result = await deps.invoke(state, input, claim.steps[0].modelId, claim.id); }
    catch (error) {
      if (!(error instanceof StudioModelDispatchBlocked)) return { status: 202, run: claim, project };
    }
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const fresh = await deps.load(), currentProject = owned(fresh);
    const matching = fresh.automationRuns.filter(run => run.id === claim!.id);
    const current = matching.length === 1 ? matching[0] : undefined;
    if (!current || !modelJobClaimed(current) || current.execution?.modelClaimToken !== claim.execution?.modelClaimToken || current.steps?.[0]?.modelId !== claim.steps[0].modelId) return { status: 409, error: 'Auftrag nicht mehr verfügbar. Kein erneuter Modellaufruf.' };
    const valid = validModelClaim(current, currentProject);
    const finished = valid && result ? completeModelJob(current, currentProject, result, deps.now()) : undefined;
    const terminal = finished ?? failModelJob(current, deps.now(), !valid);
    fresh.automationRuns = fresh.automationRuns.map(run => run === current ? terminal : run);
    try { await deps.save(fresh); return { status: 200, run: terminal, project: currentProject }; }
    catch (error) { if (!deps.isConflict(error) || attempt === 3) throw error; }
  }
  return { status: 409, error: 'Ergebnis konnte nicht gespeichert werden. Kein erneuter Modellaufruf.' };
}
