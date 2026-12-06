export type FilmTextProvider = 'opencode' | 'cloudflare' | 'gemini';
export interface FilmTextAttempt<T> {
  provider: FilmTextProvider;
  execute(): Promise<T>;
}

/** Request-local routing memory, not authorization or a durable job checkpoint.
 * Selection must recheck the existing model, configuration and quota gates.
 * A failed provider is not called again in a later group of the same draft. */
export function createFilmTextSession() {
  const failed = new Set<FilmTextProvider>();
  let preferred: FilmTextProvider | undefined;
  let running = false;
  return async function run<T>(select: (allowed: ReadonlySet<FilmTextProvider>, preferred: FilmTextProvider | undefined) => Promise<FilmTextAttempt<T> | undefined>): Promise<T> {
    if (running) throw new Error('Film-Textgruppen müssen in Reihenfolge ausgeführt werden.');
    running = true;
    try {
      const remaining = new Set<FilmTextProvider>(['opencode', 'cloudflare', 'gemini']);
      for (const provider of failed) remaining.delete(provider);
      let lastError: unknown;
      while (remaining.size) {
        const attempt = await select(new Set(remaining), preferred);
        if (!attempt) break;
        if (!remaining.delete(attempt.provider)) throw new Error('Nicht freigegebener Film-Textanbieter.');
        try {
          const result = await attempt.execute();
          preferred = attempt.provider;
          return result;
        } catch (error) {
          failed.add(attempt.provider);
          if (preferred === attempt.provider) preferred = undefined;
          if (error instanceof Error && error.name === 'AbortError') throw error;
          lastError = error;
        }
      }
      if (lastError !== undefined) throw lastError;
      throw new Error('ZERO findet kein konfiguriertes, aktiviertes und erfolgreich getestetes kostenlos freigegebenes Textmodell mit verfügbarem Kontingent.');
    } finally {
      running = false;
    }
  };
}

/** Repair only the current model group. Valid authored timing in previous
 * groups is never discarded because a later group missed its target. */
export function normalizeDirectorGroupTiming<T extends { durationSec: number }>(scenes: readonly T[], durationSec: number, maxSceneDurationSec: number): T[] {
  const count = scenes.length;
  if (!Number.isInteger(durationSec) || !Number.isInteger(maxSceneDurationSec) || maxSceneDurationSec < 5 || maxSceneDurationSec > 1200 ||
      count < 1 || count > 4 || durationSec > 1200 || durationSec < count * 5 || durationSec > count * maxSceneDurationSec) {
    throw new RangeError('Ungültige Szenengruppe.');
  }
  const exact = scenes.every(scene => Number.isInteger(scene.durationSec) && scene.durationSec >= 5 && scene.durationSec <= maxSceneDurationSec) &&
    scenes.reduce((sum, scene) => sum + scene.durationSec, 0) === durationSec;
  const base = Math.floor(durationSec / count), remainder = durationSec % count;
  return scenes.map((scene, index) => ({ ...scene, durationSec: exact ? scene.durationSec : base + Number(index < remainder) }));
}
