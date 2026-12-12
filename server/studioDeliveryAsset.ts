import { readStudioModelCommand } from '../src/zero/studio/projectModelCommand.ts';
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
type TransferSuccess = { status: 200 | 201; project: StudioProject; asset: ProjectAsset; reused: boolean };
const fail = (status: TransferError['status'], error: string): TransferError => ({ status, error });
const MAX_PROJECT_ASSET_METADATA_BYTES = 20 * 1024 * 1024;
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(value);
const date = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

/** A verified, explicit copy using the existing project asset model. The
 * original run, source project, media and snapshots are never modified.
 * Callers save the returned project with the existing optimistic DB revision. */
export function adoptStudioDeliveryAudio(state: TransferState, ownerId: string, runId: string,
  request: unknown, assetId: string, now: string): Promise<TransferError | TransferSuccess> {
  return adoptStudioDeliveryMedia(state, ownerId, runId, request, assetId, now, 'wav');
}
export function adoptStudioDeliveryImage(state: TransferState, ownerId: string, runId: string,
  request: unknown, assetId: string, now: string): Promise<TransferError | TransferSuccess> {
  return adoptStudioDeliveryMedia(state, ownerId, runId, request, assetId, now, 'jpg');
}
async function adoptStudioDeliveryMedia(state: TransferState, ownerId: string, runId: string,
  request: unknown, assetId: string, now: string, format: 'wav' | 'jpg'): Promise<TransferError | TransferSuccess> {
  const body = request && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : {};
  if (!id(ownerId) || !id(runId) || !id(assetId) || !date(now) || body.confirmed !== true ||
      !id(body.projectId) || !Number.isSafeInteger(body.projectVersion) || Number(body.projectVersion) < 1 ||
      !date(body.projectUpdatedAt) || !digest(body.sha256) ||
      Object.keys(body).some(key => !['confirmed', 'projectId', 'projectVersion', 'projectUpdatedAt', 'sha256', 'roleTarget'].includes(key))) {
    return fail(400, 'Ausdrückliche Medienfreigabe, Zielrevision und Dateinachweis erforderlich.');
  }
  const runs = state.automationRuns.filter(run => run.id === runId);
  const owned = (projectId: string) => {
    const matches = state.projects.filter(project => project.id === projectId);
    return matches.length === 1 && matches[0].ownerId === ownerId ? matches[0] : undefined;
  };
  const run = runs.length === 1 && runs[0].execution?.ownerId === ownerId ? runs[0] : undefined;
  const target = owned(body.projectId);
  const source = run?.execution && owned(run.execution.projectId);
  if (!run?.execution || !target || !source) return fail(404, 'Produktionsresultat oder Zielprojekt nicht gefunden.');
  if (target.version !== body.projectVersion || target.updatedAt !== body.projectUpdatedAt) {
    return fail(409, 'Zielprojekt geändert. Bitte neu laden.');
  }
  let delivery: ReturnType<typeof verifiedStudioDelivery>;
  try { delivery = verifiedStudioDelivery(run, source, ownerId); }
  catch { return fail(409, 'Gespeicherter Produktionsprüfpunkt ist ungültig.'); }
  const file = delivery?.files.find(item => item.format === format);
  if (!delivery || !file || file.sha256 !== body.sha256) return fail(409, 'Medienresultat nicht mehr bestätigt. Bitte neu abrufen.');
  const music = delivery.kind === 'studio-score-v1';
  const image = format === 'jpg';
  const speech = format === 'wav' && delivery.kind === 'studio-model-v1' ? readStudioModelCommand(run.execution.query) : undefined;
  if (format === 'wav' && delivery.kind === 'studio-model-v1' && speech?.mode !== 'speech') return fail(409, 'Sprachquellnachweis fehlt.');
  let voiceLabel = speech && `StudioSpeech:${speech.voice}:${speech.direction}`;
  let sourceText = speech?.prompt;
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
  const existing = target.assets.find(asset => asset?.type === type && asset.url === url);
  if (speech && target.assets.some(asset => asset?.url === url && (asset.type !== 'audio' || asset.modelId !== GEMINI_CAST_TTS_MODEL || asset.sourceText !== sourceText || asset.voiceLabel !== voiceLabel))) return fail(409, 'Gleiche Sprachbytes haben widersprüchliche Archivzuordnung. Keine Überschreibung.');
  if (body.roleTarget !== undefined && target.assets.some(asset => asset?.voiceLabel === voiceLabel && (asset.url !== url || asset.type !== 'audio' || asset.modelId !== GEMINI_CAST_TTS_MODEL || asset.sourceText !== sourceText))) return fail(409, 'Eine abweichende Rollenaufnahme ist bereits archiviert. Keine Überschreibung.');
  if (speech && existing && target.assets.filter(asset => asset?.id === existing.id).length !== 1) return fail(409, 'Mehrdeutige Spracharchivkennung.');
  if (existing) return { status: 200, project: target, asset: existing, reused: true };
  if (target.assets.length >= 200 || target.assets.some(asset => asset?.id === assetId)) return fail(409, 'Zielprojekt hat keine freie Medienkennung.');
  const time = Math.max(Date.parse(now), Date.parse(target.updatedAt) + 1);
  if (!Number.isFinite(new Date(time).getTime())) return fail(409, 'Zielrevision konnte nicht fortgeschrieben werden.');
  const updatedAt = new Date(time).toISOString();
  const asset: ProjectAsset = {
    id: assetId, type, url, title: `${image ? 'FLUX-Bild' : speech ? 'Sprachaufnahme' : music ? 'Musikmotiv' : 'Szenengeräusch'} · ${delivery.projectTitle}`.slice(0, 120),
    modelId: image ? 'flux-1-schnell-free' : speech ? GEMINI_CAST_TTS_MODEL : music ? 'zero-studio-score-local' : 'zero-studio-scene-sfx-local',
    ...(!image && { durationSec: speech ? speechDuration : music ? STUDIO_SCORE_SECONDS : SCENE_SOUND_DURATION_SEC }), createdAt: updatedAt,
    ...(speech && { sourceText, voiceLabel }),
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
  return { status: 201, project: { ...target, assets, updatedAt }, asset, reused: false };
}
