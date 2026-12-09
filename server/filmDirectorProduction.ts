import { resolveAuthoredSceneTimings } from '../lib/authoredScenePlan.ts';
import { repairDirectorTimings } from './filmDirectorExecution.ts';
import { executeOrderedMediaWork } from '../src/zero/core/orderedMediaWork.ts';
import { MAX_VIDEO_SCENES } from './filmLimits.ts';
import { compileProductionGraph } from '../lib/productionGraph.ts';
import { assertDirectorMotionPlan } from '../lib/directorMotionPrompt.ts';

export function directorSceneCount(durationSec: number, fullClipMode: boolean, idea = ''): number {
  const authored = resolveAuthoredSceneTimings(idea, durationSec, fullClipMode ? 10 : 1200);
  if (authored) return authored.length;
  return Math.max(4, Math.min(fullClipMode ? MAX_VIDEO_SCENES : 30, Math.ceil(durationSec / (fullClipMode ? 10 : 40))));
}

/** Keep complete authored drafts, including the eight-shot PROJECT ZERO pilot. */
export function prepareDirectorTimeline<T extends { durationSec: number }>(scenes: readonly T[], targetDurationSec: number, maxSceneDurationSec = 1200): T[] {
  if (!Number.isInteger(maxSceneDurationSec) || maxSceneDurationSec < 5 || maxSceneDurationSec > 1200 ||
      !Number.isInteger(targetDurationSec) || targetDurationSec < 20 || targetDurationSec > 1200 ||
      !scenes.length || scenes.length > MAX_VIDEO_SCENES || scenes.length * 5 > targetDurationSec || scenes.length * maxSceneDurationSec < targetDurationSec) {
    throw new RangeError('Ungültiger Szenenplan für die gewünschte Filmlänge.');
  }
  return repairDirectorTimings(scenes, targetDurationSec, maxSceneDurationSec);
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
  fullClipMode = false,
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
      warnings.push(`Szene ${index + 1}: Bild-Prompt fehlt oder überschreitet 2.048 Zeichen. ${fullClipMode ? 'Vollständiger KI-Clip bleibt erforderlich.' : 'Storyboard wird verwendet.'}`);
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
      warnings.push(`Szene ${index + 1}: ${detail} Weitere Bildaufrufe werden übersprungen; ${fullClipMode ? 'vollständige KI-Clips bleiben erforderlich.' : 'fehlende Bilder werden als Storyboard animiert.'}`);
      return true;
    },
  });
  return warnings;
}

type DirectorDraftScene = DirectorImageScene & {
  id: string;
  title: string;
  durationSec: number;
  videoPrompt: string;
  location: string;
};

/** Server-side gate after style/timing normalization and before image quota.
 * Retain an invalid strict draft for editing, without requesting images or
 * authorizing a storyboard substitute. The client revalidates before speech
 * and clips. Readiness remains the existing caller-owned free-model policy. */
export async function prepareDirectorDraftImages<T extends DirectorDraftScene>(
  scenes: T[], options: {
    fullClipMode: boolean;
    generateImages: boolean;
    imageReady: () => boolean;
    reviewStructure?: () => void;
    generate: (prompt: string) => Promise<{ imageDataUrl: string }>;
  },
): Promise<string[]> {
  if (options.fullClipMode) {
    try {
      compileProductionGraph(scenes, 'full-clips');
      assertDirectorMotionPlan(scenes);
      options.reviewStructure?.();
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Ungültiger KI-Szenenplan.';
      return [`KI-Produktionsplan muss korrigiert werden: ${detail} Der Entwurf bleibt erhalten; keine neuen Bildaufträge.`];
    }
  }
  if (!options.generateImages || scenes.every(scene => Boolean(scene.imageUrl))) return [];
  if (!options.imageReady()) {
    for (const scene of scenes) if (!scene.imageUrl) scene.status = 'Bildgenerierung nicht verfügbar';
    return ['FLUX-Szenenbilder benötigen konfigurierte Cloudflare-Zugangsdaten, einen bestätigten Workers-Free-Plan und ein erfolgreich getestetes, aktiviertes Modell ohne kostenpflichtige Anforderungen. Der Filmtext wurde trotzdem erstellt.'];
  }
  return generateDirectorSceneImages(scenes, options.generate, options.fullClipMode);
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
