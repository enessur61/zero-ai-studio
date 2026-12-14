import { canDispatchCloudModel, type ActivationEnvironment } from './modelActivationPolicy.ts';
import { hasLocalRuntimeEvidence, uniqueModelDefinitions } from '../src/zero/core/modelEligibility.ts';
import { rankZeroTextCandidates, type ZeroTextTask } from '../lib/intelligentModelRouter.ts';
import type { BudgetGuardState, ModelCategory, ModelDefinition } from '../src/types/zero.ts';

const ROUTABLE_GEMINI_TEXT_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

const ROUTABLE_MODEL_SET = new Set<string>([...ROUTABLE_GEMINI_TEXT_MODELS, 'cloudflare-glm-4.7-flash']);

export interface ZeroRouteDecision {
  modelId: string;
  reason: string;
  consideredModelIds: string[];
}

/**
 * Select only a verified free-cloud text model. Gemini uses ZERO's local quota
 * guard; Cloudflare uses its own provider-side daily Neuron limit.
 * Local models are deliberately excluded: this server route cannot execute
 * browser/iOS-local inference.
 */
export function chooseZeroChatModel(
  models: ModelDefinition[],
  budget: BudgetGuardState,
  requestedModelId?: string,
  now = new Date(),
  task?: ZeroTextTask,
  env: ActivationEnvironment = process.env,
): ZeroRouteDecision | null {
  const eligible = uniqueModelDefinitions(models).filter((model) => {
    if (!ROUTABLE_MODEL_SET.has(model.id)) return false;
    if (model.category !== 'Text & Reasoning') return false;
    return canDispatchCloudModel(model, budget, now, env);
  });

  const eligibleIds = eligible.map(model => model.id);
  let consideredModelIds = task ? rankZeroTextCandidates(eligibleIds, task) : eligibleIds;
  const codingIds = new Set(eligible.filter(model => task === 'coding' && model.capabilities.includes('Code')).map(model => model.id));
  if (codingIds.size) {
    consideredModelIds = [
      ...consideredModelIds.filter(id => codingIds.has(id)),
      ...consideredModelIds.filter(id => !codingIds.has(id)),
    ];
  }
  if (consideredModelIds.length === 0) return null;

  const preferred = requestedModelId && consideredModelIds.includes(requestedModelId) ? requestedModelId : undefined;
  const selected = preferred ?? consideredModelIds[0];
  return {
    modelId: selected,
    reason: preferred
      ? 'Angefordertes Modell ist aktiviert, real getestet und innerhalb des Free-Tier-Kontingents.'
      : requestedModelId
        ? 'Angefordertes Modell ist nicht sicher verfügbar; geprüftes kostenloses Ersatzmodell gewählt.'
        : codingIds.has(selected) ? 'Geprüftes kostenloses Textmodell mit Code-Fähigkeit gewählt.'
          : task ? 'Geprüftes kostenloses Textmodell nach Aufgabenklasse ' + task + ' gewählt.' : 'Bestes verfügbares, real getestetes kostenloses Textmodell nach ZERO CORE Priorität gewählt.',
    consideredModelIds,
  };
}

export type ZeroMediaTask = 'image' | 'video' | 'text-to-speech' | 'transcription';

const MEDIA_TASKS: Record<ZeroMediaTask, {
  category: ModelCategory;
  cloudModelIds: readonly string[];
  localModelIds: readonly string[];
}> = {
  image: {
    category: 'Bildgenerierung',
    cloudModelIds: ['flux-1-schnell-free'],
    localModelIds: ['zero-canvas-img2img'],
  },
  video: {
    category: 'Videogenerierung',
    cloudModelIds: [],
    localModelIds: ['zero-timeline-video-60s'],
  },
  'text-to-speech': {
    category: 'Sprache & Audio',
    cloudModelIds: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
    localModelIds: ['apple-avspeech-webspeech', 'piper-tts-de', 'kokoro-82m'],
  },
  transcription: {
    category: 'Sprache & Audio',
    cloudModelIds: ['cloudflare-whisper-large-v3-turbo', 'gemini-3.5-transcribe'],
    localModelIds: ['whisper-cpp-small'],
  },
};

/**
 * Select a media model only after a real model test. Local models additionally
 * require an explicit device-side runtime probe supplied by the client.
 * Cloud models also require a current permitted deployment and locked budget.
 */
export function chooseZeroMediaModel(
  models: ModelDefinition[],
  budget: BudgetGuardState,
  task: ZeroMediaTask,
  availableLocalRuntimeModelIds: string[] = [],
  now = new Date(),
  requestedModelId?: string,
  env: ActivationEnvironment = process.env,
): ZeroRouteDecision | null {
  const spec = MEDIA_TASKS[task];
  const eligible = uniqueModelDefinitions(models).filter((model) => {
    if (model.category !== spec.category) return false;
    if (spec.localModelIds.includes(model.id)) {
      // Client runtime evidence is not a server adapter test or cloud authorization.
      return hasLocalRuntimeEvidence(model, availableLocalRuntimeModelIds);
    }
    return spec.cloudModelIds.includes(model.id) && canDispatchCloudModel(model, budget, now, env);
  });

  if (eligible.length === 0) return null;
  const selected = (requestedModelId ? eligible.find((model) => model.id === requestedModelId) : undefined) ?? eligible[0];
  return {
    modelId: selected.id,
    consideredModelIds: eligible.map((model) => model.id),
    reason: selected.executionMode === 'LOCAL ON-DEVICE'
      ? 'Lokale Ausführung wird an einen vom Client gemeldeten Geräte-Runtime weitergereicht; der Server zertifiziert weder Adapter noch Inferenztest.'
      : 'Cloud-Modell hat einen echten Adaptertest bestanden und verfügt über ein verfügbares Free-Tier-Kontingent.',
  };
}
