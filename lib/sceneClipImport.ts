import { requireClipByteIdentity, sameClipByteIdentity, ProjectVideoIntegrityError, type ClipByteIdentity } from './projectVideoDecodeSource.ts';
import { productionArchiveId } from './productionSignature.ts';
import { awaitVideoRead } from './videoValidation.ts';
import { studioFetch } from './studioUpload.ts';
import { awaitProviderResponse, discardProviderResponse } from '../src/zero/core/providerStream.ts';

export interface ImportedSceneClip {
  id: string;
  projectId: string;
  sceneId: string;
  jobId: null;
  contentType: 'video/mp4' | 'video/webm';
  sizeBytes: number;
  sha256?: string;
  createdAt: string;
}

/** Use the existing authenticated project archive; never send media to an AI provider. */
export async function importSceneClip(projectId: string, sceneId: string, file: Blob, signal?: AbortSignal, fetcher: typeof fetch = fetch, productionSignature?: string, source: 'import' | 'ltx' = 'import', repair?: ClipByteIdentity): Promise<ImportedSceneClip> {
  if (!projectId || !sceneId || file.size < 1024 || file.size > 100 * 1024 * 1024) throw new Error('Videoclip muss zwischen 1 KB und 100 MB groß sein.');
  signal?.throwIfAborted();
  const proof = repair === undefined ? undefined : requireClipByteIdentity(repair);
  const header = new Uint8Array(await awaitVideoRead(() => file.slice(0, 8).arrayBuffer(), signal));
  signal?.throwIfAborted();
  const mp4 = header[4] === 102 && header[5] === 116 && header[6] === 121 && header[7] === 112;
  const webm = header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  const contentType = mp4 ? 'video/mp4' : webm ? 'video/webm' : null;
  if (!contentType || (file.type && file.type !== contentType && file.type !== 'application/octet-stream')) throw new Error('Nur gültige MP4- oder WebM-Dateien werden unterstützt.');
  const archiveId = productionSignature ? await awaitVideoRead(() => productionArchiveId(projectId, sceneId, productionSignature), signal) : undefined;
  signal?.throwIfAborted();
  if (proof) {
    if (!archiveId || file.size !== proof.sizeBytes || contentType !== proof.contentType) throw new ProjectVideoIntegrityError();
    const bytes = await awaitVideoRead(() => file.arrayBuffer(), signal);
    const digest = await awaitVideoRead(() => crypto.subtle.digest('SHA-256', bytes), signal);
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (hash !== proof.sha256) throw new ProjectVideoIntegrityError('Gespeichertes KI-Ergebnis entspricht nicht den Originalbytes. Keine Reparatur oder Neuerzeugung.');
  }
  signal?.throwIfAborted();
  const upload = () => studioFetch(`/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/video`, {
    method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream', 'X-Zero-Video-Type': contentType, 'X-Zero-Video-Source': productionSignature ? 'ltx' : source, ...(productionSignature && { 'X-Zero-Production-Signature': productionSignature }), ...(proof && { 'X-Zero-Repair-Sha256': proof.sha256 }) }, body: file, signal,
  }, fetcher);
  // An aborted PUT is not proof that the server discarded it. Never retry
  // here or publish an acknowledgement after the owning project has changed.
  const response = signal ? await awaitProviderResponse(upload, signal) : await upload();
  let payload;
  try {
    signal?.throwIfAborted();
    payload = await awaitVideoRead(() => response.json().catch(() => null), signal);
    signal?.throwIfAborted();
  } finally {
    if (signal?.aborted) discardProviderResponse(response);
  }
  signal?.throwIfAborted();
  if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : 'Videoclip konnte nicht archiviert werden.');
  const asset = payload?.asset;
  if (payload?.serverPersisted !== true || !asset || typeof asset.id !== 'string' || !asset.id.trim() || asset.projectId !== projectId || asset.sceneId !== sceneId || asset.jobId !== null || asset.contentType !== contentType || (archiveId ? asset.id !== archiveId : asset.sizeBytes !== file.size) || typeof asset.createdAt !== 'string') throw new Error('Die Archivierung des Szenenclips wurde nicht vollständig bestätigt.');
  if (proof && !sameClipByteIdentity(proof, requireClipByteIdentity(asset))) throw new ProjectVideoIntegrityError();
  return asset;
}
