import { classifyZeroTextTask } from './intelligentModelRouter.ts';

type NativeChatEvidence = { ok?: boolean; modelId?: string; available?: boolean; readyForGerman?: boolean };
export type AutomaticChatRuntime = 'webgpu' | 'apple-native' | 'opencode' | 'server';

/** Select once before inference. A failed submitted request cannot authorize a different runtime. */
export async function chooseAutomaticChatRuntime(input: {
  prompt: string;
  webSearch: boolean;
  projectContext: boolean;
  loadedWebGpu: () => boolean;
  probeNative: () => Promise<NativeChatEvidence | undefined>;
  probeCoding: () => Promise<boolean>;
}): Promise<AutomaticChatRuntime> {
  const task = classifyZeroTextTask(input.prompt, input.webSearch, input.projectContext);
  if (input.webSearch || input.projectContext) return 'server';
  if (task === 'quick') {
    if (input.loadedWebGpu()) return 'webgpu';
    try {
      const native = await input.probeNative();
      if (native?.ok === true && native.modelId === 'apple-foundation-model' && native.available === true && native.readyForGerman === true) return 'apple-native';
    } catch { /* A missing preflight proof leaves the established server route. */ }
  }
  if (task === 'coding') {
    try { if (await input.probeCoding()) return 'opencode'; }
    catch { /* The server retains its existing cost and authorization checks. */ }
  }
  return 'server';
}
