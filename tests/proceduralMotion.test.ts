import assert from 'node:assert/strict';
import { getProceduralPalette, getProceduralParticle } from '../lib/proceduralMotion.ts';

assert.equal(getProceduralPalette(0).a, '#07111F');
assert.equal(getProceduralPalette(4).a, getProceduralPalette(0).a);
assert.equal(getProceduralPalette(-3).accent, '#F2A7C6');
const firstParticle = getProceduralParticle(0, 0, 1080, 1920);
const repeatedParticle = getProceduralParticle(0, 0, 1080, 1920);
assert.deepEqual(repeatedParticle, firstParticle);
const particle = getProceduralParticle(7, 0.5, 720, 1280);
assert.ok(particle.x >= 0 && particle.x <= 720);
assert.ok(particle.y >= 0 && particle.y <= 1280);
assert.ok(particle.radius > 0);
assert.ok(particle.alpha > 0 && particle.alpha < 1);
assert.ok(Number.isFinite(getProceduralParticle(1, Number.NaN, 720, 1280).x));

console.log('ZERO procedural motion helpers: OK');
