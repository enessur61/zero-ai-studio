import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import { compileProductionGraph } from './productionGraph.ts';
import { LTX_SCENE_MAX_SECONDS, LTX_SCENE_MIN_SECONDS, LTX_MAX_SCENES } from '../src/zero/core/mediaContracts.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from './videoFramePlan.ts';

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
// The requested cut remains capped at 10s; decoded source media may include
// one extra export frame. Share the same boundary with server archive probing.
export const MAX_LTX_SOURCE_DURATION_SEC = MAX_LTX_SCENE_DURATION_SEC + 1 / VIDEO_EXPORT_FPS + 1e-6;

/** LTX 2.3's published duration slider accepts 1–10 seconds in 0.1s steps. */
export function ltx23ClipDuration(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_LTX_SCENE_DURATION_SEC) {
    throw new Error('LTX 2.3 unterstützt hier höchstens 10 Sekunden pro Szene. Längere Szenen müssen vor der KI-Produktion geteilt werden.');
  }
  return Math.max(LTX_SCENE_MIN_SECONDS, Math.ceil(seconds * 10 - 1e-8) / 10);
}

/** New requests and media review must cover both the authored cut and the
 * cumulative CFR frames. Keep the old slider duration for exact recovery of
 * already signed clips and pending jobs, never as a new generation target. */
export function ltxSceneCut(durationSec: number, frameDurationSec: number) {
  const legacyRequestSec = ltx23ClipDuration(durationSec);
  if (!Number.isFinite(frameDurationSec) || frameDurationSec <= 0 || frameDurationSec > MAX_LTX_SCENE_DURATION_SEC) {
    throw new Error('Ungültige Framegrenze für den KI-Szenenclip.');
  }
  const requiredDurationSec = Math.max(durationSec, frameDurationSec);
  return { requiredDurationSec, requestSec: ltx23ClipDuration(requiredDurationSec), legacyRequestSec };
}

/** Container timing may include one output frame beyond the requested cut.
 * This is a bounded source-media allowance, never a longer LTX request or scene. */
export function assertMeasuredLtxDuration(duration: number): void {
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_LTX_SOURCE_DURATION_SEC) {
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
    /** Hold existing per-scene ownership through archive confirmation, not
     * just the provider POST/GET. No nested acquisition by the callbacks. */
    withSceneLock?: (scene: T, run: () => Promise<void>, signal?: AbortSignal) => Promise<void>;
    findArchived?: (scene: T, signal?: AbortSignal, previous?: ReadonlyMap<string, string>) => Promise<string | undefined>;
    generate: (scene: T, durationSec: number, previous: ReadonlyMap<string, string>, signal?: AbortSignal) => Promise<Blob | { archive: string }>;
    measure: (blob: Blob, signal: AbortSignal | undefined, scene: T, cutDurationSec: number) => Promise<number>;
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
  const frames = createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
  const byId = new Map(scenes.map((scene, index) => [scene.id, { scene, cut: ltxSceneCut(scene.durationSec, frames[index].durationSec) }]));
  const work = graph.nodes.filter(node => node.kind === 'visual').map(node => byId.get(node.sceneId!)!);
  const clips = new Map<string, string>();
  const usedUrls = new Set<string>();
  let reused = 0, newlyArchived = 0;
  await executeOrderedMediaWork<(typeof work)[number], Blob | { archive: string }>(work, {
    check: () => signal?.throwIfAborted(),
    withItem: services.withSceneLock ? ({ scene }, run) => services.withSceneLock!(scene, run, signal) : undefined,
    // Clip identity is scene-bound: never coalesce different video slots.
    resolveExisting: async ({ scene }) => {
      const existing = await services.findArchived?.(scene, signal, new Map(clips));
      signal?.throwIfAborted();
      return existing === undefined ? undefined : { result: { archive: existing } };
    },
    execute: async ({ scene, cut }) => services.generate(scene, cut.requestSec, new Map(clips), signal),
    // Reviewer and archive acknowledgement complete before releasing the
    // next dependent shot. A failed write is never treated as missing work.
    accept: async ({ scene, cut }, result) => {
      let url: string;
      const archivedThisRun = result instanceof Blob;
      if (archivedThisRun) {
        const measuredDuration = await services.measure(result, signal, scene, cut.requiredDurationSec);
        assertClipCoversScene(measuredDuration, { ...scene, durationSec: cut.requiredDurationSec });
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

/** Within one owned scene, consult the existing exact-signature reviewer.
 * A stale list miss refreshes once before model readiness or generation.
 * Do not refresh on errors, cache media, or treat uncertainty as absence. */
export function createSceneArchiveLookup<A>(
  initial: readonly A[],
  refresh: () => Promise<readonly A[]>,
  review: (signature: string, assets: readonly A[]) => Promise<string | undefined>,
  signal?: AbortSignal,
): (signatures: readonly string[]) => Promise<string | undefined> {
  let assets = initial;
  let refreshed = false;
  async function search(signatures: readonly string[]) {
    for (const signature of new Set(signatures)) {
      signal?.throwIfAborted();
      const archive = await review(signature, assets);
      signal?.throwIfAborted();
      if (archive !== undefined) return archive;
    }
  }
  return async signatures => {
    signal?.throwIfAborted();
    const archive = await search(signatures);
    signal?.throwIfAborted();
    if (archive !== undefined || refreshed || !signatures.length) return archive;
    assets = await refresh();
    signal?.throwIfAborted();
    refreshed = true;
    return search(signatures);
  };
}
