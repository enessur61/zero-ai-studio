import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureContinuationFrame, precedingClipForContinuity } from '../lib/sceneClipContinuity.ts';
const url = '/api/projects/p/videos/a';
const a = { id: 'a', characterIds: ['elias'], location: 'Wohnung', timeOfDay: 'Nacht', videoUrl: url };
const b = { ...a, id: 'b', videoUrl: undefined };
test('adjacent compatible clip, including freshly archived clip before React updates', () => {
  assert.equal(precedingClipForContinuity([a,b], 'b', 'p', new Map()), url);
  assert.equal(precedingClipForContinuity([a,b], 'b', 'p', new Map([['a','/api/projects/p/videos/new']])), '/api/projects/p/videos/new');
  assert.equal(precedingClipForContinuity([a,b], 'a', 'p', new Map()), undefined);
});
test('a cut, cast change or missing cast must not inherit the previous frame', () => {
  for (const changed of [{ location:'Flur' }, {timeOfDay:'Tag'}, {characterIds:['mira']}, {characterIds:[]}]) {
    assert.equal(precedingClipForContinuity([a,{...b,...changed}], 'b', 'p', new Map()), undefined);
  }
  assert.equal(precedingClipForContinuity([a,{...b,id:'middle'},b], 'b', 'p', new Map()), undefined);
});
test('never load another project archive or an external video as a reference', () => {
  for (const videoUrl of ['https://other.invalid/video.mp4','/api/projects/other/videos/a',url+'/../b',url+'?x=1']) {
    assert.equal(precedingClipForContinuity([{...a,videoUrl},b], 'b', 'p', new Map()), undefined);
  }
  assert.equal(precedingClipForContinuity([{...a,videoUrl:'blob:owned'},b], 'b', 'p', new Map()), 'blob:owned');
});
function fixture(options: {error?: boolean; abort?: AbortController} = {}) {
  class Video extends EventTarget {
    muted=false; playsInline=false; preload=''; src=''; duration=3; videoWidth=1080; videoHeight=1920; readyState=2; seeking=false;
    time=0; paused=false; released=false;
    get currentTime(){return this.time;}
    set currentTime(t:number){this.time=t; this.dispatchEvent(new Event('seeked'));}
    load(){if(this.src){if(options.abort)options.abort.abort();else this.dispatchEvent(new Event(options.error?'error':'loadeddata'));}}
    pause(){this.paused=true;}
    removeAttribute(){this.src='';this.released=true;}
  }
  const video=new Video(); let dimensions:number[]=[];
  const canvas={width:0,height:0,getContext(){return {drawImage(v:unknown,x:number,y:number,w:number,h:number){assert.equal(v,video);assert.equal(x,0);assert.equal(y,0);dimensions=[w,h];}};},toBlob(cb:(b:Blob)=>void,type:string){cb(new Blob(['jpeg fixture'],{type}));}};
  return {video,canvas,dimensions:()=>dimensions,createVideo:()=>video as unknown as HTMLVideoElement,createCanvas:()=>canvas as unknown as HTMLCanvasElement};
}
test('seek near end, downscale, return JPEG and release video/canvas',async()=>{
  const f=fixture();const frame=await captureContinuationFrame(url,undefined,f.createVideo,f.createCanvas);
  assert.equal(frame.type,'image/jpeg');assert.equal(f.video.time,2.95);assert.deepEqual(f.dimensions(),[720,1280]);assert.ok(f.video.paused&&f.video.released);assert.equal(f.canvas.width,0);
});
test('decode error and abort release the borrowed source without drawing',async()=>{
  const f=fixture({error:true});await assert.rejects(captureContinuationFrame(url,undefined,f.createVideo,f.createCanvas),/dekodiert/);assert.ok(f.video.released);assert.deepEqual(f.dimensions(),[]);
  const c=new AbortController();const g=fixture({abort:c});await assert.rejects(captureContinuationFrame(url,c.signal,g.createVideo,g.createCanvas),{name:'AbortError'});assert.ok(g.video.released);assert.deepEqual(g.dimensions(),[]);
});
