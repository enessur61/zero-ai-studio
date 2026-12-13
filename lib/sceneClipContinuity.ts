import { acquireProjectVideoDecodeSource, type ClipByteIdentity } from './projectVideoDecodeSource.ts';
import { sameSceneFilmStyle, startsNewShot } from './filmStyleIntent.ts';

export interface ContinuityScene {
  id: string;
  characterIds?: readonly string[];
  location?: string;
  timeOfDay?: string;
  videoUrl?: string;
  imagePrompt?: string;
  videoPrompt?: string;
}

function castIdentity(scene: ContinuityScene): string | undefined {
  const ids = scene.characterIds ?? [];
  if (!ids.length || Array.from(ids).some(id => typeof id !== 'string' || !id.trim() || id !== id.trim())) return undefined;
  return JSON.stringify([...new Set(ids)].sort());
}

/** Only adjacent shots with the same explicit cast, location, time and visual style may continue. */
export function precedingContinuityScene<T extends ContinuityScene>(scenes: readonly T[], sceneId: string): T | undefined {
  const i = scenes.findIndex(scene => scene.id === sceneId);
  if (i < 1 || new Set(scenes.map(scene => scene.id)).size !== scenes.length) return undefined;
  const a = scenes[i - 1], b = scenes[i];
  const cast = castIdentity(a);
  const normalize = (s?: string) => s?.trim().toLocaleLowerCase('de-DE') || '';
  if (!cast || cast !== castIdentity(b) || !normalize(a.location) || normalize(a.location) !== normalize(b.location) ||
      !normalize(a.timeOfDay) || normalize(a.timeOfDay) !== normalize(b.timeOfDay)) return undefined;
  if (startsNewShot(b) || !sameSceneFilmStyle(a, b)) return undefined;
  return a;
}

/** Same-cast cut candidates, newest first. Shared by planned reference
 * eligibility and actual verified archive selection. No camera continuation. */
function* precedingCastScenes<T extends ContinuityScene>(scenes: readonly T[], sceneId: string): Generator<T, void, unknown> {
  const index = scenes.findIndex(scene => scene.id === sceneId);
  if (index < 1 || new Set(scenes.map(scene => scene.id)).size !== scenes.length) return;
  const current = scenes[index], cast = castIdentity(current);
  if (!cast) return;
  for (let i = index - 1; i >= 0; i--) {
    const scene = scenes[i];
    if (cast === castIdentity(scene) && sameSceneFilmStyle(scene, current)) yield scene;
  }
}

/** A planned earlier scene is not yet a verified archive. */
export function precedingCastReferenceScene<T extends ContinuityScene>(scenes: readonly T[], sceneId: string): T | undefined {
  const candidate = precedingCastScenes(scenes, sceneId).next();
  return candidate.done ? undefined : candidate.value;
}

/** A new shot can reuse the same cast as a visual reference without following the previous camera. */
export function precedingReviewedCastFrame<T extends ContinuityScene>(
  scenes: readonly T[], sceneId: string, projectId: string, clips: ReadonlyMap<string, string>,
): { scene: T; url: string } | undefined {
  if (!projectId) return undefined;
  for (const scene of precedingCastScenes(scenes, sceneId)) {
    const url = projectContinuityUrl(clips.get(scene.id), projectId);
    if (url) return { scene, url };
  }
}

export function precedingClipForContinuity(scenes: readonly ContinuityScene[], sceneId: string, projectId: string, clips: ReadonlyMap<string, string>): string | undefined {
  if (!projectId) return undefined;
  const a = precedingContinuityScene(scenes, sceneId);
  if (!a) return undefined;
  return projectContinuityUrl(clips.get(a.id) ?? a.videoUrl, projectId);
}

function projectContinuityUrl(url: string | undefined, projectId: string): string | undefined {
  const prefix = `/api/projects/${encodeURIComponent(projectId)}/videos/`;
  if (url?.startsWith('blob:')) return url;
  if (url?.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(url.slice(prefix.length))) return url;
  return undefined;
}

/** Decode a frame near the clip's end (not a guarantee of the exact last encoded frame). */
export async function captureContinuationFrame(
  url: string,
  signal?: AbortSignal,
  createVideo = () => document.createElement('video'),
  createCanvas = () => document.createElement('canvas'),
  cutDurationSec = Infinity,
  requireCoverage = false,
  expected?: ClipByteIdentity,
): Promise<Blob> {
  signal?.throwIfAborted();
  const source = await acquireProjectVideoDecodeSource(url, signal, undefined, expected);
  const deadline = AbortSignal.timeout(15000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let video: HTMLVideoElement;
  try { video = createVideo(); } catch (error) { source.release(); throw error; }
  let canvas: HTMLCanvasElement | undefined;
  function wait(event: string, action: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: unknown) => {
        video.removeEventListener(event, onReady);
        video.removeEventListener('error', onError);
        active.removeEventListener('abort', onAbort);
        if (error !== undefined) reject(error); else resolve();
      };
      const onReady = () => finish();
      const onError = () => finish(new Error('Vorheriger Szenenclip konnte nicht dekodiert werden.'));
      const onAbort = () => finish(active.reason);
      if (active.aborted) { onAbort(); return; }
      video.addEventListener(event, onReady, { once: true });
      video.addEventListener('error', onError, { once: true });
      active.addEventListener('abort', onAbort, { once: true });
      try { action(); } catch (error) { finish(error); }
    });
  }
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    await wait('loadeddata', () => { video.src = source.url; video.load(); });
    active.throwIfAborted();
    const { duration, videoWidth: width, videoHeight: height } = video;
    if (video.error || !Number.isFinite(duration) || duration <= 0 || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error('Vorheriger Szenenclip hat keine gültige Timeline.');
    if (requireCoverage && (!Number.isFinite(cutDurationSec) || cutDurationSec <= 0 || duration + 1e-6 < cutDurationSec)) throw new Error('Vorheriger Szenenclip deckt den Schnitt nicht ab. Bildfortsetzung deaktivieren oder passenden Clip wählen.');
    const cutEnd = Math.min(duration, cutDurationSec);
    if (!Number.isFinite(cutEnd) || cutEnd <= 0) throw new Error('Das Schnittende der vorherigen Szene ist ungültig.');
    const target = cutEnd - Math.min(0.05, cutEnd / 2);
    if (Math.abs(video.currentTime - target) > 0.0001) await wait('seeked', () => { video.currentTime = target; });
    active.throwIfAborted();
    // Same decoded-media invariants as the existing clip quality inspection.
    if (video.error || !Number.isFinite(video.duration) || Math.abs(video.duration - duration) > 0.001 ||
        video.readyState < 2 || video.seeking || !Number.isFinite(video.currentTime) || Math.abs(video.currentTime - target) > 0.15 ||
        video.videoWidth !== width || video.videoHeight !== height) throw new Error('Endbild des Szenenclips nicht verfügbar.');
    canvas = createCanvas();
    const scale = Math.min(1, 1280 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Endbild-Canvas nicht verfügbar.');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = await new Promise<Blob>((resolve, reject) => {
      const onAbort = () => reject(active.reason);
      active.addEventListener('abort', onAbort, { once: true });
      if (active.aborted) { active.removeEventListener('abort', onAbort); onAbort(); return; }
      try {
        canvas!.toBlob(blob => {
          active.removeEventListener('abort', onAbort);
          if (blob?.type === 'image/jpeg' && blob.size > 0 && blob.size <= 5 * 1024 * 1024) resolve(blob);
          else reject(new Error('Endbild konnte nicht als JPEG gespeichert werden.'));
        }, 'image/jpeg', 0.9);
      } catch (error) { active.removeEventListener('abort', onAbort); reject(error); }
    });
    active.throwIfAborted();
    return frame;
  } finally {
    try { video.pause(); } catch { /* detached */ }
    try { video.removeAttribute('src'); video.load(); } catch { /* detached */ }
    source.release();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
