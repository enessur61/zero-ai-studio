import { isGeminiFreeUsePermitted } from './modelActivationPolicy.ts';
import { isCloudflareWorkersAiAllowed } from './cloudflareBudgetGate.ts';

type Env = Record<string, string | undefined>;

/** Configuration preflight only. The existing model, quota and operation gates still apply. */
export function filmProviderReadiness(env: Env = process.env) {
  return {
    gemini: isGeminiFreeUsePermitted(env) && Boolean(env.GEMINI_API_KEY?.trim()),
    cloudflare: isCloudflareWorkersAiAllowed(env) && Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CLOUDFLARE_API_TOKEN?.trim()),
  };
}

export function filterFilmTextModels<T extends { id: string }>(models: readonly T[], env: Env = process.env): T[] {
  const ready = filmProviderReadiness(env);
  return models.filter(model => model.id === 'cloudflare-glm-4.7-flash'
    ? ready.cloudflare
    : model.id.startsWith('gemini-') && ready.gemini);
}

/** Server-only configuration preflight for the existing cloud media routes.
 * The router's task allowlists and actual provider guards still apply. */
export function filterConfiguredMediaModels<T extends { id: string }>(models: readonly T[], env: Env = process.env): T[] {
  const ready = filmProviderReadiness(env);
  return models.filter(model => {
    switch (model.id) {
      case 'flux-1-schnell-free':
      case 'cloudflare-whisper-large-v3-turbo':
        return ready.cloudflare;
      case 'gemini-3.8-flash-lite-tts':
      case 'gemini-3.8-flash-tts':
      case 'gemini-3.5-transcribe':
        return ready.gemini;
      default:
        return false;
    }
  });
}
