import type { BudgetGuardState, ModelDefinition } from '../../types/zero.ts';

/** Common routing evidence, not provider authorization. Server reservation,
 * allowlists and adapter-specific gates remain mandatory at execution. */
export function hasZeroCostModelEvidence(model: ModelDefinition): boolean {
  return model.enabled === true && model.requiresPaidKey === false &&
    model.requiresExternalGpu === false && model.costEur === 0 &&
    model.freeTierType !== 'GESPERRT (KOSTENPFLICHTIG)' &&
    model.freeTierType !== 'DERZEIT NICHT VERFÜGBAR' &&
    model.freeTierType !== 'HARDWARE / SERVER ERFORDERLICH';
}
export function hasVerifiedCloudAdapter(model: ModelDefinition): boolean {
  return hasZeroCostModelEvidence(model) && model.executionMode === 'FREE CLOUD' &&
    model.hasRealAdapter === true && model.testPassed === true &&
    model.status === 'FUNKTIONIERT';
}
export function hasLocalRuntimeEvidence(model: ModelDefinition, availableIds: readonly string[]): boolean {
  return hasZeroCostModelEvidence(model) && model.executionMode === 'LOCAL ON-DEVICE' &&
    model.status !== 'GESPERRT' && model.status !== 'NICHT KOMPATIBEL' &&
    availableIds.includes(model.id);
}
/** Only the current confirmed UTC window is evidence of remaining quota. */
export function hasCurrentFreeQuota(budget: BudgetGuardState, modelId: string, today: string): boolean {
  const quota = budget.freeQuotaUsage?.[modelId];
  if (!quota || typeof quota.lastResetDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(quota.lastResetDate)) return false;
  const reset = new Date(quota.lastResetDate + 'T00:00:00.000Z');
  if (!Number.isFinite(reset.getTime()) || reset.toISOString().slice(0, 10) !== quota.lastResetDate || quota.lastResetDate !== today) return false;
  return quota.exhausted === false && Number.isSafeInteger(quota.requestsToday) && quota.requestsToday >= 0 &&
    Number.isSafeInteger(quota.dailySoftLimit) && quota.dailySoftLimit > 0 && quota.requestsToday < quota.dailySoftLimit;
}
