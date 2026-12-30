import { awaitVideoRead, MAX_VIDEO_EXPORT_BYTES, readVideoBlobRange, throwIfVideoAborted } from './videoValidation.ts';
import { localPreviewVersion } from './studioSession.ts';
import { canUsePreviewSlot,previewExportDirectory } from '../src/zero/memory/previewExport.ts';
import { readDirectorResumeMetadata, sameDirectorExportProject, readSourceClipProvenance, readSourceAudioProvenance, matchesSourceAudioCut, readVerifiedMusicSource, type AudioByteIdentity, type DirectorResumeMetadata, type SourceClipProvenance, type SourceAudioProvenance } from './directorExportResume.mjs';

// Preserve the existing Director slot and its automatic-resume contract.
export type ExportCheckpointSource = 'director' | 'video-studio';
const CHECKPOINT_NAMES: Record<ExportCheckpointSource, string> = {
  director: 'zero-completed-mp4-v1.bin',
  'video-studio': 'zero-video-studio-mp4-v1.bin',
};
const BLOCK = 1024 * 1024;
const MAX_HEADER = 512 * 1024;
const PREFIX = 36;
class StoredAudioProofError extends Error {}
export interface ExportProjectIdentity { id: string; ownerId?: string; version: number; updatedAt: string }
export interface ExportRecoveryOptions { width: number; height: number; allowRecorderLeadIn: boolean; useVideoPresentationEnd: boolean }
interface ExportCheckpointVideo {
  blob?: Blob; mimeType: string; sizeBytes: number; durationSec: number; hasAudioTrack: boolean;
  audioTrackMetadataVerified: boolean; videoDecodeVerified: boolean; audioPlaybackVerified: false;
  fullSceneClipsUsed?: boolean; subtitleSrt?: string; mp4Recovery?: ExportRecoveryOptions;
  sourceClipProvenance?: SourceClipProvenance;
  sourceAudioProvenance?: SourceAudioProvenance;
  verifiedMusicSource?: AudioByteIdentity;
  mediaWarnings?: string[];
}
interface Manifest {
  format: 1; project: ExportProjectIdentity; sizeBytes: number; durationSec: number;
  hasAudioTrack: boolean; fullSceneClipsUsed: boolean; subtitleSrt: string;
  recovery: ExportRecoveryOptions; hashes: string[];
  directorResume?: DirectorResumeMetadata;
  studioExport?: { warnings: string[] };
  sourceClipProvenance?: SourceClipProvenance;
  sourceAudioProvenance?: SourceAudioProvenance;
  verifiedMusicSource?: AudioByteIdentity;
}
interface CheckpointWriter { write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }
interface CheckpointDirectory {
  previewCache?:true;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    getFile(): Promise<Blob>; createWritable(options?: { keepExistingData?: boolean }): Promise<CheckpointWriter>;
  }>;
  removeEntry(name: string): Promise<void>;
}
export interface StoredMp4 { blob: Blob; manifest: Manifest }
/** Valid historical source manifest, but the finished media failed verification. */
export interface UnavailableStoredMp4 { mediaUnavailable: true; manifest: Manifest }

function identity(project: ExportProjectIdentity): ExportProjectIdentity | undefined {
  if (!project.ownerId || !project.id || !Number.isSafeInteger(project.version) || project.version < 0 || !project.updatedAt) return undefined;
  return { id: project.id, ownerId: project.ownerId, version: project.version, updatedAt: project.updatedAt };
}
function sameIdentity(a: ExportProjectIdentity | undefined, b: ExportProjectIdentity): boolean {
  return Boolean(a && a.id === b.id && a.ownerId === b.ownerId && a.version === b.version && a.updatedAt === b.updatedAt);
}
function validRecovery(value: unknown): value is ExportRecoveryOptions {
  if (!value || typeof value !== 'object') return false;
  const r = value as ExportRecoveryOptions;
  return [r.width, r.height].every(n => Number.isInteger(n) && n > 0 && n <= 4096) &&
    typeof r.allowRecorderLeadIn === 'boolean' && typeof r.useVideoPresentationEnd === 'boolean' &&
    (!r.allowRecorderLeadIn || r.useVideoPresentationEnd);
}
function readStudioWarnings(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 480 ||
      value.some(w => typeof w !== 'string' || w.length > 1500) ||
      value.reduce((sum, w) => sum + w.length, 0) > 64000) return undefined;
  return [...value];
}
function validManifest(value: unknown, project: ExportProjectIdentity, source: ExportCheckpointSource): value is Manifest {
  if (!value || typeof value !== 'object') return false;
  const m = value as Manifest;
  return m.format === 1 && sameIdentity(m.project, project) && Number.isSafeInteger(m.sizeBytes) &&
    m.sizeBytes > 0 && m.sizeBytes <= MAX_VIDEO_EXPORT_BYTES && Number.isFinite(m.durationSec) &&
    m.durationSec > 0 && m.durationSec <= 1200 && typeof m.hasAudioTrack === 'boolean' &&
    typeof m.fullSceneClipsUsed === 'boolean' && typeof m.subtitleSrt === 'string' && validRecovery(m.recovery) &&
    (source === 'director' ? m.studioExport === undefined :
      m.directorResume === undefined && Boolean(readStudioWarnings(m.studioExport?.warnings))) &&
    (m.directorResume === undefined || Boolean(readDirectorResumeMetadata(m.directorResume, m.fullSceneClipsUsed))) &&
    (m.sourceAudioProvenance === undefined || matchesSourceAudioCut(readSourceAudioProvenance(m.sourceAudioProvenance, project.id), readSourceClipProvenance(m.sourceClipProvenance, project.id, m.durationSec), m.hasAudioTrack)) &&
    (m.verifiedMusicSource === undefined || (source === 'director' && Boolean(readVerifiedMusicSource(m)))) &&
    (m.sourceClipProvenance === undefined || (m.fullSceneClipsUsed && Boolean(readSourceClipProvenance(m.sourceClipProvenance, project.id, m.durationSec)))) &&
    Array.isArray(m.hashes) && m.hashes.length === Math.ceil(m.sizeBytes / BLOCK) &&
    m.hashes.every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h));
}

/** Validate the small manifest before opening any media ranges. A missing or
 * corrupt entry is replaceable. An unreadable entry must not be overwritten. */
async function readCheckpointManifest(root: CheckpointDirectory, owner: ExportProjectIdentity, signal: AbortSignal, source: ExportCheckpointSource, retainSourceProof = false) {
  let file: Blob;
  try {
    const handle = await awaitVideoRead(() => root.getFileHandle(CHECKPOINT_NAMES[source]), signal);
    file = await awaitVideoRead(() => handle.getFile(), signal);
  } catch (error) {
    throwIfVideoAborted(signal);
    if (error && typeof error === 'object' && 'name' in error && error.name === 'NotFoundError') return undefined;
    throw error;
  }
  if (file.size <= PREFIX || file.size > MAX_VIDEO_EXPORT_BYTES + MAX_HEADER + PREFIX) return undefined;
  const prefix = await readVideoBlobRange(file, 0, PREFIX, signal);
  if (prefix.byteLength !== PREFIX) return undefined;
  const headerLength = new DataView(prefix.buffer).getUint32(0);
  const mediaOffset = PREFIX + headerLength;
  if (headerLength < 1 || headerLength > MAX_HEADER || mediaOffset > file.size) return undefined;
  const header = await readVideoBlobRange(file, PREFIX, mediaOffset, signal);
  if (header.byteLength !== headerLength) return undefined;
  const digest = new Uint8Array(await awaitVideoRead(() => crypto.subtle.digest('SHA-256', header.buffer as ArrayBuffer), signal));
  throwIfVideoAborted(signal);
  if (!digest.every((byte, i) => byte === prefix[i + 4])) return undefined;
  let manifest: unknown;
  try { manifest = JSON.parse(new TextDecoder().decode(header.buffer as ArrayBuffer)); }
  catch { return undefined; }
  if (retainSourceProof && manifest && typeof manifest === 'object') {
    const supplied = manifest as Manifest;
    if (sameIdentity(supplied.project, owner) && supplied.sourceAudioProvenance !== undefined &&
        !matchesSourceAudioCut(readSourceAudioProvenance(supplied.sourceAudioProvenance, owner.id),
          readSourceClipProvenance(supplied.sourceClipProvenance, owner.id, supplied.durationSec), supplied.hasAudioTrack)) {
      throw new StoredAudioProofError('Gespeicherter Tonspur-Nachweis ungültig. Kein automatischer Neuauftrag.');
    }
    if (sameIdentity(supplied.project,owner) && supplied.verifiedMusicSource!==undefined &&
        (source!=='director' || !readVerifiedMusicSource(supplied))) {
      throw new StoredAudioProofError('Gespeicherter Musiknachweis ungültig. Kein automatischer Neuauftrag.');
    }
  }
  if (!validManifest(manifest, owner, source) ||
      (file.size !== mediaOffset + manifest.sizeBytes && !(retainSourceProof && (manifest.sourceClipProvenance || manifest.verifiedMusicSource)))) return undefined;
  return { file, manifest, mediaOffset };
}

async function chunkHash(blob: Blob, offset: number, signal?: AbortSignal): Promise<string> {
  throwIfVideoAborted(signal);
  const bytes = await readVideoBlobRange(blob, offset, offset + BLOCK, signal);
  if (bytes.byteLength !== Math.min(BLOCK, blob.size - offset)) throw new Error('Unvollständiger MP4-Sicherungsblock.');
  throwIfVideoAborted(signal);
  const hash = new Uint8Array(await awaitVideoRead(() => crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer), signal));
  throwIfVideoAborted(signal);
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}
async function verifyCheckpointBody(checkpoint: { file: Blob; manifest: Manifest; mediaOffset: number }, signal: AbortSignal): Promise<Blob | undefined> {
  const { file, manifest, mediaOffset } = checkpoint;
  if (file.size !== mediaOffset + manifest.sizeBytes) return undefined;
  const blob = file.slice(mediaOffset, file.size, 'video/mp4');
  for (let i = 0; i < manifest.hashes.length; i++) {
    if (await chunkHash(blob, i * BLOCK, signal) !== manifest.hashes[i]) return undefined;
  }
  throwIfVideoAborted(signal);
  return blob;
}
async function browserDirectory(): Promise<CheckpointDirectory | undefined> {
  const storage = globalThis.navigator?.storage;
  return typeof storage?.getDirectory === 'function' ? storage.getDirectory() : undefined;
}

async function directorDirectory():Promise<CheckpointDirectory|undefined>{
  try {
    const root=await browserDirectory();
    if(root)return root;
  } catch(error) {
    if (!canUsePreviewSlot(error))throw error;
  }
  if (localPreviewVersion() && typeof indexedDB!=='undefined')return previewExportDirectory(CHECKPOINT_NAMES.director);
}

/** One bounded origin-private slot per studio, atomic close, no network.
 * The legacy Director slot is unchanged. The manual studio slot never grants
 * automatic Director resume authority. Reads use bounded 1 MiB blocks.
 * Different owners or project versions are never eligible for recovery. */
export function createVideoExportCheckpointStore(directory = directorDirectory, source: ExportCheckpointSource = 'director') {
  let tail: Promise<unknown> = Promise.resolve();
  let epoch = 0;
  let enabled = true;
  // Invalidate read-only waits on logout while keeping OPFS writes serialized.
  let readEpoch = new AbortController();
  function queued<T>(run: () => Promise<T>): Promise<T> {
    const result = tail.then(run);
    tail = result.catch(() => undefined);
    return result;
  }
  function readStored(project: ExportProjectIdentity, signal: AbortSignal | undefined, retainSourceProof: false): Promise<StoredMp4 | undefined>;
  function readStored(project: ExportProjectIdentity, signal: AbortSignal | undefined, retainSourceProof: true): Promise<StoredMp4 | UnavailableStoredMp4 | undefined>;
  function readStored(project: ExportProjectIdentity, signal: AbortSignal | undefined, retainSourceProof: boolean): Promise<StoredMp4 | UnavailableStoredMp4 | undefined> {
    const owner = identity(project), ticket = epoch;
    const activeRead = signal ? AbortSignal.any([signal, readEpoch.signal]) : readEpoch.signal;
    return queued(async () => {
      throwIfVideoAborted(signal);
      if (!enabled || !owner || ticket !== epoch) return undefined;
      try {
        const root = await awaitVideoRead(directory, activeRead);
        if (!root) return undefined;
        const checkpoint = await readCheckpointManifest(root, owner, activeRead, source, retainSourceProof);
        if (!checkpoint) return undefined;
        const { manifest } = checkpoint;
        if (root.previewCache && (source!=='director' || manifest.fullSceneClipsUsed ||
            manifest.sourceClipProvenance || manifest.sourceAudioProvenance || manifest.verifiedMusicSource))return undefined;
        // A corrupt MP4 body cannot erase the separately verified source-cut
        // proof or authorize fallback against a changed archive. Manual reads
        // never expose unverified bytes; only the automatic resume sees this.
        const unavailable = (): UnavailableStoredMp4 | undefined => {
          throwIfVideoAborted(activeRead);
          return retainSourceProof && (manifest.sourceClipProvenance || manifest.verifiedMusicSource) && ticket === epoch
            ? { mediaUnavailable: true, manifest } : undefined;
        };
        try {
          const blob = await verifyCheckpointBody(checkpoint, activeRead);
          if (!blob) return unavailable();
          throwIfVideoAborted(activeRead);
          return ticket === epoch ? { blob, manifest } : undefined;
        } catch { return unavailable(); }
      } catch (error) {
        throwIfVideoAborted(signal);
        if (retainSourceProof && ticket === epoch && error instanceof StoredAudioProofError) throw error;
        return undefined;
      }
    });
  }
  return {
    save(project: ExportProjectIdentity, input: ExportCheckpointVideo, signal?: AbortSignal, resume?: DirectorResumeMetadata): Promise<boolean> {
      // Capture the verified result at submission. The immutable Blob itself
      // is shared, but callers must not swap it or its proof/metadata while
      // hashing or writing the checkpoint asynchronously.
      const video: ExportCheckpointVideo = { ...input, mp4Recovery: input.mp4Recovery ? { ...input.mp4Recovery } : undefined };
      const owner = identity(project), ticket = epoch;
      const activeRead = signal ? AbortSignal.any([signal, readEpoch.signal]) : readEpoch.signal;
      const directorResume = readDirectorResumeMetadata(resume, video.fullSceneClipsUsed === true);
      const studioWarnings = source === 'video-studio' ? readStudioWarnings(video.mediaWarnings ?? []) : undefined;
      const sourceClipProvenance = readSourceClipProvenance(video.sourceClipProvenance, project.id, video.durationSec);
      const sourceAudioProvenance = readSourceAudioProvenance(video.sourceAudioProvenance, project.id);
      const verifiedMusicSource = readVerifiedMusicSource({...video,fullSceneClipsUsed:video.fullSceneClipsUsed===true});
      return queued(async () => {
        throwIfVideoAborted(signal);
        if (!enabled || ticket !== epoch || !owner || (source === 'video-studio' && (resume !== undefined || !studioWarnings)) || !video.videoDecodeVerified || !video.audioTrackMetadataVerified ||
            video.audioPlaybackVerified !== false || video.mimeType !== 'video/mp4' || !(video.blob instanceof Blob) ||
            video.sizeBytes !== video.blob.size || video.sizeBytes <= 0 || video.sizeBytes > MAX_VIDEO_EXPORT_BYTES ||
            !Number.isFinite(video.durationSec) || video.durationSec <= 0 || video.durationSec > 1200 ||
            !validRecovery(video.mp4Recovery) ||
            (video.sourceAudioProvenance !== undefined && !matchesSourceAudioCut(sourceAudioProvenance, sourceClipProvenance, video.hasAudioTrack)) ||
            (video.sourceClipProvenance !== undefined && (!video.fullSceneClipsUsed || !sourceClipProvenance)) ||
            (video.verifiedMusicSource!==undefined && (source!=='director'||!verifiedMusicSource))) return false;
        let writer: CheckpointWriter | undefined;
        try {
          const root = await awaitVideoRead(directory, activeRead);
          if (!root || ticket !== epoch) return false;
          if (root.previewCache && (source!=='director' || video.sizeBytes>64*1024*1024 ||
              video.fullSceneClipsUsed || sourceClipProvenance || sourceAudioProvenance || verifiedMusicSource))return false;
          {
            const previous = await readCheckpointManifest(root, owner, activeRead, source, true);
            // Keep the normal resume target for this revision. Manual exports
            // still retain their validated Blob for the current share/download.
            if (source === 'director' && ((!directorResume && previous?.manifest.directorResume) ||
                (!sourceClipProvenance && previous?.manifest.sourceClipProvenance) ||
                (!sourceAudioProvenance && previous?.manifest.sourceAudioProvenance) ||
                (previous?.manifest.verifiedMusicSource &&
                  JSON.stringify(readVerifiedMusicSource(previous.manifest))!==JSON.stringify(verifiedMusicSource)) ||
                (sourceAudioProvenance && previous?.manifest.sourceAudioProvenance &&
                  previous.manifest.directorResume?.intent === directorResume?.intent &&
                  JSON.stringify(readSourceAudioProvenance(previous.manifest.sourceAudioProvenance, owner.id)) !== JSON.stringify(sourceAudioProvenance)))) return false;
          }
          const hashes: string[] = [];
          for (let offset = 0; offset < video.sizeBytes; offset += BLOCK) hashes.push(await chunkHash(video.blob, offset, activeRead));
          const manifest: Manifest = { format: 1, project: owner, sizeBytes: video.sizeBytes, durationSec: video.durationSec,
            hasAudioTrack: video.hasAudioTrack, fullSceneClipsUsed: video.fullSceneClipsUsed === true,
            subtitleSrt: video.subtitleSrt ?? '', recovery: video.mp4Recovery, hashes,
            ...(directorResume ? { directorResume } : {}),
            ...(studioWarnings ? { studioExport: { warnings: studioWarnings } } : {}),
            ...(sourceClipProvenance ? { sourceClipProvenance } : {}),
            ...(sourceAudioProvenance ? { sourceAudioProvenance } : {}),
            ...(verifiedMusicSource ? {verifiedMusicSource} : {}) };
          const header = new TextEncoder().encode(JSON.stringify(manifest));
          if (header.length > MAX_HEADER || !validManifest(manifest, owner, source) || ticket !== epoch) return false;
          const prefix = new Uint8Array(PREFIX); new DataView(prefix.buffer).setUint32(0, header.length);
          prefix.set(new Uint8Array(await awaitVideoRead(() => crypto.subtle.digest('SHA-256', header), activeRead)), 4);
          throwIfVideoAborted(signal);
          const handle = await root.getFileHandle(CHECKPOINT_NAMES[source], { create: true });
          writer = await handle.createWritable({ keepExistingData: false });
          throwIfVideoAborted(signal);
          if (ticket !== epoch) return false;
          await writer.write(new Blob([prefix, header]));
          throwIfVideoAborted(signal);
          await writer.write(video.blob);
          throwIfVideoAborted(signal);
          if (ticket !== epoch) return false;
          await writer.close();
          writer = undefined;
          throwIfVideoAborted(signal);
          if (ticket !== epoch) return false;
          // A successful close alone is not a readback proof in either studio.
          // Confirm the committed manifest and every media block without
          // copying the entire file into memory or replacing the preview Blob.
          const committed = await readCheckpointManifest(root, owner, activeRead, source);
          if (!committed || JSON.stringify(committed.manifest) !== JSON.stringify(manifest) ||
              !await verifyCheckpointBody(committed, activeRead)) return false;
          return ticket === epoch;
        } catch {
          throwIfVideoAborted(signal);
          return false;
        } finally { if (writer) await writer.abort().catch(() => undefined); }
      });
    },
    read(project: ExportProjectIdentity, signal?: AbortSignal): Promise<StoredMp4 | undefined> {
      return readStored(project, signal, false);
    },
    readForResume(project: ExportProjectIdentity, signal?: AbortSignal): Promise<StoredMp4 | UnavailableStoredMp4 | undefined> {
      return source === 'director' ? readStored(project, signal, true) : Promise.resolve(undefined);
    },
    enable(): void { enabled = true; },
    disableAndClear(): Promise<void> {
      enabled = false;
      epoch++;
      readEpoch.abort();
      readEpoch = new AbortController();
      return queued(async () => {
        try { await (await directory())?.removeEntry(CHECKPOINT_NAMES[source]); } catch { /* missing/evicted/private storage */ }
        if (source==='director' && directory===directorDirectory && localPreviewVersion()) {
          // Also clear the preview slot if OPFS has become available since the last session.
          try { await previewExportDirectory(CHECKPOINT_NAMES.director).removeEntry(CHECKPOINT_NAMES.director); } catch { /* unavailable */ }
        }
      });
    },
  };
}
/** Explicit, read-only handoff of the last finished MP4 between studios.
 * It is a historical render of the exact saved revision, not a new export
 * using the current editor settings or a new proof of today's source media. */
export async function recoverConfirmedMp4<T extends { videoUrl: string }>(project: ExportProjectIdentity, io: {
  read(project: ExportProjectIdentity, signal?: AbortSignal): Promise<StoredMp4 | undefined>;
  restore(stored: StoredMp4, signal?: AbortSignal): Promise<T>;
  confirm(signal?: AbortSignal): Promise<ExportProjectIdentity>;
  isCurrent(): boolean;
  release(url: string): void;
}, signal?: AbortSignal): Promise<{ video: T; manifest: Manifest }> {
  const owner = identity(project);
  const checkCurrent = () => {
    throwIfVideoAborted(signal);
    if (!io.isCurrent()) throw new DOMException('MP4-Wiederherstellung durch Projekt- oder Schnittwechsel abgebrochen.', 'AbortError');
  };
  checkCurrent();
  if (!owner || !sameDirectorExportProject(owner, project)) throw new Error('Bestätigte Projektidentität für lokale MP4-Sicherung fehlt.');
  const stored = await io.read(owner, signal);
  checkCurrent();
  if (!stored || !sameDirectorExportProject(owner, stored.manifest.project)) throw new Error('Keine gültige lokale MP4-Sicherung für diese Projektversion vorhanden.');
  let video: T | undefined;
  let returned = false;
  try {
    video = await io.restore(stored, signal);
    checkCurrent();
    const latest = await io.confirm(signal);
    checkCurrent();
    if (!sameDirectorExportProject(owner, latest)) throw new Error('Filmprojekt wurde während der MP4-Wiederherstellung verändert. Episode neu öffnen.');
    returned = true;
    return { video, manifest: stored.manifest };
  } finally {
    if (video && !returned) io.release(video.videoUrl);
  }
}

/** Both stores share the existing project identity and verification contract.
 * Only the Director store is ever consulted by automatic production resume. */
export const videoExportCheckpoint = createVideoExportCheckpointStore();
export const videoStudioExportCheckpoint = createVideoExportCheckpointStore(browserDirectory, 'video-studio');

export function exportCheckpointFor(source: ExportCheckpointSource) {
  return source === 'video-studio' ? videoStudioExportCheckpoint : videoExportCheckpoint;
}

/** Best-effort persistence of an already verified local export. A transient
 * read/storage failure must not discard the preview or start a render. A
 * positively identified revision/owner mismatch must not publish the result. */
export class StudioExportProjectChangedError extends Error {
  constructor() {
    super('Filmprojekt wurde während des MP4-Exports verändert. Episode neu öffnen.');
    this.name = 'StudioExportProjectChangedError';
  }
}
export async function persistConfirmedStudioMp4(project: ExportProjectIdentity, video: ExportCheckpointVideo, io: {
  confirm(signal?: AbortSignal): Promise<ExportProjectIdentity | undefined>;
  save(project: ExportProjectIdentity, video: ExportCheckpointVideo, signal?: AbortSignal): Promise<boolean>;
  isCurrent(): boolean;
}, signal?: AbortSignal): Promise<boolean> {
  const owner = identity(project);
  const checkCurrent = () => {
    throwIfVideoAborted(signal);
    if (!io.isCurrent()) throw new DOMException('MP4-Sicherung durch Projekt- oder Schnittwechsel abgebrochen.', 'AbortError');
  };
  checkCurrent();
  if (!owner || !sameDirectorExportProject(owner, project)) return false;
  const confirmCurrent = async () => {
    let latest: ExportProjectIdentity | undefined;
    try { latest = await io.confirm(signal); }
    catch { checkCurrent(); return false; }
    checkCurrent();
    if (!latest || !sameDirectorExportProject(owner, latest)) throw new StudioExportProjectChangedError();
    return true;
  };
  if (!await confirmCurrent()) return false;
  let saved: boolean;
  try { saved = await io.save(owner, video, signal); }
  catch { checkCurrent(); return false; }
  checkCurrent();
  // The committed bytes are bound to the old revision even if another device
  // updated it during the write. Never label that output current without a
  // fresh confirmation; no destructive cleanup of concurrent OPFS writes.
  return saved && await confirmCurrent();
}
