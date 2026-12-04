import { isCloudflareWorkersAiAllowed } from './cloudflareBudgetGate.ts';

type Env = Record<string, string | undefined>;

/** Configuration preflight only. The existing model, quota and operation gates still apply. */
export function filmProviderReadiness(env: Env = process.env) {
  return {
    gemini: env.ZERO_GEMINI_FREE_TIER_ONLY === 'true' && Boolean(env.GEMINI_API_KEY?.trim()),
    cloudflare: isCloudflareWorkersAiAllowed(env) && Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CLOUDFLARE_API_TOKEN?.trim()),
  };
}

export function filterFilmTextModels<T extends { id: string }>(models: readonly T[], env: Env = process.env): T[] {
  const ready = filmProviderReadiness(env);
  return models.filter(model => model.id === 'cloudflare-glm-4.7-flash'
    ? ready.cloudflare
    : model.id.startsWith('gemini-') && ready.gemini);
}
