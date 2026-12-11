import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compileImageFocusTrack,compileSceneImageFocusTrack,trackedImageCover} from '../lib/imageFocusTrack.mjs';
import basis from '../src/zero/vendor/d3-interpolate/basis.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const cue='Motivspur: 15:50:100 | 50:60:125 | 85:50:150.';
test('original spline executes, exact endpoint framing and smooth motion',()=>{
  const track=compileImageFocusTrack(cue);assert.ok(track);
  near(track.x(0),.15);near(track.x(1),.85);near(track.zoom(0),1);near(track.zoom(1),1.5);
  near(track.x(.37),basis([.15,.5,.85])(.37));
  for(let i=1;i<=100;i++)assert.ok(track.x(i/100)>track.x((i-1)/100));
  const a=trackedImageCover(track,0,360,640,1920,1080),b=trackedImageCover(track,1,360,640,1920,1080);
  assert.ok(a.x>b.x);near(b.drawH/a.drawH,1.5);
});
test('all finite crop rectangles cover the viewport with no uncovered edges',()=>{
  for(const [w,h] of [[360,640],[640,360],[480,480]])for(const [sw,sh] of [[1920,1080],[1080,1920],[800,800]]){
    const track=compileImageFocusTrack('Motivspur: 0:100:100 | 100:0:150 | 50:50:100 | 0:0:150.');
    for(let i=0;i<=120;i++){
      const q=trackedImageCover(track,i/120,w,h,sw,sh);
      assert.ok(q&&q.x<=0&&q.y<=0&&q.x+q.drawW>=w-1e-8&&q.y+q.drawH>=h-1e-8);
      near(q.drawW/q.drawH,sw/sh);
      assert.ok(q.drawW<=sw*Math.max(w/sw,h/sh)*1.5+1e-8);
    }
  }
});
test('invalid, conflicting, embedded and repeated directives do not change legacy behavior',()=>{
  for(const s of ['Motivspur: 0:0:100.','Motivspur: 101:0:100 | 0:0:150.','Motivspur: 1:0:99 | 0:0:150.','Motivspur: 1:0:100 | 0:0:151.','Motivspur: 1:0:100 | 0:0:150 junk.','Motivspur: 1:0:100 | 0:0:140.5.','Nicht Motivspur: 1:0:100 | 0:0:150.',cue+' '+cue,cue+' Motivfokus: links.', 'Motivspur: '+Array(9).fill('1:1:100').join(' | '),'x'.repeat(8193)])assert.equal(compileImageFocusTrack(s),undefined,s);
  assert.ok(compileImageFocusTrack('Titel.\n'+cue+'\nBildwechsel: Iris.'));
});
test('existing video, absent track and invalid geometry are never reframed',()=>{
  const track=compileImageFocusTrack(cue);
  assert.equal(trackedImageCover(track,.5,360,640,1920,1080,true),undefined);
  assert.equal(trackedImageCover(undefined,.5,360,640,1920,1080),undefined);
  assert.equal(trackedImageCover(track,.5,0,640,1920,1080),undefined);
  assert.equal(trackedImageCover(track,NaN,360,640,1920,1080),undefined);
  assert.deepEqual(trackedImageCover(track,-1,360,640,1920,1080),trackedImageCover(track,0,360,640,1920,1080));
});
test('scene gate preserves strict clips and declared video even if a fallback still exists',()=>{
  const scene={imageUrl:'stored-image',videoPrompt:cue};
  assert.ok(compileSceneImageFocusTrack(scene));
  assert.equal(compileSceneImageFocusTrack(scene,true),undefined);
  assert.equal(compileSceneImageFocusTrack({...scene,videoUrl:'stored-video'}),undefined);
  assert.equal(compileSceneImageFocusTrack({...scene,imageUrl:undefined}),undefined);
});
