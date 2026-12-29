import assert from 'node:assert/strict';
import { mayReopenLocalVideo, verifyBrowserVideoDecode } from '../lib/browserVideoDecode.ts';
type Mode = 'success'|'decoder-error'|'seek-timeout'|'missing-last-frame'|'audio-only-decode-failure'|'canplay-timeout'|'play-timeout'|'late-play'|'play-error'|'late-frame'|'duplicate-frame'|'late-seeked'|'late-post-success-events'|'last-frame-before-play-resolves'|'first-seek-timeout'|'load-throws';
class FakeLifecycleDocument extends EventTarget { visibilityState = 'visible'; }
class FakeLifecycleWindow extends EventTarget {}
class FakeVideo extends EventTarget {
  readyState=0; duration=1200; videoWidth=720; videoHeight=1280; error:MediaError|null=null;
  paused=true; seeking=false; muted=false; defaultMuted=false; playsInline=false; autoplay=false; controls=false; preload='';
  src=''; current=0; mode:Mode; audioTracks?:{length:number}; loadCalls=0; pauseCalls=0; callbackId=0; cancelledCallbacks=0;
  onPlay?:()=>void; onFrameRequest?:()=>void;
  pendingTailFrame?:()=>void;
  constructor(mode:Mode,audioTracks?:{length:number}) { super(); this.mode=mode; this.audioTracks=audioTracks; }
  get currentTime(){return this.current;}
  set currentTime(value:number) {
    this.current=value; this.seeking=true;
    if(this.mode==='first-seek-timeout'&&value<0.1)return;
    if(this.mode==='seek-timeout'&&value>100&&value<1100)return;
    if(this.mode==='late-seeked'&&value>100&&value<1100){setTimeout(()=>{this.seeking=false;this.dispatchEvent(new Event('seeked'));},80);return;}
    queueMicrotask(()=>{this.seeking=false;this.dispatchEvent(new Event('seeked'));});
  }
  setAttribute(){} removeAttribute(name:string){if(name==='src')this.src='';}
  load(){
    this.loadCalls++; if(!this.src){this.readyState=0;return;}
    if(this.mode==='load-throws')throw new Error('test media source rejected synchronously');
    queueMicrotask(()=>{
      if(this.mode==='decoder-error'){this.error={code:3,message:'synthetic decoder failure'} as MediaError;this.dispatchEvent(new Event('error'));return;}
      this.readyState=1;this.dispatchEvent(new Event('loadedmetadata'));
      if(this.mode!=='canplay-timeout'){this.readyState=3;this.dispatchEvent(new Event('canplay'));}
      if(this.mode==='late-post-success-events'){
        setTimeout(()=>{
          this.error={code:3,message:'late event after successful handoff'} as MediaError;
          this.dispatchEvent(new Event('error'));
          this.dispatchEvent(new Event('loadedmetadata'));
          this.dispatchEvent(new Event('seeked'));
        },60);
      }
    });
  }
  async play(){
    this.paused=false;this.onPlay?.();
    this.pendingTailFrame?.();
    this.pendingTailFrame=undefined;
    if(this.mode==='play-timeout')return await new Promise<void>(()=>{});
    if(this.mode==='late-play')return await new Promise<void>(resolve=>setTimeout(resolve,80));
    if(this.mode==='play-error')queueMicrotask(()=>{this.error={code:3,message:'decoder failed after canplay'} as MediaError;this.dispatchEvent(new Event('error'));});
    return;
  }
  pause(){this.paused=true;this.pauseCalls++;}
  requestVideoFrameCallback(callback:(now:number,metadata:{mediaTime:number;presentedFrames:number})=>void){
    const id=++this.callbackId;this.onFrameRequest?.();
    if(this.mode==='missing-last-frame'&&this.current>1199.9)return id;
    if(this.mode==='audio-only-decode-failure'&&this.current>100&&this.current<1100)return id;
    const invoke=()=>callback(0,{mediaTime:this.current,presentedFrames:id});
    if(this.mode==='last-frame-before-play-resolves'&&this.current>1199.9){
      this.pendingTailFrame=invoke;
      return id;
    }
    if(this.mode==='late-frame')setTimeout(invoke,80);
    else queueMicrotask(()=>{invoke();if(this.mode==='duplicate-frame')invoke();});
    return id;
  }
  cancelVideoFrameCallback(){this.cancelledCallbacks++;}
}
function fixture(mode:Mode='success',audioTracks?:{length:number},lifecycle?:{document?:FakeLifecycleDocument;window?:FakeLifecycleWindow}){
  const video=new FakeVideo(mode,audioTracks);let created:Blob|undefined;const revoked:string[]=[];let serial=0;
  return {video,revoked,run:(blob:Blob,duration=1200,signal?:AbortSignal)=>verifyBrowserVideoDecode(blob,duration,signal,{
    timeoutMs:40,createObjectUrl(value){created=value;return 'blob:decode-'+(++serial);},
    revokeObjectUrl(url){revoked.push(url);},createVideoElement:()=>video as unknown as HTMLVideoElement,lifecycle,
  }),get created(){return created;}};
}
const blob=new Blob([new Uint8Array([0,0,0,8,102,116,121,112])],{type:'video/mp4'});
{
  // Reading the MP4 index before requesting playback prevents a racing
  // full-file download in WebKit. Some engines stop at HAVE_METADATA.
  const f = fixture();
  const order: string[] = [];
  let preload = '';
  Object.defineProperty(f.video, 'preload', {
    get: () => preload,
    set: (value: string) => {
      preload = value;
      order.push(value);
      if (value === 'auto' && f.video.readyState === 1) queueMicrotask(() => {
        f.video.readyState = 3;
        f.video.dispatchEvent(new Event('canplay'));
      });
    },
  });
  f.video.load = () => {
    if (!f.video.src) return;
    assert.equal(preload, 'metadata');
    queueMicrotask(() => {
      order.push('index');
      f.video.readyState = 1;
      f.video.dispatchEvent(new Event('loadedmetadata'));
    });
  };
  f.video.onPlay = () => { assert.ok(f.video.readyState >= 3); };
  assert.equal((await f.run(blob)).decodedFrames, 3);
  assert.deepEqual(order, ['metadata', 'index', 'auto']);
}
{
  const local = { src:'blob:example', readyState:0, error:{code:4,message:''} };
  assert.equal(mayReopenLocalVideo(local as HTMLVideoElement,local.src),true);
  for (const change of [{src:'blob:different'}, {readyState:1}, {error:null}, {error:{code:3,message:''}}, {error:{code:4,message:'unsupported'}}]) {
    assert.equal(mayReopenLocalVideo({...local,...change} as HTMLVideoElement,local.src),false);
  }
  const external = {...local,src:'https://example.invalid/media.mp4'};
  assert.equal(mayReopenLocalVideo(external as HTMLVideoElement,external.src),false);
}
for (const mode of ['stalled', 'persistent', 'progress', 'other-source', 'buffered', 'cancel']) {
  const f = fixture();
  const original = f.video.load.bind(f.video);
  const controller = new AbortController();
  let attempts = 0;
  f.video.load = () => {
    if (!f.video.src) return original();
    ++attempts;
    Object.assign(f.video, {
      networkState: 2, currentSrc: mode === 'other-source' ? 'blob:other' : f.video.src,
      buffered: { length: mode === 'buffered' ? 1 : 0 },
    });
    if (mode === 'stalled' && attempts === 2) return original();
    if (mode === 'progress') queueMicrotask(() => f.video.dispatchEvent(new Event('progress')));
    if (mode === 'cancel') queueMicrotask(() => controller.abort());
  };
  if (mode === 'stalled') {
    const result = await f.run(blob, 1200, controller.signal);
    assert.equal(result.decodedFrames, 3);
    assert.equal(result.videoUrl, 'blob:decode-1');
    assert.equal(f.created, blob);
    assert.deepEqual(f.revoked, []);
  } else {
    await assert.rejects(f.run(blob, 1200, controller.signal), mode === 'cancel' ? /abort/i : /Timeout bei loadedmetadata/);
    assert.deepEqual(f.revoked, ['blob:decode-1']);
    assert.equal(f.video.callbackId, 0);
  }
  assert.equal(attempts, mode === 'stalled' || mode === 'persistent' ? 2 : 1);
}
for(const persistent of [false,true]) {
  const f=fixture();
  const original=f.video.load.bind(f.video);
  let attempts=0;
  f.video.load=()=>{
    f.video.error=null;
    if (!f.video.src) return original();
    assert.equal(f.video.src,'blob:decode-1');
    attempts++;
    if (attempts === 1 || persistent) {
      queueMicrotask(()=>{f.video.error={code:4,message:''} as MediaError; f.video.dispatchEvent(new Event('error'));});
    } else original();
  };
  if(persistent){
    await assert.rejects(f.run(blob),/MediaError-Code 4/);
    assert.deepEqual(f.revoked,['blob:decode-1']);
    assert.equal(f.video.callbackId,0);
  } else {
    const result=await f.run(blob);
    assert.deepEqual(result.checkedTimesSec,[0.05,600,1199.95]);
    assert.equal(f.revoked.length,0);
    assert.equal(f.created,blob);
  }
  assert.equal(attempts,2);
}
{
  // WebKit can deliver a queued frame from immediately before each seek.
  const f=fixture();
  const timestamps=[0.05,0.09,600,600.04,1199.95];
  let requests=0;
  f.video.requestVideoFrameCallback=callback=>{
    const id=++requests;
    const mediaTime=timestamps[id-1];
    queueMicrotask(()=>{ callback(0,{mediaTime}); callback(0,{mediaTime}); });
    return id;
  };
  assert.deepEqual((await f.run(blob)).checkedTimesSec,[0.05,600,1199.95]);
  assert.equal(requests,5);
  assert.equal(f.revoked.length,0);
}
{
  // WebKit can present a second early frame (0.625 s) after currentTime
  // already reached 10. Only the subsequent frame proves the midpoint.
  const f=fixture();
  f.video.duration=20;
  const timestamps=[0,0.625,10,10.625,19.875];
  let requests=0;
  f.video.requestVideoFrameCallback=callback=>{
    const id=++requests;
    queueMicrotask(()=>callback(0,{mediaTime:timestamps[id-1],presentedFrames:id}));
    return id;
  };
  const result=await f.run(blob,20);
  assert.deepEqual(result.checkedTimesSec,[0,10,19.875]);
  assert.equal(result.decodedFrames,3);
  assert.equal(requests,5);
}
// A freshly reopened WebKit video can deliver a pre-seek sample (1.25s)
// while the seeked playhead reads 0.065s. It must never count as proof.
for (const mode of ['fresh', 'repeated', 'same-frame', 'playhead-moved', 'seeking', 'invalid', 'late-playback']) {
  const f = fixture();
  f.video.duration = 20;
  const samples = [1.25, mode === 'repeated' ? 1.25 : 0.083, 10, 19.875];
  let requests = 0;
  f.video.requestVideoFrameCallback = callback => {
    const id = ++requests;
    queueMicrotask(() => {
      if (id === 1) {
        f.video.current = mode === 'playhead-moved' ? 1.25 : 0.065;
        if (mode === 'seeking') f.video.seeking = true;
      }
      callback(0, {
        mediaTime: mode === 'invalid' ? 25 : samples[id - 1],
        presentedFrames: mode === 'late-playback' ? 80 : mode === 'same-frame' ? 2 : id + 1,
      });
    });
    return id;
  };
  if (mode === 'fresh') {
    const result = await f.run(blob, 20);
    assert.deepEqual(result.checkedTimesSec, [0.083, 10, 19.875]);
    assert.equal(requests, 4);
    assert.equal(f.revoked.length, 0);
  } else {
    await assert.rejects(f.run(blob, 20), /stattdessen einen Frame|ungültigen Video-Frame|kein neues Videobild/);
    assert.equal(requests, mode === 'repeated' || mode === 'same-frame' ? 2 : 1);
    assert.equal(f.revoked.length, 1);
  }
}
for(const badFrame of [0.625,5,11,Number.NaN]) {
  const f=fixture();
  f.video.duration=20;
  let requests=0;
  f.video.requestVideoFrameCallback=callback=>{
    const id=++requests;
    queueMicrotask(()=>callback(0,{mediaTime:id===1?0:badFrame,presentedFrames:id}));
    return id;
  };
  await assert.rejects(f.run(blob,20),/stattdessen einen Frame|ungültigen Video-Frame/);
  assert.equal(requests,badFrame===0.625?5:2,'only earlier frames from the previous probe can be retried');
  assert.equal(f.revoked.length,1);
}
{
  const f=fixture();
  f.video.duration=20;
  let requests=0;
  f.video.requestVideoFrameCallback=callback=>{
    const id=++requests;
    queueMicrotask(()=>{
      if(id===2)f.video.current=0.625;
      callback(0,{mediaTime:id===1?0:0.625,presentedFrames:id});
    });
    return id;
  };
  await assert.rejects(f.run(blob,20),/stattdessen einen Frame/);
  assert.equal(requests,2,'a playhead at the wrong position is not just a queued callback');
  assert.equal(f.revoked.length,1);
}
{
  const f=fixture();
  let requests=0;
  f.video.requestVideoFrameCallback=callback=>{
    const id=++requests;
    callback(0,{mediaTime:0.05});
    return id;
  };
  await assert.rejects(f.run(blob),/stattdessen einen Frame/);
  assert.equal(requests,5);
  assert.equal(f.revoked.length,1);
}
{
  const f=fixture();const result=await f.run(blob);
  assert.equal(f.created,blob,'original Blob is used without full ArrayBuffer copy');
  assert.equal(result.decodedFrames,3);assert.deepEqual(result.checkedTimesSec,[0.05,600,1199.95]);
  assert.equal(result.width,720);assert.equal(result.height,1280);assert.equal(result.audioTrackDetected,null);
  assert.equal(result.audioPlaybackVerified,false);assert.equal(f.revoked.length,0,'successful URL ownership transfers to caller');
  assert.equal(f.video.muted,true);assert.equal(f.video.playsInline,true);assert.equal(f.video.paused,true);assert.equal(f.video.src,'');
}
{
  const f=fixture('success',{length:1});const result=await f.run(blob);
  assert.equal(result.audioTrackDetected,true);assert.equal(result.audioPlaybackVerified,false);
}
{
  const video = new FakeVideo('success');
  const result = await verifyBrowserVideoDecode(blob, 1200, undefined, {
    videoPresentationStartSec: 0.18,
    videoPresentationEndSec: 1199.8,
    createObjectUrl: () => 'blob:picture-interval',
    createVideoElement: () => video as unknown as HTMLVideoElement,
  });
  assert.equal(result.decodedFrames, 3);
  assert.ok(result.checkedTimesSec[0] > 0.18, 'first probe follows the leading audio-only range');
  assert.ok(result.checkedTimesSec[2] < 1199.8, 'final probe precedes the trailing audio-only range');
  assert.equal(result.durationSec, 1200, 'the audio-inclusive movie duration is retained');
}
{
  const f=fixture('decoder-error');await assert.rejects(f.run(blob),/konnte das MP4 nicht decodieren/);
  assert.equal(f.revoked.length,1);assert.equal(f.video.src,'');
}
{
  const f=fixture('seek-timeout');await assert.rejects(f.run(blob),/Timeout bei seeked/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture('first-seek-timeout');let playCalls=0;f.video.onPlay=()=>{playCalls++;};
  await assert.rejects(f.run(blob),/Timeout bei seeked/);
  assert.equal(playCalls,0,'the pre-seek position does not satisfy the first seek');
  assert.equal(f.revoked.length,1);
}
{
  const f=fixture('last-frame-before-play-resolves');
  const result=await f.run(blob);
  assert.deepEqual(result.checkedTimesSec,[0.05,600,1199.95]);
  assert.equal(f.revoked.length,0);
}
{
  const f=fixture('load-throws');
  await assert.rejects(f.run(blob),/test media source rejected synchronously/);
  assert.equal(f.revoked.length,1);
  assert.equal(f.video.src,'');
}
{
  const f=fixture('late-seeked');await assert.rejects(f.run(blob),/Timeout bei seeked/);assert.equal(f.revoked.length,1);
  await new Promise(resolve=>setTimeout(resolve,90));assert.equal(f.revoked.length,1,'late seeked cannot revive failed gate');
}
{
  const f=fixture('missing-last-frame');await assert.rejects(f.run(blob),/Kein decodierter Videoframe bei 1199.95/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture('audio-only-decode-failure',{length:1});await assert.rejects(f.run(blob),/Kein decodierter Videoframe bei 600/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture('play-error');await assert.rejects(f.run(blob),/konnte das MP4 nicht decodieren/);assert.equal(f.revoked.length,1,'MediaError after canplay fails closed');
}
{
  const f=fixture('duplicate-frame');const result=await f.run(blob);
  assert.equal(result.decodedFrames,3,'duplicate frame callbacks are idempotent');assert.equal(f.revoked.length,0);
}
{
  const f=fixture('late-frame');await assert.rejects(f.run(blob),/Kein decodierter Videoframe/);assert.equal(f.revoked.length,1);
  await new Promise(resolve=>setTimeout(resolve,90));assert.equal(f.revoked.length,1,'late frame callback cannot revive timeout');
}
{
  const f=fixture();await assert.rejects(f.run(blob,900),/weicht von der Renderdauer/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture();const controller=new AbortController();const promise=f.run(blob,1200,controller.signal);
  controller.abort();await assert.rejects(promise,{ name: "AbortError" });assert.equal(f.revoked.length,1);
}
{
  const f=fixture();const controller=new AbortController();f.video.addEventListener('loadedmetadata',()=>controller.abort(),{once:true});
  await assert.rejects(f.run(blob,1200,controller.signal),{ name: "AbortError" });assert.equal(f.revoked.length,1);
}
{
  const f=fixture();const controller=new AbortController();f.video.addEventListener('canplay',()=>controller.abort(),{once:true});
  await assert.rejects(f.run(blob,1200,controller.signal),{ name: "AbortError" });assert.equal(f.revoked.length,1);
}
{
  const f=fixture();const controller=new AbortController();f.video.addEventListener('seeked',()=>controller.abort(),{once:true});
  await assert.rejects(f.run(blob,1200,controller.signal),{ name: "AbortError" });assert.equal(f.revoked.length,1);
}
{
  const f=fixture();const controller=new AbortController();f.video.onFrameRequest=()=>controller.abort();
  await assert.rejects(f.run(blob,1200,controller.signal),{ name: "AbortError" });assert.equal(f.revoked.length,1);assert.ok(f.video.cancelledCallbacks>0,'callback registered during abort is cancelled after its ID returns');
}
{
  const f=fixture('play-timeout');const controller=new AbortController();f.video.onPlay=()=>controller.abort();
  await assert.rejects(f.run(blob,1200,controller.signal),{ name: "AbortError" });assert.equal(f.revoked.length,1);assert.ok(f.video.pauseCalls>0);
}
{
  const doc=new FakeLifecycleDocument();const win=new FakeLifecycleWindow();const f=fixture('play-timeout',undefined,{document:doc,window:win});
  const promise=f.run(blob);await new Promise(resolve=>setTimeout(resolve,0));doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));
  await assert.rejects(promise,/Hintergrundwechsel/);assert.equal(f.revoked.length,1);
}
{
  const doc=new FakeLifecycleDocument();const win=new FakeLifecycleWindow();const f=fixture('play-timeout',undefined,{document:doc,window:win});
  const promise=f.run(blob);await new Promise(resolve=>setTimeout(resolve,0));win.dispatchEvent(new Event('pagehide'));
  await assert.rejects(promise,/pagehide/);assert.equal(f.revoked.length,1);
}
{
  const doc=new FakeLifecycleDocument();const win=new FakeLifecycleWindow();doc.visibilityState='hidden';
  const f=fixture('success',undefined,{document:doc,window:win});await assert.rejects(f.run(blob),/Hintergrundwechsel/);
  assert.equal(f.revoked.length,0,'hidden document is rejected before URL allocation');
}
{
  const revoked:string[]=[];
  await assert.rejects(verifyBrowserVideoDecode(blob,1200,undefined,{
    timeoutMs:40,createObjectUrl:()=> 'blob:create-failure',revokeObjectUrl:url=>revoked.push(url),
    createVideoElement:()=>{throw new Error('fake-video-element-creation-failure');},
  }),/fake-video-element-creation-failure/);
  assert.deepEqual(revoked,['blob:create-failure']);
}
{
  const f=fixture('canplay-timeout');await assert.rejects(f.run(blob),/Timeout bei canplay/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture('late-play');await assert.rejects(f.run(blob),/video.play\(\) wurde nicht rechtzeitig freigegeben/);
  const pausesAtTimeout=f.video.pauseCalls;await new Promise(resolve=>setTimeout(resolve,90));
  assert.ok(f.video.pauseCalls>pausesAtTimeout,'late native play() resolution pauses again after timeout and teardown');assert.equal(f.revoked.length,1);
}
{
  const f=fixture('play-timeout');await assert.rejects(f.run(blob),/video.play\(\) wurde nicht rechtzeitig freigegeben/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture();(f.video as unknown as {requestVideoFrameCallback?:unknown}).requestVideoFrameCallback=undefined;
  await assert.rejects(f.run(blob),/requestVideoFrameCallback nicht bereit/);assert.equal(f.revoked.length,1);
}
{
  const f=fixture('late-post-success-events');
  const result=await f.run(blob);
  assert.equal(result.videoUrl,'blob:decode-1');
  assert.equal(f.revoked.length,0,'successful decoder URL transfers to the preview owner');
  await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(f.video.src,'','decoder element stays detached after delayed media events');
  assert.equal(f.revoked.length,0,'late error/metadata/seek events after detach cannot revoke the transferred preview URL');
}

{
  const controller = new AbortController();
  const revoked: string[] = [];
  let videoElementCreations = 0;
  await assert.rejects(verifyBrowserVideoDecode(blob,1200,controller.signal,{
    timeoutMs:40,
    createObjectUrl:()=>{controller.abort(new DOMException('abort inside URL allocator','AbortError'));return 'blob:abort-in-url-allocator';},
    revokeObjectUrl:url=>revoked.push(url),
    createVideoElement:()=>{videoElementCreations++;return new FakeVideo('success') as unknown as HTMLVideoElement;},
  }),/abort inside URL allocator/);
  assert.deepEqual(revoked,['blob:abort-in-url-allocator'],'URL allocated immediately before synchronous abort is revoked once');
  assert.equal(videoElementCreations,0,'decoder element is not created after allocator-triggered abort');
}
{
  const controller = new AbortController();
  const revoked: string[] = [];
  let returnedVideo: FakeVideo | undefined;
  await assert.rejects(verifyBrowserVideoDecode(blob,1200,controller.signal,{
    timeoutMs:40,createObjectUrl:()=> 'blob:abort-in-element-factory',
    revokeObjectUrl:url=>revoked.push(url),
    createVideoElement:()=>{returnedVideo=new FakeVideo('success');controller.abort(new DOMException('abort inside element factory','AbortError'));return returnedVideo as unknown as HTMLVideoElement;},
  }),/abort inside element factory/);
  assert.deepEqual(revoked,['blob:abort-in-element-factory'],'URL is revoked when element factory synchronously aborts');
  assert.equal(returnedVideo?.src,'','no media source is attached after element-factory abort');
}
{
  const controller = new AbortController();
  const revoked: string[] = [];
  let createdVideo: FakeVideo | undefined;
  const audioTracks = { get length(){controller.abort(new DOMException('abort at ownership handoff','AbortError'));return 1;} };
  await assert.rejects(verifyBrowserVideoDecode(blob,1200,controller.signal,{
    timeoutMs:40,createObjectUrl:()=> 'blob:abort-before-transfer',
    revokeObjectUrl:url=>revoked.push(url),
    createVideoElement:()=>{createdVideo=new FakeVideo('success');createdVideo.audioTracks=audioTracks;return createdVideo as unknown as HTMLVideoElement;},
  }),/abort at ownership handoff/);
  assert.deepEqual(revoked,['blob:abort-before-transfer'],'abort in final diagnostics prevents preview URL ownership transfer');
  assert.equal(createdVideo?.src,'','decoder media source is detached after late abort');
}
{
  const revoked:string[]=[];
  const video=new FakeVideo('decoder-error');
  await assert.rejects(verifyBrowserVideoDecode(blob,1200,undefined,{
    timeoutMs:40,createObjectUrl:()=> 'blob:metadata-gate-failure',
    revokeObjectUrl:url=>revoked.push(url),createVideoElement:()=>video as unknown as HTMLVideoElement,
  }),/konnte das MP4 nicht decodieren/);
  assert.deepEqual(revoked,['blob:metadata-gate-failure'],'metadata error aborts its pending canplay sibling and revokes once');
  assert.equal(video.src,'','failed readiness gate detaches media source');
}

console.log('browserVideoDecode: lifecycle aborts, pagehide/visibilitychange, late and duplicate events, MediaError, seek/frame/play timeouts, exactly-once URL revocation and audio evidence boundaries fixtures added');

{
  const oversized = new Blob(['small']);
  Object.defineProperty(oversized, 'size', { configurable: true, value: 220 * 1024 * 1024 + 1 });
  const f = fixture();
  await assert.rejects(f.run(oversized), /220-MiB/);
  assert.equal(f.revoked.length, 0, 'oversized Blob is rejected before allocating an ObjectURL');
}
{
  const f = fixture();
  await assert.rejects(f.run(blob, 1201), /ungültige erwartete Dauer/);
  assert.equal(f.revoked.length, 0, 'duration above 20 minutes is rejected before allocating an ObjectURL');
}
