import { SCENE_SOUND_SAMPLE_RATE, SCENE_SOUND_DURATION_SEC } from '../../../lib/sceneSound.ts';
import { assertStudioMediaProjectUpdate, hasLocalAudioDeliveryOrigin } from './projectMediaDelivery.ts';
import { prepareStudioMediaBatch, type StudioMediaBatchSelection, readStudioModelResult, MAX_STUDIO_MODEL_IMAGE_BYTES, MAX_STUDIO_MODEL_SPEECH_BYTES } from './projectModelCommand.ts';
import { GEMINI_CAST_TTS_MODEL, spokenGermanText } from '../../../lib/sceneSpeech.ts';
import { actorDirectionForLine, narratorDirectionForLine, roleSynthesisDirection } from '../../../lib/narratorDirection.ts';
import { geminiRoleArchiveLabel } from '../memory/geminiRoleArchive.ts';
import { readProjectImagePin } from './projectImageDelivery.ts';
import { readProjectTextPackage } from './projectTextDelivery.ts';
import { STUDIO_SCORE_BYTES, STUDIO_SCORE_BASE64_LENGTH, verifyStudioScore } from '../../../lib/studioScore.ts';
import type { StudioProject, StudioDeliveryOrigin, StudioDeliverySummary, StudioDeliveryFileInfo, StudioWorkspaceTask } from '../../types/zero.ts';
import { RESEARCH_BATCH_HEADER } from '../memory/lexicalSearch.ts';
import { readStudioPcmWav, MAX_STUDIO_AUDIO_BYTES, prepareStudioQualityAudio } from '../../../lib/localAudioEditor.ts';
import { inspectStudioSrt } from '../../../lib/videoSubtitles.ts';
import { inspectGeneratedStudioWav } from '../../../lib/studioWavQuality.ts';
import { inspectRasterDataUrl, verifyRasterImage } from '../../../lib/localImageExport.ts';

export const MAX_LOCAL_ARTIFACTS = 8;
export const MAX_LOCAL_ARTIFACT_BYTES = 24 * 1024 * 1024;
export type LocalArtifactSource = 'brain' | 'music' | 'audio' | 'image';
export type LocalArtifactKind = 'audio' | 'image';
export type LocalDeliveryOrigin = Readonly<StudioDeliveryOrigin & { sha256: string;
  derivation?: Readonly<{ sourceSha256: string; preset: 'quality-mono-48khz-v2' }>;
}>;
export type LocalArtifact = Readonly<{
  id: string; kind: LocalArtifactKind; source: LocalArtifactSource; name: string;
  blob: Blob; detail: string; deliveryOrigin?: LocalDeliveryOrigin;
}>;
export type LocalArtifactInput = Readonly<{ source: LocalArtifactSource; name: string; blob: Blob; deliveryOrigin?: LocalDeliveryOrigin }>;
export type LocalArtifactPublication = Readonly<{ artifact: LocalArtifact; reused: boolean }>;
const rasterMime = /^image\/(?:png|jpeg|webp)$/u;
const maxImageBytes = 8 * 1024 * 1024;
const empty: readonly LocalArtifact[] = Object.freeze([]);

const digestPattern = /^[a-f0-9]{64}$/u;
const deliveryFormats = {
  'studio-assets-v1': ['srt', 'wav'], 'scene-sfx-v1': ['wav'], 'project-research-batch-v1': ['txt'], 'studio-score-v1': ['wav'], 'studio-text-v1': ['json'], 'studio-image-reuse-v1': ['json'], 'studio-model-v1': ['txt'],
} as const;

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function readDeliveryOrigin(value: unknown): StudioDeliveryOrigin | undefined {
  const row = objectRecord(value);
  if (!row) return undefined;
  const { runId, projectId, projectVersion, projectUpdatedAt, projectTitle } = row;
  const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(v);
  if (!id(runId) || !id(projectId) || typeof projectVersion !== 'number' || !Number.isSafeInteger(projectVersion) || projectVersion < 1 ||
      typeof projectUpdatedAt !== 'string' || projectUpdatedAt.length > 64 || !Number.isFinite(Date.parse(projectUpdatedAt)) ||
      typeof projectTitle !== 'string' || projectTitle.length > 120) return undefined;
  return { runId, projectId, projectVersion, projectUpdatedAt, projectTitle };
}

/** Validate metadata independently of the payload. Never treat a listing as
 * authority to use cached server data. The file click requests it afresh. */
export function readStudioDeliverySummary(value: unknown): StudioDeliverySummary | undefined {
  const row = objectRecord(value), origin = readDeliveryOrigin(value);
  if (!row || !origin || typeof row.kind !== 'string' || !Object.hasOwn(deliveryFormats, row.kind) || !Array.isArray(row.files)) return undefined;
  const kind = row.kind as StudioDeliverySummary['kind'];
  if (row.historical !== undefined && (row.historical !== true || kind !== 'studio-model-v1')) return undefined;
  const modelFormat = kind === 'studio-model-v1' && row.files.length === 1 ? objectRecord(row.files[0])?.format : undefined;
  const formats = modelFormat === 'jpg' ? ['jpg'] as const : modelFormat === 'wav' ? ['wav'] as const : deliveryFormats[kind];
  if (row.files.length !== formats.length) return undefined;
  const files: StudioDeliveryFileInfo[] = [];
  for (const [i, format] of formats.entries()) {
    const file = objectRecord(row.files[i]);
    if (!file || file.format !== format || typeof file.byteLength !== 'number' || !Number.isSafeInteger(file.byteLength) ||
        file.byteLength < 1 || file.byteLength > (format === 'jpg' ? MAX_STUDIO_MODEL_IMAGE_BYTES : format === 'wav' ? (kind === 'studio-score-v1' ? STUDIO_SCORE_BYTES : kind === 'studio-model-v1' ? MAX_STUDIO_MODEL_SPEECH_BYTES : 54 * 1024) : 48 * 1024) ||
        (kind === 'studio-score-v1' && file.byteLength !== STUDIO_SCORE_BYTES) ||
        (kind === 'studio-image-reuse-v1' && file.byteLength > 512) ||
        typeof file.sha256 !== 'string' || !digestPattern.test(file.sha256)) return undefined;
    files.push({ format, byteLength: file.byteLength, sha256: file.sha256 });
  }
  return { ...origin, kind, files, ...(row.historical === true && {historical:true as const}) };
}
export function readStudioDeliveryList(value: unknown): StudioDeliverySummary[] {
  if (!Array.isArray(value) || value.length > 20) throw new Error('Ungültige Resultatliste.');
  const seen = new Set<string>();
  return Array.from(value, item => {
    const summary = readStudioDeliverySummary(item);
    if (!summary || seen.has(summary.runId)) throw new Error('Ungültige oder doppelte Resultatkennung.');
    seen.add(summary.runId);
    return summary;
  });
}

/** Metadata-only workspace control responses. Reject duplicate or malformed
 * run IDs rather than offering an action on ambiguous saved state. */
export function readStudioWorkspaceTasks(value: unknown): StudioWorkspaceTask[] {
  const invalid = () => new Error('Ungültige Auftragsübersicht. Bitte aktualisieren.');
  if (!Array.isArray(value) || value.length > 20) throw invalid();
  const seen = new Set<string>();
  const count = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
  const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128 && !/[\u0000-\u001f\u007f]/u.test(v);
  return Array.from(value, value => {
    const row = objectRecord(value), origin = readDeliveryOrigin(value);
    if (!row || !origin || seen.has(origin.runId) || typeof row.kind !== 'string' || !Object.hasOwn(deliveryFormats, row.kind) ||
        typeof row.status !== 'string' || !['geplant', 'läuft', 'abgeschlossen', 'fehler', 'abgebrochen'].includes(row.status) ||
        typeof row.revision !== 'string' || !digestPattern.test(row.revision) || typeof row.current !== 'boolean' ||
        !count(row.totalSteps, 1, 8) || row.totalSteps !== ({ 'studio-assets-v1': 6, 'scene-sfx-v1': 4, 'project-research-batch-v1': 2, 'studio-score-v1': 4, 'studio-text-v1': 2, 'studio-image-reuse-v1': 2, 'studio-model-v1': 2 } as const)[row.kind as StudioWorkspaceTask['kind']] || !count(row.completedSteps, 0, row.totalSteps) || typeof row.canCancel !== 'boolean' ||
        row.canCancel !== (row.kind !== 'studio-model-v1' && (row.status === 'geplant' || row.status === 'läuft')) || typeof row.canResume !== 'boolean' ||
        row.canResume !== (row.canCancel && row.current) ||
        (row.directorClip !== undefined && (row.directorClip !== true || row.kind !== 'studio-model-v1')) ||
        (row.directorRole !== undefined && (row.directorRole !== true || row.kind !== 'studio-model-v1'||row.directorClip!==undefined)) ||
        (row.historicalModel !== undefined && (row.historicalModel !== true || row.kind !== 'studio-model-v1' || row.current !== false || !['läuft','abgeschlossen'].includes(row.status) || row.directorRole !== undefined || row.directorClip !== undefined || row.modelMediaArchived !== undefined)) ||
        (row.modelMediaArchived !== undefined && (row.modelMediaArchived !== true || row.kind !== 'studio-model-v1' || row.status !== 'abgeschlossen' || row.completedSteps !== 2 || row.directorRole !== undefined || row.directorClip !== undefined)) ||
        (row.recoverySourceId !== undefined && (!id(row.recoverySourceId) || row.recoverySourceId === origin.runId || !count(row.recoveryRetainedSteps, 0, row.totalSteps - 1))) ||
        (row.recoverySuccessorId !== undefined && (!id(row.recoverySuccessorId) || row.recoverySuccessorId === origin.runId)) ||
        (row.recoverySourceId === undefined && row.recoveryRetainedSteps !== undefined)) throw invalid();
    const recovery = objectRecord(row.recovery);
    if (row.recovery !== undefined && (!recovery || !row.current || !['fehler', 'abgebrochen'].includes(row.status) ||
        row.recoverySourceId !== undefined || row.recoverySuccessorId !== undefined ||
        !count(recovery.retainedSteps, 0, row.completedSteps) || !count(recovery.remainingSteps, 1, row.totalSteps) ||
        recovery.retainedSteps + recovery.remainingSteps !== row.totalSteps)) throw invalid();
    seen.add(origin.runId);
    return { ...origin, kind: row.kind as StudioWorkspaceTask['kind'], status: row.status as StudioWorkspaceTask['status'],
      revision: row.revision, current: row.current, ...(row.directorClip === true && {directorClip:true as const}), ...(row.directorRole===true&&{directorRole:true as const}), ...(row.modelMediaArchived === true && {modelMediaArchived:true as const}), ...(row.historicalModel === true && {historicalModel:true as const}), completedSteps: row.completedSteps, totalSteps: row.totalSteps, canCancel: row.canCancel, canResume: row.canResume,
      ...(recovery && { recovery: { retainedSteps: recovery.retainedSteps as number, remainingSteps: recovery.remainingSteps as number } }),
      ...(typeof row.recoverySourceId === 'string' && { recoverySourceId: row.recoverySourceId, recoveryRetainedSteps: row.recoveryRetainedSteps as number }),
      ...(typeof row.recoverySuccessorId === 'string' && { recoverySuccessorId: row.recoverySuccessorId }),
    };
  });
}

export async function sha256Blob(blob: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Lokale Integritätsprüfung benötigt einen sicheren Browserkontext.');
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Verify the exact persisted asset, including original historical provenance
 * and any explicitly chosen role. A reused asset keeps its own prior origin. */
export async function verifyStudioModelMediaAsset(target: StudioProject, project: StudioProject, selection: StudioMediaBatchSelection,
  assetId: string, reused: boolean, signal?: AbortSignal): Promise<void> {
  const invalid = () => new Error('Modellmedien im Zielprojekt nicht vollständig bestätigt. Projekt und Aufträge neu laden.');
  const {result, roleTarget} = selection, file = result.files[0];
  if (result.kind !== 'studio-model-v1' || result.files.length !== 1 || !file || !['jpg','wav'].includes(file.format) ||
      project.id !== target.id || project.ownerId !== target.ownerId || project.version !== target.version ||
      !Array.isArray(project.assets) || JSON.stringify(project.scenes)!==JSON.stringify(target.scenes) ||
      project.directorVoice!==target.directorVoice || project.genre!==target.genre) throw invalid();
  signal?.throwIfAborted();
  const assets = project.assets.filter(asset=>asset.id===assetId), asset = assets.length===1 ? assets[0] : undefined;
  const prefix = file.format==='jpg'?'data:image/jpeg;base64,':'data:audio/wav;base64,';
  if (!asset || asset.type!==(file.format==='jpg'?'image':'audio') || typeof asset.url!=='string' || !asset.url.startsWith(prefix) || asset.url.length!==prefix.length+Math.ceil(file.byteLength/3)*4) throw invalid();
  if (file.format==='jpg' && (asset.modelId!=='flux-1-schnell-free' || !asset.sourceText?.trim())) throw invalid();
  if (file.format==='wav' && asset.modelId!==GEMINI_CAST_TTS_MODEL) throw invalid();
  const origin=asset.studioDelivery;
  if ((!reused || result.historical || file.format==='jpg') && (origin?.kind!=='studio-model-v1' || origin.sha256!==file.sha256)) throw invalid();
  if (!reused && (origin?.runId!==result.runId || origin?.projectId!==result.projectId || origin?.projectVersion!==result.projectVersion || origin?.projectUpdatedAt!==result.projectUpdatedAt)) throw invalid();
  if (roleTarget) {
    const scenes = target.scenes.filter(scene=>scene.id===roleTarget.sceneId);
    const scene = scenes.length===1 ? scenes[0] : undefined, turn = scene?.speechTurns?.[roleTarget.turnIndex];
    if (!scene || !turn?.geminiVoice || turn.audioAssetId || target.directorVoice!=='gemini' || asset.sourceText!==turn.text) throw invalid();
    const direction = roleSynthesisDirection(target.directorInput?.rolePerformanceVersion,turn.performance,
      turn.speakerId==='narrator' ? narratorDirectionForLine(target.genre,scene,turn.text) : actorDirectionForLine(scene,turn.text));
    if (asset.voiceLabel!==await geminiRoleArchiveLabel({projectId:target.id,speakerId:turn.speakerId,text:turn.text,spoken:spokenGermanText(turn.text),voice:turn.geminiVoice,direction})) throw invalid();
  }
  const encoded = asset.url.slice(prefix.length), decoded=atob(encoded);
  if (decoded.length!==file.byteLength || btoa(decoded)!==encoded || await sha256Blob(new Blob([Uint8Array.from(decoded,char=>char.charCodeAt(0))]))!==file.sha256) throw invalid();
  signal?.throwIfAborted();
}

/** The batch ACK must contain every selected result, its actual persisted
 * asset and original bytes. No local project update on partial/malformed ACK. */
export async function verifyStudioMediaBatchAck(target: StudioProject, selections: readonly StudioMediaBatchSelection[], response: unknown, signal?: AbortSignal): Promise<StudioProject> {
  const request = prepareStudioMediaBatch(target, selections);
  const row = objectRecord(response), project = row?.project as StudioProject | undefined;
  const invalid = () => new Error('Gemeinsame Archivübernahme nicht vollständig bestätigt. Projekt und Aufträge neu laden.');
  if (!request || row?.archived !== true || !project || project.id !== target.id || project.ownerId !== target.ownerId || project.version !== target.version ||
      !Number.isFinite(Date.parse(project.updatedAt)) || Date.parse(project.updatedAt)<Date.parse(target.updatedAt) || !Array.isArray(project.assets) || project.assets.length>200 ||
      !Array.isArray(row.items) || row.items.length!==request.items.length || JSON.stringify(project.scenes)!==JSON.stringify(target.scenes) || project.directorVoice!==target.directorVoice || project.genre!==target.genre) throw invalid();
  const acceptedAssetIds: string[] = [];
  for (const item of request.items) {
    signal?.throwIfAborted();
    const matches = row.items.filter(value=>objectRecord(value)?.runId===item.runId);
    const ack = matches.length===1 ? objectRecord(matches[0]) : undefined;
    const file = selections.find(selection=>selection.result.runId===item.runId)?.result.files[0];
    if (!ack || !file || ack.format!==item.format || ack.sha256!==item.sha256 || ack.historicalSource!==item.historicalSource || typeof ack.assetId!=='string' || typeof ack.reused!=='boolean' ||
      (item.roleTarget ? objectRecord(ack.roleTarget)?.sceneId!==item.roleTarget.sceneId || objectRecord(ack.roleTarget)?.turnIndex!==item.roleTarget.turnIndex : ack.roleTarget!==undefined)) throw invalid();
    acceptedAssetIds.push(ack.assetId);
    await verifyStudioModelMediaAsset(target, project, selections.find(selection=>selection.result.runId===item.runId)!, ack.assetId, ack.reused, signal);
    signal?.throwIfAborted();
  }
  assertStudioMediaProjectUpdate(target, project, acceptedAssetIds);
  return project;
}

/** Verify the persisted local audio itself, not just the separate ACK asset. */
export async function verifyStudioLocalAudioAsset(target: StudioProject, project: StudioProject, result: StudioDeliverySummary, assetId: string, reused: boolean, signal?: AbortSignal): Promise<void> {
  const invalid=()=>new Error('Lokaler Audioproduktionsnachweis nicht bestätigt. Projekt neu laden.');
  const summary=readStudioDeliverySummary(result), file=summary?.files.find(item=>item.format==='wav');
  if(!summary || !file) throw invalid();
  assertStudioMediaProjectUpdate(target,project,[assetId]);
  const matches=project.assets.filter(asset=>asset.id===assetId), asset=matches.length===1 ? matches[0] : undefined;
  if(!asset || !hasLocalAudioDeliveryOrigin(asset,summary.kind,file.sha256) || typeof asset.url!=='string' ||
    project.assets.filter(item=>item.url===asset.url).length!==1) throw invalid();
  const origin=asset.studioDelivery!;
  if(!reused && (origin.kind!==summary.kind || origin.runId!==summary.runId || origin.projectId!==summary.projectId ||
    origin.projectVersion!==summary.projectVersion || origin.projectUpdatedAt!==summary.projectUpdatedAt)) throw invalid();
  const prefix='data:audio/wav;base64,';
  if(!asset.url.startsWith(prefix) || asset.url.length!==prefix.length+Math.ceil(file.byteLength/3)*4) throw invalid();
  signal?.throwIfAborted();
  const encoded=asset.url.slice(prefix.length), decoded=atob(encoded);
  if(decoded.length!==file.byteLength || btoa(decoded)!==encoded) throw invalid();
  const blob=new Blob([Uint8Array.from(decoded,char=>char.charCodeAt(0))],{type:'audio/wav'});
  if(await sha256Blob(blob)!==file.sha256) throw invalid();
  if(summary.kind==='studio-score-v1') await verifyStudioScore(blob);
  else await inspectGeneratedStudioWav(blob,{frames:SCENE_SOUND_SAMPLE_RATE*SCENE_SOUND_DURATION_SEC,channels:1,sampleRate:SCENE_SOUND_SAMPLE_RATE});
  signal?.throwIfAborted();
}

export type VerifiedStudioDeliveryFile = Readonly<StudioDeliveryFileInfo & { blob: Blob; name: string; kind: StudioDeliverySummary['kind']; origin: Readonly<StudioDeliveryOrigin & { sha256: string }> }>;

/** Fresh response must match the selected manifest exactly. Verify the whole
 * package before handing off any individual file; no inferred provenance. */
export async function materializeStudioDelivery(expected: StudioDeliverySummary, response: unknown, signal?: AbortSignal): Promise<readonly VerifiedStudioDeliveryFile[]> {
  const summary = readStudioDeliverySummary(response), confirmed = readStudioDeliverySummary(expected);
  const row = objectRecord(response);
  const invalid = () => new Error('Produktionsresultat oder Dateinachweis hat sich geändert. Bitte aktualisieren.');
  if (!summary || !confirmed || JSON.stringify(summary) !== JSON.stringify(confirmed) || !row || !Array.isArray(row.files)) throw invalid();
  const files: VerifiedStudioDeliveryFile[] = [];
  const { runId, projectId, projectVersion, projectUpdatedAt, projectTitle } = confirmed;
  const base = projectTitle.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'projekt';
  for (const [i, file] of confirmed.files.entries()) {
    signal?.throwIfAborted();
    const data = objectRecord(row.files[i]);
    if (!data || typeof data.text !== 'string') throw invalid();
    const text = data.text;
    let blob: Blob;
    if (file.format === 'wav') {
      if (text.length > (confirmed.kind === 'studio-score-v1' ? STUDIO_SCORE_BASE64_LENGTH : confirmed.kind === 'studio-model-v1' ? Math.ceil(MAX_STUDIO_MODEL_SPEECH_BYTES / 3) * 4 : 72 * 1024) || text.length % 4 !== 0 || !/^UklGR[A-Za-z0-9+/]*={0,2}$/u.test(text)) throw invalid();
      const decoded = atob(text);
      if (btoa(decoded) !== text || decoded.length !== file.byteLength) throw invalid();
      blob = new Blob([Uint8Array.from(decoded, char => char.charCodeAt(0))], { type: 'audio/wav' });
    } else if (file.format === 'jpg') {
      if (text.length !== Math.ceil(file.byteLength / 3) * 4 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/u.test(text)) throw invalid();
      const decoded = atob(text);
      if (btoa(decoded) !== text || decoded.length !== file.byteLength) throw invalid();
      blob = new Blob([Uint8Array.from(decoded, char => char.charCodeAt(0))], { type: 'image/jpeg' });
    } else {
      if (text.length > 48 * 1024 || (file.format === 'txt' && (confirmed.kind === 'studio-model-v1' ? !readStudioModelResult(text) : !text.startsWith(RESEARCH_BATCH_HEADER)))) throw invalid();
      if (file.format === 'srt') inspectStudioSrt(text);
      if (file.format === 'json') {
        if (confirmed.kind === 'studio-image-reuse-v1') readProjectImagePin(text);
        else readProjectTextPackage(text);
      }
      blob = new Blob([text], { type: file.format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/plain;charset=utf-8' });
    }
    if (blob.size !== file.byteLength || await sha256Blob(blob) !== file.sha256) throw invalid();
    signal?.throwIfAborted();
    if (file.format === 'jpg') {
      await verifyRasterImage(`data:image/jpeg;base64,${text}`);
    } else if (file.format === 'wav') {
      if (confirmed.kind === 'studio-score-v1') await verifyStudioScore(blob);
      else {
        const pcm = await readStudioPcmWav(blob);
        await inspectGeneratedStudioWav(blob, { frames: pcm.frames, channels: pcm.channels.length === 1 ? 1 : 2, sampleRate: pcm.sampleRate });
      }
    }
    signal?.throwIfAborted();
    files.push(Object.freeze({ ...file, blob, kind: confirmed.kind, name: `zero-${base}-v${projectVersion}${confirmed.historical ? '-historisch' : ''}-${confirmed.kind === 'studio-score-v1' ? 'musikmotiv' : confirmed.kind === 'studio-image-reuse-v1' ? 'bildnachweis' : confirmed.kind === 'studio-model-v1' ? 'modellergebnis' : { wav: 'szenengeraeusch', srt: 'untertitel', txt: 'recherche', json: 'textpaket', jpg: 'bild' }[file.format]}.${file.format}`,
      origin: Object.freeze({ runId, projectId, projectVersion, projectUpdatedAt, projectTitle, sha256: file.sha256 }) }));
  }
  return Object.freeze(files);
}

export function rasterBlobFromDataUrl(url: string): Blob {
  const { mime, bytes } = inspectRasterDataUrl(url);
  if (!rasterMime.test(mime)) throw new Error('Nur PNG, JPEG oder WebP können lokal übergeben werden.');
  const encoded = url.slice(url.indexOf(',') + 1), result = new Uint8Array(bytes);
  let offset = 0;
  for (let i = 0; i < encoded.length; i += 16384) {
    const chunk = atob(encoded.slice(i, i + 16384));
    for (let j = 0; j < chunk.length; j++) result[offset++] = chunk.charCodeAt(j);
  }
  return new Blob([result], { type: mime });
}
async function embedBlob(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 12288) chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 12288))));
  return `data:${blob.type};base64,${chunks.join('')}`;
}
export async function rasterArtifactDataUrl(blob: Blob): Promise<string> {
  if (!rasterMime.test(blob.type) || blob.size < 12 || blob.size > maxImageBytes) throw new Error('Nur lokale Rasterbilder bis 8 MiB sind zulässig.');
  const url = await embedBlob(blob);
  inspectRasterDataUrl(url);
  return url;
}
export async function localArtifactDataUrl(artifact: LocalArtifact): Promise<string> {
  if (artifact.kind === 'image') return rasterArtifactDataUrl(artifact.blob);
  if (artifact.blob.type !== 'audio/wav' || artifact.blob.size < 44 || artifact.blob.size > MAX_STUDIO_AUDIO_BYTES) throw new Error('Ungültige lokale WAV.');
  return embedBlob(artifact.blob);
}

/** A bounded, session-owned buffer of verified immutable media, never a project
 * archive or provider grant. Closing invalidates pending checks synchronously.
 * No automatic eviction: the user chooses which copies to remove. */
export class LocalArtifactShelf {
  private entries: readonly LocalArtifact[] = empty;
  private listeners = new Set<() => void>();
  private closed = false;
  private pending = false;
  private generation = 0;
  constructor(private readonly ownsSession: () => boolean = () => true) {}
  isOpen = (): boolean => !this.closed && this.ownsSession();
  snapshot = (): readonly LocalArtifact[] => this.isOpen() ? this.entries : empty;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(entries: readonly LocalArtifact[]) {
    this.entries = Object.freeze([...entries]);
    for (const listener of this.listeners) listener();
  }
  clear(): void { this.generation++; this.update(empty); }
  close(): void { this.closed = true; this.clear(); }
  remove(id: string): void {
    if (!this.isOpen()) return;
    if (this.entries.some(entry => entry.id === id)) this.update(this.entries.filter(entry => entry.id !== id));
  }
  read(id: string, kind: LocalArtifactKind): LocalArtifact | undefined {
    return this.snapshot().find(entry => entry.id === id && entry.kind === kind);
  }
  async publish(input: LocalArtifactInput, signal?: AbortSignal): Promise<LocalArtifactPublication> {
    return (await this.publishBatch([input], signal))[0];
  }
  /** Prepare a verified server WAV as a local 48-kHz mono working copy. A
   * prepared copy keeps its own digest and the source digest separately; it
   * is not a fresh server-verified artifact. Do not render twice in a session. */
  async prepareDeliveryAudio(file: VerifiedStudioDeliveryFile, signal?: AbortSignal): Promise<LocalArtifactPublication> {
    const generation = this.generation, initial = this.entries;
    const check = () => {
      signal?.throwIfAborted();
      if (!this.isOpen() || generation !== this.generation || initial !== this.entries) throw new Error('Die lokale Sitzung oder Medienfreigabe wurde beendet.');
    };
    check();
    const source = file.origin, origin = readDeliveryOrigin(source);
    if (!origin || file.format !== 'wav' || file.blob.type !== 'audio/wav' || file.blob.size !== file.byteLength ||
        (file.kind === 'studio-model-v1' ? file.blob.size > MAX_STUDIO_MODEL_SPEECH_BYTES : file.kind === 'studio-score-v1' ? file.blob.size !== STUDIO_SCORE_BYTES : file.blob.size > 54 * 1024) || !digestPattern.test(file.sha256) || file.sha256 !== source.sha256 ||
        await sha256Blob(file.blob) !== file.sha256) throw new Error('Ungültiger WAV-Quellnachweis.');
    if (file.kind === 'studio-score-v1') await verifyStudioScore(file.blob);
    check();
    const existing = initial.find(entry => entry.deliveryOrigin?.runId === source.runId && entry.deliveryOrigin.projectId === source.projectId &&
      entry.deliveryOrigin.projectVersion === source.projectVersion && entry.deliveryOrigin.projectUpdatedAt === source.projectUpdatedAt &&
      entry.deliveryOrigin.derivation?.sourceSha256 === file.sha256 && entry.deliveryOrigin.derivation.preset === 'quality-mono-48khz-v2');
    if (existing) return Object.freeze({ artifact: existing, reused: true });
    const prepared = await prepareStudioQualityAudio(file.blob, { mono: true, exportRate: 48000 }, signal);
    check();
    if (prepared.quality.reused) {
      return this.publish({ source: 'brain', name: file.name, blob: file.blob, deliveryOrigin: source }, signal);
    }
    const sha256 = await sha256Blob(prepared.blob);
    check();
    return (await this.publishCheckedBatch([{ source: 'brain', name: file.name.replace(/\.wav$/u, '-48khz-mono.wav'), blob: prepared.blob,
      deliveryOrigin: { ...origin, sha256, derivation: { sourceSha256: file.sha256, preset: 'quality-mono-48khz-v2' } } }], signal, true))[0];
  }
  /** Validate and stage every requested item before a single shelf update.
   * A removed item, clear, logout or aborted check invalidates the batch;
   * no partial insertion, implicit eviction or automatic project write. */
  async publishBatch(inputs: readonly LocalArtifactInput[], signal?: AbortSignal): Promise<readonly LocalArtifactPublication[]> {
    return this.publishCheckedBatch(inputs, signal, false);
  }
  private async publishCheckedBatch(inputs: readonly LocalArtifactInput[], signal: AbortSignal | undefined, prepared: boolean): Promise<readonly LocalArtifactPublication[]> {
    const generation = this.generation;
    const initial = this.entries;
    const check = () => {
      signal?.throwIfAborted();
      if (!this.isOpen() || generation !== this.generation || this.entries !== initial) throw new Error('Die lokale Sitzung oder Medienfreigabe wurde beendet.');
    };
    check();
    if (this.pending) throw new Error('Eine Medienfreigabe wird bereits geprüft.');
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > MAX_LOCAL_ARTIFACTS) throw new Error('Wähle ein bis acht lokale Medien.');
    // Capture validated immutable Blob references and metadata before awaiting.
    const captured = Array.from(inputs, input => {
      if (!input || !(input.blob instanceof Blob) || !['brain', 'music', 'audio', 'image'].includes(input.source) || typeof input.name !== 'string') throw new Error('Ungültige lokale Medienfreigabe.');
      const { blob, source } = input;
      const kind: LocalArtifactKind | undefined = blob.type === 'audio/wav' ? 'audio' : rasterMime.test(blob.type) ? 'image' : undefined;
      if (!kind || blob.size < 12 || blob.size > (kind === 'audio' ? MAX_STUDIO_AUDIO_BYTES : maxImageBytes)) throw new Error('Nicht unterstütztes oder zu großes lokales Medium.');
      const name = input.name.replace(/[\u0000-\u001f\u007f/\\]/gu, '-').trim().slice(0, 100) || (kind === 'audio' ? 'Audio.wav' : 'Bild');
      const origin = input.deliveryOrigin === undefined ? undefined : readDeliveryOrigin(input.deliveryOrigin);
      if (input.deliveryOrigin !== undefined && (!origin || source !== 'brain' || typeof input.deliveryOrigin.sha256 !== 'string' || !digestPattern.test(input.deliveryOrigin.sha256))) throw new Error('Ungültige Herkunft des Produktionsresultats.');
      const derived = input.deliveryOrigin?.derivation;
      if (derived !== undefined && (!prepared || kind !== 'audio' || !origin || !derived || derived.preset !== 'quality-mono-48khz-v2' ||
          typeof derived.sourceSha256 !== 'string' || !digestPattern.test(derived.sourceSha256) || derived.sourceSha256 === input.deliveryOrigin!.sha256)) throw new Error('Ungültiger Bearbeitungsnachweis.');
      const deliveryOrigin = origin && Object.freeze({ ...origin, sha256: input.deliveryOrigin!.sha256,
        ...(derived && { derivation: Object.freeze({ sourceSha256: derived.sourceSha256, preset: derived.preset }) }) });
      return { blob, source, kind, name, deliveryOrigin };
    });
    this.pending = true;
    try {
      const staged = [...initial];
      const results: LocalArtifactPublication[] = [];
      let totalBytes = initial.reduce((sum, entry) => sum + entry.blob.size, 0);
      if (!globalThis.crypto?.subtle) throw new Error('Lokale Integritätsprüfung benötigt einen sicheren Browserkontext.');
      for (const { blob, source, kind, name, deliveryOrigin } of captured) {
        check();
        // Exact-byte deduplication includes earlier members of this batch.
        const digest = await sha256Blob(blob);
        if (deliveryOrigin && deliveryOrigin.sha256 !== digest) throw new Error('Datei passt nicht zum bestätigten Produktionsresultat.');
        // Do not collapse distinct project/run origins into an unrelated local
        // entry, even when their audio bytes happen to match.
        const identity = deliveryOrigin ? await sha256Blob(new Blob([JSON.stringify([digest, deliveryOrigin.runId,
          deliveryOrigin.projectId, deliveryOrigin.projectVersion, deliveryOrigin.projectUpdatedAt,
          ...(deliveryOrigin.derivation ? [deliveryOrigin.derivation.sourceSha256, deliveryOrigin.derivation.preset] : [])])])) : digest;
        check();
        const id = `${blob.type}:${identity}`;
        const existing = staged.find(entry => entry.id === id);
        if (existing) { results.push(Object.freeze({ artifact: existing, reused: true })); continue; }
        if (staged.length >= MAX_LOCAL_ARTIFACTS || totalBytes + blob.size > MAX_LOCAL_ARTIFACT_BYTES) {
          throw new Error('Lokale Medienablage voll (8 Dateien / 24 MiB). Entferne gezielt eine Kopie.');
        }
        let detail: string;
        if (kind === 'audio') {
          const pcm = await readStudioPcmWav(blob);
          check();
          const channels = pcm.channels.length === 1 ? 1 : 2;
          if (deliveryOrigin?.derivation && (pcm.sampleRate !== 48000 || channels !== 1)) throw new Error('Arbeitskopie entspricht nicht dem bestätigten Zielformat.');
          const verified = await inspectGeneratedStudioWav(blob, { frames: pcm.frames, channels, sampleRate: pcm.sampleRate });
          detail = `${verified.durationSec.toFixed(2)} s · ${pcm.sampleRate} Hz · ${channels === 1 ? 'Mono' : 'Stereo'}`;
        } else {
          const url = await rasterArtifactDataUrl(blob);
          check();
          const dimensions = await verifyRasterImage(url);
          detail = `${dimensions.width} × ${dimensions.height}`;
        }
        check();
        const artifact = Object.freeze({ id, source, kind, name, blob, detail, ...(deliveryOrigin && { deliveryOrigin }) });
        staged.push(artifact);
        totalBytes += blob.size;
        results.push(Object.freeze({ artifact, reused: false }));
      }
      check();
      if (staged.length !== initial.length) this.update(staged);
      return Object.freeze(results);
    } finally { this.pending = false; }
  }
}
