export const VIDEO_EXPORT_FPS = 24;
const MAX_RECORDING_CLOCK_DRIFT_MS = 250;

/** Audio, picture and captions share the scheduled mix's live clock. The
 * recorder's wall clock still bounds how far that mix may lag or run ahead. */
export function createVideoFrameClock(
  readWallTimeMs: () => number,
  audio?: Pick<AudioContext, 'currentTime' | 'state'>,
) {
  const startMs = readWallTimeMs();
  if (!audio) return { startMs, audioBaseTime: undefined, nowMs: readWallTimeMs };

  const audioBaseTime = audio.currentTime;
  let latestAudioTime = audioBaseTime;
  const nowMs = () => {
    if (audio.state !== 'running') throw new Error('Audiowiedergabe wurde während des Exports unterbrochen. Der unvollständige Export wird verworfen.');
    const audioTime = audio.currentTime;
    const wallElapsed = readWallTimeMs() - startMs;
    const audioElapsed = (audioTime - audioBaseTime) * 1000;
    if (!Number.isFinite(audioElapsed) || !Number.isFinite(wallElapsed) || audioTime < latestAudioTime ||
        Math.abs(wallElapsed - audioElapsed) > MAX_RECORDING_CLOCK_DRIFT_MS) {
      throw new Error('Audio- und Aufnahmezeit sind während des Exports auseinandergelaufen. Der unsynchrone Export wird verworfen.');
    }
    latestAudioTime = audioTime;
    return startMs + audioElapsed;
  };
  nowMs();
  return { startMs, audioBaseTime, nowMs };
}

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

/** A sub-millisecond persistence change can still move a complete frame
 * across a cut. Compare the actual renderer boundaries, not only durations. */
export function confirmPersistedVideoFramePlan(expected: readonly number[], saved: readonly number[]): number {
  const planned = createVideoFramePlan(expected, VIDEO_EXPORT_FPS);
  const persisted = createVideoFramePlan(saved, VIDEO_EXPORT_FPS);
  if (!planned.length || planned.length !== persisted.length || planned.some((entry, index) =>
    entry.frameCount <= 0 || entry.frameCount !== persisted[index].frameCount || entry.startSec !== persisted[index].startSec)) {
    throw new Error('Die gespeicherten Framegrenzen stimmen nicht mit dem geplanten Schnitt überein. Kein Export gestartet.');
  }
  return planned.reduce((sum, entry) => sum + entry.frameCount, 0) / VIDEO_EXPORT_FPS;
}

/** The compositor reports its planned CFR duration, not a measured container
 * duration. Decoder/container timing tolerances remain in the media validator. */
export function assertReportedVideoFrameDuration(expected: number, reported: number): void {
  if (!Number.isFinite(expected) || expected <= 0 || !Number.isFinite(reported) || reported <= 0 ||
    Math.abs(reported - expected) > 1e-6) {
    throw new Error(`Die exportierte Filmlänge stimmt nicht mit dem bestätigten Frameplan überein (${reported}s statt ${expected}s).`);
  }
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
