import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawCurrentSceneSubtitle } from '../lib/videoSubtitles.ts';

function context() {
  const boxes: number[][] = [];
  const labels: Array<{text: string; x: number; y: number; maxWidth: number; fontSize: number}> = [];
  let saved = 0;
  const fake = {
    font: '', globalAlpha: 0.5, textAlign: 'left', textBaseline: 'top', fillStyle: '',
    save() { saved++; }, restore() { saved--; },
    measureText(text: string) { return { width: Array.from(text).length * Number.parseFloat(this.font.split(' ')[1]) * 0.55 }; },
    fillRect(...rect: number[]) { boxes.push(rect); },
    fillText(text: string, x: number, y: number, maxWidth: number) {
      labels.push({text,x,y,maxWidth,fontSize:Number.parseFloat(this.font.split(' ')[1])});
    },
  };
  return { ctx: fake as unknown as CanvasRenderingContext2D, boxes, labels, saved: () => saved };
}

test('pilot caption scales with 1080p and 720p portrait exports and avoids bottom/right overlays', () => {
  for (const [width, height] of [[1080,1920],[720,1280]]) {
    const c = context();
    const text = '02:13 Uhr. Elias erhält eine Nachricht: Du';
    drawCurrentSceneSubtitle(c.ctx,width,height,text);
    assert.equal(c.labels.map(l=>l.text).join(' '),text);
    assert.ok(c.labels.every(l=>l.fontSize === width * 0.05));
    assert.equal(c.boxes.length,1);
    const [x,y,w,h]=c.boxes[0];
    assert.ok(x>=width*0.07 && x+w<=width*0.81+1e-8 && y+h<=height*0.80+1e-8);
    assert.ok(c.labels.every(l=>l.y>y&&l.y<y+h&&l.x-l.maxWidth/2>x&&l.x+l.maxWidth/2<x+w));
    assert.equal(c.saved(),0);
  }
});
test('dense legacy captions and long German words retain every character within the caption area', () => {
  const c=context(); const text='Donaudampfschifffahrtsgesellschaft '.repeat(60).trim();
  drawCurrentSceneSubtitle(c.ctx,720,1280,text);
  assert.equal(c.labels.map(l=>l.text).join(' '),text);
  const [x,y,w,h]=c.boxes[0];
  assert.ok(h<=1280*0.22+1e-8);
  assert.ok(c.labels.every(l=>l.y>y&&l.y<y+h&&Number.isFinite(l.fontSize)&&l.fontSize>0&&l.maxWidth<w));
  assert.equal(c.saved(),0);
});
test('landscape retains a bottom caption margin; empty or invalid input draws nothing',()=>{
  const c=context(); drawCurrentSceneSubtitle(c.ctx,1920,1080,'Eine Nachricht.');
  assert.equal(c.labels[0].fontSize,54); assert.equal(c.labels[0].x,960);
  assert.ok(c.boxes[0][1]+c.boxes[0][3]<=972+1e-8);
  for (const text of ['', '   ']) drawCurrentSceneSubtitle(c.ctx,1920,1080,text);
  drawCurrentSceneSubtitle(c.ctx,NaN,1080,'Nicht zeichnen');
  assert.equal(c.boxes.length,1); assert.equal(c.saved(),0);
});

test('portrait captions fit the common lower safe band for TikTok, Reels and Shorts', () => {
  for (const [width, height] of [[1080,1920],[720,1280],[1080,1440]]) {
    for (const text of ['Eine Nachricht.', 'Donaudampfschifffahrtsgesellschaft '.repeat(60).trim()]) {
      const c = context();
      drawCurrentSceneSubtitle(c.ctx, width, height, text);
      assert.equal(c.labels.map(l=>l.text).join(' '), text);
      const [x,y,w,h] = c.boxes[0];
      // Intersection of HyperFrames' normalized lower TikTok band and the Reels/Shorts guides.
      assert.ok(x >= width * 80/720 - 1e-8);
      assert.ok(x+w <= width * 520/720 + 1e-8);
      assert.ok(y >= height * 560/1280 - 1e-8);
      assert.ok(y+h <= height * 0.65 + 1e-8);
      assert.ok(c.labels.every(l => l.y>y && l.y<y+h && l.fontSize>0 && l.x-l.maxWidth/2>x && l.x+l.maxWidth/2<x+w));
      assert.equal(c.saved(), 0);
    }
  }
});
