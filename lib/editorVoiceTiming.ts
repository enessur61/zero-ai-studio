import { prepareVoiceSceneTiming, type VoiceScene, type VoiceScenePlan } from './voiceScenePlanning.ts';

/** Abort stale measurements even when their decoder resolves after a project switch. */
export async function prepareEditorVoiceTiming<T extends VoiceScene>(
  scenes: readonly T[],
  measure: (url: string, signal?: AbortSignal) => Promise<number>,
  isCurrent: () => boolean,
  signal: AbortSignal,
  preserveCutTiming = false,
): Promise<VoiceScenePlan<T>> {
  const check = () => {
    signal.throwIfAborted();
    if (!isCurrent()) throw new DOMException('Szenenplanung nicht mehr aktuell.', 'AbortError');
  };
  check();
  const plan = await prepareVoiceSceneTiming(scenes, async (url, localSignal) => {
    check();
    try { return await measure(url, localSignal); }
    finally { check(); }
  }, signal, undefined, preserveCutTiming);
  check();
  return plan;
}
