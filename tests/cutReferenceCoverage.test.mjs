import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureContinuationFrame} from '../lib/sceneClipContinuity.ts';
import {captureStudioCutReference} from '../lib/videoStudioClipReview.mjs';
function fixture(duration){class Video extends EventTarget {src='';duration=duration;videoWidth=1080;videoHeight=1920;readyState=2;seeking=false;time=0;released=false;get currentTime(){return this.time}set currentTime(t){this.time=t;this.dispatchEvent(new Event('seeked'))}load(){if(this.src)this.dispatchEvent(new Event('loadeddata'))}pause(){}removeAttribute(){this.src='';this.released=true}}
const video=new Video();let draws=0;const canvas={width:0,height:0,getContext:()=>({drawImage(){draws++}}),toBlob(cb){cb(new Blob(['jpeg'],{type:'image/jpeg'}))}};return{video,canvas,draws:()=>draws,capture:(u,s,_v,_c,t,strict)=>captureContinuationFrame(u,s,()=>video,()=>canvas,t,strict)}}
const scenes=[{id:'a',durationSec:3},{id:'b',durationSec:5}];
test('actual capture uses visible cut of longer source',async()=>{const f=fixture(8);await captureStudioCutReference(scenes,'b','blob:prior',undefined,f.capture);assert.equal(f.video.time,2.95);assert.equal(f.draws(),1);assert.ok(f.video.released);assert.equal(f.canvas.width,0)});
test('short looping source cannot authorize continuity generation',async()=>{const f=fixture(2);await assert.rejects(captureStudioCutReference(scenes,'b','blob:prior',undefined,f.capture),/Schnitt/);assert.equal(f.draws(),0);assert.ok(f.video.released)});
test('legacy Director capture behavior remains compatible',async()=>{const f=fixture(2);await f.capture('blob:prior',undefined,undefined,undefined,3);assert.equal(f.video.time,1.95);assert.equal(f.draws(),1)});
