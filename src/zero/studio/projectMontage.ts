import { localArtifactDataUrl, MAX_LOCAL_ARTIFACTS, MAX_LOCAL_ARTIFACT_BYTES, type LocalArtifact } from './localArtifactShelf.ts';
import type { FilmScene, ProjectAsset, StudioProject } from '../../types/zero.ts';
import { inspectRasterDataUrl, verifyRasterImage } from '../../../lib/localImageExport.ts';
import { isEmbeddedStudioWav, embeddedStudioWav, readStudioPcmWav, analyzeStudioAudio } from '../../../lib/localAudioEditor.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from '../../../lib/videoFramePlan.ts';
import { buildVideoSubtitleCues, videoSubtitlesToSrt } from '../../../lib/videoSubtitles.ts';
import { awaitVideoRead } from '../../../lib/videoValidation.ts';
import { MAX_LOCAL_MONTAGE_BYTES } from '../../../lib/montageWebm.ts';
import { hasUsableVoiceSignal } from '../../../lib/videoAudioMix.ts';
import { compileMontageDirection, type MontageDirection } from '../../../lib/montageDirection.ts';
import { CAMERA_RHYTHMS, type CameraRhythmName } from '../../../lib/sceneCameraRhythm.ts';
import { readStudioDraft, writeStudioDraft } from '../../../lib/studioSession.ts';

export const MAX_MONTAGE_SHOTS = 12;
export const MAX_MONTAGE_SECONDS = 60;
const MAX_IMAGE_BATCH_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 8 * 1024 * 1024;
export const MONTAGE_CAMERAS = ['Statisch', 'Langsamer Zoom-In', 'Sanfter Zoom-Out', 'Schwenk Links', 'Schwenk Rechts', 'Vertikaler Tilt'] as const;
export type MontageCamera = typeof MONTAGE_CAMERAS[number];
export interface MontageShot extends MontageDirection { assetId: string; durationSec: number; camera: MontageCamera; caption: string; rhythm?: CameraRhythmName; }
export interface MontageDraft {
  projectId: string; projectVersion: number; projectUpdatedAt: string;
  shots: readonly MontageShot[]; soundtrackId: string;
  aspectRatio: '16:9' | '9:16'; resolution: '720p' | '1080p'; burnSubtitles: boolean;
  format: 'mp4' | 'browser';
}
export type MontageProject = Pick<StudioProject, 'id' | 'version' | 'updatedAt' | 'assets' | 'ownerId'>;
type OwnedMontageProject = MontageProject;
export type MontageMedia = Pick<ProjectAsset, 'id' | 'title' | 'type' | 'url'>;
/** Deliberately not a ProjectAsset: no model ID, persistence or archive identity. */
export type MontageLocalMedia = Readonly<MontageMedia & { type: 'image' | 'audio'; origin: 'local-fusion'; bytes: number }>;
export async function createMontageLocalMedia(artifact: LocalArtifact): Promise<MontageLocalMedia> {
  const url = await localArtifactDataUrl(artifact);
  return Object.freeze({ id: `local-fusion:${artifact.id}`, type: artifact.kind, title: `Lokal · ${artifact.name}`, url, origin: 'local-fusion', bytes: artifact.blob.size });
}
export function montageMedia(project: MontageProject, local: readonly MontageLocalMedia[]): readonly MontageMedia[] {
  if (local.length > MAX_LOCAL_ARTIFACTS || local.reduce((sum, item) => sum + item.bytes, 0) > MAX_LOCAL_ARTIFACT_BYTES ||
      local.some(item => item.origin !== 'local-fusion' || !item.id.startsWith('local-fusion:') || !['image', 'audio'].includes(item.type) ||
        !Number.isSafeInteger(item.bytes) || item.bytes < 12 || typeof item.url !== 'string' || item.url.length > Math.ceil(item.bytes / 3) * 4 + 64 ||
        (item.type === 'image' ? !isMontageImage(item) : !isMontageSoundtrack(item)))) throw new Error('Ungültige oder zu große lokale Montagequellen.');
  return [...project.assets, ...local];
}
function verifyLocalMediaEncoding(local: readonly MontageLocalMedia[]): void {
  for (const item of local) {
    const encoded = item.url.slice(item.url.indexOf(',') + 1);
    const bytes = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
    if (bytes !== item.bytes || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) throw new Error('Lokale Montagequelle stimmt nicht mit ihrer Dateigröße überein.');
  }
}
export interface MontagePlan {
  draft: MontageDraft; sourceOwnerId?: string; scenes: FilmScene[]; sourceAssets: readonly MontageMedia[]; localSourceIds: readonly string[];
  durationSec: number; audioUrl?: string; soundtrackType?: 'audio' | 'music'; subtitleSrt: string;
}
export interface PreparedMontage { plan: MontagePlan; audioDurationSec?: number; imageCount: number; }
export interface MontageRenderRequest {
  scenes: FilmScene[]; aspectRatio: MontageDraft['aspectRatio']; requestedResolution: MontageDraft['resolution'];
  burnSubtitles: boolean; audioUrl?: string; includeSceneVoiceovers: false; requireMp4: boolean;
  preserveSceneTiming: true; requireSceneStills: true; allowOwnServerCpuMp4: false;
  signal: AbortSignal; onProgress?: (pct: number, label: string) => void;
}
export interface MontageRenderResult {
  videoUrl: string; mimeType: string; blob?: Blob; durationSec: number; sizeBytes: number;
  hasAudioTrack: boolean; audioTrackMetadataVerified: boolean; videoDecodeVerified: boolean;
  browserAudioTrackDetected: boolean | null; mediaWarnings?: string[]; subtitleSrt?: string;
}
export interface MontageOutput { video: MontageRenderResult; audioSignalVerified: boolean; }

/** Eligibility is a lightweight listing filter, not a byte or decoder proof. */
export function isMontageImage(asset: MontageMedia): boolean {
  return asset.type === 'image' && typeof asset.url === 'string' && asset.url.length <= 12 * 1024 * 1024 && /^data:image\/(?:png|jpeg|webp);base64,/.test(asset.url);
}
export function isMontageSoundtrack(asset: MontageMedia): boolean {
  return (asset.type === 'music' || asset.type === 'audio') && isEmbeddedStudioWav(asset.url);
}
export function defaultMontageDraft(project: MontageProject): MontageDraft {
  return { projectId: project.id, projectVersion: project.version, projectUpdatedAt: project.updatedAt,
    shots: [], soundtrackId: '', aspectRatio: '9:16', resolution: '720p', burnSubtitles: true, format: 'mp4' };
}

const MONTAGE_CHECKPOINT_KEY = 'montage-checkpoint';

type MontageSourcePin = { id: string; type: MontageMedia['type']; sha256: string };
type MontageCheckpoint = { version: 1; ownerId: string; draft: MontageDraft } |
  { version: 2; ownerId: string; draft: MontageDraft; sources: MontageSourcePin[] };
type CheckpointReader = Pick<Storage, 'getItem'>;
type CheckpointStorage = Pick<Storage, 'getItem' | 'setItem'>;

function readMontageCheckpoint(storage: CheckpointReader | undefined): MontageCheckpoint | undefined {
  try {
    const value = JSON.parse(readStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, '')) as MontageCheckpoint;
    if (!value || typeof value.ownerId !== 'string' || !value.ownerId || typeof value.draft?.projectId !== 'string') return;
    if (value.version === 1) return value;
    if (value.version === 2 && Array.isArray(value.sources) && value.sources.length > 0 && value.sources.length <= MAX_MONTAGE_SHOTS + 1 &&
      value.sources.every(pin => pin && typeof pin.id === 'string' && pin.id.length > 0 &&
        ['image', 'music', 'audio'].includes(pin.type) && typeof pin.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(pin.sha256)) &&
      new Set(value.sources.map(pin => pin.id)).size === value.sources.length) return value;
  } catch { /* Missing or invalid session storage. */ }
  return undefined;
}

function ownsMontageCheckpoint(checkpoint: MontageCheckpoint | undefined, project: OwnedMontageProject): checkpoint is MontageCheckpoint {
  return Boolean(project.ownerId && checkpoint && checkpoint.ownerId === project.ownerId && checkpoint.draft.projectId === project.id);
}

/** An owned saved edit can be removed even when its old media no longer
 * compile. This does not grant source or export approval. */
export function hasSavedMontageDraft(storage: CheckpointReader | undefined, project: OwnedMontageProject): boolean {
  return ownsMontageCheckpoint(readMontageCheckpoint(storage), project);
}

function compileOwnedMontage(checkpoint: MontageCheckpoint | undefined, project: OwnedMontageProject): MontagePlan | undefined {
  if (!ownsMontageCheckpoint(checkpoint, project)) return;
  try {
    const plan = compileProjectMontage(project, checkpoint.draft);
    if (checkpoint.version === 2 && (checkpoint.sources.length !== plan.sourceAssets.length ||
      checkpoint.sources.some((pin, index) => pin.id !== plan.sourceAssets[index].id || pin.type !== plan.sourceAssets[index].type))) return;
    return plan;
  } catch { return undefined; }
}

/** This synchronous Task Center lookup locates a candidate, not an accepted
 * source. Exact content checks and decoder proof occur before editor use. */
export function findMontageResumeProject(storage: CheckpointReader | undefined, projects: readonly OwnedMontageProject[]): string | undefined {
  const checkpoint = readMontageCheckpoint(storage);
  const matches = checkpoint ? projects.filter(item => item.id === checkpoint.draft.projectId) : [];
  const project = matches.length === 1 ? matches[0] : undefined;
  return project && compileOwnedMontage(checkpoint, project) ? project.id : undefined;
}

async function pinMontageSources(plan: MontagePlan, isCurrent: () => boolean): Promise<MontageSourcePin[]> {
  if (!globalThis.crypto?.subtle) throw new Error('Sichere Quellprüfung nicht verfügbar. Schnitt nicht gesichert.');
  const pins: MontageSourcePin[] = [];
  // Hash each exact embedded representation separately. Do not retain another
  // image/audio copy or concatenate the full media batch into a single buffer.
  for (const asset of plan.sourceAssets) {
    if (!isCurrent()) throw new Error('Montagequellen haben sich geändert.');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(asset.url));
    if (!isCurrent()) throw new Error('Montagequellen haben sich geändert.');
    pins.push({ id: asset.id, type: asset.type, sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') });
  }
  return pins;
}

/** Store the edit and exact selected source identities, never media bytes.
 * Do not overwrite another save or a changed source while hashing. */
export async function saveMontageDraft(storage: CheckpointStorage | undefined, project: OwnedMontageProject, draft: MontageDraft,
    isCurrent: () => boolean = () => true): Promise<boolean> {
  if (!project.ownerId || !storage || !isCurrent()) return false;
  const original = readStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, '');
  const plan = compileProjectMontage(project, draft);
  const current = () => isCurrent() && montageSourcesCurrent(project, plan);
  const sources = await pinMontageSources(plan, current);
  if (!current() || readStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, '') !== original) return false;
  const payload = JSON.stringify({ version: 2, ownerId: project.ownerId, draft: plan.draft, sources });
  return payload.length <= 30_000 && writeStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, payload);
}

/** A v1 edit has no saved content proof. It remains editable, but must be
 * explicitly rechecked before rendering; v2 must also match its saved pins. */
export async function restoreMontageDraft(storage: CheckpointReader | undefined, project: OwnedMontageProject,
    isCurrent: () => boolean = () => true): Promise<MontageDraft | undefined> {
  const original = readStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, '');
  const checkpoint = readMontageCheckpoint(storage);
  const plan = compileOwnedMontage(checkpoint, project);
  if (!plan || !checkpoint || !isCurrent()) return;
  const current = () => isCurrent() && montageSourcesCurrent(project, plan) && readStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, '') === original;
  if (checkpoint.version === 2) {
    try {
      const pins = await pinMontageSources(plan, current);
      if (pins.some((pin, index) => pin.sha256 !== checkpoint.sources[index].sha256)) return;
    } catch { return; }
  }
  return current() ? plan.draft : undefined;
}

export function clearMontageDraft(storage: CheckpointStorage | undefined, project: OwnedMontageProject): boolean {
  return hasSavedMontageDraft(storage, project) && writeStudioDraft(storage, MONTAGE_CHECKPOINT_KEY, '');
}
export function moveMontageShot(shots: readonly MontageShot[], index: number, direction: -1 | 1): MontageShot[] {
  if (!Number.isInteger(index) || index < 0 || index >= shots.length || ![-1, 1].includes(direction)) throw new Error('Ungültige Schnittposition.');
  const next = [...shots];
  const target = index + direction;
  if (target >= 0 && target < next.length) [next[index], next[target]] = [next[target], next[index]];
  return next;
}
function uniqueAsset(media: readonly MontageMedia[], id: string): MontageMedia {
  const found = media.filter(asset => asset.id === id);
  if (typeof id !== 'string' || !id.trim() || found.length !== 1) throw new Error('Ein ausgewähltes Projektmedium fehlt oder ist nicht eindeutig.');
  return found[0];
}

/** Compile a separate, local cut. Never reuse scene IDs, speech metadata or
 * archive clips from the original project. Only explicitly selected media are used. */
export function compileProjectMontage(project: MontageProject, draft: MontageDraft, local: readonly MontageLocalMedia[] = []): MontagePlan {
  if (!project.id || !Number.isSafeInteger(project.version) || project.version < 1 || !project.updatedAt ||
      draft.projectId !== project.id || draft.projectVersion !== project.version || draft.projectUpdatedAt !== project.updatedAt) throw new Error('Die Projektversion hat sich geändert. Bitte einen neuen Montageentwurf erstellen.');
  if (!Array.isArray(draft.shots) || !draft.shots.length || draft.shots.length > MAX_MONTAGE_SHOTS ||
      !['16:9', '9:16'].includes(draft.aspectRatio) || !['720p', '1080p'].includes(draft.resolution) ||
      !['mp4', 'browser'].includes(draft.format) || typeof draft.burnSubtitles !== 'boolean' || typeof draft.soundtrackId !== 'string') throw new Error('Ungültiger Montageentwurf.');
  const media = montageMedia(project, local);
  verifyLocalMediaEncoding(local);
  const selected: MontageMedia[] = [];
  const ids = new Set<string>();
  let imageBytes = 0;
  let durationSec = 0;
  const scenes = draft.shots.map((shot, index): FilmScene => {
    if (!shot || !Number.isSafeInteger(shot.durationSec) || shot.durationSec < 2 || shot.durationSec > 15 ||
        !MONTAGE_CAMERAS.includes(shot.camera) || typeof shot.caption !== 'string' || shot.caption.length > 240 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(shot.caption)) throw new Error('Je Bild sind 2–15 ganze Sekunden und höchstens 240 Untertitelzeichen erlaubt.');
    if (shot.rhythm !== undefined && !CAMERA_RHYTHMS.includes(shot.rhythm)) throw new Error('Unbekannter Kamerarhythmus.');
    const rhythm = shot.camera !== 'Statisch' && shot.rhythm && shot.rhythm !== 'standard' ? `Kamerarhythmus: ${shot.rhythm}.` : '';
    const direction = compileMontageDirection(shot);
    const asset = uniqueAsset(media, shot.assetId);
    if (ids.has(asset.id) || !isMontageImage(asset)) throw new Error('Nur eindeutige eingebettete PNG-, JPEG- oder WebP-Projektbilder sind zulässig.');
    ids.add(asset.id);
    imageBytes += inspectRasterDataUrl(asset.url).bytes;
    if (imageBytes > MAX_IMAGE_BATCH_BYTES) throw new Error('Die Montagebilder überschreiten zusammen 16 MiB.');
    durationSec += shot.durationSec;
    if (durationSec > MAX_MONTAGE_SECONDS) throw new Error('Die lokale Montage darf höchstens 60 Sekunden dauern.');
    selected.push({ ...asset });
    return { id: `montage-${index + 1}`, index, title: `Bild ${index + 1}`, location: '', timeOfDay: '',
      durationSec: shot.durationSec, cameraMovement: shot.camera, characterIds: [], narrationText: '', dialogueText: '',
      subtitleText: shot.caption.trim(), soundCue: '', imagePrompt: '', videoPrompt: [rhythm,direction].filter(Boolean).join(' '), imageUrl: asset.url, status: 'Bild bereit' };
  });
  let soundtrack: MontageMedia | undefined;
  if (draft.soundtrackId) {
    soundtrack = uniqueAsset(media, draft.soundtrackId);
    if (!isMontageSoundtrack(soundtrack)) throw new Error('Die Tonspur muss eine eingebettete Projekt-WAV-Datei sein.');
    selected.push({ ...soundtrack });
  }
  const frames = createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
  const subtitleSrt = videoSubtitlesToSrt(buildVideoSubtitleCues(scenes, frames, VIDEO_EXPORT_FPS), VIDEO_EXPORT_FPS);
  return { draft: { ...draft, shots: draft.shots.map((shot: MontageShot) => ({ ...shot, ...(shot.focusKeys ? { focusKeys: { curve: shot.focusKeys.curve, keys: shot.focusKeys.keys.map(row=>[...row]) } } : {}) })) }, sourceOwnerId: project.ownerId, scenes, sourceAssets: selected, localSourceIds: selected.filter(asset => local.some(item => item.id === asset.id)).map(asset => asset.id), durationSec,
    ...(soundtrack ? { audioUrl: soundtrack.url, soundtrackType: soundtrack.type as 'music' | 'audio' } : {}), subtitleSrt };
}

/** Reject a changed revision or changed/ambiguous asset bytes, even if a
 * client accidentally keeps a stale project version during an async render. */
export function montageSourcesCurrent(project: MontageProject, plan: MontagePlan, local: readonly MontageLocalMedia[] = []): boolean {
  if (project.ownerId !== plan.sourceOwnerId || project.id !== plan.draft.projectId || project.version !== plan.draft.projectVersion || project.updatedAt !== plan.draft.projectUpdatedAt) return false;
  let media: readonly MontageMedia[];
  try { media = montageMedia(project, local); } catch { return false; }
  return plan.sourceAssets.every(asset => {
    const matches = media.filter(candidate => candidate.id === asset.id);
    return matches.length === 1 && matches[0].type === asset.type && matches[0].url === asset.url &&
      plan.localSourceIds.includes(asset.id) === local.some(item => item.id === asset.id);
  });
}

export async function prepareProjectMontage(plan: MontagePlan, signal: AbortSignal, decodeImage = verifyRasterImage): Promise<PreparedMontage> {
  for (const scene of plan.scenes) {
    signal.throwIfAborted();
    const dimensions = await decodeImage(scene.imageUrl!);
    signal.throwIfAborted();
    if (!Number.isSafeInteger(dimensions.width) || !Number.isSafeInteger(dimensions.height) || dimensions.width < 1 || dimensions.height < 1 || dimensions.width * dimensions.height > MAX_IMAGE_PIXELS) throw new Error('Ein Montagebild überschreitet 8 Megapixel oder konnte nicht geprüft werden.');
  }
  let audioDurationSec: number | undefined;
  if (plan.audioUrl) {
    const audio = await readStudioPcmWav(embeddedStudioWav(plan.audioUrl));
    signal.throwIfAborted();
    const stats = analyzeStudioAudio(audio);
    if (stats.peak < .001 || stats.rms < .0005 || !audio.channels.some(channel => channel.some((sample, index) => index > 0 && Math.abs(sample - channel[0]) >= .002))) throw new Error('Die ausgewählte WAV enthält kein ausreichendes wechselndes Signal.');
    audioDurationSec = stats.durationSec;
    // Music may loop as a deliberate soundtrack. Voice/editor audio is never looped.
    if (plan.soundtrackType === 'audio' && audioDurationSec < plan.durationSec) throw new Error('Die Audiospur ist kürzer als der Schnitt. Kürze die Montage oder wähle eine passende WAV. Nur Musik wird wiederholt.');
  }
  signal.throwIfAborted();
  return { plan, audioDurationSec, imageCount: plan.scenes.length };
}

/** Test audio in the finished container, not just the input or recorder track.
 * Offline decoding makes no sound and starts no provider or server operation. */
export async function verifyMontageAudio(blob: Blob, expectedDurationSec: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (blob.size > MAX_LOCAL_MONTAGE_BYTES) throw new Error('Montageausgabe ist zu groß für die lokale Tonprüfung.');
  const bytes = await awaitVideoRead(() => blob.arrayBuffer(), signal);
  const context = new OfflineAudioContext(1, 1, 16000);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new Error('Lokale Tonprüfung hat das Zeitlimit erreicht.')), 30000);
  const onAbort = () => timeout.abort(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    const decoded = await awaitVideoRead(() => context.decodeAudioData(bytes), timeout.signal);
    signal.throwIfAborted();
    if (!Number.isFinite(decoded.duration) || Math.abs(decoded.duration - expectedDurationSec) > .75 || !hasUsableVoiceSignal(decoded)) throw new Error('Der exportierte Ton ist stumm oder seine Dauer stimmt nicht mit dem Schnitt überein.');
  } finally { clearTimeout(timer); signal.removeEventListener('abort', onAbort); }
}

/** Start only on explicit action, with the original compositor and strict
 * input/output gates. No own-server converter or alternate inference path. */
export async function renderPreparedMontage(prepared: PreparedMontage, render: (options: MontageRenderRequest) => Promise<MontageRenderResult>,
    signal: AbortSignal, onProgress?: (pct: number, label: string) => void, verifyAudio = verifyMontageAudio): Promise<MontageOutput> {
  signal.throwIfAborted();
  const { plan } = prepared;
  const { draft } = plan;
  const video = await render({ scenes: plan.scenes.map(scene => ({ ...scene, characterIds: [] })), aspectRatio: draft.aspectRatio,
    requestedResolution: draft.resolution, burnSubtitles: draft.burnSubtitles, audioUrl: plan.audioUrl,
    includeSceneVoiceovers: false, requireMp4: draft.format === 'mp4', preserveSceneTiming: true, requireSceneStills: true,
    allowOwnServerCpuMp4: false, signal, onProgress });
  try {
    signal.throwIfAborted();
    if (!(video.blob instanceof Blob) || !video.videoUrl.startsWith('blob:') || video.blob.size <= 0 || video.blob.size > MAX_LOCAL_MONTAGE_BYTES || video.sizeBytes !== video.blob.size ||
        !video.videoDecodeVerified || video.durationSec !== plan.durationSec || video.hasAudioTrack !== Boolean(plan.audioUrl) ||
        !['video/mp4', 'video/webm'].includes(video.mimeType) || video.blob.type !== video.mimeType ||
        (draft.format === 'mp4' && video.mimeType !== 'video/mp4') || (video.mimeType === 'video/mp4' && !video.audioTrackMetadataVerified) ||
        (plan.audioUrl && video.browserAudioTrackDetected === false) || (video.subtitleSrt ?? '') !== plan.subtitleSrt) throw new Error('Der fertige Export stimmt nicht mit dem bestätigten Montageplan überein.');
    if (plan.audioUrl) {
      onProgress?.(99, 'Prüfe das dekodierte Signal der fertigen Tonspur...');
      await verifyAudio(video.blob, plan.durationSec, signal);
    }
    signal.throwIfAborted();
    return { video, audioSignalVerified: Boolean(plan.audioUrl) };
  } catch (error) {
    if (typeof video.videoUrl === 'string' && video.videoUrl.startsWith('blob:')) URL.revokeObjectURL(video.videoUrl);
    throw error;
  }
}
