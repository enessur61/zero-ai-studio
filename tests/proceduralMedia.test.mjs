import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileVisualEffects, drawVisualEffects, jointOrLegacy, usesJointRig } from '../lib/proceduralMedia.mjs';
import { drawNarrativeAction } from '../lib/narrativeActionMotion.ts';

function canvas() {
  const ops = [], stack = [];
  return { ops, stack, globalAlpha: 0.4, globalCompositeOperation: 'multiply',
    save() { stack.push([this.globalAlpha, this.globalCompositeOperation]); },
    restore() { [this.globalAlpha, this.globalCompositeOperation] = stack.pop(); },
    fillRect(...a) { ops.push(['rect', ...a]); }, strokeRect(...a) { ops.push(['strokeRect', ...a]); },
    beginPath() {}, closePath() {}, moveTo(...a) { ops.push(['move', ...a]); },
    lineTo(...a) { ops.push(['line', ...a]); }, stroke() {}, fill() {},
    arc(...a) { ops.push(['arc', ...a]); }, ellipse(...a) { ops.push(['ellipse', ...a]); },
    createLinearGradient() { return { addColorStop() {} }; },
  };
}
test('scene cues are bounded, explicit, conflict-safe and deterministic', () => {
  assert.equal(compileVisualEffects('Kein Bildeffekt: Regen.', 1), undefined);
  assert.equal(compileVisualEffects('Bildeffekt: Regen. Bildeffekt: Schnee.', 1), undefined);
  assert.equal(compileVisualEffects('Bildeffekt: Regen. Bildeffekt: Schnee. Farblook: warm.', 1).particles.length, 0);
  assert.equal(usesJointRig('Elias geht. Figurenbewegung: Gelenke.'), true);
  assert.equal(usesJointRig('Keine Figurenbewegung: Gelenke.'), false);
  assert.deepEqual(compileVisualEffects('Bildeffekt: Regen.', 2), compileVisualEffects('Bildeffekt: Regen.', 2));
  assert.notDeepEqual(compileVisualEffects('Bildeffekt: Regen.', 2), compileVisualEffects('Bildeffekt: Regen.', 3));
});
test('four actual effects move reproducibly and restore canvas state', () => {
  for (const cue of ['Regen', 'Schnee', 'Funken', 'Staub']) {
    const plan = compileVisualEffects('Bildeffekt: ' + cue + '. Farblook: kühl.', 0);
    const a = canvas(), b = canvas(), repeat = canvas();
    drawVisualEffects(a, 360, 640, .2, 10, plan);
    drawVisualEffects(b, 360, 640, .8, 10, plan);
    drawVisualEffects(repeat, 360, 640, .2, 10, plan);
    assert.notDeepEqual(a.ops, b.ops); assert.deepEqual(a.ops, repeat.ops);
    assert.equal(a.globalAlpha, .4); assert.equal(a.globalCompositeOperation, 'multiply');
    assert.equal(a.stack.length, 0); assert.ok(a.ops.flat().filter(x => typeof x === 'number').every(Number.isFinite));
  }
});
test('two-bone solver retains lengths and preserves unreachable legacy endpoints', () => {
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  for (const length of [.1, 1, 100]) for (let i=1;i<200;i++) {
    const a=[3,5], b=[3+length*i/100,5], j=jointOrLegacy(a,b,[3,6],length,length);
    assert.ok(Math.abs(distance(a,j)-length)<1e-8 && Math.abs(distance(j,b)-length)<1e-8);
  }
  assert.deepEqual(jointOrLegacy([0,0],[4,0],[1,1],1,1),[1,1]);
});
test('real actor drawing uses joints while keeping authored hand contact', () => {
  for (const action of ['Elias geht durch den Flur','Elias liest sein Handy','Elias öffnet die Tür']) {
    for (const p of [.05,.4,.9]) {
      const a=canvas(), b=canvas();
      assert.equal(drawNarrativeAction(a,360,640,p,action,10),true);
      assert.equal(drawNarrativeAction(b,360,640,p,action+'. Figurenbewegung: Gelenke.',10),true);
      assert.notDeepEqual(a.ops,b.ops);
      assert.equal(b.stack.length,0); assert.equal(b.globalAlpha,.4);
      if (action.includes('Tür')) assert.deepEqual(a.ops.find(x=>x[0]==='arc'),b.ops.find(x=>x[0]==='arc'));
    }
  }
});
