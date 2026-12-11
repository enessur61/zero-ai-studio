import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalProductionInput, productionSignature } from '../lib/productionSignature.ts';

test('canonical signatures preserve ordered dialogue and distinguish reference changes', async () => {
  const first = await productionSignature({b: 2, a: ['A', 'B'], reference: 'one'});
  assert.equal(first, await productionSignature({reference: 'one', a: ['A', 'B'], b: 2}));
  assert.notEqual(first, await productionSignature({b: 2, a: ['B', 'A'], reference: 'one'}));
  assert.notEqual(first, await productionSignature({b: 2, a: ['A', 'B'], reference: 'two'}));
  assert.throws(() => canonicalProductionInput({duration: Infinity}));
});

test('signed archive identity changes with inputs and is scoped to project and shot', async () => {
  const { productionArchiveId } = await import('../lib/productionSignature.ts');
  const first = await productionSignature({ prompt: 'Regen', audio: 'take-1' });
  const next = await productionSignature({ prompt: 'Regen', audio: 'take-2' });
  const id = await productionArchiveId('project-a', 'shot-a', first);
  assert.match(id, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(await productionArchiveId('project-a', 'shot-a', first), id);
  assert.notEqual(await productionArchiveId('project-a', 'shot-a', next), id);
  assert.notEqual(await productionArchiveId('project-b', 'shot-a', first), id);
  assert.notEqual(await productionArchiveId('project-a', 'shot-b', first), id);
});

test('sparse production arrays cannot alias an empty or differently arranged input', async () => {
  await assert.rejects(productionSignature({ characterIds: Array<string>(1) }), /Sparse production input/);
  const sparse = ['first', 'second', 'third'];
  Reflect.deleteProperty(sparse, 1);
  assert.throws(() => canonicalProductionInput(sparse), /Sparse production input/);
  assert.equal(canonicalProductionInput(['first', null, 'third']), '["first",null,"third"]');
});
