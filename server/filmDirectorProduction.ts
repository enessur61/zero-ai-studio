/** Keep complete authored drafts, including the eight-shot PROJECT ZERO pilot. */
export function prepareDirectorTimeline<T extends { durationSec: number }>(scenes: readonly T[], targetDurationSec: number, maxSceneDurationSec = 1200): T[] {
  if (!Number.isInteger(maxSceneDurationSec) || maxSceneDurationSec < 5 || maxSceneDurationSec > 1200 ||
      !Number.isInteger(targetDurationSec) || targetDurationSec < 20 || targetDurationSec > 1200 ||
      !scenes.length || scenes.length > 30 || scenes.length * 5 > targetDurationSec || scenes.length * maxSceneDurationSec < targetDurationSec) {
    throw new RangeError('Ungültiger Szenenplan für die gewünschte Filmlänge.');
  }
  const exact = scenes.every(scene => Number.isInteger(scene.durationSec) && scene.durationSec >= 5 && scene.durationSec <= maxSceneDurationSec) &&
    scenes.reduce((sum, scene) => sum + scene.durationSec, 0) === targetDurationSec;
  const base = Math.floor(targetDurationSec / scenes.length);
  const extra = targetDurationSec % scenes.length;
  return scenes.map((scene, index) => ({ ...scene, durationSec: exact ? scene.durationSec : base + (index < extra ? 1 : 0) }));
}

/** One failed provider call is sufficient to continue with the local storyboard. */
export async function generateDirectorSceneImages<T extends { imagePrompt: string; imageUrl?: string; status: string }>(
  scenes: T[], generate: (prompt: string) => Promise<{ imageDataUrl: string }>,
): Promise<string[]> {
  const warnings: string[] = [];
  let providerFailed = false;
  for (const [index, scene] of scenes.entries()) {
    if (scene.imageUrl) continue;
    if (providerFailed) {
      scene.status = 'Bildgenerierung nicht verfügbar';
      continue;
    }
    const prompt = scene.imagePrompt.trim();
    if (!prompt || prompt.length > 2048) {
      scene.status = 'Bildgenerierung nicht verfügbar';
      warnings.push(`Szene ${index + 1}: Bild-Prompt fehlt oder überschreitet 2.048 Zeichen. Storyboard wird verwendet.`);
      continue;
    }
    try {
      const image = await generate(prompt);
      scene.imageUrl = image.imageDataUrl;
      scene.status = 'Bild bereit';
    } catch (error) {
      scene.status = 'Bildgenerierung nicht verfügbar';
      providerFailed = true;
      const detail = error instanceof Error ? error.message : 'Bilddienst nicht verfügbar.';
      warnings.push(`Szene ${index + 1}: ${detail} Weitere Bildaufrufe werden übersprungen; fehlende Bilder werden als Storyboard animiert.`);
    }
  }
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
