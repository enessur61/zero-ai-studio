/** Review the visible interval before archive upload. Short takes are still
 * permitted by the local editor, which can loop them, but are never described
 * as complete scene clips. The caller supplies the existing decoder review. */
export async function reviewStudioClip(blob, cutDurationSec, signal, inspect, urls = URL) {
  signal?.throwIfAborted();
  if (!(blob instanceof Blob) || blob.size < 1024 || blob.size > 100 * 1024 * 1024 ||
      !Number.isFinite(cutDurationSec) || cutDurationSec <= 0 || cutDurationSec > 1200) {
    throw new Error('Ungültiger Szenenclip oder ungültige Schnittdauer.');
  }
  const url = urls.createObjectURL(blob);
  try {
    const report = await inspect(url, signal, undefined, cutDurationSec);
    signal?.throwIfAborted();
    if (!report || !Number.isFinite(report.duration) || report.duration <= 0 ||
        !Number.isInteger(report.width) || report.width <= 0 || !Number.isInteger(report.height) || report.height <= 0) {
      throw new Error('Szenenclip enthält keine bestätigte Videotimeline.');
    }
    return { duration: report.duration, width: report.width, height: report.height,
      short: report.duration + 1e-6 < cutDurationSec };
  } finally { urls.revokeObjectURL(url); }
}

/** A continuity reference must describe the preceding visible cut, not the
 * end of a longer source take. Refuse ambiguous/invalid timelines and do not
 * start a provider job on an unverified reference. */
export async function captureStudioCutReference(scenes, sceneId, url, signal, capture) {
  signal?.throwIfAborted();
  const index = scenes.findIndex(scene => scene.id === sceneId);
  if (index < 1 || new Set(scenes.map(scene => scene.id)).size !== scenes.length) {
    throw new Error('Keine eindeutige Vorgängerszene für die Bildfortsetzung.');
  }
  const duration = scenes[index - 1].durationSec;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 1200) {
    throw new Error('Ungültige Schnittdauer der Vorgängerszene.');
  }
  const image = await capture(url, signal, undefined, undefined, duration, true);
  signal?.throwIfAborted();
  return image;
}
