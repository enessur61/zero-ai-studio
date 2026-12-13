import { classifyZeroTextTask } from './intelligentModelRouter.ts';

type NativeChatEvidence = { ok?: boolean; modelId?: string; available?: boolean; readyForGerman?: boolean; contextSize?: number };
export type AutomaticChatRuntime = 'webgpu' | 'apple-native' | 'opencode' | 'server';

/** Select once before inference. A failed submitted request cannot authorize a different runtime. */
export async function chooseAutomaticChatRuntime(input: {
  prompt: string;
  webSearch: boolean;
  projectContext: boolean;
  projectMemory?: boolean;
  loadedWebGpu: () => boolean;
  probeNative: () => Promise<NativeChatEvidence | undefined>;
  probeCoding: () => Promise<boolean>;
}): Promise<AutomaticChatRuntime> {
  const task = classifyZeroTextTask(input.prompt, input.webSearch, input.projectContext);
  if (input.webSearch) return 'server';
  const projectLookup = input.projectContext && input.projectMemory === true && task === 'reasoning' && input.prompt.length <= 200;
  if (input.projectContext && !projectLookup) return 'server';
  if (task === 'quick' || projectLookup) {
    if (!projectLookup) {
      // A broken browser/WebGPU capability probe is not an inference attempt.
      // Fail closed to another preflight, not to an unhandled chat exception.
      try { if (input.loadedWebGpu()) return 'webgpu'; }
      catch { /* Probe failure does not authorize or start a provider. */ }
    }
    try {
      const native = await input.probeNative();
      if (native?.ok === true && native.modelId === 'apple-foundation-model' && native.available === true && native.readyForGerman === true &&
          (!projectLookup || (Number.isSafeInteger(native.contextSize) && native.contextSize! >= 2048))) return 'apple-native';
    } catch { /* A missing preflight proof leaves the established server route. */ }
  }
  if (task === 'coding') {
    try { if (await input.probeCoding()) return 'opencode'; }
    catch { /* The server retains its existing cost and authorization checks. */ }
  }
  return 'server';
}

/** Local history is scoped exactly. Replies informed by revocable notes are
 * excluded so a new prompt cannot silently inherit a previous grant. */
export function reusableLocalChatHistory<T extends { projectId?: string; memoryContextUsed?: true }>(messages: readonly T[], projectId?: string): T[] {
  return messages.filter(message => !message.memoryContextUsed && message.projectId === projectId).slice(-8);
}
