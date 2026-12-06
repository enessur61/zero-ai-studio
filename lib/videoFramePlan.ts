export const VIDEO_EXPORT_FPS = 24;

export interface VideoFramePlanEntry {
  startSec: number;
  durationSec: number;
  frameCount: number;
}

/**
 * Converts fractional scene durations to a single, gap-free CFR frame timeline.
 * Flooring each scene independently loses up to one frame per scene. Cumulative
 * boundaries keep the total frame count equal to floor(totalDuration * fps).
 */
export function createVideoFramePlan(
  durationsSec: readonly number[],
  fps: number
): VideoFramePlanEntry[] {
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error('Die Video-Bildrate muss eine positive endliche Zahl sein.');
  }

  let cumulativeSec = 0;
  let previousFrameBoundary = 0;
  const plan: VideoFramePlanEntry[] = [];

  for (const durationSec of durationsSec) {
    if (!Number.isFinite(durationSec) || durationSec < 0) {
      throw new Error('Szenendauern müssen endliche, nicht negative Zahlen sein.');
    }
    const startSec = cumulativeSec;
    cumulativeSec += durationSec;
    if (!Number.isFinite(cumulativeSec)) {
      throw new Error('Die Gesamtdauer der Videotimeline ist ungültig.');
    }
    const nextFrameBoundary = Math.floor(cumulativeSec * fps + 1e-9);
    if (!Number.isSafeInteger(nextFrameBoundary)) {
      throw new Error('Die Frameanzahl der Videotimeline ist ungültig.');
    }
    const frameCount = nextFrameBoundary - previousFrameBoundary;
    plan.push({
      startSec: previousFrameBoundary / fps,
      durationSec: frameCount / fps,
      frameCount,
    });
    previousFrameBoundary = nextFrameBoundary;
  }

  return plan;
}

/** Target average bitrates with a 20% reserve for mux overhead and encoder variance. */
export function createVideoRecordingBitrates(
  durationSec: number,
  isAppleMobileBrowser: boolean,
  hasAudioTrack: boolean,
  maxBytes: number,
): { videoBitsPerSecond: number; audioBitsPerSecond?: number } {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error('Ungültiges Zeit- oder Speicherbudget für den Videoexport.');
  }
  const preferredVideo = durationSec >= 900
    ? (isAppleMobileBrowser ? 1_100_000 : 2_000_000)
    : durationSec >= 600
      ? (isAppleMobileBrowser ? 1_600_000 : 2_500_000)
      : durationSec >= 180 ? 4_000_000 : 6_000_000;
  const audioBitsPerSecond = hasAudioTrack ? (durationSec >= 900 ? 96_000 : 128_000) : 0;
  const budgetBitsPerSecond = Math.floor(maxBytes * 8 * 0.8 / durationSec);
  const videoBitsPerSecond = Math.min(preferredVideo, budgetBitsPerSecond - audioBitsPerSecond);
  if (videoBitsPerSecond <= 0) throw new Error('Das Speicherbudget reicht nicht für den Videoexport.');
  return { videoBitsPerSecond, ...(hasAudioTrack ? { audioBitsPerSecond } : {}) };
}
