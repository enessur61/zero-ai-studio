import type { BudgetGuardState, ModelDefinition } from '../src/types/zero.ts';
import { INITIAL_MODEL_CATALOG } from '../server/modelCatalog.ts';
import { chooseZeroChatModel, chooseZeroMediaModel } from '../server/zeroRouter.ts';

// Passed only to pure policy functions. Does not configure a client or process.
export const routingEnvironment = {
  DATABASE_URL: 'fixture',
  ZERO_COST_GUARD_ENABLED: 'true', ZERO_COST_GUARD_FREE_ONLY_CONFIRMED: 'true',
  ZERO_COST_GUARD_DAILY_REQUEST_LIMIT: '5',
  ZERO_COST_RESOURCE_GUARD_ENABLED: 'true', ZERO_COST_RESOURCE_GUARD_FREE_ONLY_CONFIRMED: 'true',
  ZERO_CLOUDFLARE_AI_ENABLED: 'true', ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED: 'true',
  CLOUDFLARE_ACCOUNT_ID: 'fixture', CLOUDFLARE_API_TOKEN: 'fixture',
  ZERO_GEMINI_FREE_TIER_ONLY: 'true', ZERO_GEMINI_FREE_USE_PERMITTED: 'true', GEMINI_API_KEY: 'fixture',
};
export const routingBudget: BudgetGuardState = {
  budgetLimitEur: 0, totalSpentEur: 0, paidProvidersDisabled: true, autoFallbackDisabled: true,
  autoUpgradeDisabled: true, freeQuotaUsage: {}, auditLog: [],
};

export function testedModel(id: string, now = new Date()): ModelDefinition {
  const definition = INITIAL_MODEL_CATALOG.find(model => model.id === id);
  if (!definition) throw new Error('Model fixture missing ' + id);
  return { ...definition, enabled: true, hasRealAdapter: true, status: 'FUNKTIONIERT',
    testPassed: true, lastTestedAt: now.toISOString() };
}

export const routeChat: typeof chooseZeroChatModel = (models, budget, id, now, task, env = routingEnvironment) =>
  chooseZeroChatModel(models, budget, id, now, task, env);
export const routeMedia: typeof chooseZeroMediaModel = (models, budget, task, devices, now, id, env = routingEnvironment) =>
  chooseZeroMediaModel(models, budget, task, devices, now, id, env);
