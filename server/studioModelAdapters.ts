import { GEMINI_CAST_TTS_MODEL, isGeminiCastVoice } from '../lib/sceneSpeech.ts';
import { isNarratorDirection, NARRATOR_DIRECTIONS } from '../lib/narratorDirection.ts';
import type { BudgetGuardState, ModelDefinition } from '../src/types/zero.ts';
import type { ModelJobInput, StudioModelResult } from '../src/zero/kernel/projectModelJob.ts';
import { canDispatchCloudModel, type ActivationEnvironment } from './modelActivationPolicy.ts';
import { hasLockedZeroBudget, uniqueModelDefinitions } from '../src/zero/core/modelEligibility.ts';
import { classifyZeroTextTask } from '../lib/intelligentModelRouter.ts';
import { chooseZeroChatModel, chooseZeroMediaModel } from './zeroRouter.ts';
import { StudioModelDispatchBlocked } from './studioModelExecution.ts';
import type { generateCloudflareText, analyzeCloudflareImage, generateCloudflareImage, isCloudflareWorkersAiConfigured } from './cloudflareWorkersAi.ts';
import type { generateOpenCodeText, getOpenCodeStatus } from './opencodeBridge.ts';
import { runWithZeroPrincipal } from './zeroPrincipalContext.ts';

type State = { models: ModelDefinition[]; budgetGuard: BudgetGuardState };
const TEXT = 'cloudflare-glm-4.7-flash';
const IMAGE = 'flux-1-schnell-free';
const VISION = 'cloudflare-moondream-3.1-9b-a2b';
export const STUDIO_MODEL_SYSTEM_PROMPT = 'Du bist ZERO AI STUDIO. Antworte auf Deutsch. Kennzeichne Unsicherheiten; erfinde keine Ausführung oder Tests. Gib Code nur als Text aus. Keine Werkzeuge, keine externe Recherche.';
type AdapterPorts<T extends State> = { env?: ActivationEnvironment; speechReady?: () => boolean; geminiSpeech?: (state: T, params: { text: string; voice: string; style: string }) => Promise<string>; cloudReady: typeof isCloudflareWorkersAiConfigured; openStatus: typeof getOpenCodeStatus; cloudText: typeof generateCloudflareText; cloudVision: typeof analyzeCloudflareImage; cloudImage?: typeof generateCloudflareImage; openText: typeof generateOpenCodeText };
/** Reuse the current catalog/zero-cost gates. AUTO may choose another route
 * only during read-only preflight, never after dispatch. No implicit memory. */
export function createStudioModelAdapters<T extends State = State>(adapters: AdapterPorts<T>) {
  const cloudText = (state: State, input: ModelJobInput) => adapters.cloudReady() && chooseZeroChatModel(
    state.models.filter(model => model.id === TEXT), state.budgetGuard, TEXT, new Date(),
    input.command.mode === 'coding' ? 'coding' : classifyZeroTextTask(input.command.prompt), adapters.env,
  )?.modelId === TEXT;
  const cloudVision = (state: State) => adapters.cloudReady() && uniqueModelDefinitions(state.models).some(model => model.id === VISION && model.category === 'Multimodal & Vision' && canDispatchCloudModel(model, state.budgetGuard, new Date(), adapters.env));
  const cloudImage = (state: State) => Boolean(adapters.cloudImage) && adapters.cloudReady() && chooseZeroMediaModel(state.models.filter(model => model.id === IMAGE), state.budgetGuard, 'image', [], new Date(), IMAGE, adapters.env)?.modelId === IMAGE;
  const speech = (state: T) => Boolean(adapters.geminiSpeech && adapters.speechReady?.()) && chooseZeroMediaModel(state.models.filter(model => model.id === GEMINI_CAST_TTS_MODEL), state.budgetGuard, 'text-to-speech', [], new Date(), GEMINI_CAST_TTS_MODEL, adapters.env)?.modelId === GEMINI_CAST_TTS_MODEL;
  const openCode = async () => {
    const status = await adapters.openStatus();
    return status.modelReady && status.availableModels.includes(status.modelId) && /^[a-z0-9.-]{1,128}$/u.test(status.modelId) ? `opencode/${status.modelId}` : undefined;
  };
  return {
    async select(state: T, input: ModelJobInput): Promise<string | undefined> {
      if (!hasLockedZeroBudget(state.budgetGuard)) return undefined;
      if (input.command.mode === 'speech') return speech(state) ? GEMINI_CAST_TTS_MODEL : undefined;
      if (input.command.mode === 'image') return cloudImage(state) ? IMAGE : undefined;
      if (input.command.mode === 'vision') return cloudVision(state) ? VISION : undefined;
      if (input.command.mode === 'coding') return await openCode() ?? (cloudText(state, input) ? TEXT : undefined);
      return cloudText(state, input) ? TEXT : await openCode();
    },
    async invoke(state: T, input: ModelJobInput, modelId: string, ownerId: string, runId: string): Promise<StudioModelResult> {
      if (!hasLockedZeroBudget(state.budgetGuard)) throw new StudioModelDispatchBlocked('Kostensperre nicht aktiv.');
      const { command } = input;
      return runWithZeroPrincipal(ownerId, runId, async () => {
        if (command.mode === 'speech') {
          if (modelId !== GEMINI_CAST_TTS_MODEL || !adapters.geminiSpeech || !speech(state) || !isGeminiCastVoice(command.voice) || !isNarratorDirection(command.direction)) throw new StudioModelDispatchBlocked('Sprachmodell nicht freigegeben.');
          const audioDataUrl = await adapters.geminiSpeech(state, { text: command.prompt, voice: command.voice, style: NARRATOR_DIRECTIONS[command.direction].style });
          return { modelId: GEMINI_CAST_TTS_MODEL, audioDataUrl };
        }
        if (command.mode === 'image') {
          if (modelId !== IMAGE || !adapters.cloudImage || !cloudImage(state)) throw new StudioModelDispatchBlocked('Bildgenerierung nicht freigegeben.');
          const result = await adapters.cloudImage({ prompt: command.prompt, steps: 4 });
          if (result.modelId !== '@cf/black-forest-labs/flux-1-schnell') throw new Error('Modellkennung stimmt nicht überein.');
          return { modelId: IMAGE, imageDataUrl: result.imageDataUrl };
        }
        if (command.mode === 'vision') {
          if (modelId !== VISION || !input.imageDataUrl || !cloudVision(state)) throw new StudioModelDispatchBlocked('Bildmodell nicht freigegeben.');
          const result = await adapters.cloudVision({ imageDataUrl: input.imageDataUrl, question: command.prompt });
          if (result.modelId !== '@cf/moondream/moondream3.1-9B-A2B') throw new Error('Modellkennung stimmt nicht überein.');
          return { modelId: VISION, text: result.answer };
        }
        if (modelId === TEXT) {
          if (!cloudText(state, input)) throw new StudioModelDispatchBlocked('Textmodell nicht freigegeben.');
          const result = await adapters.cloudText({ systemPrompt: STUDIO_MODEL_SYSTEM_PROMPT, prompt: command.prompt, maxTokens: 1600, enableThinking: false });
          if (result.modelId !== '@cf/zai-org/glm-4.7-flash') throw new Error('Modellkennung stimmt nicht überein.');
          return { modelId: TEXT, text: result.text };
        }
        if (!/^opencode\/[a-z0-9.-]{1,128}$/u.test(modelId)) throw new StudioModelDispatchBlocked('Unbekannter Modellpfad.');
        const selected = modelId.slice('opencode/'.length);
        const status = await adapters.openStatus();
        if (!status.modelReady || !status.availableModels.includes(selected)) throw new StudioModelDispatchBlocked('Kostenfreies OpenCode-Modell nicht mehr verfügbar.');
        const result = await adapters.openText(`${STUDIO_MODEL_SYSTEM_PROMPT}\n\n${command.prompt}`, selected);
        if (result.modelId !== selected || result.costUsd !== 0) throw new Error('OpenCode-Modellnachweis ungültig.');
        return { modelId, text: result.text };
      });
    },
  };
}
