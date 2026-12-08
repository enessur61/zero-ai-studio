/** New-production metadata routing only. The existing execution adapters,
 * provider authorization, quota reservation and job journals remain mandatory.
 * Never call this when resuming an existing signed project. */
export type DirectorAutomaticVoice = 'device' | 'piper' | 'gemini' | 'qwen';
type Signal = AbortSignal | undefined;
export interface NewDirectorMediaIntent {
  strictClips: boolean;
  audioAnimationPossible: boolean;
  automaticVoice: boolean;
  /** Fresh explicit permission for ALL cast text (including narration) to
   * either of the two existing cloud speech services. Not saved role intent. */
  allowCloudCast: boolean;
}
export interface DirectorMediaProbes {
  video(signal?: AbortSignal): Promise<void>;
  thorsten(signal?: AbortSignal): Promise<'device' | 'piper'>;
  gemini(signal?: AbortSignal): Promise<unknown>;
  qwen(signal?: AbortSignal): Promise<void>;
}

function checkCancellation(error: unknown, signal: Signal) {
  signal?.throwIfAborted();
  if (error instanceof Error && error.name === 'AbortError') throw error;
}

/** Prefer the existing authenticated free-tier status gate, then the public
 * Qwen contract. These are pre-submission metadata checks, NOT live inference
 * or proof of remaining quota. No fallback after any submitted synthesis. */
export async function selectAutomaticCloudCast(probes: Pick<DirectorMediaProbes, 'gemini' | 'qwen'>, signal?: AbortSignal): Promise<'gemini' | 'qwen'> {
  signal?.throwIfAborted();
  try {
    const status = await probes.gemini(signal);
    signal?.throwIfAborted();
    if (status === 'eligible') return 'gemini';
  } catch (error) { checkCancellation(error, signal); }
  signal?.throwIfAborted();
  try {
    await probes.qwen(signal);
    signal?.throwIfAborted();
    return 'qwen';
  } catch (error) { checkCancellation(error, signal); }
  // Multi-voice consent is not permission to silently use one synthetic voice.
  throw new Error('ZERO AUTO Rollenstimmen: Weder Gemini Free noch die öffentliche Qwen-Schnittstelle sind bestätigt. Kein Sprachauftrag gestartet; keine Ein-Stimmen-Ersetzung.');
}

/** A new strict text/image-to-video-only film necessarily needs LTX 2.3.
 * Check that route before spending text, image or speech quota. If audio-driven
 * animation is possible, defer the exact video choice until actual shot inputs
 * are known. Local storyboards need no video model. */
export async function preflightNewDirectorMedia(intent: NewDirectorMediaIntent, probes: DirectorMediaProbes, signal?: AbortSignal): Promise<DirectorAutomaticVoice | undefined> {
  signal?.throwIfAborted();
  if (intent.strictClips && !intent.audioAnimationPossible) {
    await probes.video(signal);
    signal?.throwIfAborted();
  }
  if (!intent.automaticVoice) return undefined;
  if (intent.allowCloudCast) return selectAutomaticCloudCast(probes, signal);
  const engine = await probes.thorsten(signal);
  signal?.throwIfAborted();
  if (engine !== 'device' && engine !== 'piper') throw new Error('ZERO AUTO: Kein verifizierter Thorsten-Cache.');
  return engine;
}
