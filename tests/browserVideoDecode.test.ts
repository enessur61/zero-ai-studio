import assert from 'node:assert/strict';
import { verifyBrowserVideoDecode } from '../lib/browserVideoDecode.ts';
type Mode = 'success'|'decoder-error'|'seek-timeout'|'missing-last-frame'|'audio-only-decode-failure'|'canplay-timeout'|'play-timeout';
class FakeVideo extends EventTarget {
 readyState=0;duration=1200;videoWidth=720;videoHeight=1280;error:MediaError|null=null;paused=true;seeking=false;muted=false;defaultMuted=false;playsInline=false;autoplay=false;controls=false;preload='';src='';current=0;mode:Mode;audioTracks?:{length:number};loadCalls=0;pauseCalls=0;callbackId=0;
 constructor(mode:Mode,audioTracks?:{length:number}){super();this.mode=mode;this.audioTracks=audioTracks;}
 get currentTime(){return this.current;} set currentTime(value:number){this.current=value;this.seeking=true;if(this.mode==='seek-timeout'&&value>100&&value<1100)return;queueMicrotask(()=>{this.seeking=false;this.dispatchEvent(new Event('seeked'));});}
 setAttribute(){} removeAttribute(name:string){if(name==='src')this.src='';}
 load(){this.loadCalls++;if(!this.src){this.readyState=0;return;}queueMicrotask(()=>{if(this.mode==='decoder-error'){this.error={code:3,message:'synthetic decoder failure'} as MediaError;this.dispatchEvent(new Event('error'));return;}this.readyState=1;this.dispatchEvent(new Event('loadedmetadata'));if(this.mode!=='canplay-timeout'){this.readyState=3;this.dispatchEvent(new Event('canplay'));}});}
 async play(){this.paused=false;if(this.mode==='play-timeout')return await new Promise<void>(()=>{});return;}
 pause(){this.paused=true;this.pauseCalls++;}
 requestVideoFrameCallback(callback:(now:number,metadata:{mediaTime:number;presentedFrames:number})=>void){const id=++this.callbackId;if(this.mode==='missing-last-frame'&&this.current>1199.9)return id;if(this.mode==='audio-only-decode-failure'&&this.current>100&&this.current<1100)return id;queueMicrotask(()=>callback(0,{mediaTime:this.current,presentedFrames:id}));return id;}
 cancelVideoFrameCallback(){}
}
function fixture(mode:Mode='success',audioTracks?:{length:number}){const video=new FakeVideo(mode,audioTracks);let created:Blob|undefined;const revoked:string[]=[];let serial=0;return{video,revoked,run:(blob:Blob,duration=1200,signal?:AbortSignal)=>verifyBrowserVideoDecode(blob,duration,signal,{timeoutMs:40,createObjectUrl(value){created=value;return 'blob:decode-'+(++serial);},revokeObjectUrl(url){revoked.push(url);},createVideoElement:()=>video as unknown as HTMLVideoElement}),get created(){return created;}};}
const blob=new Blob([new Uint8Array([0,0,0,8,102,116,121,112])],{type:'video/mp4'});
{const f=fixture();const result=await f.run(blob);assert.equal(f.created,blob,'decoder receives the original Blob without a full ArrayBuffer copy');assert.equal(result.decodedFrames,3);assert.deepEqual(result.checkedTimesSec,[0.05,600,1199.95]);assert.equal(result.width,720);assert.equal(result.height,1280);assert.equal(result.audioTrackDetected,null,'Safari AudioTrack API absence is represented as unknown');assert.equal(result.audioPlaybackVerified,false);assert.equal(f.revoked.length,0,'successful object URL ownership transfers to the caller');assert.equal(f.video.muted,true);assert.equal(f.video.playsInline,true);assert.equal(f.video.paused,true);assert.equal(f.video.src,'','temporary media element releases the source');}
{const f=fixture('success',{length:1});const result=await f.run(blob);assert.equal(result.audioTrackDetected,true);assert.equal(result.audioPlaybackVerified,false,'audioTracks presence never claims audible AAC decoding');}
{const f=fixture('decoder-error');await assert.rejects(f.run(blob),/konnte das MP4 nicht decodieren/);assert.equal(f.revoked.length,1,'decoder failure revokes the internal object URL');assert.equal(f.video.src,'');}
{const f=fixture('seek-timeout');await assert.rejects(f.run(blob),/Timeout bei seeked/);assert.equal(f.revoked.length,1);}
{const f=fixture('missing-last-frame');await assert.rejects(f.run(blob),/Kein decodierter Videoframe bei 1199.95/);assert.equal(f.revoked.length,1,'missing tail frame revokes object URL');}
{const f=fixture('audio-only-decode-failure',{length:1});await assert.rejects(f.run(blob),/Kein decodierter Videoframe bei 600/);assert.equal(f.revoked.length,1,'audio track metadata cannot pass a missing video frame');}
{const f=fixture();await assert.rejects(f.run(blob,900),/weicht von der Renderdauer/);assert.equal(f.revoked.length,1);}
{const f=fixture();const controller=new AbortController();const promise=f.run(blob,1200,controller.signal);controller.abort();await assert.rejects(promise,/abgebrochen/);assert.equal(f.revoked.length,1);}

{const revoked:string[]=[];await assert.rejects(verifyBrowserVideoDecode(blob,1200,undefined,{timeoutMs:40,createObjectUrl:()=> 'blob:create-failure',revokeObjectUrl:url=>revoked.push(url),createVideoElement:()=>{throw new Error('fake-video-element-creation-failure');}}),/fake-video-element-creation-failure/);assert.deepEqual(revoked,['blob:create-failure'],'URL is revoked even if HTMLVideoElement creation fails');}

{const f=fixture('canplay-timeout');await assert.rejects(f.run(blob),/Timeout bei canplay/);assert.equal(f.revoked.length,1);}
{const f=fixture('play-timeout');await assert.rejects(f.run(blob),/video.play\(\) wurde nicht rechtzeitig freigegeben/);assert.equal(f.revoked.length,1);}

{const f=fixture();(f.video as unknown as {requestVideoFrameCallback?:unknown}).requestVideoFrameCallback=undefined;await assert.rejects(f.run(blob),/requestVideoFrameCallback nicht bereit/);assert.equal(f.revoked.length,1,'missing frame callback support fails closed');}
console.log('browserVideoDecode: metadata/canplay, three decoded frames, seek/decoder failures, missing tail, abort, object URL ownership and audio-verification boundary fixtures passed');
