import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import { MAX_VIDEO_SCENES } from './filmLimits.ts';

export function directorSceneCount(durationSec: number, fullClipMode: boolean): number {
  return Math.max(4, Math.min(fullClipMode ? MAX_VIDEO_SCENES : 30, Math.ceil(durationSec / (fullClipMode ? 10 : 40))));
}

/** Keep complete authored drafts, including the eight-shot PROJECT ZERO pilot. */
export function prepareDirectorTimeline<T extends { durationSec: number }>(scenes: readonly T[], targetDurationSec: number, maxSceneDurationSec = 1200): T[] {
  if (!Number.isInteger(maxSceneDurationSec) || maxSceneDurationSec < 5 || maxSceneDurationSec > 1200 ||
      !Number.isInteger(targetDurationSec) || targetDurationSec < 20 || targetDurationSec > 1200 ||
      !scenes.length || scenes.length > MAX_VIDEO_SCENES || scenes.length * 5 > targetDurationSec || scenes.length * maxSceneDurationSec < targetDurationSec) {
    throw new RangeError('Ungültiger Szenenplan für die gewünschte Filmlänge.');
  }
  const valid = (duration: number) => Number.isInteger(duration) && duration >= 5 && duration <= maxSceneDurationSec;
  const known = scenes.reduce((sum, scene) => sum + (valid(scene.durationSec) ? scene.durationSec : 0), 0);
  const missing = scenes.filter(scene => !valid(scene.durationSec)).length;
  if (!missing && known === targetDurationSec) return scenes.map(scene => ({ ...scene }));
  // Repair only the invalid timing slots when the remaining budget permits it.
  // If the known timings cannot coexist with the requested duration, retain
  // the existing deterministic whole-timeline fallback.
  const remaining = targetDurationSec - known;
  if (missing && remaining >= missing * 5 && remaining <= missing * maxSceneDurationSec) {
    const base = Math.floor(remaining / missing), extra = remaining % missing;
    let repaired = 0;
    return scenes.map(scene => ({ ...scene, durationSec: valid(scene.durationSec) ? scene.durationSec : base + (repaired++ < extra ? 1 : 0) }));
  }
  const base = Math.floor(targetDurationSec / scenes.length);
  const extra = targetDurationSec % scenes.length;
  return scenes.map((scene, index) => ({ ...scene, durationSec: base + (index < extra ? 1 : 0) }));
}

type DirectorImageScene = {
  imagePrompt: string;
  imageUrl?: string;
  status: string;
  location?: string;
  timeOfDay?: string;
  cameraMovement?: string;
  characterIds?: readonly string[];
  videoPrompt?: string;
  title?: string;
};

/** Only coalesce fully specified identical visual directions. Legacy scenes
 * without shot metadata remain independent; existing images are not evidence
 * that they were generated from their current prompts. No cross-project cache. */
function directorImageWorkKey(scene: DirectorImageScene, prompt: string): string | undefined {
  const context = [scene.location, scene.timeOfDay, scene.cameraMovement, scene.videoPrompt, scene.title];
  if (!context.every(value => typeof value === 'string' && value.trim()) ||
      !Array.isArray(scene.characterIds) || scene.characterIds.some(id => typeof id !== 'string' || !id.trim())) return undefined;
  return JSON.stringify([prompt, ...context, scene.characterIds]);
}

/** Existing Asset Director: stop submitting on the first provider failure,
 * while retaining provider-returned results from this run for identical later shots.
 * Preflight the complete work list once; no extra AI call or provider choice. */
export async function generateDirectorSceneImages<T extends DirectorImageScene>(
  scenes: T[], generate: (prompt: string) => Promise<{ imageDataUrl: string }>,
): Promise<string[]> {
  const warnings: string[] = [];
  const work = scenes.flatMap((scene, index) => {
    if (scene.imageUrl) return [];
    const prompt = scene.imagePrompt.trim();
    return [{ scene, index, prompt, key: directorImageWorkKey(scene, prompt) }];
  });
  await executeOrderedMediaWork(work, {
    key: item => item.key,
    pending: ({ scene }) => !scene.imageUrl,
    beforeRequest: ({ scene, index, prompt }) => {
      if (prompt && prompt.length <= 2048) return true;
      scene.status = 'Bildgenerierung nicht verfügbar';
      warnings.push(`Szene ${index + 1}: Bild-Prompt fehlt oder überschreitet 2.048 Zeichen. Storyboard wird verwendet.`);
      return false;
    },
    execute: async ({ prompt }) => {
      const image = await generate(prompt);
      if (typeof image.imageDataUrl !== 'string' || !image.imageDataUrl.trim()) throw new Error('Bilddienst lieferte kein Bild.');
      return image.imageDataUrl;
    },
    accept: ({ scene }, url) => { scene.imageUrl = url; scene.status = 'Bild bereit'; },
    onStopped: ({ scene }) => { scene.status = 'Bildgenerierung nicht verfügbar'; },
    onFailure: ({ scene, index }, error) => {
      scene.status = 'Bildgenerierung nicht verfügbar';
      const detail = error instanceof Error ? error.message : 'Bilddienst nicht verfügbar.';
      warnings.push(`Szene ${index + 1}: ${detail} Weitere Bildaufrufe werden übersprungen; fehlende Bilder werden als Storyboard animiert.`);
      return true;
    },
  });
  return warnings;
}

/** An explicit shot cast is authoritative for visible characters. Preserve
 * legacy drafts without that field, and never accept unknown character IDs. */
export function resolveDirectorShotCast(
  explicit: unknown, mainId: string | undefined, speakingIds: readonly string[], allowed: ReadonlySet<string>,
): string[] {
  const valid = (id: unknown): id is string => typeof id === 'string' && id !== 'narrator' && allowed.has(id);
  if (Array.isArray(explicit) && explicit.length <= 16 && explicit.every(valid) && new Set(explicit).size === explicit.length) {
    return [...explicit];
  }
  return [...new Set([mainId, ...speakingIds].filter(valid))];
}

/** Split authored timing into balanced shots without rounding away runtime.
 * Speech and reference assignment must be performed by the caller per shot. */
export function splitDirectorShotTiming(durationSec: number, maxShotSec = 10): number[] {
  if (!Number.isInteger(durationSec) || durationSec < 5 || durationSec > 1200 ||
      !Number.isInteger(maxShotSec) || maxShotSec < 9 || maxShotSec > 10) {
    throw new RangeError('Ungültige Animationsdauer.');
  }
  const count = Math.ceil(durationSec / maxShotSec);
  const base = Math.floor(durationSec / count);
  const extra = durationSec % count;
  return Array.from({ length: count }, (_, index) => base + (index < extra ? 1 : 0));
}
