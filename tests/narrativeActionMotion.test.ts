import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawNarrativeAction, narrativePose, resolveNarrativeAction } from '../lib/narrativeActionMotion.ts';

test('story context selects distinct action shots instead of arbitrary motifs', () => {
  assert.equal(resolveNarrativeAction('Elias liest die Nachricht auf seinem Handy'), 'phone');
  assert.equal(resolveNarrativeAction('Er öffnet die Tür'), 'door');
  assert.equal(resolveNarrativeAction('Er schleicht durch den Flur'), 'walk');
  assert.equal(resolveNarrativeAction('Elias erschrickt'), 'reaction');
  assert.equal(resolveNarrativeAction('Eine fremde Reise'), null);
});
test('actor moves, raises the prop and blinks deterministically', () => {
  assert.ok(narrativePose('walk', 1).x > narrativePose('walk', 0).x);
  assert.notEqual(narrativePose('walk', 0.0625).stride, narrativePose('walk', 0.1875).stride);
  assert.ok(narrativePose('phone', 0.8).reach > narrativePose('phone', 0.2).reach);
  assert.equal(narrativePose('reaction', 0.33).blink, true);
  assert.deepEqual(narrativePose('door', NaN), narrativePose('door', 0));
  assert.deepEqual(narrativePose('walk', 2), narrativePose('walk', 1));
});
test('real drawing function changes geometry and preserves incoming alpha and canvas state', () => {
  const operations: unknown[][] = []; let depth = 0;
  const ctx = { globalAlpha: 0.4, save() { depth++; }, restore() { depth--; },
    createLinearGradient() { return { addColorStop() {} }; },
    fillRect(...args: unknown[]) { operations.push(args); }, strokeRect(...args: unknown[]) { operations.push(args); },
    beginPath() {}, moveTo(...args: unknown[]) { operations.push(args); }, lineTo(...args: unknown[]) { operations.push(args); },
    closePath() {}, fill() {}, stroke() {}, arc(...args: unknown[]) { operations.push(args); }, ellipse(...args: unknown[]) { operations.push(args); },
  } as unknown as CanvasRenderingContext2D;
  for (const text of ['Nachricht', 'Tür', 'Flur', 'erschrickt']) {
    operations.length = 0;
    assert.equal(drawNarrativeAction(ctx, 720, 1280, 0.1, text), true);
    const first = JSON.stringify(operations); operations.length = 0;
    assert.equal(drawNarrativeAction(ctx, 720, 1280, 0.6, text), true);
    assert.notEqual(JSON.stringify(operations), first);
    assert.equal(ctx.globalAlpha, 0.4); assert.equal(depth, 0);
  }
  operations.length = 0;
  assert.equal(drawNarrativeAction(ctx, 720, 1280, 0.1, 'Wolken'), false);
  assert.equal(operations.length, 0);
});
