import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawNarrativeAction, narrativePose, resolveNarrativeAction, narrativeCostumeAccent, narrativeDoorStage, narrativeDoorOpening, narrativeReaction } from '../lib/narrativeActionMotion.ts';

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

test('action verbs beat room and prop keywords', () => {
  assert.equal(resolveNarrativeAction('Elias geht durch den Flur mit seinem Handy'), 'walk');
  assert.equal(resolveNarrativeAction('Elias öffnet die Tür, das Handy leuchtet'), 'door');
  assert.equal(resolveNarrativeAction('Elias erschrickt im Flur'), 'reaction');
});
test('movement phase follows elapsed seconds, not the percentage of a long scene', () => {
  const a = narrativePose('walk', 0.125, 2);
  const b = narrativePose('walk', 0.0125, 20);
  assert.ok(Math.abs(a.stride - b.stride) < 1e-12);
  assert.equal(narrativePose('phone', 0.08, 20).reach, 1);
  assert.equal(narrativePose('reaction', 1.32 / 20, 20).blink, true);
  assert.equal(narrativePose('walk', 0.4, NaN).stride, narrativePose('walk', 0.4).stride);
});
test('costume accent follows stable character identity across scenes', () => {
  assert.equal(narrativeCostumeAccent('elias'), narrativeCostumeAccent('elias'));
  assert.match(narrativeCostumeAccent('elias'), /^#[0-9a-f]{6}$/);
  assert.equal(narrativeCostumeAccent(), '#26354a');
  assert.ok(new Set(['elias', 'anna', 'mira', 'noah'].map(narrativeCostumeAccent)).size > 1);
});

test('mouth geometry changes with actual speech cue, with closed default', () => {
  const ellipses: number[][] = [];
  const ctx = { save() {}, restore() {}, createLinearGradient() { return { addColorStop() {} }; },
    fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, arc() {},
    ellipse(...args: number[]) { ellipses.push(args); },
  } as unknown as CanvasRenderingContext2D;
  assert.equal(resolveNarrativeAction('Elias spricht'), 'speak');
  assert.equal(drawNarrativeAction(ctx, 720, 1280, .3, 'Elias spricht'), true);
  const closed = ellipses.at(-1)![3];
  drawNarrativeAction(ctx, 720, 1280, .3, 'Elias spricht', 4, 'elias', .8);
  assert.ok(ellipses.at(-1)![3] > closed * 3);
  drawNarrativeAction(ctx, 720, 1280, .3, 'Elias spricht', 4, 'elias', NaN);
  assert.equal(ellipses.at(-1)![3], closed);
});

test('door does not open before handle contact, then follows the same handle', () => {
  assert.deepEqual(narrativeDoorStage(0, 10), { contact: 0, opening: 0 });
  assert.ok(narrativeDoorStage(0.04, 10).contact > 0);
  assert.equal(narrativeDoorStage(0.04, 10).opening, 0);
  assert.equal(narrativeDoorStage(0.12, 10).contact, 1);
  assert.ok(narrativeDoorStage(0.12, 10).opening > 0);
  assert.deepEqual(narrativeDoorStage(1, 0.3), { contact: 1, opening: 1 });
  const rectangles: number[][] = [], circles: number[][] = [];
  const ctx = { save() {}, restore() {}, createLinearGradient() { return { addColorStop() {} }; },
    fillRect(...args: number[]) { rectangles.push(args); }, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    arc(...args: number[]) { circles.push(args); }, ellipse() {},
  } as unknown as CanvasRenderingContext2D;
  for (const progress of [0.12, 0.3, 0.95]) {
    rectangles.length = 0; circles.length = 0;
    drawNarrativeAction(ctx, 360, 640, progress, 'Elias öffnet die Tür', 10);
    const [hx, hy, hw, hh] = rectangles[3];
    assert.ok(Math.abs(circles[0][0] - (hx + hw / 2)) < 1e-8);
    assert.ok(Math.abs(circles[0][1] - (hy + hh / 2)) < 1e-8);
  }
});
test('phone insert shows only the authored first message, not unrelated prompt text', () => {
  const text: string[] = [];
  const ctx = { save() {}, restore() {}, createLinearGradient() { return { addColorStop() {} }; },
    fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, arc() {}, ellipse() {},
    measureText(value: string) { return {width: value.length * 9}; }, fillText(value: string) { text.push(value); },
  } as unknown as CanvasRenderingContext2D;
  drawNarrativeAction(ctx, 360, 640, 0.01, 'Elias liest sein Handy', 10, 'elias', 0, 'Dunkle Wohnung', 'Nachricht: Du hast mich gestern getötet. Cinematic storyboard frame');
  assert.deepEqual(text, []);
  drawNarrativeAction(ctx, 360, 640, 0.5, 'Elias liest sein Handy', 10, 'elias', 0, 'Dunkle Wohnung', 'Nachricht: Du hast mich gestern getötet. Cinematic storyboard frame');
  assert.equal(text[0], 'NEUE NACHRICHT');
  assert.equal(text.slice(1).join(' '), 'Du hast mich gestern getötet.');
});


test('explicit open-door continuity does not replay the opening animation', () => {
  assert.equal(narrativeDoorOpening('door', 0.4, 'Elias öffnet die Tür'), 0.4);
  for (const action of ['reaction', 'phone'] as const) {
    assert.equal(narrativeDoorOpening(action, 0, 'Elias starrt. Tür bleibt offen.'), 1);
    assert.equal(narrativeDoorOpening(action, 0, 'Elias starrt. Tür bleibt offen. spricht'), 1);
    assert.equal(narrativeDoorOpening(action, 1, 'Elias starrt. Tür bleibt nicht offen.'), 0);
    assert.equal(narrativeDoorOpening(action, 1, 'Elias starrt.'), 0);
  }
});
test('recoil and scanning have distinct time-based poses and recover after the shock', () => {
  const shock = narrativeReaction('Elias erschrickt', 0.03, 10);
  assert.ok(shock.lift > 0.15 && shock.lean < -0.05);
  assert.ok(narrativeReaction('Elias erschrickt', 0.5, 10).lift < shock.lift / 4);
  const search = narrativeReaction('Elias schaut angespannt', 0.03, 10);
  assert.equal(search.lift, 0);
  const stare = narrativeReaction('Elias starrt erschrocken', 0.03, 10);
  assert.ok(stare.lift > 0 && stare.lift < shock.lift / 2);
  assert.notEqual(search.gaze, narrativeReaction('Elias schaut angespannt', 0.12, 10).gaze);
  assert.deepEqual(shock, narrativeReaction('Elias erschrickt', 0.015, 20));
});
