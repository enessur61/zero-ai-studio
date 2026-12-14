import { hasLocalAudioDeliveryOrigin, localAudioDeliveryModel } from '../src/zero/studio/projectMediaDelivery.ts';
import { nextProjectUpdatedAt } from '../lib/projectRevision.ts';
import { archiveModelMediaResult, readModelMediaArchive, verifiedModelArtifact } from '../src/zero/kernel/projectModelJob.ts';
import { MAX_STUDIO_MEDIA_BATCH, readStudioModelCommand, type StudioMediaBatchItem as BatchItem, type StudioMediaBatchRequest as BatchRequest } from '../src/zero/studio/projectModelCommand.ts';
import { GEMINI_CAST_TTS_MODEL, spokenGermanText } from '../lib/sceneSpeech.ts';
import { actorDirectionForLine, narratorDirectionForLine, roleSynthesisDirection } from '../lib/narratorDirection.ts';
import { geminiRoleArchiveLabel } from '../src/zero/memory/geminiRoleArchive.ts';
import { inspectStudioSpeechWav } from './studioSpeechWav.ts';
import { createHash } from 'node:crypto';
import { inspectFluxJpeg } from './fluxImage.ts';
import type { AutomationRun, ProjectAsset, StudioProject } from '../src/types/zero.ts';
import { verifiedStudioDelivery } from '../src/zero/kernel/projectReviewScheduler.ts';
import { inspectGeneratedStudioWav } from '../lib/studioWavQuality.ts';
import { verifyStudioScore, STUDIO_SCORE_SECONDS } from '../lib/studioScore.ts';
import { SCENE_SOUND_DURATION_SEC, SCENE_SOUND_SAMPLE_RATE } from '../lib/sceneSound.ts';

type TransferState = { automationRuns: readonly AutomationRun[]; projects: readonly StudioProject[] };
type TransferError = { status: 400 | 404 | 409 | 413; error: string };
type TransferSuccess = { status: 200 | 201; project: StudioProject; asset: ProjectAsset; reused: boolean; archivedRun?: AutomationRun; archived?: true };
const fail = (status: TransferError['status'], error: string): TransferError => ({ status, error });
const MAX_PROJECT_ASSET_METADATA_BYTES = 20 * 1024 * 1024;
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(value);
const date = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const assetIdentity = (asset: ProjectAsset) => hash([asset.id, asset.type, asset.modelId, asset.url, asset.sourceText, asset.voiceLabel]);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

/** A verified, explicit transfer using the existing project asset model.
 * The ordinary copy path preserves the original run; explicit release removes
 * only its redundant result bytes. Existing media and snapshots are retained.
 * Callers save the result through the existing optimistic DB revision. */
export function adoptStudioDeliveryAudio(state: TransferState, ownerId: string, runId: string,
  request: unknown, assetId: string, now: string): Promise<TransferError | TransferSuccess> {
  return adoptStudioDeliveryMedia(state, ownerId, runId, request, assetId, now, 'wav');
}
export function adoptStudioDeliveryImage(state: TransferState, ownerId: string, runId: string,
  request: unknown, assetId: string, now: string): Promise<TransferError | TransferSuccess> {
  return adoptStudioDeliveryMedia(state, ownerId, runId, request, assetId, now, 'jpg');
}
async function adoptStudioDeliveryMedia(state: TransferState, ownerId: string, runId: string,
  request: unknown, assetId: string, now: string, format: 'wav' | 'jpg', batch?: { target: StudioProject; digest: string }): Promise<TransferError | TransferSuccess> {
  const body = request && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : {};
  if (!id(ownerId) || !id(runId) || !id(assetId) || !date(now) || body.confirmed !== true ||
      !id(body.projectId) || !Number.isSafeInteger(body.projectVersion) || Number(body.projectVersion) < 1 ||
      !date(body.projectUpdatedAt) || !digest(body.sha256) || (body.archiveAndRelease !== undefined && body.archiveAndRelease !== true) ||
      (body.historicalSource !== undefined && (body.historicalSource !== true || body.archiveAndRelease !== true)) ||
      Object.keys(body).some(key => !['confirmed', 'projectId', 'projectVersion', 'projectUpdatedAt', 'sha256', 'roleTarget', 'archiveAndRelease', 'historicalSource'].includes(key))) {
    return fail(400, 'Ausdrückliche Medienfreigabe, Zielrevision und Dateinachweis erforderlich.');
  }
  const runs = state.automationRuns.filter(run => run.id === runId);
  const owned = (projectId: string) => {
    const matches = state.projects.filter(project => project.id === projectId);
    return matches.length === 1 && matches[0].ownerId === ownerId ? matches[0] : undefined;
  };
  const run = runs.length === 1 && runs[0].execution?.ownerId === ownerId ? runs[0] : undefined;
  const originalTarget = owned(body.projectId);
  // Batch staging can extend only the already verified target asset list. All
  // source jobs continue to see the original, unchanged database revision.
  const target = batch && originalTarget && batch.target.id === originalTarget.id &&
    batch.target.ownerId === originalTarget.ownerId && batch.target.version === originalTarget.version ? batch.target : originalTarget;
  if (!run?.execution || !originalTarget || !target) return fail(404, 'Produktionsresultat oder Zielprojekt nicht gefunden.');
  const sourceMatches = state.projects.filter(project => project.id === run.execution!.projectId);
  const source = sourceMatches.length === 1 && sourceMatches[0].ownerId === ownerId ? sourceMatches[0] : undefined;
  // An exact committed receipt can acknowledge a surviving owned destination
  // after explicit source deletion. A conflicting or foreign source is not
  // equivalent to an absent source; never disclose or transfer in that case.
  if (sourceMatches.length !== 0 && !source) return fail(404, 'Produktionsresultat oder Zielprojekt nicht gefunden.');
  const release = body.archiveAndRelease === true;
  const historical = body.historicalSource === true;
  const roleRequest = body.roleTarget === undefined ? undefined : body.roleTarget && typeof body.roleTarget === 'object' && !Array.isArray(body.roleTarget) ? body.roleTarget as Record<string, unknown> : null;
  if (roleRequest === null || (roleRequest && (!id(roleRequest.sceneId) || !Number.isSafeInteger(roleRequest.turnIndex) || Number(roleRequest.turnIndex) < 0 || Object.keys(roleRequest).some(key => key !== 'sceneId' && key !== 'turnIndex')))) return fail(400, 'Ungültige Rollenfreigabe.');
  const requestDigest = hash([runId, ownerId, format, body.projectId, body.projectVersion, body.projectUpdatedAt, body.sha256, roleRequest && [roleRequest.sceneId, roleRequest.turnIndex], ...(historical ? ['historical-source'] : []), ...(batch ? [batch.digest] : [])]);
  const prior = readModelMediaArchive(run);
  if (prior) {
    // Lost HTTP acknowledgement: only replay the exact explicit transfer and
    // only while the original destination asset is still present and unchanged.
    if (!release || prior.requestDigest !== requestDigest || prior.targetProjectId !== target.id || prior.format !== format || prior.sha256 !== body.sha256 || !Array.isArray(target.assets)) return fail(409, 'Resultat bereits archiviert. Keine erneute Übernahme.');
    const matches = target.assets.filter(asset => asset.id === prior.assetId);
    if (matches.length !== 1 || assetIdentity(matches[0]) !== prior.assetDigest) return fail(409, 'Zielaufnahme nicht mehr bestätigt. Keine Wiederholung.');
    const prefix = format === 'jpg' ? 'data:image/jpeg;base64,' : 'data:audio/wav;base64,';
    if ((historical || format==='jpg') && (matches[0].studioDelivery?.kind!=='studio-model-v1'||matches[0].studioDelivery.sha256!==prior.sha256)) return fail(409, 'Medienproduktionsnachweis nicht mehr bestätigt.');
    if (format==='jpg' && matches[0].sourceText!==readStudioModelCommand(run.execution.query)?.prompt) return fail(409, 'Bildproduktionsprompt nicht mehr bestätigt.');
    if (matches[0].type !== (format === 'jpg' ? 'image' : 'audio') || typeof matches[0].url !== 'string' || !matches[0].url.startsWith(prefix)) return fail(409, 'Zielaufnahme nicht mehr bestätigt.');
    const encoded = matches[0].url.slice(prefix.length), bytes = Buffer.from(encoded, 'base64');
    if (bytes.length !== prior.byteLength || bytes.toString('base64') !== encoded || createHash('sha256').update(bytes).digest('hex') !== prior.sha256) return fail(409, 'Zielaufnahme nicht mehr bestätigt.');
    return { status: 200, project: target, asset: matches[0], reused: true, archived: true };
  }
  // Only an already committed, verified receipt may omit the source. Never
  // reconstruct source bytes, revive orphaned results or perform a new copy.
  if (!source) return fail(404, 'Produktionsresultat oder Zielprojekt nicht gefunden.');
  if (release && (run.execution.kind !== 'studio-model-v1' || run.execution.directorClip || run.execution.directorRole)) return fail(400, 'Auftragskopie darf nur für generische bestätigte Modellmedien freigegeben werden.');
  if (originalTarget.version !== body.projectVersion || originalTarget.updatedAt !== body.projectUpdatedAt) {
    return fail(409, 'Zielprojekt geändert. Bitte neu laden.');
  }
  let delivery: ReturnType<typeof verifiedStudioDelivery>;
  try { delivery = verifiedStudioDelivery(run, source, ownerId, undefined, historical); }
  catch { return fail(409, 'Gespeicherter Produktionsprüfpunkt ist ungültig.'); }
  const file = delivery?.files.find(item => item.format === format);
  if (!delivery || !file || file.sha256 !== body.sha256) return fail(409, 'Medienresultat nicht mehr bestätigt. Bitte neu abrufen.');
  const music = delivery.kind === 'studio-score-v1';
  const image = format === 'jpg';
  const speech = format === 'wav' && delivery.kind === 'studio-model-v1' ? readStudioModelCommand(run.execution.query) : undefined;
  if (format === 'wav' && delivery.kind === 'studio-model-v1' && speech?.mode !== 'speech') return fail(409, 'Sprachquellnachweis fehlt.');
  let voiceLabel = speech && `StudioSpeech:${speech.voice}:${speech.direction}`;
  const imageCommand = image && delivery.kind === 'studio-model-v1' ? readStudioModelCommand(run.execution.query) : undefined;
  if (image && imageCommand?.mode !== 'image') return fail(409, 'Bildquellnachweis fehlt.');
  let sourceText = speech?.prompt ?? imageCommand?.prompt;
  if (body.roleTarget !== undefined) {
    // Explicit, read-only binding to the existing Director archive identity.
    // Never edit speechTurns or guess a role from the generated audio alone.
    const role = body.roleTarget && typeof body.roleTarget === 'object' && !Array.isArray(body.roleTarget) ? body.roleTarget as Record<string, unknown> : undefined;
    if (!speech || !role || !id(role.sceneId) || !Number.isSafeInteger(role.turnIndex) || Number(role.turnIndex) < 0 ||
        Object.keys(role).some(key => key !== 'sceneId' && key !== 'turnIndex')) return fail(400, 'Ausdrückliche gültige Rollenfreigabe erforderlich.');
    if (!Array.isArray(target.scenes) || !Array.isArray(target.characterIds)) return fail(409, 'Zielprojektrollen sind ungültig.');
    const scenes = target.scenes.filter(scene => scene?.id === role.sceneId);
    const scene = scenes.length === 1 ? scenes[0] : undefined;
    const turn = Array.isArray(scene?.speechTurns) ? scene.speechTurns[Number(role.turnIndex)] : undefined;
    if (!scene || !turn || target.directorVoice !== 'gemini' || target.status === 'Exportiert' || turn.audioAssetId ||
        typeof turn.text !== 'string' || !turn.geminiVoice || turn.geminiVoice !== speech.voice || spokenGermanText(turn.text) !== speech.prompt ||
        (turn.speakerId !== 'narrator' && !target.characterIds.includes(turn.speakerId))) return fail(409, 'Filmrolle oder Rollenstimme passt nicht zum bestätigten Sprachauftrag.');
    try {
      const direction = roleSynthesisDirection(target.directorInput?.rolePerformanceVersion, turn.performance,
        turn.speakerId === 'narrator' ? narratorDirectionForLine(target.genre, scene, turn.text) : actorDirectionForLine(scene, turn.text));
      if (direction !== speech.direction) return fail(409, 'Gespeicherte Rollenregie passt nicht zum bestätigten Sprachauftrag.');
      sourceText = turn.text;
      voiceLabel = await geminiRoleArchiveLabel({ projectId: target.id, speakerId: turn.speakerId, text: turn.text, spoken: speech.prompt, voice: speech.voice, direction });
    } catch { return fail(409, 'Filmrollenidentität konnte nicht bestätigt werden.'); }
  }
  let speechDuration: number | undefined;
  const type = image ? 'image' as const : music ? 'music' as const : 'audio' as const;
  const bytes = Buffer.from(file.text, 'base64');
  try {
    // Verify the exact persisted bytes, not browser-supplied content or labels.
    if (bytes.length !== file.byteLength || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('Dateinachweis');
    if (image) inspectFluxJpeg(file.text);
    else {
      const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/wav' });
      if (speech) speechDuration = inspectStudioSpeechWav(file.text).durationSec;
      else if (music) await verifyStudioScore(blob);
      else await inspectGeneratedStudioWav(blob, { frames: SCENE_SOUND_SAMPLE_RATE * SCENE_SOUND_DURATION_SEC,
        channels: 1, sampleRate: SCENE_SOUND_SAMPLE_RATE });
    }
  } catch { return fail(409, 'Medienqualität nicht mehr bestätigt.'); }
  if (!Array.isArray(target.assets) || !Array.isArray(target.snapshots)) return fail(409, 'Zielprojektarchiv ist ungültig.');
  const url = `data:${image ? 'image/jpeg' : 'audio/wav'};base64,${file.text}`;
  const matching = target.assets.filter(asset => asset?.url === url);
  const existing = matching.find(asset => asset.type === type);
  const localModel = localAudioDeliveryModel(delivery.kind);
  const modelId = image ? 'flux-1-schnell-free' : speech ? GEMINI_CAST_TTS_MODEL : localModel;
  if (!modelId) return fail(409, 'Medienmodell nicht bestätigt.');
  if (localModel && matching.length && (matching.length !== 1 || !hasLocalAudioDeliveryOrigin(matching[0], delivery.kind, file.sha256))) {
    return fail(409, 'Gleiche lokale Audiobytes haben keinen eindeutigen Produktionsnachweis. Keine Überschreibung.');
  }
  if (image && matching.some(asset => asset.type !== 'image' || asset.modelId !== 'flux-1-schnell-free' ||
    (asset.sourceText !== undefined && asset.sourceText !== sourceText) ||
    (asset.studioDelivery !== undefined && (asset.studioDelivery.kind !== 'studio-model-v1' || asset.studioDelivery.sha256 !== file.sha256)))) {
    return fail(409, 'Gleiche Bildbytes haben widersprüchliche Produktionszuordnung. Keine Überschreibung.');
  }
  if (historical && existing && (existing.studioDelivery?.kind !== 'studio-model-v1' || existing.studioDelivery.sha256 !== file.sha256)) return fail(409, 'Vorhandenes Medium hat keinen passenden Produktionsnachweis. Historische Auftragskopie bleibt erhalten.');
  // A byte-identical legacy image is not necessarily a verified production
  // asset. Single and batch transfers must preserve the same prompt/proof
  // contract or the Director cannot reuse it after the result is released.
  if (existing && image && (existing.sourceText !== sourceText || existing.studioDelivery?.kind !== 'studio-model-v1' || existing.studioDelivery.sha256 !== file.sha256)) return fail(409, 'Vorhandenes Bild hat keinen passenden Produktionsnachweis. Keine Auftragskopie freigegeben.');
  if (release && matching.filter(asset=>asset.type===type).length>1) return fail(409, 'Mehrdeutige identische Zielmedien. Keine Auftragskopie freigegeben.');
  if (existing && target.assets.filter(asset => asset?.id === existing.id).length !== 1) return fail(409, 'Mehrdeutige Medienarchivkennung.');
  if (speech && target.assets.some(asset => asset?.url === url && (asset.type !== 'audio' || asset.modelId !== GEMINI_CAST_TTS_MODEL || asset.sourceText !== sourceText || asset.voiceLabel !== voiceLabel))) return fail(409, 'Gleiche Sprachbytes haben widersprüchliche Archivzuordnung. Keine Überschreibung.');
  if (body.roleTarget !== undefined && target.assets.some(asset => asset?.voiceLabel === voiceLabel && (asset.url !== url || asset.type !== 'audio' || asset.modelId !== GEMINI_CAST_TTS_MODEL || asset.sourceText !== sourceText))) return fail(409, 'Eine abweichende Rollenaufnahme ist bereits archiviert. Keine Überschreibung.');
  const transferred = (project: StudioProject, asset: ProjectAsset, reused: boolean): TransferError | TransferSuccess => {
    if (!release) return { status: reused ? 200 : 201, project, asset, reused };
    if (project.assets.filter(item => item.id === asset.id).length !== 1) return fail(409, 'Zielmedienkennung nicht eindeutig.');
    const archivedRun = archiveModelMediaResult(run, source, { format, sha256: file.sha256, byteLength: file.byteLength,
      targetProjectId: project.id, assetId: asset.id, requestDigest, assetDigest: assetIdentity(asset) }, historical);
    if (!archivedRun) return fail(409, 'Archivnachweis konnte nicht bestätigt werden. Keine Auftragskopie freigegeben.');
    return { status: reused ? 200 : 201, project, asset, reused, archivedRun, archived: true };
  };
  if (existing) return transferred(target, existing, true);
  if (target.assets.length >= 200 || target.assets.some(asset => asset?.id === assetId)) return fail(409, 'Zielprojekt hat keine freie Medienkennung.');
  let updatedAt: string;
  try { updatedAt = nextProjectUpdatedAt(originalTarget.updatedAt, now); }
  catch { return fail(409, 'Zielrevision konnte nicht fortgeschrieben werden.'); }
  const asset: ProjectAsset = {
    id: assetId, type, url, title: `${image ? 'FLUX-Bild' : speech ? 'Sprachaufnahme' : music ? 'Musikmotiv' : 'Szenengeräusch'} · ${delivery.projectTitle}`.slice(0, 120),
    modelId,
    ...(!image && { durationSec: speech ? speechDuration : music ? STUDIO_SCORE_SECONDS : SCENE_SOUND_DURATION_SEC }), createdAt: updatedAt,
    ...(sourceText !== undefined && { sourceText }),
    ...(speech && { voiceLabel }),
    studioDelivery: { kind: delivery.kind, runId: delivery.runId, projectId: delivery.projectId,
      projectVersion: delivery.projectVersion, projectUpdatedAt: delivery.projectUpdatedAt, sha256: file.sha256 },
  };
  const assets = [asset, ...target.assets];
  try {
    const snapshotBytes = target.snapshots.reduce((sum, snapshot) => sum + Buffer.byteLength(JSON.stringify(snapshot.state?.assets ?? []), 'utf8'), 0);
    if (snapshotBytes + Buffer.byteLength(JSON.stringify(assets), 'utf8') > MAX_PROJECT_ASSET_METADATA_BYTES) {
      return fail(413, 'Projekt-Assetlimit von 20 MiB inklusive Snapshot-Kopien überschritten.');
    }
  } catch { return fail(409, 'Zielprojektarchiv konnte nicht bestätigt werden.'); }
  // Match the existing asset API: only asset list and updatedAt change.
  return transferred({ ...target, assets, updatedAt }, asset, false);
}

/** The project version is part of every model result's authority. Do not
 * strand another confirmed binary in a quota slot through this transfer. */
function hasUnarchivedModelMedia(state: TransferState, target: StudioProject, released: ReadonlySet<string>): boolean {
  return state.automationRuns.some(run=>{
    if (released.has(run.id) || run.execution?.ownerId!==target.ownerId || run.execution?.projectId!==target.id ||
      run.execution?.projectVersion!==target.version || run.execution?.projectUpdatedAt!==target.updatedAt || run.execution.kind!=='studio-model-v1' ||
      !['jpg','wav'].includes(run.steps?.[0]?.artifact?.format??'')) return false;
    return Boolean(verifiedModelArtifact(run,target));
  });
}
function hasCurrentActiveProduction(state: TransferState, target: StudioProject): boolean {
  return state.automationRuns.some(run => run.execution?.ownerId === target.ownerId && run.execution?.projectId === target.id &&
    run.execution?.projectVersion === target.version && run.execution?.projectUpdatedAt === target.updatedAt &&
    (run.status === 'läuft' || run.status === 'geplant'));
}

/** Both the original asset and the compact historical receipt are committed
 * through the existing optimistic persistence transaction. Retry only CAS,
 * never inference, and re-check the entire explicit source/target contract. */
export async function commitStudioDeliveryMedia<T extends { automationRuns: AutomationRun[]; projects: StudioProject[] }>(
  ownerId: string, runId: string, request: unknown, format: 'wav' | 'jpg', deps: {
    load: () => Promise<T>; save: (state: T) => Promise<void>; isConflict: (error: unknown) => boolean;
    assetId: () => string; now: () => string;
  }): Promise<TransferError | TransferSuccess> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await deps.load();
    const result = await adoptStudioDeliveryMedia(state, ownerId, runId, request, deps.assetId(), deps.now(), format);
    if ('error' in result || (result.reused && !result.archivedRun)) return result;
    if (!result.reused) {
      const target = state.projects.find(project=>project.id===result.project.id)!;
      if (hasCurrentActiveProduction(state,target)) return fail(409, 'Im Zielprojekt läuft noch eine Produktion. Erst abschließen oder den gespeicherten Zustand klären.');
      if (hasUnarchivedModelMedia(state,target,new Set(result.archivedRun?[result.archivedRun.id]:[]))) return fail(409, 'Bestätigte Modellmedien würden durch die Zielrevision unzugänglich. Gemeinsam archivieren oder zuerst in ein anderes eigenes Projekt übernehmen.');
    }
    if (!result.reused) state.projects = state.projects.map(project => project.id === result.project.id ? result.project : project);
    if (result.archivedRun) state.automationRuns = state.automationRuns.map(run => run.id === result.archivedRun!.id ? result.archivedRun! : run);
    try { await deps.save(state); return result; }
    catch (error) { if (!deps.isConflict(error)) throw error; }
  }
  return fail(409, 'Projekt- oder Auftragsstand geändert. Keine Auftragskopie freigegeben.');
}

type BatchSuccess = { status: 200 | 201; project: StudioProject; archived: true; items: Array<BatchItem & { assetId: string; reused: boolean }> };
function readMediaBatch(value: unknown): BatchRequest | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const body = value as Record<string, unknown>;
  if (body.confirmed !== true || !id(body.projectId) || !Number.isSafeInteger(body.projectVersion) || Number(body.projectVersion) < 1 ||
      !date(body.projectUpdatedAt) || !Array.isArray(body.items) || body.items.length < 2 || body.items.length > MAX_STUDIO_MEDIA_BATCH ||
      Object.keys(body).some(key => !['confirmed', 'projectId', 'projectVersion', 'projectUpdatedAt', 'items'].includes(key))) return;
  const items: BatchItem[] = [];
  const runIds = new Set<string>(), roles = new Set<string>();
  for (const raw of body.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !id(raw.runId) || runIds.has(raw.runId) ||
        (raw.format !== 'jpg' && raw.format !== 'wav') || !digest(raw.sha256) ||
        (raw.historicalSource !== undefined && raw.historicalSource !== true) ||
        Object.keys(raw).some(key => !['runId', 'format', 'sha256', 'roleTarget', 'historicalSource'].includes(key))) return;
    const role = raw.roleTarget;
    if (role !== undefined) {
      if (raw.format !== 'wav' || !role || typeof role !== 'object' || Array.isArray(role) || !id(role.sceneId) ||
          !Number.isSafeInteger(role.turnIndex) || role.turnIndex < 0 || Object.keys(role).some(key => !['sceneId', 'turnIndex'].includes(key))) return;
      const key = JSON.stringify([role.sceneId, role.turnIndex]);
      if (roles.has(key)) return;
      roles.add(key);
    }
    runIds.add(raw.runId);
    items.push({ runId: raw.runId, format: raw.format, sha256: raw.sha256, ...(raw.historicalSource === true && {historicalSource:true as const}), ...(role && {roleTarget:{sceneId:role.sceneId,turnIndex:role.turnIndex}}) });
  }
  // An order-independent canonical selection binds every receipt to this
  // exact batch, including roles. A subset cannot replay a committed batch.
  items.sort((a,b) => a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0);
  return { confirmed:true, projectId:body.projectId, projectVersion:Number(body.projectVersion), projectUpdatedAt:body.projectUpdatedAt, items };
}

/** Archive a complete explicit selection through the existing CAS save. Each
 * original result is checked against the SAME loaded source revision, even
 * when that project is also the destination. Never mutate the loaded state
 * until every item has passed; never repeat inference or silently rebase. */
export async function commitStudioDeliveryBatch<T extends { automationRuns: AutomationRun[]; projects: StudioProject[] }>(
  ownerId: string, request: unknown, deps: {
    load: () => Promise<T>; save: (state: T) => Promise<void>; isConflict: (error: unknown) => boolean;
    assetId: () => string; now: () => string;
  }): Promise<TransferError | BatchSuccess> {
  const body = readMediaBatch(request);
  if (!body || !id(ownerId)) return fail(400, 'Zwei bis acht eindeutige Modellmedien und eine ausdrückliche Zielrevision erforderlich.');
  const batchDigest = hash(['studio-media-batch-v1', ownerId, body]);
  for (let attempt=0; attempt<4; attempt++) {
    const state = await deps.load();
    const targets = state.projects.filter(project => project.id === body.projectId);
    const target = targets.length === 1 && targets[0].ownerId === ownerId ? targets[0] : undefined;
    if (!target) return fail(404, 'Zielprojekt nicht gefunden.');
    const runs: AutomationRun[] = [];
    for (const item of body.items) {
      const matches = state.automationRuns.filter(run => run.id === item.runId);
      if (matches.length !== 1 || matches[0].execution?.ownerId !== ownerId) return fail(404, 'Produktionsresultat nicht gefunden.');
      const run = matches[0];
      if (run.execution?.kind !== 'studio-model-v1' || run.execution.directorClip || run.execution.directorRole) return fail(409, 'Nur generische bestätigte Modellmedien können gemeinsam archiviert werden.');
      runs.push(run);
    }
    const historical = runs.filter(run=>run.execution?.modelMediaArchive !== undefined);
    if (historical.length !== 0 && historical.length !== runs.length) return fail(409, 'Auswahl enthält bereits separat archivierte Aufträge. Keine Teilübernahme.');
    const replay = historical.length === runs.length;
    if (!replay && (target.version !== body.projectVersion || target.updatedAt !== body.projectUpdatedAt)) return fail(409, 'Zielprojekt geändert. Bitte neu laden.');
    let staged = target;
    const archivedRuns = new Map<string, AutomationRun>();
    const items: BatchSuccess['items'] = [];
    const now = deps.now();
    for (const item of body.items) {
      const transfer = await adoptStudioDeliveryMedia(state, ownerId, item.runId, {
        confirmed:true, archiveAndRelease:true, projectId:body.projectId, projectVersion:body.projectVersion, projectUpdatedAt:body.projectUpdatedAt,
        sha256:item.sha256, ...(item.historicalSource && {historicalSource:true}), ...(item.roleTarget && {roleTarget:item.roleTarget}),
      }, deps.assetId(), now, item.format, {target:staged, digest:batchDigest});
      if ('error' in transfer) return transfer;
      if (!transfer.archived || (replay ? transfer.archivedRun !== undefined : !transfer.archivedRun)) return fail(409, 'Gemeinsamer Archivnachweis fehlt. Keine Teilübernahme.');
      if (transfer.archivedRun) archivedRuns.set(item.runId, transfer.archivedRun);
      staged = transfer.project;
      items.push({...item,assetId:transfer.asset.id,reused:transfer.reused});
    }
    if (replay) return {status:200,project:target,archived:true,items};
    // Advancing the target revision must not strand an in-flight production.
    if (staged !== target && hasCurrentActiveProduction(state, target)) return fail(409, 'Im Zielprojekt läuft noch eine Produktion. Erst abschließen oder den gespeicherten Zustand klären.');
    if (staged !== target && hasUnarchivedModelMedia(state,target,new Set(archivedRuns.keys()))) return fail(409, 'Weitere bestätigte Modellmedien desselben Projekts fehlen in der Auswahl. Keine Teilübernahme.');
    // One monotonically advanced revision for the completed selection; staged
    // assets were created against successively validated storage limits.
    state.projects = state.projects.map(project=>project.id===target.id ? staged : project);
    state.automationRuns = state.automationRuns.map(run=>archivedRuns.get(run.id) ?? run);
    try { await deps.save(state); return {status:201,project:staged,archived:true,items}; }
    catch (error) { if (!deps.isConflict(error)) throw error; }
  }
  return fail(409, 'Projekt- oder Auftragsstand geändert. Keine Teilübernahme.');
}

/** Reuse only an explicitly archived FLUX original with the exact scene prompt.
 * Do not turn a damaged or ambiguous matching original into another paid/quota request.
 * The owning project and current film revision must be checked by the caller. */
export function readArchivedStudioSceneImage(project: StudioProject, prompt: string): string | undefined {
  const matching = project.assets.filter(asset => asset.type === 'image' && asset.sourceText?.trim() === prompt &&
    asset.modelId === 'flux-1-schnell-free' && asset.studioDelivery?.kind === 'studio-model-v1');
  if (!matching.length) return undefined;
  const urls = new Set<string>();
  for (const asset of matching) {
    const prefix = 'data:image/jpeg;base64,';
    if (!asset.url.startsWith(prefix) || !digest(asset.studioDelivery?.sha256)) throw new Error('Archivbild-Nachweis fehlt. Kein neuer Bildauftrag.');
    const encoded = asset.url.slice(prefix.length);
    if (encoded.length > Math.ceil(2 * 1024 * 1024 / 3) * 4) throw new Error('Archivbild zu gross. Kein neuer Bildauftrag.');
    const bytes = Buffer.from(encoded, 'base64');
    const reviewed = inspectFluxJpeg(encoded);
    if (bytes.length > 2 * 1024 * 1024 || bytes.toString('base64') !== encoded || reviewed.width > 2048 || reviewed.height > 2048 ||
        createHash('sha256').update(bytes).digest('hex') !== asset.studioDelivery!.sha256 ||
        project.assets.some(other => other.url === asset.url && (other.type !== 'image' || (other.sourceText?.trim() && other.sourceText.trim() !== prompt)))) {
      throw new Error('Archivbild stimmt nicht mit dem Quellnachweis ueberein. Kein neuer Bildauftrag.');
    }
    urls.add(asset.url);
  }
  if (urls.size !== 1) throw new Error('Mehrdeutige Archivbilder. Bitte einen Take auswaehlen. Kein neuer Bildauftrag.');
  return [...urls][0];
}
