import { piperTextFits } from '../src/zero/core/mediaContracts.ts';
import { DevicePiperPreparationError } from './devicePiperContract.ts';

/** Routing policy only: existing provider adapters and budget gates remain authoritative. */
export type ZeroTextTask = 'quick' | 'reasoning' | 'creative' | 'coding' | 'web';
export function classifyZeroTextTask(prompt: string, webSearch = false, projectContext = false): ZeroTextTask {
  if (webSearch) return 'web';
  if (/(?<![\p{L}\p{N}_])(?:programmier\p{L}*|debug\p{L}*|code(?:änderung\p{L}*|generierung|review|analyse)?|quellcode|refaktor\p{L}*|refactor\p{L}*|typescript|javascript|python|sql|repository|git[- ]commit\p{L}*|pull[- ]request\p{L}*|api|unit[- ]?test\p{L}*)(?![\p{L}\p{N}_])/iu.test(prompt)) return 'coding';
  if (/\b(?:drehbuch|filmidee|storytelling|geschichte|roman|dialog\w*|skript|screenplay|storyboard)\b/iu.test(prompt)) return 'creative';
  if (!projectContext && /^(?:hi|hallo|hey|moin|guten morgen|guten tag|guten abend|test|ping|danke|ok|okay|wer bist du|was kannst du)[.!?\s]*$/iu.test(prompt.trim())) return 'quick';
  return 'reasoning';
}
export function rankZeroTextCandidates(ids: readonly string[], task: ZeroTextTask): string[] {
  const high = ['gemini-3.8-flash', 'gemini-3.6-flash', 'cloudflare-glm-4.7-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  const quick = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash', 'cloudflare-glm-4.7-flash'];
  const order = task === 'quick' ? quick : high;
  return [...new Set(ids.filter(id => task !== 'web' || id.startsWith('gemini-')))].sort((a,b) => {
    const rank = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
    return rank(a) - rank(b);
  });
}
export type AutomaticVoice = 'device' | 'piper';
/** No unconsented public TTS and no silent eSpeak downgrade. A loaded or cache-verified own
 * Piper worker avoids downloading the same voice on the phone. */
export function chooseAutomaticFilmVoice(piperStatus: unknown, deviceRuntime: boolean, text?: string): AutomaticVoice | null {
  const workerFits = text === undefined || piperTextFits(text, 'piper');
  const deviceFits = text === undefined || piperTextFits(text, 'device');
  if (workerFits && (piperStatus === 'loaded' || piperStatus === 'cached')) return 'piper';
  if (deviceFits && deviceRuntime) return 'device';
  // Legacy unloaded status did not establish the presence of model weights.
  // Only the new authenticated cache proof or a loaded worker authorizes AUTO.
  return null;
}

export function canRouteDevicePiperToWorker(error: unknown, workerStatus: unknown): boolean {
  return error instanceof DevicePiperPreparationError && (workerStatus === 'loaded' || workerStatus === 'cached');
}

/** AUTO only: preserve the same Thorsten model across device/own-worker runtimes.
 * A remote or ambiguous failure must never start another synthesis. */
export async function synthesizeAutomaticThorsten<T>(
  workerStatus: unknown,
  deviceRuntime: boolean,
  text: string,
  adapters: { device: (text: string) => Promise<T>; piper: (text: string) => Promise<T> },
): Promise<{ recording: T; engine: AutomaticVoice; switched: boolean }> {
  const workerEligible = piperTextFits(text, 'piper') ? workerStatus : undefined;
  const engine = chooseAutomaticFilmVoice(workerEligible, deviceRuntime, text);
  if (!engine) throw new Error('ZERO AUTO: Keine kostenlose Thorsten-Stimme für diese Textlänge verfügbar. Keine automatische Kürzung.');
  try {
    return { recording: await adapters[engine](text), engine, switched: false };
  } catch (error) {
    if (engine !== 'device' || !canRouteDevicePiperToWorker(error, workerEligible)) throw error;
    return { recording: await adapters.piper(text), engine: 'piper', switched: true };
  }
}

/** The device adapter verifies the pinned cache during preparation. Only an
 * explicit failure before inference can permit the same voice on the worker. */
export async function synthesizeLocalFirstThorsten<T>(text: string, adapters: {
  deviceAvailable: () => boolean;
  device: (text: string, signal?: AbortSignal) => Promise<T>;
  workerStatus: (signal?: AbortSignal) => Promise<unknown>;
  piper: (text: string, signal?: AbortSignal) => Promise<T>;
}, signal?: AbortSignal): Promise<{ recording: T; engine: AutomaticVoice; switched: boolean }> {
  signal?.throwIfAborted();
  if (!piperTextFits(text, 'piper')) throw new Error('Thorsten benötigt zwischen 1 und 5.000 Zeichen pro Aufnahme.');
  let preparationFailed = false;
  if (piperTextFits(text, 'device') && adapters.deviceAvailable()) {
    try {
      const recording = await adapters.device(text, signal);
      signal?.throwIfAborted();
      return { recording, engine: 'device', switched: false };
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof DevicePiperPreparationError)) throw error;
      preparationFailed = true;
    }
  }
  const status = await adapters.workerStatus(signal);
  signal?.throwIfAborted();
  if (chooseAutomaticFilmVoice(status, false) !== 'piper') throw new Error('ZERO AUTO: Keine bestätigte kostenlose Thorsten-Laufzeit für diese Aufnahme.');
  const recording = await adapters.piper(text, signal);
  signal?.throwIfAborted();
  return { recording, engine: 'piper', switched: preparationFailed };
}

/** Read-only availability checks shared by new films and explicitly authorized
 * Thorsten recovery. A probe timeout is not permission to download or synthesize. */
export async function resolveCachedThorstenRuntime(probes: {
  worker: (signal?: AbortSignal) => Promise<unknown>;
  device: (signal?: AbortSignal) => Promise<boolean>;
}, signal?: AbortSignal): Promise<{ engine: AutomaticVoice | null; workerStatus: unknown }> {
  signal?.throwIfAborted();
  let workerStatus: unknown;
  try { workerStatus = await probes.worker(signal); }
  catch (error) { signal?.throwIfAborted(); if (error instanceof Error && error.name === 'AbortError') throw error; }
  signal?.throwIfAborted();
  if (chooseAutomaticFilmVoice(workerStatus, false) === 'piper') return { engine: 'piper', workerStatus };
  let device = false;
  try { device = await probes.device(signal); }
  catch (error) { signal?.throwIfAborted(); if (error instanceof Error && error.name === 'AbortError') throw error; }
  signal?.throwIfAborted();
  return { engine: chooseAutomaticFilmVoice(workerStatus, device === true), workerStatus };
}
