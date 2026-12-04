import { describe, it, expect } from 'vitest';
import { canonicalProductionInput, productionSignature } from '../lib/productionSignature';

describe('production signatures', () => {
  it('canonicalizes nested object keys', async () => {
    expect(await productionSignature({b: 2, a: {y: 1, x: 0}})).toBe(await productionSignature({a: {x: 0, y: 1}, b: 2}));
  });
  it('preserves dialogue order and detects changed references', async () => {
    const original = await productionSignature({dialogue: ['A', 'B'], reference: 'one'});
    expect(original).toMatch(/^[a-f0-9]{64}$/);
    expect(await productionSignature({dialogue: ['B', 'A'], reference: 'one'})).not.toBe(original);
    expect(await productionSignature({dialogue: ['A', 'B'], reference: 'two'})).not.toBe(original);
  });
  it('rejects non-finite timing', () => {
    expect(() => canonicalProductionInput({duration: Infinity})).toThrow();
  });
});
