import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLegacyOwnershipRecovery as plan } from '../server/legacyOwnershipRecovery.ts';
const ownerId = 'admin:primary';
test('unique trusted historical owner produces nonmutating preview', () => {
  const records = [{ id: 'a' }];
  assert.deepEqual(plan(records, [{ id: 'a', ownerId }]), [{ id: 'a', ownerId }]);
  assert.deepEqual(records, [{ id: 'a' }]);
});
test('missing, malformed, duplicate evidence or duplicate target fails closed', () => {
  assert.deepEqual(plan([{ id: 'a' }], []), []);
  assert.deepEqual(plan([{ id: 'a' }], [{ id: 'a', ownerId: 'invalid' }]), []);
  assert.deepEqual(plan([{ id: 'a' }], [{ id: 'a', ownerId }, { id: 'a', ownerId }]), []);
  assert.deepEqual(plan([{ id: 'a' }, { id: 'a' }], [{ id: 'a', ownerId }]), []);
});
test('explicit ownership including malformed values is never overwritten', () => {
  assert.deepEqual(plan([{ id: 'a', ownerId: 'foreign' }, { id: 'b', ownerId: undefined }], [{ id: 'a', ownerId }, { id: 'b', ownerId }]), []);
});
