import type {EncodedPacket,InputVideoTrack,StreamTargetChunk} from 'mediabunny';
import {MAX_VIDEO_DURATION_SEC,MAX_VIDEO_SCENES} from '../../../server/filmLimits.ts';
import {MAX_VIDEO_EXPORT_BYTES,isVideoByteCount} from '../../../lib/videoValidation.ts';
import {inspectMp4Tracks} from '../../../lib/mp4Tracks.ts';
import {assertMp4TimelineMatches,inspectMp4Timeline} from '../../../lib/mp4Timeline.ts';
import {createVideoChunkSink} from '../../../lib/videoChunkSink.ts';
import {createDataFilmTarget} from './dataFilmFrames.ts';
import {fps,frameLimit} from './celAnimation.ts';
import {bitrate,checkCutAudio,freshCutMix,voiceForCut} from './celCutAudio.ts';
import {checkLines,clipVoices,type ClipLine} from './celLines.ts';
import {overlaySounds,soundTimeline,type SoundCue} from './celFoley.ts';

const mismatch='Die Clips brauchen dasselbe Bildformat und dieselbe H.264-Konfiguration. Am besten alle auf demselben Gerät mit gleicher Auflösung exportieren.';
const missing='Bitte eine stumme H.264-MP4 mit 24 Bildern pro Sekunde und höchstens zehn Sekunden wählen.';
export const cutTooLarge='Die Folge überschreitet die Speichergrenze des Browser-Renderers von '+MAX_VIDEO_EXPORT_BYTES/1048576+' MiB. Die Originale bleiben unverändert.';
const failed='Die Bildfolge konnte nicht vollständig und unverändert bestätigt werden.';
type Progress=(value:number,label:string)=>void;
export type CutClip={file:File;frames:number;width:number;height:number;setup:string;sounds?:readonly SoundCue[];line?:ClipLine};
export type CutVoice={file:File;at:number};

export function cutList(clips:readonly CutClip[]){
  if(!clips.length||clips.length>MAX_VIDEO_SCENES)throw Error('Bitte eine bis '+MAX_VIDEO_SCENES+' Einstellungen wählen.');
  const {setup,width,height}=clips[0];
  const starts:number[]=[];
  let frames=0,bytes=0;
  for(const clip of clips){
    if(!Number.isInteger(clip.frames)||clip.frames<1||clip.frames>frameLimit||!Number.isSafeInteger(clip.file.size)||clip.file.size<1)throw Error(missing);
    if(!setup||clip.width!==width||clip.height!==height||clip.setup!==setup)throw Error(mismatch);
    starts.push(frames);
    frames+=clip.frames;
    bytes+=clip.file.size;
  }
  if(frames>MAX_VIDEO_DURATION_SEC*fps)throw Error('Die Folge ist länger als 20 Minuten.');
  if(bytes>MAX_VIDEO_EXPORT_BYTES)throw Error(cutTooLarge);
  checkLines(clips);
  const effects=soundTimeline(clips).length;
  return {starts,frames,seconds:frames/fps,bytes,width,height,effects};
}

async function fromMp4<T>(file:Blob,signal:AbortSignal,task:(track:InputVideoTrack)=>Promise<T>){
  signal.throwIfAborted();
  const {Input,BlobSource,MP4}=await import('mediabunny');
  const input=new Input({source:new BlobSource(file),formats:[MP4]});
  const stop=()=>input.dispose();
  signal.addEventListener('abort',stop,{once:true});
  try{
    signal.throwIfAborted();
    const [track]=await input.getTracks();
    if(!track?.isVideoTrack()||(await input.getTracks()).length!==1||await track.getCodec()!=='avc'||await track.getRotation()!==0)throw Error(missing);
    return await task(track);
  }finally{signal.removeEventListener('abort',stop);input.dispose();}
}

// Two avc1 clips may both say "1080p" while carrying different parameter
// sets. An MP4 with just one sample description cannot splice those safely.
async function describe(track:InputVideoTrack){
  const [config,width,height]=await Promise.all([track.getDecoderConfig(),track.getDisplayWidth(),track.getDisplayHeight()]);
  const raw=config?.description;
  if(!config||!raw||!/^avc1\./i.test(config.codec)||raw.byteLength<7||raw.byteLength>8192||
    ![[1280,720],[720,1280],[1080,1920],[1920,1080]].some(([w,h])=>w===width&&h===height))throw Error(missing);
  const bytes=ArrayBuffer.isView(raw)?new Uint8Array(raw.buffer,raw.byteOffset,raw.byteLength):new Uint8Array(raw);
  const setup=JSON.stringify([config.codec,width,height,config.codedWidth,config.codedHeight,config.colorSpace,Array.from(bytes)]);
  return {config,width,height,setup};
}
function timed(packet:EncodedPacket,index:number){
  return packet.byteLength>0&&packet.byteLength===packet.data.length&&Number.isFinite(packet.timestamp)&&Number.isFinite(packet.duration)&&
    Math.abs(packet.timestamp-index/fps)<.0001&&Math.abs(packet.duration-1/fps)<.0001;
}

export async function inspectCutClip(file:File,signal:AbortSignal):Promise<CutClip>{
  signal.throwIfAborted();
  if(!isVideoByteCount(file.size))throw Error(file.size>MAX_VIDEO_EXPORT_BYTES?cutTooLarge:missing);
  const tracks=await inspectMp4Tracks(file,signal);
  if(tracks.hasAudioTrack||tracks.hasAudioSamples)throw Error('Dieser Clip hat bereits Ton. Wähle eine stumme MP4, damit keine Spur verloren geht.');
  const timeline=await inspectMp4Timeline(file,signal);
  const {video}=timeline;
  const frames=video.sampleCount;
  if(!tracks.hasVideoSamples||tracks.videoSampleCount!==frames||video.codec!=='avc1'||frames>frameLimit||frames<1||
    Math.abs(video.durationSec-frames/fps)>.001||Math.abs(video.presentationStartSec)>.0001)throw Error(missing);
  assertMp4TimelineMatches(timeline,frames/fps,false);
  const {EncodedPacketSink}=await import('mediabunny');
  return fromMp4(file,signal,async track=>{
    const {width,height,setup}=await describe(track);
    let n=0;
    for await(const packet of new EncodedPacketSink(track).packets(undefined,undefined,{verifyKeyPackets:true})){
      signal.throwIfAborted();
      if(n>=frames||!timed(packet,n)||(!n&&packet.type!=='key'))throw Error(missing);
      n++;
    }
    if(n!==frames)throw Error(missing);
    return {file,frames,width,height,setup};
  });
}

async function packets(clips:readonly CutClip[],signal:AbortSignal,
  visit:(packet:EncodedPacket,config:VideoDecoderConfig,index:number)=>Promise<void>){
  const {EncodedPacketSink}=await import('mediabunny');
  let frame=0;
  for(const clip of clips){
    await fromMp4(clip.file,signal,async track=>{
      const {config,setup}=await describe(track);
      if(setup!==clip.setup)throw Error(mismatch);
      let local=0;
      for await(const packet of new EncodedPacketSink(track).packets(undefined,undefined,{verifyKeyPackets:true})){
        signal.throwIfAborted();
        if(local>=clip.frames||!timed(packet,local)||(!local&&packet.type!=='key'))throw Error(missing);
        await visit(packet,config,frame++);
        local++;
      }
      if(local!==clip.frames)throw Error(missing);
    });
  }
}

async function mux(clips:readonly CutClip[],frames:number,mix:AudioBuffer|undefined,signal:AbortSignal,progress:Progress){
  const {Output,EncodedVideoPacketSource,AudioBufferSource,StreamTarget,Mp4OutputFormat}=await import('mediabunny');
  signal.throwIfAborted();
  const sink=await createVideoChunkSink('video/mp4',signal);
  const target=createDataFilmTarget(chunk=>sink.append(chunk));
  let output:InstanceType<typeof Output>|undefined;
  let cancel:Promise<void>|undefined;
  const abort=()=>{cancel??=Promise.allSettled([output?.cancel(),sink.abort()]).then(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
    signal.throwIfAborted();
    const source=new EncodedVideoPacketSource('avc');
    output=new Output({format:new Mp4OutputFormat({fastStart:'reserve'}),target:new StreamTarget(new WritableStream({
      write:async(chunk:StreamTargetChunk)=>{
        signal.throwIfAborted();
        if(chunk.position+chunk.data.length>MAX_VIDEO_EXPORT_BYTES)throw Error(cutTooLarge);
        await target.write(chunk);
      },
    }))});
    output.addVideoTrack(source,{frameRate:fps,maximumPacketCount:frames});
    const audio=mix?new AudioBufferSource({codec:'aac',bitrate}):undefined;
    if(audio&&mix)output.addAudioTrack(audio,{maximumPacketCount:Math.ceil(mix.length/1024)+8});
    await output.start();
    await Promise.all([
      packets(clips,signal,async(packet,config,n)=>{
        await source.add(packet.clone({timestamp:n/fps,duration:1/fps}),n===0?{decoderConfig:config}:undefined);
        if(n%12===0)progress(5+Math.floor(n/frames*35),'Schnitt · Bild '+(n+1)+' von '+frames);
      }).then(()=>source.close()),
      audio&&mix?audio.add(mix).then(()=>audio.close()):undefined,
    ]);
    await output.finalize();
    signal.throwIfAborted();
    return target.complete(await sink.finalize(),Boolean(mix));
  }catch(e){abort();await cancel;signal.throwIfAborted();throw e;}
  finally{signal.removeEventListener('abort',abort);}
}

export async function verifyCut(movie:Blob,clips:readonly CutClip[],mix:AudioBuffer|undefined,signal:AbortSignal,progress:Progress){
  const {frames,width,height,seconds}=cutList(clips);
  signal.throwIfAborted();
  if(!isVideoByteCount(movie.size))throw Error(movie.size>MAX_VIDEO_EXPORT_BYTES?cutTooLarge:failed);
  const tracks=await inspectMp4Tracks(movie,signal);
  const timeline=await inspectMp4Timeline(movie,signal);
  assertMp4TimelineMatches(timeline,seconds,Boolean(mix));
  if(!tracks.hasVideoSamples||tracks.hasAudioTrack!==Boolean(mix)||tracks.hasAudioSamples!==Boolean(mix)||
    tracks.videoSampleCount!==frames||timeline.video.sampleCount!==frames||timeline.video.codec!=='avc1'||
    Math.abs(timeline.video.durationSec-seconds)>.001||Math.abs(timeline.video.presentationStartSec)>.0001)throw Error(failed);
  const {Input,BlobSource,MP4,EncodedPacketSink,VideoSampleSink}=await import('mediabunny');
  const input=new Input({source:new BlobSource(movie),formats:[MP4]});
  const stop=()=>input.dispose();
  signal.addEventListener('abort',stop,{once:true});
  try{
    signal.throwIfAborted();
    const track=await input.getPrimaryVideoTrack();
    if(!track||await track.getRotation()!==0||(await describe(track)).setup!==clips[0].setup)throw Error(failed);
    const actual=new EncodedPacketSink(track).packets(undefined,undefined,{verifyKeyPackets:true});
    try{
      await packets(clips,signal,async(original,_,n)=>{
        const result=await actual.next();
        if(result.done||!timed(result.value,n)||result.value.type!==original.type)throw Error(failed);
        const bytes=result.value.data;
        if(bytes.length!==original.data.length||bytes.some((v,i)=>v!==original.data[i]))throw Error(failed);
        if(n%24===0)progress(40+Math.floor(n/frames*14),'Originale vergleichen · '+(n+1)+' von '+frames);
      });
      if(!(await actual.next()).done)throw Error(failed);
    }finally{await actual.return();}
    if(!await track.canDecode())throw Error('Auf diesem Gerät ist die H.264-Bildprüfung nicht verfügbar.');
    let n=0;
    for await(const sample of new VideoSampleSink(track).samples()){
      try{
        signal.throwIfAborted();
        if(n>=frames||!Number.isFinite(sample.timestamp)||Math.abs(sample.timestamp-n/fps)>.0001||
          sample.displayWidth!==width||sample.displayHeight!==height)throw Error(failed);
        n++;
        if(n%12===0||n===frames)progress(54+Math.floor(n/frames*(mix?37:45)),'Bildprüfung · '+n+' von '+frames);
      }finally{sample.close();}
    }
    if(n!==frames)throw Error(failed);
    if(mix){
      progress(92,'Ton und Einsatz prüfen');
      const audio=await input.getPrimaryAudioTrack();
      if(!audio)throw Error(failed);
      await checkCutAudio(audio,mix,signal);
    }
    signal.throwIfAborted();
  }finally{signal.removeEventListener('abort',stop);input.dispose();}
}

/** Copy H.264 access units directly. Only the optional stereo mix passes
 * through an encoder. Never replace, resize or drop a video frame. */
export async function makeCelCut(clips:readonly CutClip[],voice:CutVoice|undefined,signal:AbortSignal,progress:Progress){
  signal.throwIfAborted();
  const {frames,starts,width,height,seconds,effects}=cutList(clips);
  const lines=checkLines(clips,Boolean(voice));
  progress(1,lines?'Dialog mischen':voice?'Aufnahme vorbereiten':effects?'Geräusche vorbereiten':'Schnitt vorbereiten');
  const mix=voice?await voiceForCut(voice.file,frames,starts[voice.at],signal):
    lines?await clipVoices(clips,signal):effects?await freshCutMix(frames,signal):undefined;
  if(lines&&!mix)throw Error('Der Dialog fehlt in der Tonspur.');
  if(effects&&mix){
    progress(2,'Geräusche nach Bildnummer mischen');
    await overlaySounds(mix,clips,Boolean(voice||lines),signal);
  }
  const movie=await mux(clips,frames,mix,signal,progress);
  progress(40,'Bildfolge prüfen');
  await verifyCut(movie,clips,mix,signal,progress);
  progress(100,'Schnitt geprüft');
  return {movie,count:frames,seconds,width,height,audio:Boolean(mix)};
}
