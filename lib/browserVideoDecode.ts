export interface BrowserVideoDecodeResult {
  videoUrl: string; durationSec: number; width: number; height: number;
  decodedFrames: number; checkedTimesSec: number[]; audioTrackDetected: boolean | null; audioPlaybackVerified: false;
}
export interface BrowserVideoDecodeOptions { timeoutMs?: number; createObjectUrl?: (blob: Blob) => string; revokeObjectUrl?: (url: string) => void; createVideoElement?: () => HTMLVideoElement; }
interface VideoFrameMetadataLike { mediaTime: number; presentedFrames?: number; }
type VideoWithFrameCallback = HTMLVideoElement & { requestVideoFrameCallback?: (callback: (now: number, metadata: VideoFrameMetadataLike) => void) => number; cancelVideoFrameCallback?: (id: number) => void; };
function abortReason(signal?: AbortSignal): Error { return signal?.reason instanceof Error ? signal.reason : new DOMException('MP4-Decodierprüfung abgebrochen.', 'AbortError'); }
function mediaError(video: HTMLVideoElement): Error { const e=video.error; return new Error('Safari konnte das MP4 nicht decodieren: '+(e?.message || (e?.code ? 'MediaError-Code '+e.code : 'unbekannter MediaError'))); }
function waitForMediaCondition(video: HTMLVideoElement, condition: () => boolean, eventName: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
 if(signal?.aborted)return Promise.reject(abortReason(signal)); if(video.error)return Promise.reject(mediaError(video)); if(condition())return Promise.resolve();
 return new Promise((resolve,reject)=>{let settled=false; const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);video.removeEventListener(eventName,onReady);video.removeEventListener('error',onError);signal?.removeEventListener('abort',onAbort);if(error)reject(error);else resolve();};
 const onReady=()=>{if(video.error)finish(mediaError(video));else if(condition())finish();}; const onError=()=>finish(mediaError(video)); const onAbort=()=>finish(abortReason(signal));
 const timer=setTimeout(()=>finish(new Error('Safari-Decodierprüfung: Timeout bei '+eventName+'.')),timeoutMs);video.addEventListener(eventName,onReady);video.addEventListener('error',onError);signal?.addEventListener('abort',onAbort,{once:true});onReady();});
}
function playMutedVideo(video: HTMLVideoElement, timeoutMs: number, signal?: AbortSignal): Promise<void> {
 if (signal?.aborted) return Promise.reject(abortReason(signal));
 return new Promise((resolve,reject)=>{
  let settled=false;
  const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);if(error)reject(error);else resolve();};
  const onAbort=()=>finish(abortReason(signal));
  const timer=setTimeout(()=>finish(new Error('Safari-Decodierprüfung: video.play() wurde nicht rechtzeitig freigegeben.')),timeoutMs);
  signal?.addEventListener('abort',onAbort,{once:true});
  try { Promise.resolve(video.play()).then(()=>finish(),error=>finish(error instanceof Error?error:new Error('Safari hat die stumme Inline-Wiedergabe abgelehnt.'))); }
  catch(error) { finish(error instanceof Error?error:new Error('Safari hat die stumme Inline-Wiedergabe abgelehnt.')); }
 });
}
function waitForDecodedFrame(video: VideoWithFrameCallback,targetTime:number,timeoutMs:number,signal?:AbortSignal,tolerance=0.9):Promise<number>{
 if(typeof video.requestVideoFrameCallback!=='function')return Promise.reject(new Error('Safari stellt requestVideoFrameCallback nicht bereit; eine echte Frame-Decodierprüfung ist nicht möglich.'));
 if(signal?.aborted)return Promise.reject(abortReason(signal));
 return new Promise((resolve,reject)=>{let settled=false;let callbackId:number|undefined;const finish=(error?:Error,mediaTime?:number)=>{if(settled)return;settled=true;clearTimeout(timer);if(callbackId!==undefined)video.cancelVideoFrameCallback?.(callbackId);video.removeEventListener('error',onError);signal?.removeEventListener('abort',onAbort);if(error)reject(error);else resolve(mediaTime??Number.NaN);};
 const onError=()=>finish(mediaError(video));const onAbort=()=>finish(abortReason(signal));const timer=setTimeout(()=>finish(new Error('Safari-Decodierprüfung: Kein decodierter Videoframe bei '+targetTime.toFixed(2)+' s innerhalb des Zeitlimits.')),timeoutMs);
 video.addEventListener('error',onError);signal?.addEventListener('abort',onAbort,{once:true});
 try{callbackId=video.requestVideoFrameCallback!((_now,metadata)=>{if(video.error){finish(mediaError(video));return;}if(!Number.isFinite(metadata.mediaTime)||metadata.mediaTime<0||metadata.mediaTime>=video.duration+0.05){finish(new Error('Safari lieferte einen ungültigen Video-Frame-Zeitstempel.'));return;}if(Math.abs(metadata.mediaTime-targetTime)>tolerance){finish(new Error('Safari decodierte bei '+targetTime.toFixed(2)+' s stattdessen einen Frame bei '+metadata.mediaTime.toFixed(2)+' s.'));return;}finish(undefined,metadata.mediaTime);});}catch(error){finish(error instanceof Error?error:new Error('requestVideoFrameCallback fehlgeschlagen.'));}
 });
}
/** Browser-native video decode gate. It does not copy the Blob into an ArrayBuffer. The returned object URL belongs to the caller. Audio is muted and is never claimed to have been heard or decoded. */
export async function verifyBrowserVideoDecode(blob:Blob,expectedDurationSec:number,signal?:AbortSignal,options:BrowserVideoDecodeOptions={}):Promise<BrowserVideoDecodeResult>{
 if(!(blob instanceof Blob)||blob.size===0)throw new Error('MP4-Decodierprüfung benötigt einen nichtleeren Video-Blob.');
 if(!Number.isFinite(expectedDurationSec)||expectedDurationSec<=0)throw new Error('MP4-Decodierprüfung erhielt eine ungültige erwartete Dauer.');if(signal?.aborted)throw abortReason(signal);
 const createObjectUrl=options.createObjectUrl??((value:Blob)=>URL.createObjectURL(value));const revokeObjectUrl=options.revokeObjectUrl??((url:string)=>URL.revokeObjectURL(url));const createVideoElement=options.createVideoElement??(()=>document.createElement('video'));const timeoutMs=Math.max(25,Math.min(options.timeoutMs??12000,30000));
 const videoUrl=createObjectUrl(blob);let video:VideoWithFrameCallback|undefined;let succeeded=false;
 try{
  video=createVideoElement() as VideoWithFrameCallback;
  video.preload='auto';video.muted=true;video.defaultMuted=true;video.playsInline=true;video.autoplay=false;video.controls=false;video.setAttribute('muted','');video.setAttribute('playsinline','');
  const metadataReady=waitForMediaCondition(video,()=>video.readyState>=1,'loadedmetadata',timeoutMs,signal);
  const canPlayReady=waitForMediaCondition(video,()=>video.readyState>=3,'canplay',timeoutMs,signal);
  video.src=videoUrl;video.load();
  await Promise.all([metadataReady,canPlayReady]);
  if(!Number.isFinite(video.duration)||video.duration<=0)throw new Error('Safari meldet keine endliche MP4-Metadaten-Dauer.');if(!video.videoWidth||!video.videoHeight)throw new Error('Safari meldet ungültige oder fehlende MP4-Videodimensionen.');
  const tolerance=Math.max(0.75,expectedDurationSec*0.001);if(Math.abs(video.duration-expectedDurationSec)>tolerance)throw new Error('Safari-MP4-Dauer ('+video.duration.toFixed(3)+' s) weicht von der Renderdauer ('+expectedDurationSec.toFixed(3)+' s) ab.');
  const duration=video.duration;
  const targets=[Math.min(0.05,duration/10),duration/2,Math.max(0,duration-Math.min(0.05,duration/10))];const decodedTimes:number[]=[];
  for(let index=0;index<targets.length;index++){if(signal?.aborted)throw abortReason(signal);const target=targets[index];
   if(index>0||Math.abs(video.currentTime-target)>0.02){const seeked=waitForMediaCondition(video,()=>!video.seeking&&Math.abs(video.currentTime-target)<=0.15,'seeked',timeoutMs,signal);video.currentTime=target;await seeked;}
   if(video.error)throw mediaError(video);let mediaTime:number;
   try{await playMutedVideo(video,timeoutMs,signal);mediaTime=await waitForDecodedFrame(video,target,timeoutMs,signal,index===2?0.25:0.9);decodedTimes.push(mediaTime);}finally{video.pause();}
  }
  if(decodedTimes.length!==3)throw new Error('Safari hat nicht alle drei erforderlichen Videoframes decodiert.');if(video.error)throw mediaError(video);
  let audioTrackDetected:boolean|null=null;try{const audioTracks=(video as HTMLVideoElement&{audioTracks?:{length:number}}).audioTracks;if(audioTracks&&Number.isFinite(audioTracks.length))audioTrackDetected=audioTracks.length>0;}catch{/* optional diagnostic API can be absent or throw */}succeeded=true;
  return{videoUrl,durationSec:duration,width:video.videoWidth,height:video.videoHeight,decodedFrames:decodedTimes.length,checkedTimesSec:decodedTimes,audioTrackDetected,audioPlaybackVerified:false};
 }finally{if(video){try{video.pause();}catch{}try{video.removeAttribute('src');video.load();}catch{}}if(!succeeded)revokeObjectUrl(videoUrl);}
}
