export const MAX_VIDEO_DURATION_SEC = 1200;
export const MAX_VIDEO_SCENES = 120;

/**
 * Normalize scene durations and guarantee that the exported film timeline
 * never exceeds 1200 seconds, even when a project contains too many scenes.
 */
export function clampScenesToMaxDuration<T extends { durationSec: number }>(scenes: T[]): T[] {
  const normalized = scenes.slice(0, MAX_VIDEO_SCENES).map((scene) => ({
    ...scene,
    durationSec: Math.max(
      2,
      Math.round(Number.isFinite(scene.durationSec) ? scene.durationSec : 1)
    ),
  }));

  if (normalized.length === 0) return [];

  const total = normalized.reduce((sum, scene) => sum + scene.durationSec, 0);
  if (total <= MAX_VIDEO_DURATION_SEC) return normalized;

  const largest = normalized.reduce((max, scene) => Math.max(max, scene.durationSec), 0);
  const weights = normalized.map((scene) => scene.durationSec / largest);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const exactDurations = weights.map((weight) => (weight * MAX_VIDEO_DURATION_SEC) / totalWeight);
  const durations = exactDurations.map((duration) => Math.max(2, Math.floor(duration)));
  let assigned = durations.reduce((sum, duration) => sum + duration, 0);

  // Enforce the hard cap if the 2-second minimum caused rounding overflow.
  while (assigned > MAX_VIDEO_DURATION_SEC) {
    let candidate = -1;
    for (let index = 0; index < durations.length; index += 1) {
      if (durations[index] > 2 && (candidate === -1 || durations[index] > durations[candidate])) {
        candidate = index;
      }
    }
    if (candidate === -1) break;
    durations[candidate] -= 1;
    assigned -= 1;
  }

  // Distribute remaining seconds by largest fractional remainder.
  const order = exactDurations
    .map((duration, index) => ({ index, remainder: duration - Math.floor(duration) }))
    .sort((a, b) => b.remainder - a.remainder);
  let cursor = 0;
  while (assigned < MAX_VIDEO_DURATION_SEC && order.length > 0) {
    durations[order[cursor % order.length].index] += 1;
    assigned += 1;
    cursor += 1;
  }

  return normalized.map((scene, index) => ({
    ...scene,
    durationSec: durations[index],
  }));
}

/**
 * Normalize each scene before rendering without silently changing the overall
 * timeline. The compositor performs the separate 1200-second total-duration check.
 */
export function normalizeSceneDurationsForRender<T extends { durationSec: number }>(
  scenes: T[],
  preserveTiming = false,
): T[] {
  if (preserveTiming) {
    if (scenes.some(({ durationSec }) => !Number.isFinite(durationSec) || durationSec <= 0)) {
      throw new Error('Die gespeicherte KI-Clip-Timeline enthält ungültige Szenendauern.');
    }
    return scenes;
  }
  return scenes.map((scene) => ({
    ...scene,
    durationSec: Math.max(
      2,
      Math.round(Number.isFinite(scene.durationSec) ? scene.durationSec : 2)
    ),
  }));
}
