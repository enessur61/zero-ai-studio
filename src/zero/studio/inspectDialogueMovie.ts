import type { InputAudioTrack } from 'mediabunny';
import type { VideoRenderResult } from '../../../lib/localVideoCompositor.ts';
import { assertMp4TimelineMatches,inspectMp4Timeline } from '../../../lib/mp4Timeline.ts';
import { VIDEO_EXPORT_FPS as fps } from '../../../lib/videoFramePlan.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import type { StudioProject } from '../../types/zero.ts';
import { CHECK_RATE,inspectionCast,inspectDialogueClock,sampleLipTargets,unavailable,type LipTarget } from './dialogueInspection.ts';
import { readLipPixels,LIP_WIDTH as width,LIP_HEIGHT as height,type LipMeasurement } from './dialoguePixels.ts';
import {checkStageAssignment,sampleCastFrames,type CastTarget} from './dialogueContinuity.ts';
import {showingHarborResponse} from './signalRoom.ts';
import {frameReader} from './dialogueFrames.ts';
import {compareContrast,contrastFrames,sampleContrasts,type ContrastResult} from './dialogueContrast.ts';

type Source = Pick<VideoRenderResult,'blob'|'sizeBytes'|'durationSec'|'mimeType'|'hasAudioTrack'|
  'audioTrackMetadataVerified'|'fullSceneClipsUsed'|'videoDecodeVerified'>;
type Observation=LipTarget & {measurement?:LipMeasurement;image?:string;review?:string;matched:boolean};
type StageObservation=CastTarget & {result?:ReturnType<typeof checkStageAssignment>;image?:string};
export const incompatible='Diese Prüfung braucht eine lokal lesbare Hochkant-MP4 mit 24 Bildern pro Sekunde und Stereoton.';

export function canInspectDialogue(source:Source,project:StudioProject):source is Source & {blob:Blob} {
  return project.directorMode==='storyboard' && project.directorInput?.offlineOnly===true &&
    inspectionCast(project)!==undefined &&
    source.videoDecodeVerified===true && source.audioTrackMetadataVerified===true &&
    source.hasAudioTrack===true && !source.fullSceneClipsUsed && source.mimeType==='video/mp4' &&
    source.blob instanceof Blob && source.blob.type==='video/mp4' && source.blob.size===source.sizeBytes &&
    source.sizeBytes>0 && source.sizeBytes<=MAX_VIDEO_EXPORT_BYTES &&
    Number.isInteger(source.durationSec) && source.durationSec>=20 && source.durationSec<=120 &&
    source.durationSec===project.targetDurationSec;
}

/** Downmix the delivered AAC at its actual packet timestamps. Leave silent
 * gaps at their original offsets. No concatenation or fitted timebase. */
async function filmAudio(track:InputAudioTrack,duration:number,signal:AbortSignal) {
  const {AudioBufferSink}=await import('mediabunny');
  const sink=new AudioBufferSink(track);
  const samples=new Float32Array(CHECK_RATE*duration);
  let stop=-Infinity;
  for await (const {timestamp,buffer} of sink.buffers()) {
    signal.throwIfAborted();
    if (buffer.numberOfChannels!==2 || buffer.sampleRate!==48000 || !Number.isFinite(timestamp) ||
        timestamp<stop-2/48000 || timestamp<-.1 || timestamp>duration+.1)throw Error(incompatible);
    stop=timestamp+buffer.duration;
    const a=buffer.getChannelData(0),b=buffer.getChannelData(1);
    const start=Math.round(timestamp*48000);
    for(let i=Math.max(0,Math.ceil(start/6));i<samples.length && i*6-start<buffer.length;i++) {
      const index=i*6-start;
      samples[i]=(a[index]+b[index])*.5;
    }
  }
  if(Math.abs(stop-duration)>1/fps)throw Error(incompatible);
  return samples;
}

// Retain one example per readable pose and a bounded set of wider review
// images. Keep the crop independent of the target and the detector.
function thumbnail(canvas:HTMLCanvasElement|OffscreenCanvas,top=177,rows=156,columns=216) {
  const crop=document.createElement('canvas');
  crop.width=columns;crop.height=rows;
  const ctx=crop.getContext('2d');
  if(!ctx)return;
  ctx.drawImage(canvas,(width-columns)/2,top,crop.width,crop.height,0,0,crop.width,crop.height);
  return crop.toDataURL('image/jpeg',.92);
}

export async function inspectDialogueMovie(source:Source,project:StudioProject,signal:AbortSignal,
                                           progress?:(value:number)=>void) {
  signal.throwIfAborted();
  if(!canInspectDialogue(source,project))throw Error(incompatible);
  const timeline=await inspectMp4Timeline(source.blob,signal);
  assertMp4TimelineMatches(timeline,source.durationSec,true);
  if(timeline.video.codec!=='avc1' || timeline.video.sampleCount!==source.durationSec*fps ||
      timeline.video.presentationStartSec!==0 || timeline.audio?.codec!=='mp4a' ||
      timeline.audio.timescale!==48000)throw Error(incompatible);
  const {Input,BlobSource,MP4,CanvasSink}=await import('mediabunny');
  signal.throwIfAborted();
  const input=new Input({formats:[MP4],source:new BlobSource(source.blob)});
  const stop=()=>input.dispose();
  signal.addEventListener('abort',stop,{once:true});
  try {
    const video=await input.getPrimaryVideoTrack(), audio=await input.getPrimaryAudioTrack();
    if(!video || !audio || (await input.getTracks()).length!==2 || await video.getCodec()!=='avc' ||
        await video.getRotation()!==0 || !await video.canDecode() || !await audio.canDecode() ||
        await audio.getCodec()!=='aac' || await audio.getSampleRate()!==48000 || await audio.getNumberOfChannels()!==2 ||
        !['720x1280','1080x1920'].includes(await video.getDisplayWidth()+'x'+await video.getDisplayHeight()))throw Error(incompatible);
    progress?.(3);
    const sound=await filmAudio(audio,source.durationSec,signal);
    signal.throwIfAborted();
    progress?.(20);
    const factory={createBuffer:(numberOfChannels:number,length:number,sampleRate:number)=>
      new AudioBuffer({numberOfChannels,length,sampleRate})};
    const {lines,targets,castTargets,contrasts,partnerLines}=await inspectDialogueClock(project,sound,factory,signal);
    signal.throwIfAborted();
    const measurements:Observation[]=[];
    const selected=sampleLipTargets(targets,48);
    const portraits=sampleCastFrames(castTargets),appearances:StageObservation[]=[];
    const extra=sampleContrasts(contrasts);
    const frames=new Set(extra.flatMap(contrastFrames));
    const centres=new Map(extra.map(p=>[p.frame,p]));
    const seen=new Map<number,LipMeasurement|undefined>();
    const samples=new Map<number,string>();
    const work=[...new Set([...portraits.map(p=>p.frame),...selected.map(p=>p.frame),...frames])].sort((a,b)=>a-b);
    const ref=document.createElement('canvas');
    ref.width=width;ref.height=height;
    const stage=ref.getContext('2d',{willReadFrequently:true});
    const wide=document.createElement('canvas');
    const pairs=portraits.some(t=>t.group||showingHarborResponse(t.response));
    wide.width=pairs?2*width:1;wide.height=pairs?2*height:1;
    const oversample=pairs?wide.getContext('2d'):null;
    const examples=new Set<string>();
    const sink=new CanvasSink(video,{width,height,fit:'fill',poolSize:2});
    progress?.(35);
    const times=work.map(frame=>(frame+.5)/fps);
    let done=0,reviews=0;
    for await(const item of sink.canvasesAtTimestamps(times)) {
      signal.throwIfAborted();
      const frame=work[done];
      if(frame===undefined || !item || !Number.isFinite(item.timestamp) || Math.abs(item.timestamp-frame/fps)>.001 ||
          !Number.isFinite(item.duration) || Math.abs(item.duration-1/fps)>.001) throw Error(incompatible);
      const ctx=item.canvas.getContext('2d',{willReadFrequently:true});
      if(!ctx || !('getImageData' in ctx))throw Error(incompatible);
      const pixels=ctx.getImageData(0,0,width,height).data;
      if(frames.has(frame)){
        seen.set(frame,readLipPixels(pixels));
        const point=centres.get(frame);
        // A peak needs the next frame before we can rule out a closed
        // mouth. Other observations can be assessed immediately.
        if(point && samples.size<18 && (point.kind==='peak'||compareContrast(point,seen)!=='match')){
          const crop=thumbnail(item.canvas,112,244,width);
          if(crop)samples.set(frame,crop);
        }
      }
      const p=selected[measurements.length];
      if(p?.frame===frame){
        const measurement=readLipPixels(pixels);
        const matched=measurement?.shape===(p.vowel?'open':'sealed');
        const key=measurement?.shape;
        const image=matched && key && !examples.has(key)?thumbnail(item.canvas):undefined;
        if(image && key)examples.add(key);
        // Keep both sides of wide shots in the review. A user can still
        // examine a frame that was too small or dim for the detector.
        const review=!matched && reviews++<6?thumbnail(item.canvas,112,244,width):undefined;
        measurements.push({...p,measurement,matched,image,review});
      }
      const target=portraits[appearances.length];
      if(target?.frame===frame){
        const scene=project.scenes[target.scene-1];
        const result=stage?checkStageAssignment(stage,pixels,scene,target,oversample):undefined;
        const id=scene.characterIds[target.side];
        const key=result?.verdict==='expected'?'role-'+id:'warning-'+(result?.verdict??'unclear');
        const image=examples.has(key) || examples.size>=10?undefined:thumbnail(item.canvas,126,228);
        if(image)examples.add(key);
        appearances.push({...target,result,image});
      }
      progress?.(35+Math.round(65*++done/work.length));
    }
    signal.throwIfAborted();
    if(measurements.length!==selected.length || appearances.length!==portraits.length || !lines.length)throw Error(unavailable);
    if(done!==work.length||seen.size!==frames.size)throw Error(unavailable);
    const comparisons:ContrastResult[]=extra.map(point=>{
      const state=compareContrast(point,seen);
      return {...point,state,review:state!=='match'?samples.get(point.frame):undefined};
    });
    const pending=measurements.filter(m=>!m.matched).map(m=>m.frame)
      .concat(comparisons.filter(p=>p.state!=='match').map(p=>p.frame));
    const readFrames=frameReader(source.blob,timeline.video.sampleCount,pending);
    return {lines,measurements,targets:targets.length,appearances,castTargets:castTargets.length,readFrames,
      comparisons,partnerLines,contrastCount:contrasts.length};
  } finally { signal.removeEventListener('abort',stop);input.dispose(); }
}
export type DialogueResult=Awaited<ReturnType<typeof inspectDialogueMovie>>;
