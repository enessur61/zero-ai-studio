import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeImagePixels, inspectImagePixels, prepareTechnicalImageGrade } from '../lib/technicalImageGrade.ts';
import { compileHfColorCurve } from '../lib/vendor/hyperframes/colorGradingCurves.ts';
import { selectLocalImageTool } from '../src/zero/intelligence/imageToolRouter.ts';
const fixture = (start: number, span: number, alpha = 255) => Uint8ClampedArray.from({ length: 64 * 64 * 4 }, (_, i) => i % 4 === 3 ? alpha : start + (Math.floor(i / 4) % span));
test('original HyperFrames monotonic LUT and fixed endpoints', () => {
  const lut = compileHfColorCurve([[0,0],[.25,.3],[.75,.8],[1,1]],256);
  assert.equal(lut.length,256); assert.equal(lut[0],0); assert.equal(lut[255],1);
  assert.ok(lut.every((v,i) => i === 0 || v >= lut[i-1]));
});
test('dark and bright images receive bounded adjustments, alpha preserved', () => {
  for (const [start,span] of [[22,45],[180,50]]) {
    const a=fixture(start,span), b=a.slice(); assert.equal(gradeImagePixels(a,64,64),true);
    assert.ok(a.every((v,i) => i % 4 === 3 ? v === b[i] : Math.abs(v-b[i]) <= 18));
    assert.ok(a.some((v,i) => i % 4 !== 3 && (start < 100 ? v > b[i] : v < b[i])));
  }
});
test('balanced, uniform, clipped and transparent artwork remains unchanged', () => {
  for (const a of [fixture(45,165),fixture(12,1),fixture(0,180),fixture(22,45,0)]) {
    const b=a.slice(); assert.equal(gradeImagePixels(a,64,64),false); assert.deepEqual(a,b);
  }
});
test('invalid geometry rejected', () => {
  assert.throws(() => gradeImagePixels(new Uint8ClampedArray(4),2049,1));
  assert.throws(() => gradeImagePixels(new Uint8ClampedArray(4),2,2));
});
test('explicit tool routing only, prototype names and generation prompts excluded', () => {
  assert.equal(selectLocalImageTool(' Bild TECHNISCH korrigieren! '),'technical_grade');
  assert.equal(selectLocalImageTool('Bild 2x hochskalieren'),'upscale_2x');
  for(const s of ['Ein Bild in Noir erzeugen','constructor','__proto__','Bild technisch korrigieren und neu erzeugen','x'.repeat(1601)]) assert.equal(selectLocalImageTool(s),undefined);
});
test('full pixel report measures opaque luminance, endpoints and alpha separately', () => {
  const pixels=new Uint8ClampedArray([0,0,0,255,255,255,255,255,10,20,30,128,0,0,0,0]);
  const q=inspectImagePixels(pixels,2,2);
  assert.deepEqual(q,{width:2,height:2,opaquePixels:2,partialAlphaPixels:1,transparentPixels:1,shadowPixels:1,highlightPixels:1,endpointChannels:6,luma10:0,luma90:255,meanLuma:127.5});
  assert.equal(inspectImagePixels(new Uint8ClampedArray([255,0,0,0]),1,1).meanLuma,null);
  assert.throws(() => inspectImagePixels(new Uint8ClampedArray(4),4096,1));
});

test('bounded technical correction preserves original input and never introduces clipping endpoints', () => {
  for (const [start,span] of [[22,45],[180,50]]) {
    const a=fixture(start,span), original=a.slice();
    const result=prepareTechnicalImageGrade(a,64,64);
    assert.equal(result.changed,true); assert.deepEqual(a,original);
    assert.equal(result.before.endpointChannels,result.after.endpointChannels);
    assert.equal(result.before.opaquePixels,result.after.opaquePixels);
    assert.ok(start<100 ? result.after.meanLuma!>result.before.meanLuma! : result.after.meanLuma!<result.before.meanLuma!);
  }
  for (const a of [fixture(45,165),fixture(12,1),fixture(0,180),fixture(22,45,0)]) {
    const result=prepareTechnicalImageGrade(a,64,64); assert.equal(result.changed,false); assert.equal(result.pixels,a);
  }
});
