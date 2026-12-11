import { acquireProjectVideoDecodeSource } from './projectVideoDecodeSource.ts';
import { inspectVideoFrames } from './clipQuality.ts';
import { productionArchiveId } from './productionSignature.ts';
import { assertMeasuredLtxDuration, ltx23ClipDuration, type FullClipScene } from './fullSceneProduction.ts';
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
  measure?: typeof measureSceneClipUrl,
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
        ? await measure(url, signal)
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
