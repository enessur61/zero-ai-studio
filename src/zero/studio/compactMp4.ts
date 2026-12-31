import type { InputAudioTrack, StreamTargetChunk } from 'mediabunny';
import type { VideoRenderResult } from '../../../lib/localVideoCompositor.ts';
import { verifyBrowserVideoDecode } from '../../../lib/browserVideoDecode.ts';
import { inspectMp4Tracks } from '../../../lib/mp4Tracks.ts';
import { assertMp4TimelineMatches, inspectMp4Timeline } from '../../../lib/mp4Timeline.ts';
import { createVideoChunkSink } from '../../../lib/videoChunkSink.ts';
import { VIDEO_EXPORT_FPS } from '../../../lib/videoFramePlan.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import { createDataFilmTarget } from './dataFilmFrames.ts';
import { captionChanges,inspectCaptionKeys,protectCaptionChange,type CaptionKeys } from './captionChanges.ts';

// Optional ChatGPT attachment only. Never apply this to the Studio master.
export const COMPACT_LIMIT = 20_000_000;
type Source = Pick<VideoRenderResult,'blob'|'sizeBytes'|'durationSec'|'mimeType'|'hasAudioTrack'|
  'audioTrackMetadataVerified'|'audioPlaybackVerified'|'videoDecodeVerified'|'subtitleSrt'>;
const unsupported = 'Für diese Kopie braucht ZERO einen geprüften 24-fps-Film bis 120 Sekunden in 9:16 oder 16:9 mit H.264 und optionalem Stereo-AAC.';
const tooLarge = 'Die Kopie für ChatGPT bleibt über 20 MB. Dein Original bleibt unverändert.';
const invalidAudio = 'Die Tonspur der Kopie stimmt nicht mit dem Original überein.';

export function canMakeCompactCopy(source:Source):source is Source & {blob:Blob} {
  return source.videoDecodeVerified===true && source.audioTrackMetadataVerified===true &&
    source.audioPlaybackVerified===false && typeof source.hasAudioTrack==='boolean' &&
    source.mimeType==='video/mp4' && source.blob instanceof Blob && source.blob.type==='video/mp4' &&
    source.blob.size===source.sizeBytes && source.sizeBytes>=COMPACT_LIMIT && source.sizeBytes<=MAX_VIDEO_EXPORT_BYTES &&
    Number.isInteger(source.durationSec) && source.durationSec>=20 && source.durationSec<=120;
}

export function compactSettings(width:number,height:number,seconds:number,audioBytes:number) {
  if (![[720,1280],[1080,1920]].some(([w,h])=>(w===width && h===height)||(h===width && w===height)) ||
      !Number.isInteger(seconds) || seconds<20 || seconds>120 ||
      !Number.isSafeInteger(audioBytes) || audioBytes<0) throw Error(unsupported);
  // Reserve 20% for encoder variance, then subtract the entire original AAC
  // stream and room for both sample tables. A hard check guards every write.
  const bitrate=Math.min(1_340_000,Math.floor((COMPACT_LIMIT*0.8-300_000-audioBytes)*8/seconds));
  if (bitrate<650_000) throw Error(tooLarge);
  return {width:width>height?1280:720,height:width>height?720:1280,bitrate,frameRate:VIDEO_EXPORT_FPS};
}

async function inspect(blob:Blob,source:Source,signal:AbortSignal) {
  const tracks=await inspectMp4Tracks(blob,signal);
  const timeline=await inspectMp4Timeline(blob,signal);
  assertMp4TimelineMatches(timeline,source.durationSec,source.hasAudioTrack);
  const {video,audio}=timeline;
  if (!tracks.hasVideoSamples || !tracks.hasVideoTrack || video.codec!=='avc1' ||
      video.sampleCount!==source.durationSec*VIDEO_EXPORT_FPS || tracks.videoSampleCount!==video.sampleCount ||
      video.presentationStartSec!==0 || Math.abs(video.durationSec-source.durationSec)>0.001 ||
      tracks.hasAudioTrack!==source.hasAudioTrack || tracks.hasAudioSamples!==source.hasAudioTrack ||
      Boolean(audio)!==source.hasAudioTrack || (audio && (audio.codec!=='mp4a' || audio.timescale!==48000 ||
      tracks.audioSampleCount!==audio.sampleCount || audio.sampleCount>Math.ceil(48000*source.durationSec/1024)+8 ||
      Math.abs(audio.presentationStartSec)>1/48000 || Math.abs(audio.durationSec-source.durationSec)>1/VIDEO_EXPORT_FPS))) {
    throw Error(unsupported);
  }
  return {video,audio,audioBytes:tracks.audioSampleBytes};
}

// Compare the original compressed AAC, including its priming packet. A
// successful container/decode test alone cannot establish audio identity.
async function compareAudio(original:InputAudioTrack,copy:InputAudioTrack,count:number,signal:AbortSignal) {
  const {EncodedPacketSink}=await import('mediabunny');
  const a=new EncodedPacketSink(original).packets();
  const b=new EncodedPacketSink(copy).packets();
  try {
    for(let i=0;i<count;i++){
      signal.throwIfAborted();
      const left=await a.next(),right=await b.next();
      if(left.done || right.done || Math.abs(left.value.timestamp-right.value.timestamp)>1/48000 ||
         Math.abs(left.value.duration-right.value.duration)>1/48000 ||
         left.value.data.byteLength!==right.value.data.byteLength ||
         !left.value.data.every((byte,j)=>byte===right.value.data[j])) throw Error(invalidAudio);
    }
    if(!(await a.next()).done || !(await b.next()).done)throw Error(invalidAudio);
  } finally { await Promise.allSettled([a.return(),b.return()]); }
}

/** Derive one local copy from an existing verified file. No timeline render,
 * project mutation, archive replacement, upload or implicit download. */
export async function createCompactMp4(source:Source,signal:AbortSignal,onProgress?:(percent:number)=>void,
                                       onCaptionKeys?:(checks:CaptionKeys)=>void):Promise<Blob> {
  signal.throwIfAborted();
  if(!canMakeCompactCopy(source))throw Error(unsupported);
  const before=await inspect(source.blob,source,signal);
  const {Input,Output,BlobSource,MP4,Conversion,Mp4OutputFormat,StreamTarget}=await import('mediabunny');
  signal.throwIfAborted();
  const open=(blob:Blob)=>new Input({formats:[MP4],source:new BlobSource(blob)});
  const input=open(source.blob);
  let copy:ReturnType<typeof open>|undefined;
  let job:Awaited<ReturnType<typeof Conversion.init>>|undefined;
  let sink:Awaited<ReturnType<typeof createVideoChunkSink>>|undefined;
  let cancelled:Promise<void>|undefined;
  const cancel=()=>{
    cancelled??=Promise.allSettled([job?.cancel(),sink?.abort()]).then(()=>{});
  };
  try {
    const video=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
    if (!video || (await input.getTracks()).length!==(source.hasAudioTrack?2:1) ||
        await video.getCodec()!=='avc' || await video.getRotation()!==0 || !await video.canDecode() ||
        Boolean(audio)!==source.hasAudioTrack || (audio && (await audio.getCodec()!=='aac' ||
        await audio.getSampleRate()!==48000 || await audio.getNumberOfChannels()!==2))) throw Error(unsupported);
    const settings=compactSettings(await video.getDisplayWidth(),await video.getDisplayHeight(),source.durationSec,before.audioBytes);
    signal.throwIfAborted();
    sink=await createVideoChunkSink('video/mp4',signal);
    signal.throwIfAborted();
    const target=createDataFilmTarget(part=>sink!.append(part));
    const output=new Output({
      format:new Mp4OutputFormat({fastStart:'reserve'}),
      target:new StreamTarget(new WritableStream({
        write:async (chunk:StreamTargetChunk)=>{
          signal.throwIfAborted();
          if(chunk.position+chunk.data.byteLength>=COMPACT_LIMIT)throw Error(tooLarge);
          await target.write(chunk);
        },
      })),
    });
    const changes=captionChanges(source.subtitleSrt,source.durationSec);
    job=await Conversion.init({
      input,output,tracks:'primary',showWarnings:false,tags:{},
      // Explicit fps matters for WebKit encoder rate control.
      video:{...settings,codec:'avc',forceTranscode:true,fit:'contain',keyFrameInterval:2,
        process:changes?sample=>{protectCaptionChange(sample,changes);return sample;}:undefined,
        maximumPacketCount:before.video.sampleCount+8},
      audio:before.audio?{codec:'aac',maximumPacketCount:before.audio.sampleCount+8}:{discard:true},
    });
    signal.throwIfAborted();
    if(!job.isValid || job.discardedTracks.length)throw Error(unsupported);
    signal.addEventListener('abort',cancel,{once:true});
    let last=-1;
    job.onProgress=value=>{
      const percent=Math.max(0,Math.min(96,Math.floor(value*96)));
      if(percent>last && !signal.aborted){last=percent;onProgress?.(percent);}
    };
    await job.execute();
    signal.throwIfAborted();
    const result=target.complete(await sink.finalize(),source.hasAudioTrack);
    if(!result.size || result.size>=COMPACT_LIMIT)throw Error(tooLarge);
    signal.throwIfAborted();
    onProgress?.(97);
    const after=await inspect(result,source,signal);
    if(changes || (audio && before.audio))copy=open(result);
    let checked:CaptionKeys|undefined;
    if(changes){
      if(!copy)throw Error(unsupported);
      const {EncodedPacketSink}=await import('mediabunny');
      const track=await copy.getPrimaryVideoTrack();
      if(!track || await track.getCodec()!=='avc')throw Error(unsupported);
      const packets=new EncodedPacketSink(track).packets(undefined,undefined,{verifyKeyPackets:true});
      checked=await inspectCaptionKeys(packets,changes,source.durationSec,signal);
    }
    if(audio && before.audio){
      if(!copy)throw Error(invalidAudio);
      const next=await copy.getPrimaryAudioTrack();
      if(!next || !after.audio || await next.getCodec()!=='aac' || await next.getNumberOfChannels()!==2 ||
        await next.getSampleRate()!==48000 || after.audio.sampleCount!==before.audio.sampleCount ||
        after.audioBytes!==before.audioBytes || after.audio.primingSec!==before.audio.primingSec ||
        Math.abs(after.audio.durationSec-before.audio.durationSec)>1/48000)throw Error(invalidAudio);
      await compareAudio(audio,next,before.audio.sampleCount,signal);
    }
    signal.throwIfAborted();
    onProgress?.(99);
    const decoded=await verifyBrowserVideoDecode(result,source.durationSec,signal,{
      videoPresentationStartSec:after.video.presentationStartSec,videoPresentationEndSec:after.video.presentationEndSec,
    });
    try {
      signal.throwIfAborted();
      if(decoded.width!==settings.width || decoded.height!==settings.height)throw Error(unsupported);
      if(checked)onCaptionKeys?.({...checked,portrait:settings.height>settings.width});
      signal.throwIfAborted();
      return result;
    } finally { URL.revokeObjectURL(decoded.videoUrl); }
  } catch(error){
    cancel();
    await cancelled;
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort',cancel);
    copy?.dispose();
    input.dispose();
  }
}
