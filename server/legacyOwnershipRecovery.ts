import { getZeroPrincipal } from './projectIdentity.ts';

export type LegacyOwnershipRecord = { id: string; ownerId?: string };
/** Evidence must originate from a separately verified, trusted historical snapshot,
 * never from current editable project links or request bodies. Pure preview only. */
export function planLegacyOwnershipRecovery(
  records: readonly LegacyOwnershipRecord[],
  verifiedHistoricalRecords: readonly LegacyOwnershipRecord[],
): { id: string; ownerId: string }[] {
  const result: { id: string; ownerId: string }[] = [];
  for (const record of records) {
    if (!record.id || Object.prototype.hasOwnProperty.call(record, 'ownerId')) continue;
    if (records.filter(item => item.id === record.id).length !== 1) continue;
    const matches = verifiedHistoricalRecords.filter(item => item.id === record.id);
    if (matches.length !== 1) continue;
    const ownerId = matches[0].ownerId;
    const principal = getZeroPrincipal({ zeroProjectPrincipal: { id: ownerId, role: ownerId === 'admin:primary' ? 'admin' : 'user' } });
    if (principal) result.push({ id: record.id, ownerId: principal.id });
  }
  return result;
}
