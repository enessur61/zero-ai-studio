import type { BudgetGuardState, ModelDefinition } from '../src/types/zero.ts';
import type { ModelJobInput } from '../src/zero/kernel/projectModelJob.ts';
import { hasVerifiedCloudAdapter } from '../src/zero/core/modelEligibility.ts';
import { classifyZeroTextTask } from '../lib/intelligentModelRouter.ts';
import { chooseZeroChatModel } from './zeroRouter.ts';
import { StudioModelDispatchBlocked } from './studioModelExecution.ts';
import type { generateCloudflareText, analyzeCloudflareImage, isCloudflareWorkersAiConfigured } from './cloudflareWorkersAi.ts';
import type { generateOpenCodeText, getOpenCodeStatus } from './opencodeBridge.ts';
import { runWithZeroPrincipal } from './zeroPrincipalContext.ts';

type State = { models: ModelDefinition[]; budgetGuard: BudgetGuardState };
const TEXT = 'cloudflare-glm-4.7-flash';
const VISION = 'cloudflare-moondream-3.1-9b-a2b';
const systemPrompt = 'Du bist ZERO AI STUDIO. Antworte auf Deutsch. Kennzeichne Unsicherheiten; erfinde keine Ausführung oder Tests. Gib Code nur als Text aus. Keine Werkzeuge, keine externe Recherche.';
type AdapterPorts = { cloudReady: typeof isCloudflareWorkersAiConfigured; openStatus: typeof getOpenCodeStatus; cloudText: typeof generateCloudflareText; cloudVision: typeof analyzeCloudflareImage; openText: typeof generateOpenCodeText };
const budgetLocked = (state: State) => state.budgetGuard.budgetLimitEur === 0 && state.budgetGuard.paidProvidersDisabled === true && state.budgetGuard.autoFallbackDisabled === true && state.budgetGuard.autoUpgradeDisabled === true;

/** Reuse the current catalog/zero-cost gates. AUTO may choose another route
 * only during read-only preflight, never after dispatch. No implicit memory. */
export function createStudioModelAdapters(adapters: AdapterPorts) {
  const cloudText = (state: State, input: ModelJobInput) => adapters.cloudReady() && chooseZeroChatModel(
    state.models.filter(model => model.id === TEXT), state.budgetGuard, TEXT, new Date(),
    input.command.mode === 'coding' ? 'coding' : classifyZeroTextTask(input.command.prompt),
  )?.modelId === TEXT;
  const cloudVision = (state: State) => adapters.cloudReady() && state.models.some(model => model.id === VISION && model.category === 'Multimodal & Vision' && hasVerifiedCloudAdapter(model));
  const openCode = async () => {
    const status = await adapters.openStatus();
    return status.modelReady && status.availableModels.includes(status.modelId) && /^[a-z0-9.-]{1,128}$/u.test(status.modelId) ? `opencode/${status.modelId}` : undefined;
  };
  return {
    async select(state: State, input: ModelJobInput): Promise<string | undefined> {
      if (!budgetLocked(state)) return undefined;
      if (input.command.mode === 'vision') return cloudVision(state) ? VISION : undefined;
      if (input.command.mode === 'coding') return await openCode() ?? (cloudText(state, input) ? TEXT : undefined);
      return cloudText(state, input) ? TEXT : await openCode();
    },
    async invoke(state: State, input: ModelJobInput, modelId: string, ownerId: string, runId: string) {
      if (!budgetLocked(state)) throw new StudioModelDispatchBlocked('Kostensperre nicht aktiv.');
      const { command } = input;
      return runWithZeroPrincipal(ownerId, runId, async () => {
        if (command.mode === 'vision') {
          if (modelId !== VISION || !input.imageDataUrl || !cloudVision(state)) throw new StudioModelDispatchBlocked('Bildmodell nicht freigegeben.');
          const result = await adapters.cloudVision({ imageDataUrl: input.imageDataUrl, question: command.prompt });
          if (result.modelId !== '@cf/moondream/moondream3.1-9B-A2B') throw new Error('Modellkennung stimmt nicht überein.');
          return { modelId: VISION, text: result.answer };
        }
        if (modelId === TEXT) {
          if (!cloudText(state, input)) throw new StudioModelDispatchBlocked('Textmodell nicht freigegeben.');
          const result = await adapters.cloudText({ systemPrompt, prompt: command.prompt, maxTokens: 1600, enableThinking: false });
          if (result.modelId !== '@cf/zai-org/glm-4.7-flash') throw new Error('Modellkennung stimmt nicht überein.');
          return { modelId: TEXT, text: result.text };
        }
        if (!/^opencode\/[a-z0-9.-]{1,128}$/u.test(modelId)) throw new StudioModelDispatchBlocked('Unbekannter Modellpfad.');
        const selected = modelId.slice('opencode/'.length);
        const status = await adapters.openStatus();
        if (!status.modelReady || !status.availableModels.includes(selected)) throw new StudioModelDispatchBlocked('Kostenfreies OpenCode-Modell nicht mehr verfügbar.');
        const result = await adapters.openText(`${systemPrompt}\n\n${command.prompt}`, selected);
        if (result.modelId !== selected || result.costUsd !== 0) throw new Error('OpenCode-Modellnachweis ungültig.');
        return { modelId, text: result.text };
      });
    },
  };
}
