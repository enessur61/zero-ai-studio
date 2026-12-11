import { routeSceneStillTool, type StillToolScene } from '../src/zero/intelligence/sceneStillTool.ts';

export type SceneStill = HTMLImageElement | HTMLCanvasElement;
export type StillFinishStatus = 'original' | 'unchanged' | 'graded' | 'budget' | 'unavailable';
type GradePixels = (data: Uint8ClampedArray, width: number, height: number) => boolean;
const MAX_SCENE_PIXELS = 2_097_152;
const MAX_EXPORT_PIXELS = 3 * MAX_SCENE_PIXELS;
const MAX_ATTEMPTS = 8;

export function releaseSceneStill(still: SceneStill): void {
  // Avoid relying on realm-specific instanceof checks for browser/test frames.
  try {
    if ('src' in still) still.src = '';
    else { still.width = 0; still.height = 0; }
  } catch { /* detached */ }
}

/** Per-export bounded local media tool. No source scaling, archive writes,
 * extra fetch, encoding or work in the per-frame paint loop. The caller owns
 * returned media; original is released only when a replacement is retained. */
export function createSceneStillFinisher(grade: GradePixels, createCanvas = () => document.createElement('canvas')) {
  let remaining = MAX_EXPORT_PIXELS;
  let attempts = MAX_ATTEMPTS;
  return (scene: StillToolScene, image: HTMLImageElement, strict: boolean, signal?: AbortSignal): { media: SceneStill; status: StillFinishStatus } => {
    signal?.throwIfAborted();
    const original = (status: StillFinishStatus) => ({ media: image, status });
    if (routeSceneStillTool(scene, strict) !== 'technical-grade') return original('original');
    const width = image.width, height = image.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        width !== image.naturalWidth || height !== image.naturalHeight) return original('unavailable');
    const count = width * height;
    if (width > 2048 || height > 2048 || count > MAX_SCENE_PIXELS || count > remaining || attempts <= 0) return original('budget');
    // Reserve even for no-op or unsupported Canvas so failures cannot repeatedly
    // consume memory and processing budget across the same film.
    remaining -= count; attempts--;
    let canvas: HTMLCanvasElement | undefined;
    let retained = false;
    try {
      canvas = createCanvas();
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return original('unavailable');
      context.drawImage(image, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height);
      signal?.throwIfAborted();
      const changed = grade(pixels.data, width, height);
      signal?.throwIfAborted();
      if (!changed) return original('unchanged');
      context.putImageData(pixels, 0, 0);
      signal?.throwIfAborted();
      retained = true;
      return { media: canvas, status: 'graded' };
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return original('unavailable');
    } finally { if (canvas && !retained) releaseSceneStill(canvas); }
  };
}

/** Transfer one decoded still into existing prefetch ownership. No second
 * image decode or data URL, and cancellation releases both source and output. */
export async function loadFinishedSceneStill(
  scene: StillToolScene, strict: boolean, load: (signal: AbortSignal) => Promise<HTMLImageElement>,
  finish: ReturnType<typeof createSceneStillFinisher>, signal: AbortSignal,
  onStatus: (status: StillFinishStatus) => void,
): Promise<SceneStill> {
  signal.throwIfAborted();
  const image = await load(signal);
  let media: SceneStill = image;
  let retained = false;
  try {
    signal.throwIfAborted();
    const result = finish(scene, image, strict, signal);
    media = result.media;
    signal.throwIfAborted();
    onStatus(result.status);
    signal.throwIfAborted();
    retained = true;
    return media;
  } finally {
    if (media !== image || !retained) releaseSceneStill(image);
    if (media !== image && !retained) releaseSceneStill(media);
  }
}
