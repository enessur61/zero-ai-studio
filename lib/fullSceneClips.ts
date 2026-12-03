export interface FullClipScene {
  id: string;
  title: string;
  durationSec: number;
  videoUrl?: string;
}

/** LTX 2.3's published duration slider accepts 1–10 seconds in 0.1s steps. */
export function ltx23ClipDuration(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 10) {
    throw new Error('LTX 2.3 unterstützt hier höchstens 10 Sekunden pro Szene. Längere Szenen müssen vor der KI-Produktion geteilt werden.');
  }
  return Math.max(1, Math.ceil(seconds * 10 - 1e-8) / 10);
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
    generate: (scene: T, durationSec: number, previous: ReadonlyMap<string, string>, signal?: AbortSignal) => Promise<Blob>;
    measure: (blob: Blob, signal?: AbortSignal) => Promise<number>;
    archive: (scene: T, blob: Blob, signal?: AbortSignal) => Promise<string>;
  },
  onProgress?: (completed: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  signal?.throwIfAborted();
  if (!scenes.length || new Set(scenes.map(s => s.id)).size !== scenes.length) throw new Error('Ungültige KI-Szenen-Timeline.');
  // Validate ALL durations before consuming any provider quota.
  const durations = scenes.map(scene => ltx23ClipDuration(scene.durationSec));
  const clips = new Map<string, string>();
  for (const [i, scene] of scenes.entries()) {
    signal?.throwIfAborted();
    const blob = await services.generate(scene, durations[i], clips, signal);
    signal?.throwIfAborted();
    assertClipCoversScene(await services.measure(blob, signal), scene);
    signal?.throwIfAborted();
    const url = await services.archive(scene, blob, signal);
    signal?.throwIfAborted();
    if (!url || [...clips.values()].includes(url)) throw new Error('Keine eindeutige Archivbestätigung für die KI-Szene.');
    clips.set(scene.id, url);
    onProgress?.(clips.size, scenes.length);
  }
  signal?.throwIfAborted();
  return clips;
}

/** Browser decodes the first frame and reads media duration before archiving.
 * This proves neither motion quality nor full clip decoding. */
export async function measureGeneratedClip(blob: Blob, signal?: AbortSignal, createVideo = () => document.createElement('video')): Promise<number> {
  signal?.throwIfAborted();
  const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const video = createVideo();
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<number>((resolve, reject) => {
      const finish = (error?: unknown) => {
        video.removeEventListener('loadeddata', ready);
        video.removeEventListener('error', failed);
        active.removeEventListener('abort', aborted);
        if (error !== undefined) reject(error);
        else if (video.readyState < 2 || !video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) reject(new Error('KI-Clip enthält keine dekodierbare Videotimeline.'));
        else resolve(video.duration);
      };
      const ready = () => finish();
      const failed = () => finish(new Error('KI-Clip konnte nicht dekodiert werden.'));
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
    URL.revokeObjectURL(url);
  }
}
