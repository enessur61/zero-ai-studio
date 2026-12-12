import { acquireProjectVideoDecodeSource, requireClipByteIdentity, sameClipByteIdentity, ProjectVideoIntegrityError, type ClipByteIdentity } from './projectVideoDecodeSource.ts';
import { inspectVideoFrames } from './clipQuality.ts';
import { productionArchiveId } from './productionSignature.ts';
import { sameDirectorExportProject, readSourceClipProvenance, type SourceClipProvenance } from './directorExportResume.mjs';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from './videoFramePlan.ts';
import { assertMeasuredLtxDuration, assertClipCoversScene, ltxSceneCut, ltx23ClipDuration, type FullClipScene } from './fullSceneProduction.ts';
export { MAX_LTX_SCENE_DURATION_SEC, ltx23ClipDuration, ltxSceneCut, assertClipCoversScene, prepareFullSceneClips, createSceneArchiveLookup, type FullClipScene, type ClipPreparationCounts } from './fullSceneProduction.ts';

class InvalidSceneClipError extends Error {}

/** Browser decodes the first frame and reads media duration before archiving.
 * This proves neither motion quality nor full clip decoding. */
export async function measureSceneClipUrl(url: string, signal?: AbortSignal, createVideo = () => document.createElement('video')): Promise<number> {
  signal?.throwIfAborted();
  const source = await acquireProjectVideoDecodeSource(url, signal);
  const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  let video: HTMLVideoElement;
  try { video = createVideo(); } catch (error) { source.release(); throw error; }
  try {
    return await new Promise<number>((resolve, reject) => {
      const finish = (error?: unknown) => {
        video.removeEventListener('loadeddata', ready);
        video.removeEventListener('error', failed);
        active.removeEventListener('abort', aborted);
        if (error !== undefined) reject(error);
        else if (video.readyState < 2 || !Number.isInteger(video.readyState) || video.seeking || !Number.isInteger(video.videoWidth) || video.videoWidth <= 0 || !Number.isInteger(video.videoHeight) || video.videoHeight <= 0 || !Number.isFinite(video.duration) || video.duration <= 0) reject(new Error('KI-Clip enthält keine bestätigte Videotimeline. Keine automatische Neuerzeugung.'));
        else resolve(video.duration);
      };
      const ready = () => {
        if (active.aborted) aborted();
        else if (video.error) failed();
        else finish();
      };
      const failed = () => {
        const code = video.error?.code;
        // A generated Blob never depends on authentication. Unsupported media
        // is not evidence that an archived clip is corrupt; do not regenerate
        // it and spend quota simply because this browser lacks a decoder.
        if (code === 4) {
          finish(new Error('KI-Clip konnte nicht dekodiert werden (MediaError 4: Format oder Codec wird vom Browser nicht unterstützt). Keine automatische Neuerzeugung.'));
        } else if (code === 3) {
          finish(new InvalidSceneClipError('KI-Clip konnte nicht dekodiert werden (MediaError 3: Dekodierungsfehler).'));
        } else if (code === 2) {
          finish(new Error(source.url.startsWith('blob:')
            ? 'KI-Clip konnte nicht dekodiert werden (MediaError 2: lokale Mediendaten nicht lesbar).'
            : 'KI-Clip konnte nicht dekodiert werden (MediaError 2: Netzwerkfehler). Prüfe Verbindung und Anmeldung.'));
        } else {
          finish(new Error(`KI-Clip konnte nicht dekodiert werden (MediaError ${code ?? 'unbekannt'}).`));
        }
      };
      const aborted = () => finish(active.reason);
      if (active.aborted) { aborted(); return; }
      video.addEventListener('loadeddata', ready, { once: true });
      video.addEventListener('error', failed, { once: true });
      active.addEventListener('abort', aborted, { once: true });
      try { video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = source.url; video.load(); }
      catch (error) { finish(error); }
    });
  } finally {
    try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* detached */ }
    source.release();
  }
}

export async function measureGeneratedClip(blob: Blob, signal?: AbortSignal, createVideo?: () => HTMLVideoElement): Promise<number> {
  signal?.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try { return await measureSceneClipUrl(url, signal, createVideo); }
  finally { URL.revokeObjectURL(url); }
}

export interface ArchivedSceneClip {
  id: string;
  projectId: string;
  sceneId: string;
  productionSignature?: string;
  sha256?: string;
  sizeBytes?: number;
  contentType?: string;
}

/** The archive list is also a revision check at the existing authenticated
 * HTTP boundary. Missing proof or a changed project cannot authorize work. */
export function assertClipArchiveRevision(expected: unknown, actual: unknown): void {
  if (!sameDirectorExportProject(expected, actual)) {
    throw new Error('Filmprojekt oder Freigaben wurden seit dem bestaetigten Schnitt veraendert. Episode neu oeffnen; kein neuer KI-Auftrag oder Export gestartet.');
  }
}

/** A final archive list must still contain every individually reviewed clip.
 * Do not substitute newer takes or regenerate after concurrent deletion. */
export async function assertReviewedClipArchive(projectId: string, clips: ReadonlyMap<string, string>, assets: readonly ArchivedSceneClip[], signal?: AbortSignal, reviewedBytes?: ReadonlyMap<string, ClipByteIdentity>): Promise<void> {
  signal?.throwIfAborted();
  const prefix = `/api/projects/${encodeURIComponent(projectId)}/videos/`;
  const byId = new Map<string, ArchivedSceneClip[]>();
  for (const asset of assets) {
    if (!asset || typeof asset.id !== 'string') throw new Error('Ungueltige Archivliste. Kein Export gestartet.');
    const group = byId.get(asset.id) ?? [];
    group.push(asset);
    byId.set(asset.id, group);
  }
  const used = new Set<string>();
  for (const [sceneId, url] of clips) {
    signal?.throwIfAborted();
    const id = typeof url === 'string' && url.startsWith(prefix) ? url.slice(prefix.length) : '';
    const rows = byId.get(id);
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || used.has(id) || rows?.length !== 1 ||
        rows[0].projectId !== projectId || rows[0].sceneId !== sceneId) {
      throw new Error('Ein gepruefter KI-Clip fehlt oder ist nicht mehr eindeutig zugeordnet. Kein automatischer Ersatz oder Export gestartet.');
    }
    const signature = rows[0].productionSignature;
    if (signature !== undefined && (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature) ||
        await productionArchiveId(projectId, sceneId, signature) !== id)) {
      throw new Error('Widerspruechliche Produktionssignatur im geprueften Clip-Archiv. Kein Export gestartet.');
    }
    if (reviewedBytes) {
      const proof = requireClipByteIdentity(reviewedBytes.get(url));
      if (!sameClipByteIdentity(proof, requireClipByteIdentity(rows[0]))) throw new ProjectVideoIntegrityError();
    }
    signal?.throwIfAborted();
    used.add(id);
  }
}

/** Capture the actual ordered renderer input, using the same immutable byte
 * identities and frame boundaries as the media decoder. No blob retention. */
export function captureSourceClipProvenance(projectId: string, scenes: readonly {id: string; videoUrl?: string; durationSec: number}[], reviewedBytes: ReadonlyMap<string, ClipByteIdentity>): SourceClipProvenance {
  const prefix = `/api/projects/${encodeURIComponent(projectId)}/videos/`;
  const plan = createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
  const clips = scenes.map((scene, index) => {
    const url = scene.videoUrl;
    if (!url?.startsWith(prefix)) throw new ProjectVideoIntegrityError();
    return {sceneId: scene.id, clipId: url.slice(prefix.length), frameCount: plan[index].frameCount,
      ...requireClipByteIdentity(reviewedBytes.get(url))};
  });
  const duration = plan.reduce((sum, frame) => sum + frame.frameCount, 0) / VIDEO_EXPORT_FPS;
  const provenance = readSourceClipProvenance({format: 1, projectId, clips}, projectId, duration);
  if (!provenance) throw new ProjectVideoIntegrityError('Quellclip-Provenienz stimmt nicht mit dem vollstaendigen Schnitt ueberein.');
  return provenance;
}

/** A finished MP4 is a historical artifact. Automatic resume additionally
 * checks that its saved source cut still matches the current archive listing.
 * This confirms metadata, not a second download/hash of every source clip. */
export async function assertSourceClipArchive(project: {id: string; scenes: readonly {id: string; durationSec: number}[]}, provenance: SourceClipProvenance, assets: readonly ArchivedSceneClip[], signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const plan = createVideoFramePlan(project.scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
  const duration = plan.reduce((sum, frame) => sum + frame.frameCount, 0) / VIDEO_EXPORT_FPS;
  const proof = readSourceClipProvenance(provenance, project.id, duration);
  if (!proof || proof.clips.length !== project.scenes.length || proof.clips.some((clip, index) =>
    clip.sceneId !== project.scenes[index].id || clip.frameCount !== plan[index].frameCount)) {
    throw new ProjectVideoIntegrityError('Gespeicherte Quellclips entsprechen nicht der aktuellen Szenentimeline. Keine automatische Neuerzeugung.');
  }
  const clips = new Map<string, string>();
  const reviewedBytes = new Map<string, ClipByteIdentity>();
  for (const clip of proof.clips) {
    const url = `/api/projects/${encodeURIComponent(project.id)}/videos/${clip.clipId}`;
    clips.set(clip.sceneId, url);
    reviewedBytes.set(url, requireClipByteIdentity(clip));
  }
  await assertReviewedClipArchive(project.id, clips, assets, signal, reviewedBytes);
}

/** Recovery of a known complete cut is read-only. Review only the recorded
 * archives in their original order; there is deliberately no generation or
 * alternative archive-selection callback at this boundary. */
export async function prepareRecordedSourceClips(project: {id: string; scenes: readonly FullClipScene[]}, provenance: SourceClipProvenance,
  assets: readonly ArchivedSceneClip[], review: (scene: FullClipScene, url: string, proof: ClipByteIdentity, signal?: AbortSignal) => Promise<number>,
  progress?: (completed: number, total: number) => void, signal?: AbortSignal): Promise<ReadonlyMap<string, string>> {
  const scenes = project.scenes.map(scene => ({...scene}));
  const duration = createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS).reduce((sum, frame) => sum + frame.frameCount, 0) / VIDEO_EXPORT_FPS;
  const proof = readSourceClipProvenance(provenance, project.id, duration);
  if (!proof) throw new ProjectVideoIntegrityError();
  const projectId = project.id;
  await assertSourceClipArchive({id:projectId, scenes}, proof, assets, signal);
  const clips = new Map<string, string>();
  for (const [index, clip] of proof.clips.entries()) {
    signal?.throwIfAborted();
    const scene = {...scenes[index], durationSec:ltxSceneCut(scenes[index].durationSec, clip.frameCount / VIDEO_EXPORT_FPS).requiredDurationSec};
    const url = `/api/projects/${encodeURIComponent(projectId)}/videos/${clip.clipId}`;
    const measured = await review(scene, url, requireClipByteIdentity(clip), signal);
    signal?.throwIfAborted();
    assertMeasuredLtxDuration(measured);
    assertClipCoversScene(measured, scene);
    clips.set(clip.sceneId, url);
    progress?.(clips.size, proof.clips.length);
  }
  signal?.throwIfAborted();
  return clips;
}

/** Exact signed IDs may have legacy metadata without an explicit signature.
 * Contradictory rows are not missing clips and cannot authorize regeneration. */
export function signedArchiveIdentity(assets: readonly ArchivedSceneClip[], id: string, projectId: string, sceneId: string, signature: string): 'missing' | 'matching' | 'conflict' {
  let found = false;
  for (const asset of assets) {
    if (asset.id !== id) continue;
    if (asset.projectId !== projectId || asset.sceneId !== sceneId ||
        (asset.productionSignature !== undefined && asset.productionSignature !== signature)) return 'conflict';
    found = true;
  }
  return found ? 'matching' : 'missing';
}

export async function findCompleteArchivedClip(
  projectId: string,
  scene: FullClipScene,
  assets: readonly ArchivedSceneClip[],
  signal?: AbortSignal,
  measure?: (url: string, signal?: AbortSignal, asset?: ArchivedSceneClip) => Promise<number>,
): Promise<string | undefined> {
  // The archive endpoint returns newest first. Immutable asset URLs keep the
  // validated clip stable even if a newer one is uploaded to the scene.
  signal?.throwIfAborted();
  const signedId = scene.productionSignature !== undefined ? await productionArchiveId(projectId, scene.id, scene.productionSignature) : undefined;
  signal?.throwIfAborted();
  if (signedId) {
    ltx23ClipDuration(scene.durationSec);
    const identity = signedArchiveIdentity(assets, signedId, projectId, scene.id, scene.productionSignature!);
    if (identity === 'conflict') throw new Error('Widersprüchliche Archividentität. Kein neuer KI-Auftrag gestartet.');
    if (identity === 'missing') return;
  }
  for (const asset of assets) {
    signal?.throwIfAborted();
    if (asset.projectId !== projectId || asset.sceneId !== scene.id || !/^[0-9a-f-]{36}$/i.test(asset.id)) continue;
    if (signedId && asset.id !== signedId) continue;
    const url = `/api/projects/${encodeURIComponent(projectId)}/videos/${asset.id}`;
    try {
      const duration = measure
        ? await measure(url, signal, asset)
        : signedId
          ? (await inspectVideoFrames(url, signal, undefined, scene.durationSec)).duration
          : await measureSceneClipUrl(url, signal);
      signal?.throwIfAborted();
      if (signedId) assertMeasuredLtxDuration(duration);
      if (Number.isFinite(duration) && duration + 1e-6 >= scene.durationSec) return url;
      if (signedId) throw new Error(`Signierter Archivclip „${scene.title}“ deckt die Szene nicht vollständig ab.`);
    } catch (error) {
      signal?.throwIfAborted();
      if (signedId || !(error instanceof InvalidSceneClipError)) throw error;
    }
  }
}
