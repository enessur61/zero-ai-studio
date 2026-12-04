import assert from 'node:assert/strict';
import { drawProceduralScene, getProceduralPalette, getProceduralParticle, resolveProceduralTheme } from '../lib/proceduralMotion.ts';

assert.equal(resolveProceduralTheme('Planet über dem Mars') , 'space');
assert.equal(resolveProceduralTheme('Wald am Meer bei Sonnenuntergang'), 'nature');
assert.equal(resolveProceduralTheme('Neon Skyline in der Stadt'), 'city');
assert.equal(resolveProceduralTheme('KI Computer Chip und Netzwerk'), 'technology');
assert.equal(resolveProceduralTheme('Physik Labor Atom und Molekül'), 'science');
assert.equal(resolveProceduralTheme('Finanzmarkt Aktien und Börse'), 'finance');
assert.equal(resolveProceduralTheme('Dunkler Thriller und Geheimnis'), 'mystery');
assert.equal(resolveProceduralTheme('Eine fremde Reise'), 'cinematic');

assert.equal(getProceduralPalette(0).a, '#07111F');
assert.equal(getProceduralPalette(4).a, getProceduralPalette(0).a);
assert.equal(getProceduralPalette(-3).accent, '#F2A7C6');
assert.equal(resolveProceduralTheme('Raumschiff im Weltraum'), 'space');
assert.equal(resolveProceduralTheme('Wald am Meer'), 'nature');
assert.equal(resolveProceduralTheme('Finanz und Aktien'), 'finance');
assert.equal(resolveProceduralTheme('Künstliche Intelligenz und Roboter'), 'technology');
const firstParticle = getProceduralParticle(0, 0, 1080, 1920);
const repeatedParticle = getProceduralParticle(0, 0, 1080, 1920);
assert.deepEqual(repeatedParticle, firstParticle);
const particle = getProceduralParticle(7, 0.5, 720, 1280);
assert.ok(particle.x >= 0 && particle.x <= 720);
assert.ok(particle.y >= 0 && particle.y <= 1280);
assert.ok(particle.radius > 0);
assert.ok(particle.alpha > 0 && particle.alpha < 1);
assert.ok(Number.isFinite(getProceduralParticle(1, Number.NaN, 720, 1280).x));

const alphaStack: number[] = [];
const observedAlphas: number[] = [];
const fillColors: unknown[] = [];
const gradient = { addColorStop() {} };
const mockContext = {
  globalAlpha: 0.5,
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
  textAlign: 'left',
  font: '',
  save() { alphaStack.push(this.globalAlpha); },
  restore() { this.globalAlpha = alphaStack.pop() ?? 1; },
  createLinearGradient() { return gradient; },
  createRadialGradient() { return gradient; },
  fillRect() { observedAlphas.push(this.globalAlpha); },
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  quadraticCurveTo() {},
  strokeRect() {},
  stroke() { observedAlphas.push(this.globalAlpha); },
  ellipse() {},
  arc() {},
  fill() { fillColors.push(this.fillStyle); },
  translate() {},
  rotate() {},
  measureText(text: string) { return { width: text.length * 10 }; },
  fillText() {},
} as unknown as CanvasRenderingContext2D;
const renderContexts = [
  'Planet im Weltraum',
  'Wald am Meer',
  'Neon Skyline in der Stadt',
  'KI Computer Chip und Netzwerk',
  'Physik Labor Atom und Molekül',
  'Finanzmarkt Aktien und Börse',
  'Dunkler Thriller und Geheimnis',
  'Eine fremde Reise',
];
for (const sceneContext of renderContexts) {
  drawProceduralScene({
    ctx: mockContext,
    width: 720,
    height: 1280,
    progress: 0.4,
    title: 'Eine sichere Testszene',
    location: 'Berlin',
    timeOfDay: 'Nacht',
    sceneContext,
    sceneIndex: 2,
  });
  assert.equal(mockContext.globalAlpha, 0.5, 'motion renderer must preserve compositor crossfade alpha');
  assert.equal(alphaStack.length, 0, 'motion renderer must balance canvas save/restore');
}

assert.ok(observedAlphas.length > 0, 'motion renderer should emit visual layers');
assert.ok(observedAlphas.every((alpha) => alpha <= 0.5), 'all procedural layers must respect the incoming crossfade alpha');

// The existing production renderer must route indoor narrative scenes to
// the actor rig while retaining its normal themed fallbacks.
const beforeActorLayers = observedAlphas.length;
drawProceduralScene({ ctx: mockContext, width: 720, height: 1280, progress: 0.3,
  title: 'Elias liest eine Nachricht', location: 'Dunkler Flur', sceneContext: 'Mystery Thriller, Elias schaut auf sein Handy', sceneIndex: 0 });
assert.ok(observedAlphas.length > beforeActorLayers);
assert.equal(mockContext.globalAlpha, 0.5);
assert.equal(alphaStack.length, 0);
fillColors.length = 0;
drawProceduralScene({ ctx: mockContext, width: 720, height: 1280, progress: 0.3,
  title: 'Expedition auf dem Mars', location: 'Orbit einer fernen Welt', sceneContext: 'Mars, Orbit, Planet',
  actionContext: 'Die Hauptfigur geht weiter. Renderstil: Figur 2D.', sceneIndex: 0 });
assert.ok(fillColors.includes('#b88e79'), 'an intentional 2D scene draws the actor outside indoor locations');
assert.equal(mockContext.globalAlpha, 0.5);
assert.equal(alphaStack.length, 0);
console.log('ZERO procedural motion helpers: OK');
