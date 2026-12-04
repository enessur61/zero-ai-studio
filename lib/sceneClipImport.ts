import { productionArchiveId } from './productionSignature.ts';

export interface ImportedSceneClip {
  id: string;
  projectId: string;
  sceneId: string;
  jobId: null;
  contentType: 'video/mp4' | 'video/webm';
  sizeBytes: number;
  createdAt: string;
}

/** Use the existing authenticated project archive; never send media to an AI provider. */
export async function importSceneClip(projectId: string, sceneId: string, file: Blob, signal?: AbortSignal, fetcher: typeof fetch = fetch, productionSignature?: string, source: 'import' | 'ltx' = 'import'): Promise<ImportedSceneClip> {
  if (!projectId || !sceneId || file.size < 1024 || file.size > 100 * 1024 * 1024) throw new Error('Videoclip muss zwischen 1 KB und 100 MB groß sein.');
  signal?.throwIfAborted();
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  signal?.throwIfAborted();
  const mp4 = header[4] === 102 && header[5] === 116 && header[6] === 121 && header[7] === 112;
  const webm = header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  const contentType = mp4 ? 'video/mp4' : webm ? 'video/webm' : null;
  if (!contentType || (file.type && file.type !== contentType && file.type !== 'application/octet-stream')) throw new Error('Nur gültige MP4- oder WebM-Dateien werden unterstützt.');
  const archiveId = productionSignature ? await productionArchiveId(projectId, sceneId, productionSignature) : undefined;
  const response = await fetcher(`/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/video`, {
    method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream', 'X-Zero-Video-Type': contentType, 'X-Zero-Video-Source': productionSignature ? 'ltx' : source, ...(productionSignature && { 'X-Zero-Production-Signature': productionSignature }) }, body: file, signal,
  });
  signal?.throwIfAborted();
  const payload = await response.json().catch(() => null);
  signal?.throwIfAborted();
  if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : 'Videoclip konnte nicht archiviert werden.');
  const asset = payload?.asset;
  if (payload?.serverPersisted !== true || !asset || typeof asset.id !== 'string' || !asset.id.trim() || asset.projectId !== projectId || asset.sceneId !== sceneId || asset.jobId !== null || asset.contentType !== contentType || (archiveId ? asset.id !== archiveId : asset.sizeBytes !== file.size) || typeof asset.createdAt !== 'string') throw new Error('Die Archivierung des Szenenclips wurde nicht vollständig bestätigt.');
  return asset;
}
