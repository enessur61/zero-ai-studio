import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawNarrativeAction, narrativePose } from '../lib/narrativeActionMotion.ts';

function draw(action: string, elapsed: number, mouth = 0) {
  const ellipses: Array<{ color: string; args: number[] }> = [];
  const circles: number[][] = [];
  const rects: number[][] = [];
  let depth = 0;
  const ctx = {
    globalAlpha: 0.4, fillStyle: '', save() { depth++; }, restore() { depth--; },
    createLinearGradient() { return { addColorStop() {} }; },
    fillRect(...args: number[]) { rects.push(args); }, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    arc(...args: number[]) { circles.push(args); },
    ellipse(...args: number[]) { ellipses.push({ color: this.fillStyle, args }); },
  } as unknown as CanvasRenderingContext2D;
  assert.equal(drawNarrativeAction(ctx, 540, 960, elapsed / 10, action, 10, 'elias', mouth, 'Dunkler Flur'), true);
  assert.equal(depth, 0); assert.equal(ctx.globalAlpha, 0.4);
  return { ellipses, circles, rects, eyes: ellipses.filter(e => e.color === '#dfd1c5'), pupils: ellipses.filter(e => e.color === '#292b34') };
}

test('actor has two distinct eyes and pupils, with a timed blink in phone and walking shots', () => {
  for (const action of ['Elias liest sein Handy', 'Elias geht durch den Flur', 'Elias erschrickt']) {
    const open = draw(action, 0.8);
    assert.equal(open.eyes.length, 2); assert.equal(open.pupils.length, 2);
    assert.ok(open.eyes[0].args[0] < open.eyes[1].args[0]);
    assert.equal(draw(action, 1.32).eyes.length, 0);
    assert.equal(draw(action, 1.6).eyes.length, 2);
  }
  assert.equal(narrativePose('phone', 0.132, 10).blink, true);
});
test('pupils look toward the raised phone rather than remain fixed', () => {
  const a = draw('Elias liest sein Handy', 0);
  const b = draw('Elias liest sein Handy', 2);
  for (let i = 0; i < 2; i++) {
    assert.ok(b.pupils[i].args[0] - b.eyes[i].args[0] > a.pupils[i].args[0] - a.eyes[i].args[0]);
  }
});
test('expression changes with shock and speech while both hands remain visible', () => {
  const calm = draw('Elias erschrickt', 0);
  const shocked = draw('Elias erschrickt', 0.3);
  assert.ok(shocked.eyes[0].args[3] > calm.eyes[0].args[3]);
  assert.equal(shocked.circles.length, 2);
  const closed = draw('Elias spricht', 0.6).ellipses.at(-1)!;
  const speaking = draw('Elias spricht', 0.6, 0.8).ellipses.at(-1)!;
  assert.ok(speaking.args[3] > closed.args[3] * 3);
});
test('right hand still follows door handle after adding the left hand', () => {
  for (const elapsed of [1.2, 3, 9.5]) {
    const { circles, rects } = draw('Elias öffnet die Tür', elapsed);
    const [x, y, w, h] = rects[3];
    assert.ok(Math.abs(circles[0][0] - (x + w / 2)) < 1e-8);
    assert.ok(Math.abs(circles[0][1] - (y + h / 2)) < 1e-8);
  }
});
