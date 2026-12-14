import { GEMINI_CAST_TTS_MODEL } from '../lib/sceneSpeech.ts';
import type { AutomationRun, StudioProject } from '../src/types/zero.ts';
import { modelJobInput, makeModelClaim, validModelClaim, completeModelJob, failModelJob, modelJobClaimed, unarchivedModelMediaFormat, historicalModelSource, currentModelJobInput, verifiedModelArtifact, readModelMediaArchive, type ModelJobInput, type StudioModelResult, type StudioJournalStatus } from '../src/zero/kernel/projectModelJob.ts';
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
  invoke: (state: T, input: ModelJobInput, modelId: string, runId: string) => Promise<StudioModelResult>;
  now: () => string;
}): Promise<Result> {
  if (request.confirmed !== true || typeof request.query !== 'string') return { status: 400, error: 'Ausdrückliche Modellfreigabe erforderlich.' };
  const owned = (state: T) => (() => { const matches = state.projects.filter(p => p.id === request.projectId); return matches.length === 1 && matches[0].ownerId === request.ownerId ? matches[0] : undefined; })();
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
      const e = existing.execution;
      const sameSource = e.projectId === project.id && e.projectVersion === project.version && e.projectUpdatedAt === project.updatedAt && e.query === request.query;
      const verified = sameSource && (existing.status === 'läuft' ? Boolean(validModelClaim(existing,project)) :
        existing.status === 'abgeschlossen' ? Boolean(readModelMediaArchive(existing) || verifiedModelArtifact(existing,project)) :
        existing.status === 'fehler' && Boolean(currentModelJobInput(existing,project)) && Boolean(existing.finishedAt) &&
          existing.steps.every(step=>step.status==='fehler' && step.artifact===undefined && step.checkpointDigest===undefined));
      if (!verified) return { status: 409, error: 'Gespeicherter Modellauftragsnachweis ungültig. Keine neue Inferenz.' };
      return { status: existing.status === 'läuft' ? 202 : 200, run: existing, project };
    }
    const claimed = state.automationRuns.filter(modelJobClaimed);
    if (claimed.length >= 8 || claimed.filter(run => run.execution?.ownerId === request.ownerId).length >= 2) return { status: 429, error: 'Zu viele unaufgelöste Modellaufträge. Keine neue Inferenz.' };
    if (input.command.mode === 'image' && state.automationRuns.filter(run => unarchivedModelMediaFormat(run) === 'jpg' ||
      (modelJobClaimed(run) && run.steps?.[0]?.modelId === 'flux-1-schnell-free')).length >= 4) {
      return { status: 429, error: 'Speichergrenze für persistente Bildaufträge erreicht. Keine neue Inferenz.' };
    }
    if (input.command.mode === 'speech' && state.automationRuns.filter(run => unarchivedModelMediaFormat(run) === 'wav' ||
      (modelJobClaimed(run) && run.steps?.[0]?.modelId === GEMINI_CAST_TTS_MODEL)).length >= 4) {
      return { status: 429, error: 'Speichergrenze für persistente Sprachaufträge erreicht. Keine neue Inferenz.' };
    }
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
  let result: StudioModelResult | undefined;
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
    // Only an already dispatched result may use a historical source projection.
    // Pre-dispatch still requires the exact current revision. Never recover a
    // deleted/foreign project or changed vision image by inventing its bytes.
    const completionSource = validModelClaim(current,currentProject) ? currentProject : result && input ? historicalModelSource(current,currentProject) : undefined;
    const valid = validModelClaim(current, completionSource);
    const finished = valid && result ? completeModelJob(current, completionSource, result, deps.now()) : undefined;
    const terminal = finished ?? failModelJob(current, deps.now(), !valid);
    fresh.automationRuns = fresh.automationRuns.map(run => run === current ? terminal : run);
    try { await deps.save(fresh); return { status: 200, run: terminal, project: currentProject }; }
    catch (error) { if (!deps.isConflict(error) || attempt === 3) throw error; }
  }
  return { status: 409, error: 'Ergebnis konnte nicht gespeichert werden. Kein erneuter Modellaufruf.' };
}

/** Explicit reconciliation, never inference. Only a definitive FAILED receipt
 * can release a reservation. SUCCEEDED without result bytes is not delivery. */
export async function reconcilePersistentStudioModel<T extends State>(ownerId: string, runId: string, deps: {
  load: () => Promise<T>; save: (state: T) => Promise<void>; isConflict: (error: unknown) => boolean;
  lookup: (input: ModelJobInput, modelId: string, ownerId: string, runId: string) => Promise<StudioJournalStatus>;
  now: () => string;
}, historical = false): Promise<{ status: 200 | 202; journal: StudioJournalStatus; run: AutomationRun; state: T } | { status: 404 | 409; error: string }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await deps.load();
    const runs = state.automationRuns.filter(run => run.id === runId);
    const run = runs.length === 1 && runs[0].execution?.ownerId === ownerId ? runs[0] : undefined;
    if (!run?.execution || !modelJobClaimed(run)) return { status: 404, error: 'Offener Modellauftrag nicht gefunden.' };
    const projects = state.projects.filter(project => project.id === run.execution!.projectId);
    const project = projects.length === 1 && projects[0].ownerId === ownerId ? projects[0] : undefined;
    const input = validModelClaim(run, historical ? historicalModelSource(run,project) : project);
    if (!input) return { status: 409, error: 'Auftrag oder Quellenstand nicht eindeutig bestätigt. Keine Wiederholung.' };
    const journal = await deps.lookup(input, run.steps[0].modelId, ownerId, run.id);
    if (journal !== 'FAILED') return { status: 202, journal, run, state };
    const terminal = failModelJob(run, deps.now());
    terminal.steps[0].outputSummary = 'Providerjournal bestätigt fehlgeschlagene HTTP-Anfrage. Keine Wiederholung.';
    state.automationRuns = state.automationRuns.map(item => item === run ? terminal : item);
    try { await deps.save(state); return { status: 200, journal, run: terminal, state }; }
    catch (error) { if (!deps.isConflict(error) || attempt === 3) throw error; }
  }
  return { status: 409, error: 'Auftragsstand geändert. Keine Wiederholung.' };
}
