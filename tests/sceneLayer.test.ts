import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSceneLayerRenderer } from '../lib/sceneLayer.ts';

function fakeContext() {
  const stack: number[] = [];
  const calls: string[] = [];
  const ctx = { globalAlpha: 0.8, save() { stack.push(this.globalAlpha); }, restore() { this.globalAlpha = stack.pop()!; },
    clearRect() { calls.push('clear'); }, drawImage() { calls.push(`composite:${this.globalAlpha}`); } };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}
test('partial procedural shots paint at full opacity, then composite once and reuse the layer', () => {
  const target = fakeContext(), scratch = fakeContext();
  const canvas = { width: 0, height: 0, getContext: () => scratch.ctx };
  let allocations = 0;
  const renderer = createSceneLayerRenderer(1080, 1920, () => { allocations++; return canvas as unknown as HTMLCanvasElement; });
  renderer.draw(target.ctx, 0, () => assert.fail('transparent shot painted'));
  renderer.draw(target.ctx, 1, ctx => { assert.equal(ctx, target.ctx); assert.equal(ctx.globalAlpha, 1); });
  assert.equal(allocations, 0);
  for (const alpha of [0.25, 0.5, 0.75]) renderer.draw(target.ctx, alpha, ctx => { assert.equal(ctx, scratch.ctx); assert.equal(ctx.globalAlpha, 1); });
  assert.equal(allocations, 1);
  assert.deepEqual(scratch.calls, ['clear','clear','clear']);
  assert.deepEqual(target.calls, ['composite:0.25','composite:0.5','composite:0.75']);
  assert.equal(target.ctx.globalAlpha, 0.8);
  assert.equal(scratch.ctx.globalAlpha, 0.8);
  renderer.release(); renderer.release();
  assert.equal(canvas.width, 0); assert.equal(canvas.height, 0);
});
test('paint failure restores drawing state and never composites incomplete layer', () => {
  const target = fakeContext(), scratch = fakeContext();
  const canvas = { width: 0, height: 0, getContext: () => scratch.ctx };
  const renderer = createSceneLayerRenderer(360, 640, () => canvas as unknown as HTMLCanvasElement);
  assert.throws(() => renderer.draw(target.ctx, 0.5, () => { throw Error('paint failed'); }), /paint failed/);
  assert.equal(scratch.ctx.globalAlpha, 0.8); assert.deepEqual(target.calls, []);
  renderer.release(); assert.equal(canvas.width, 0);
});
test('unavailable scratch context releases its backing allocation', () => {
  const target = fakeContext();
  const canvas = { width: 0, height: 0, getContext: () => null };
  const renderer = createSceneLayerRenderer(360, 640, () => canvas as unknown as HTMLCanvasElement);
  assert.throws(() => renderer.draw(target.ctx, 0.5, () => {}), /Szenenüberblendung/);
  assert.equal(canvas.width, 0); assert.equal(canvas.height, 0);
});
