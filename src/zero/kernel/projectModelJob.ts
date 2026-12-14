import { GEMINI_CAST_TTS_MODEL } from '../../../lib/sceneSpeech.ts';
import { inspectStudioSpeechWav } from '../../../server/studioSpeechWav.ts';
import { createHash, randomUUID } from 'node:crypto';
import { inspectFluxJpeg } from '../../../server/fluxImage.ts';
import { MAX_STUDIO_MODEL_IMAGE_BYTES } from '../studio/projectModelCommand.ts';
import type { AutomationRun, AutomationArtifact, StudioProject, StudioWorkspaceTask } from '../../types/zero.ts';
import { projectImageSource } from '../studio/projectImageDelivery.ts';
import { STUDIO_MODEL_KIND, STUDIO_MODEL_RESULT_HEADER, readStudioModelCommand, readStudioModelResult, studioModelPlanIdentity, type StudioModelImageIdentity } from '../studio/projectModelCommand.ts';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const modelPattern = /^(?:cloudflare-glm-4\.7-flash|cloudflare-moondream-3\.1-9b-a2b|flux-1-schnell-free|gemini-3\.8-flash-lite-tts|opencode\/[a-z0-9.-]{1,128})$/u;
export function modelJobInput(project: StudioProject, query: unknown) {
  const command = readStudioModelCommand(query);
  if (!command || typeof query !== 'string' || !project.ownerId) return;
  try {
    const image = command.mode === 'vision' ? projectImageSource(project, `Archivbild: ${command.assetId}`) : undefined;
    const imageIdentity: StudioModelImageIdentity | undefined = image && [image.assetId, image.mime, image.byteLength, createHash('sha256').update(Buffer.from(image.encoded, 'base64')).digest('hex')];
    const planDigest = digest(studioModelPlanIdentity(project, query, imageIdentity));
    return { command, planDigest, imageDataUrl: image && `data:${image.mime};base64,${image.encoded}` };
  } catch { return; }
}
export type ModelJobInput = NonNullable<ReturnType<typeof modelJobInput>>;
export function isModelJob(run: AutomationRun) { return run.execution?.kind === STUDIO_MODEL_KIND; }
export function modelJobClaimed(run: AutomationRun) { return isModelJob(run) && run.status === 'läuft'; }

/** A generic binary result occupies its storage slot until explicit archival.
 * Retention is conservative: malformed bytes or a conflicting receipt must
 * not make an original disappear. Delivery still requires full verification. */
export function unarchivedModelMediaFormat(run: AutomationRun): 'jpg' | 'wav' | undefined {
  if (!isModelJob(run) || run.execution?.directorClip !== undefined || run.execution?.directorRole !== undefined) return undefined;
  const format = run.steps?.[0]?.artifact?.format;
  return format === 'jpg' || format === 'wav' ? format : undefined;
}

/** Only an explicitly deleted, server-owned project may release its own
 * retained binary results. Keep open provider claims and archived receipts;
 * neither a missing source nor a failed ownership check authorizes cleanup. */
export function removeDeletedProjectModelMedia(runs: readonly AutomationRun[], deleted: Pick<StudioProject, 'id' | 'ownerId'>): AutomationRun[] {
  const { id, ownerId } = deleted;
  if (!id || !ownerId) return [...runs];
  return runs.filter(run => !(run.execution?.ownerId === ownerId && run.execution.projectId === id &&
    (run.status === 'abgeschlossen' || run.status === 'fehler' || run.status === 'abgebrochen') &&
    unarchivedModelMediaFormat(run) !== undefined));
}
function matchingModel(mode: ModelJobInput['command']['mode'], modelId: string) {
  return modelPattern.test(modelId) && (mode === 'speech' ? modelId === GEMINI_CAST_TTS_MODEL : mode === 'image' ? modelId === 'flux-1-schnell-free' : mode === 'vision' ? modelId === 'cloudflare-moondream-3.1-9b-a2b' : modelId !== 'cloudflare-moondream-3.1-9b-a2b' && modelId !== 'flux-1-schnell-free' && modelId !== GEMINI_CAST_TTS_MODEL);
}
export function makeModelClaim(project: StudioProject, input: ModelJobInput, query: string, modelId: string, now: string): AutomationRun | undefined {
  if (!project.ownerId || !matchingModel(input.command.mode, modelId) || !Number.isSafeInteger(project.version) || project.version < 1 || !Number.isFinite(Date.parse(project.updatedAt))) return;
  return { id: `model-${input.planDigest}`, goal: 'Modellauftrag · ' + project.title.slice(0, 120), status: 'läuft', createdAt: now,
    execution: { kind: STUDIO_MODEL_KIND, ownerId: project.ownerId, projectId: project.id, projectVersion: project.version, projectUpdatedAt: project.updatedAt, query, modelPlanDigest: input.planDigest, modelClaimToken: randomUUID() },
    steps: [
      { id: 'model', title: 'Bestätigten Modellauftrag ausführen', module: 'model.explicit', modelId, status: 'läuft', requiresConfirmation: false, outputSummary: 'Start reserviert. Bei unbekanntem Status keine erneute Inferenz.' },
      { id: 'verify', title: 'Modellergebnis technisch bestätigen', module: 'evolution.model-result', modelId: 'repository', status: 'wartend', requiresConfirmation: false },
    ] };
}
export function currentModelJobInput(run: AutomationRun, project: StudioProject | undefined): ModelJobInput | undefined {
  const e = run.execution;
  if (!project || e?.kind !== STUDIO_MODEL_KIND || e.ownerId !== project.ownerId || e.projectId !== project.id || e.projectVersion !== project.version || e.projectUpdatedAt !== project.updatedAt ||
      e.directorClip !== undefined || e.directorRole !== undefined || e.modelMediaArchive !== undefined || e.sharedKnowledge !== undefined || e.knowledgeDigest !== undefined || e.scorePlanDigest !== undefined || e.creativePlanDigest !== undefined || e.recoveryVersion !== undefined || typeof e.modelClaimToken !== 'string' || !/^[a-f0-9-]{36}$/u.test(e.modelClaimToken) ||
      run.recoverySourceId !== undefined || run.recoverySuccessorId !== undefined || run.recoveryRetainedSteps !== undefined) return;
  const input = modelJobInput(project, e.query);
  if (!input || input.planDigest !== e.modelPlanDigest || run.id !== `model-${input.planDigest}` || !Array.isArray(run.steps) || run.steps.length !== 2) return;
  const [model, verify] = run.steps;
  if (!model || !verify || model.id !== 'model' || model.module !== 'model.explicit' || !matchingModel(input.command.mode, model.modelId) || model.requiresConfirmation !== false ||
      verify.id !== 'verify' || verify.module !== 'evolution.model-result' || verify.modelId !== 'repository' || verify.requiresConfirmation !== false ||
      model.recoveryAttempts !== undefined || verify.recoveryAttempts !== undefined || verify.artifact !== undefined) return;
  return input;
}
/** Reconstruct only the recorded revision of a still-owned project. Generic
 * explicit commands contain no implicit screenplay/memory input. For vision,
 * the original image bytes must still match the recorded plan digest. This
 * read-only projection is never a dispatch authorization or a project update. */
export function historicalModelSource(run: AutomationRun, project: StudioProject | undefined | null): StudioProject | undefined {
  const e = run.execution;
  if (!project || !e || !project.ownerId || e.ownerId !== project.ownerId || e.projectId !== project.id ||
      !Number.isSafeInteger(e.projectVersion) || e.projectVersion < 1 || !Number.isSafeInteger(project.version) || project.version < e.projectVersion ||
      typeof e.projectUpdatedAt !== 'string' || e.projectUpdatedAt.length > 64 || !Number.isFinite(Date.parse(e.projectUpdatedAt)) ||
      typeof project.updatedAt !== 'string' || !Number.isFinite(Date.parse(project.updatedAt)) || Date.parse(project.updatedAt) < Date.parse(e.projectUpdatedAt) ||
      (project.version === e.projectVersion && project.updatedAt === e.projectUpdatedAt)) return;
  const original = { ...project, version: e.projectVersion, updatedAt: e.projectUpdatedAt };
  return currentModelJobInput(run, original) ? original : undefined;
}
export function validModelClaim(run: AutomationRun, project: StudioProject | undefined) {
  const input = currentModelJobInput(run, project);
  const [model, verify] = run.steps ?? [];
  return input && run.status === 'läuft' && run.finishedAt === undefined && model.status === 'läuft' && verify.status === 'wartend' &&
    model.artifact === undefined && model.checkpointDigest === undefined && verify.checkpointDigest === undefined && model.failureCode === undefined && verify.failureCode === undefined ? input : undefined;
}
function resultDigest(run: AutomationRun, artifact: AutomationArtifact) {
  return digest([STUDIO_MODEL_KIND, run.id, run.execution!.modelPlanDigest, run.execution!.modelClaimToken, run.steps[0].modelId, artifact.format, artifact.text]);
}
export type StudioJournalStatus = 'FAILED' | 'SUCCEEDED' | 'UNKNOWN' | 'RESERVED' | 'NOT_FOUND';
export type StudioModelResult = { modelId: string; text: string; imageDataUrl?: undefined; audioDataUrl?: undefined }
  | { modelId: string; imageDataUrl: string; text?: undefined; audioDataUrl?: undefined }
  | { modelId: string; audioDataUrl: string; text?: undefined; imageDataUrl?: undefined };
function validImageBytes(encoded: string): boolean {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(MAX_STUDIO_MODEL_IMAGE_BYTES / 3) * 4) return false;
  try {
    const bytes = Buffer.from(encoded, 'base64');
    const { width, height } = inspectFluxJpeg(encoded);
    return bytes.length <= MAX_STUDIO_MODEL_IMAGE_BYTES && bytes.toString('base64') === encoded && width <= 2048 && height <= 2048;
  } catch { return false; }
}
/** An adapter returned a result. Only technical integrity is certified, not truth or code correctness. */
export function completeModelJob(run: AutomationRun, project: StudioProject | undefined, result: StudioModelResult, now: string): AutomationRun | undefined {
  const input = validModelClaim(run, project);
  if (!input || !result || result.modelId !== run.steps[0].modelId) return;
  let artifact: AutomationArtifact;
  if (input.command.mode === 'speech') {
    const prefix = 'data:audio/wav;base64,';
    if (result.text !== undefined || result.imageDataUrl !== undefined || typeof result.audioDataUrl !== 'string' || !result.audioDataUrl.startsWith(prefix)) return;
    const encoded = result.audioDataUrl.slice(prefix.length);
    try { inspectStudioSpeechWav(encoded); } catch { return; }
    artifact = { format: 'wav', text: encoded };
  } else if (input.command.mode === 'image') {
    const prefix = 'data:image/jpeg;base64,';
    if (result.text !== undefined || result.audioDataUrl !== undefined || typeof result.imageDataUrl !== 'string' || !result.imageDataUrl.startsWith(prefix)) return;
    const encoded = result.imageDataUrl.slice(prefix.length);
    if (!validImageBytes(encoded)) return;
    artifact = { format: 'jpg', text: encoded };
  } else {
    if (result.imageDataUrl !== undefined || result.audioDataUrl !== undefined || typeof result.text !== 'string' || result.text.length > 30000) return;
    artifact = { format: 'txt', text: `${STUDIO_MODEL_RESULT_HEADER}\nModell: ${result.modelId}\nAufgabe: ${input.command.mode}\n\n${result.text.trim()}` };
    if (!readStudioModelResult(artifact.text) || Buffer.byteLength(artifact.text) > 48 * 1024) return;
  }
  const checkpointDigest = resultDigest(run, artifact);
  return { ...run, status: 'abgeschlossen', finishedAt: now, steps: [
    { ...run.steps[0], status: 'erfolgreich', artifact, checkpointDigest, outputSummary: artifact.format === 'wav' ? 'Sprachaufnahme gespeichert.' : artifact.format === 'jpg' ? 'JPEG-Ergebnis gespeichert.' : 'Modellantwort gespeichert.' },
    { ...run.steps[1], status: 'erfolgreich', checkpointDigest, outputSummary: artifact.format === 'wav' ? 'Modellkennung, PCM-WAV und hörbares Signal bestätigt. Aussprache nicht fachlich geprüft.' : artifact.format === 'jpg' ? 'Modellkennung, JPEG-Struktur und Bytes bestätigt. Browserdekodierung erforderlich.' : 'Modellkennung und Ergebnisbytes bestätigt. Inhalt nicht fachlich verifiziert.' },
  ] };
}
export function failModelJob(run: AutomationRun, now: string, stale = false): AutomationRun {
  return { ...run, status: 'fehler', finishedAt: now, steps: run.steps.map(step => ({ ...step, status: 'fehler', artifact: undefined, checkpointDigest: undefined,
    failureCode: stale ? 'stale-input' : 'quality', outputSummary: stale ? 'Projektstand geändert. Kein Ergebnis freigegeben.' : 'Modellergebnis nicht technisch bestätigt. Keine automatische Wiederholung.' })) };
}
export function verifiedModelArtifact(run: AutomationRun, project: StudioProject | undefined): AutomationArtifact | undefined {
  const input = currentModelJobInput(run, project);
  if (!input || run.status !== 'abgeschlossen' || !run.finishedAt) return;
  const [model, verify] = run.steps;
  const artifact = model.artifact;
  if (model.status !== 'erfolgreich' || verify.status !== 'erfolgreich' || model.failureCode !== undefined || verify.failureCode !== undefined ||
      !artifact || artifact.memoryRefs !== undefined || typeof artifact.text !== 'string') return;
  if (input.command.mode === 'speech') {
    if (artifact.format !== 'wav') return;
    try { inspectStudioSpeechWav(artifact.text); } catch { return; }
  } else if (input.command.mode === 'image') {
    if (artifact.format !== 'jpg' || !validImageBytes(artifact.text)) return;
  } else {
    if (artifact.format !== 'txt' || Buffer.byteLength(artifact.text) > 48 * 1024) return;
    const result = readStudioModelResult(artifact.text);
    if (!result || result.modelId !== model.modelId || result.mode !== input.command.mode) return;
  }
  if (model.checkpointDigest !== resultDigest(run, artifact) || verify.checkpointDigest !== model.checkpointDigest) return;
  return artifact;
}
type MediaReceipt = NonNullable<NonNullable<AutomationRun['execution']>['modelMediaArchive']>;
const receiptFields = (receipt: Omit<MediaReceipt, 'receiptDigest'>) => [receipt.format, receipt.sha256, receipt.byteLength, receipt.targetProjectId, receipt.assetId, receipt.requestDigest, receipt.assetDigest];
const hex = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
function mediaReceiptDigest(run: AutomationRun, receipt: Omit<MediaReceipt, 'receiptDigest'>) {
  return digest(['studio-model-archive-v1', run.id, run.execution?.ownerId, run.execution?.projectId, run.execution?.projectVersion, run.execution?.projectUpdatedAt, run.execution?.query, run.execution?.modelPlanDigest, run.execution?.modelClaimToken, run.steps[0]?.checkpointDigest, ...receiptFields(receipt)]);
}
/** A historical receipt, not proof the destination still contains the asset. */
export function readModelMediaArchive(run: AutomationRun): MediaReceipt | undefined {
  const e = run.execution, r = e?.modelMediaArchive;
  if (!r || !e || e.kind !== STUDIO_MODEL_KIND || e.directorClip || e.directorRole || run.status !== 'abgeschlossen' || !run.finishedAt ||
      !hex(e.modelPlanDigest) || run.id !== `model-${e.modelPlanDigest}` || typeof e.modelClaimToken !== 'string' || !/^[a-f0-9-]{36}$/u.test(e.modelClaimToken) || !Array.isArray(run.steps) || run.steps.length !== 2) return;
  const [model, verify] = run.steps;
  if (!model || !verify || model.id !== 'model' || model.module !== 'model.explicit' || verify.id !== 'verify' || verify.module !== 'evolution.model-result' ||
      model.status !== 'erfolgreich' || verify.status !== 'erfolgreich' || model.artifact !== undefined || verify.artifact !== undefined ||
      model.failureCode !== undefined || verify.failureCode !== undefined || !hex(model.checkpointDigest) || verify.checkpointDigest !== model.checkpointDigest ||
      !['jpg', 'wav'].includes(r.format) || !hex(r.sha256) || !hex(r.requestDigest) || !hex(r.assetDigest) ||
      !Number.isSafeInteger(r.byteLength) || r.byteLength < 1 || r.byteLength > MAX_STUDIO_MODEL_IMAGE_BYTES ||
      typeof r.targetProjectId !== 'string' || !r.targetProjectId || r.targetProjectId.length > 128 || typeof r.assetId !== 'string' || !r.assetId || r.assetId.length > 128) return;
  const command = readStudioModelCommand(e.query);
  if (r.format === 'jpg' ? command?.mode !== 'image' || model.modelId !== 'flux-1-schnell-free' : command?.mode !== 'speech' || model.modelId !== GEMINI_CAST_TTS_MODEL) return;
  return r.receiptDigest === mediaReceiptDigest(run, r) ? r : undefined;
}
/** Call only with verified, byte-identical destination media. Never release a
 * pending source result; historical sources require the explicit recovery path. */
export function archiveModelMediaResult(run: AutomationRun, source: StudioProject, receipt: Omit<MediaReceipt, 'receiptDigest'>, historical = false): AutomationRun | undefined {
  const artifact = verifiedModelArtifact(run, historical ? historicalModelSource(run, source) : source);
  if (!artifact || artifact.format !== receipt.format) return;
  const bytes = Buffer.from(artifact.text, 'base64');
  if (bytes.length !== receipt.byteLength || createHash('sha256').update(bytes).digest('hex') !== receipt.sha256) return;
  const next: AutomationRun = { ...run, execution: { ...run.execution!, modelMediaArchive: { ...receipt, receiptDigest: mediaReceiptDigest(run, receipt) } },
    steps: [{ ...run.steps[0], artifact: undefined, outputSummary: 'Originalbytes im Zielprojekt archiviert; doppelte Auftragskopie freigegeben.' }, { ...run.steps[1] }] };
  return readModelMediaArchive(next) ? next : undefined;
}
export function presentModelJob(run: AutomationRun, project?: StudioProject): AutomationRun {
  if (!isModelJob(run)) return run;
  const { query: _query, modelPlanDigest: _plan, modelClaimToken: _token, directorClip: clip, directorRole: role, modelMediaArchive: _mediaArchive, ...execution } = run.execution!;
  if (clip || role) return { ...run, execution, steps: run.steps.map(({artifact: _artifact, checkpointDigest: _checkpoint, ...step})=>step) };
  const historic = run.status === 'abgeschlossen' && Boolean(verifiedModelArtifact(run, historicalModelSource(run, project)));
  const invalid = run.status === 'abgeschlossen' && !readModelMediaArchive(run) && !verifiedModelArtifact(run, project) && !historic;
  return { ...run, execution, ...(invalid && { status: 'fehler' as const }), steps: run.steps.map(({ artifact: _artifact, checkpointDigest: _checkpoint, ...step }) => ({ ...step,
    ...(invalid && { status: 'fehler' as const, outputSummary: 'Quellen oder Ergebnisnachweis geändert.' }), ...(historic && {outputSummary:'Historischer Modellstand. Nur ausdrückliche Wiederherstellung, keine aktuelle Freigabe.'}) })) };
}
export function modelWorkspaceTask(run: AutomationRun, project: StudioProject): StudioWorkspaceTask | undefined {
  const execution = run.execution;
  if (!execution || execution.kind !== STUDIO_MODEL_KIND || !project.ownerId || !Array.isArray(run.steps) || execution.ownerId !== project.ownerId || execution.projectId !== project.id || !['läuft', 'abgeschlossen', 'fehler'].includes(run.status)) return;
  const clip = execution.directorClip, role=execution.directorRole, archived = readModelMediaArchive(run);
  // Clip receipts are historical task status, not generic downloadable artifacts.
  const current = role ? project.version===execution.projectVersion&&project.updatedAt===execution.projectUpdatedAt : clip ? project.version === execution.projectVersion && project.updatedAt === execution.projectUpdatedAt && project.scenes.some(s=>s.id===clip.sceneId) : Boolean(currentModelJobInput(run, project));
  const historical = !current && !role && !clip && !archived && Boolean(verifiedModelArtifact(run,historicalModelSource(run,project)) || validModelClaim(run,historicalModelSource(run,project)));
  const valid = role ? run.status==='abgeschlossen'&&Boolean(role.archive) : clip ? run.status === 'abgeschlossen' && Boolean(clip.archive) : Boolean(archived || verifiedModelArtifact(run, project) || (historical && run.status === 'abgeschlossen'));
  return { runId: run.id, projectId: project.id, projectTitle: project.title.slice(0,120), projectVersion: execution.projectVersion, projectUpdatedAt: execution.projectUpdatedAt,
    kind: STUDIO_MODEL_KIND, status: run.status === 'abgeschlossen' && !valid ? 'fehler' : run.status as StudioWorkspaceTask['status'],
    revision: digest([run.id, run.status, run.finishedAt, Array.isArray(run.steps) ? run.steps.map(step => [step?.id, step?.status, step?.checkpointDigest]) : null, clip?.eventId,...(role?[role.eventId]:[]), archived?.receiptDigest]), current,
    completedSteps: valid ? 2 : (clip?.eventId||role?.eventId) && run.status === 'läuft' ? 1 : 0, totalSteps: 2, canCancel: false, canResume: false, ...(clip && {directorClip:true as const}), ...(role&&{directorRole:true as const}), ...(archived && {modelMediaArchived:true as const}), ...(historical && {historicalModel:true as const}) };
}
