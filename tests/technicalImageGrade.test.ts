import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeImagePixels } from '../lib/technicalImageGrade.ts';
import { compileHfColorCurve } from '../lib/vendor/hyperframes/colorGradingCurves.ts';
import { selectLocalImageTool } from '../src/zero/intelligence/imageToolRouter.ts';
import { processImageLocally } from '../lib/localImageProcessor.ts';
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
test('selected tool executes actual local processor and releases canvas, read failure propagates', async () => {
  const originalImage=globalThis.Image, originalDocument=globalThis.document;
  let writes=0, fail=false;
  const canvas={width:64,height:64,getContext:()=>({drawImage(){},getImageData(){if(fail)throw Error('read');return {data:fixture(22,45)};},putImageData(){writes++;}}),toDataURL:()=> 'data:image/png;base64,test'};
  class ImageMock {width=64;height=64;onload?:()=>void;set src(_:string){this.onload?.();}}
  try {
    Object.assign(globalThis,{Image:ImageMock,document:{createElement:()=>canvas}});
    const result=await processImageLocally('data:image/png;base64,test',selectLocalImageTool('Bild technisch korrigieren')!);
    assert.equal(result.operation,'Lokale technische Farbkorrektur');assert.equal(writes,1);assert.equal(canvas.width,0);
    fail=true;await assert.rejects(processImageLocally('data:image/png;base64,test','technical_grade'),/read/);assert.equal(canvas.height,0);
  } finally {Object.assign(globalThis,{Image:originalImage,document:originalDocument});}
});
