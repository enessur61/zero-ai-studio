import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import { compileProductionGraph } from './productionGraph.ts';
import { inspectVideoFrames } from './clipQuality.ts';
import { LTX_SCENE_MAX_SECONDS, LTX_SCENE_MIN_SECONDS, LTX_MAX_SCENES } from '../src/zero/core/mediaContracts.ts';
import { productionArchiveId } from './productionSignature.ts';
import { VIDEO_EXPORT_FPS } from './videoFramePlan.ts';

export interface FullClipScene {
  id: string;
  title: string;
  durationSec: number;
  videoUrl?: string;
  productionSignature?: string;
}

export interface ClipPreparationCounts {
  readonly reused: number;
  readonly newlyArchived: number;
}

export const MAX_LTX_SCENE_DURATION_SEC = LTX_SCENE_MAX_SECONDS;

/** LTX 2.3's published duration slider accepts 1–10 seconds in 0.1s steps. */
export function ltx23ClipDuration(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_LTX_SCENE_DURATION_SEC) {
    throw new Error('LTX 2.3 unterstützt hier höchstens 10 Sekunden pro Szene. Längere Szenen müssen vor der KI-Produktion geteilt werden.');
  }
  return Math.max(LTX_SCENE_MIN_SECONDS, Math.ceil(seconds * 10 - 1e-8) / 10);
}

/** Container timing may include one output frame beyond the requested cut.
 * This is a bounded source-media allowance, never a longer LTX request or scene. */
function assertMeasuredLtxDuration(duration: number): void {
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_LTX_SCENE_DURATION_SEC + 1 / VIDEO_EXPORT_FPS + 1e-6) {
    throw new Error('KI-Clip überschreitet die zulässige Quelldauer von 10 Sekunden plus einem Exportframe oder ist ungültig.');
  }
}

export function assertClipCoversScene(duration: number, scene: FullClipScene): void {
  if (!Number.isFinite(duration) || !Number.isFinite(scene.durationSec) || scene.durationSec <= 0 || duration + 1e-6 < scene.durationSec) {
    throw new Error(`Szene „${scene.title}“: Videoclip deckt die geplanten ${scene.durationSec}s nicht vollständig ab. Keine Wiederholung oder Storyboard-Ersetzung.`);
  }
}

/** Prepare the entire timeline in order. The public provider enforces the free
 * quota; stop on its first error. Completed archive writes remain durable. */
export async function prepareFullSceneClips<T extends FullClipScene>(
  scenes: readonly T[],
  services: {
    findArchived?: (scene: T, signal?: AbortSignal, previous?: ReadonlyMap<string, string>) => Promise<string | undefined>;
    generate: (scene: T, durationSec: number, previous: ReadonlyMap<string, string>, signal?: AbortSignal) => Promise<Blob | { archive: string }>;
    measure: (blob: Blob, signal?: AbortSignal) => Promise<number>;
    archive: (scene: T, blob: Blob, signal?: AbortSignal) => Promise<string>;
  },
  onProgress?: (completed: number, total: number, counts: ClipPreparationCounts) => void,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  signal?.throwIfAborted();
  if (!Array.isArray(scenes) || !scenes.length || scenes.length > LTX_MAX_SCENES || Array.from(scenes).some(s => !s || typeof s.id !== 'string' || !s.id.trim()) || new Set(scenes.map(s => s.id)).size !== scenes.length) throw new Error('Ungültige KI-Szenen-Timeline.');
  // The actual clip executor uses the same scene graph as the final cut.
  // In particular, a scene with no output frame must not consume GPU quota.
  const graph = compileProductionGraph(scenes, 'full-clips');
  const byId = new Map(scenes.map(scene => [scene.id, scene]));
  const work = graph.nodes.filter(node => node.kind === 'visual').map(node => {
    const scene = byId.get(node.sceneId!)!;
    return { scene, duration: ltx23ClipDuration(scene.durationSec) };
  });
  const clips = new Map<string, string>();
  const usedUrls = new Set<string>();
  let reused = 0, newlyArchived = 0;
  await executeOrderedMediaWork<(typeof work)[number], Blob | { archive: string }>(work, {
    check: () => signal?.throwIfAborted(),
    // Clip identity is scene-bound: never coalesce different video slots.
    resolveExisting: async ({ scene }) => {
      const existing = await services.findArchived?.(scene, signal, new Map(clips));
      signal?.throwIfAborted();
      return existing === undefined ? undefined : { result: { archive: existing } };
    },
    execute: async ({ scene, duration }) => services.generate(scene, duration, new Map(clips), signal),
    // Reviewer and archive acknowledgement complete before releasing the
    // next dependent shot. A failed write is never treated as missing work.
    accept: async ({ scene }, result) => {
      let url: string;
      const archivedThisRun = result instanceof Blob;
      if (archivedThisRun) {
        const measuredDuration = await services.measure(result, signal);
        assertClipCoversScene(measuredDuration, scene);
        assertMeasuredLtxDuration(measuredDuration);
        signal?.throwIfAborted();
        url = await services.archive(scene, result, signal);
      } else {
        url = result.archive;
      }
      signal?.throwIfAborted();
      if (typeof url !== 'string' || !url.trim() || usedUrls.has(url)) throw new Error('Keine eindeutige Archivbestätigung für die KI-Szene.');
      clips.set(scene.id, url);
      usedUrls.add(url);
      if (archivedThisRun) newlyArchived++; else reused++;
      onProgress?.(clips.size, scenes.length, { reused, newlyArchived });
    },
    onFailure: (_item, error) => { throw error; },
  });
  return clips;
}

class InvalidSceneClipError extends Error {}

/** Browser decodes the first frame and reads media duration before archiving.
 * This proves neither motion quality nor full clip decoding. */
export async function measureSceneClipUrl(url: string, signal?: AbortSignal, createVideo = () => document.createElement('video')): Promise<number> {
  signal?.throwIfAborted();
  const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const video = createVideo();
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
          finish(new Error(url.startsWith('blob:')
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
      try { video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = url; video.load(); }
      catch (error) { finish(error); }
    });
  } finally {
    try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* detached */ }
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
