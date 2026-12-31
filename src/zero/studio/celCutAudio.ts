import type { InputAudioTrack } from 'mediabunny';
import { awaitVideoRead, MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import { MAX_SPOKEN_FRAME_SECONDS } from '../evolution/exportReadiness.ts';
import { fps } from './celAnimation.ts';

export const rate=48_000;
export const bitrate=128_000;
const perFrame=rate/fps;
const unsupported='Bitte eine eigene WAV- oder M4A-Aufnahme mit ein oder zwei Kanälen wählen.';
const shifted='Die Tonprüfung konnte Aufnahme und Zeitpunkt im fertigen Film nicht bestätigen.';

export function trackPlacement(frames:number,start:number,length:number){
  if(!Number.isSafeInteger(frames)||frames<1||frames>MAX_SPOKEN_FRAME_SECONDS*fps) {
    throw Error('Eine Folge mit Ton darf hier höchstens '+MAX_SPOKEN_FRAME_SECONDS+' Sekunden dauern.');
  }
  if(!Number.isSafeInteger(start)||start<0||start>=frames||!Number.isSafeInteger(length)||length<1)throw Error(unsupported);
  if(length>(frames-start)*perFrame)throw Error('Die Aufnahme reicht über das Ende der Folge hinaus. Bitte einen früheren Start oder eine kürzere Aufnahme wählen.');
  return {offset:start*perFrame,total:frames*perFrame};
}

/** A negative first PTS signals encoder lead-in. Depending on the native
 * decoder a complete initial AAC-LC block may already have been dropped.
 * Account for it once, using the declared packet count and actual PCM,
 * without a browser-name check or a fixed time shift. */
export function remainingLead(first:number,packets:number,decoded:number,length:number){
  const lead=first===0?0:-first;
  const padded=packets*1024;
  const removed=padded-decoded;
  if(![lead,packets,decoded,length,padded].every(Number.isSafeInteger)||lead<0||lead>8192||packets<1||
    decoded<1||length<1||![0,1024,2048].includes(removed)||removed>lead||
    padded-lead<length||padded-lead-length>=1024)throw Error(unsupported);
  return lead-removed;
}

/** Assemble a continuous native-rate take before resampling. WebKit can
 * return duplicated stereo for a mono AAC track. Accept only an actual
 * duplicate in that case, never silently drop a distinct second channel. */
async function decodeTake(audio:InputAudioTrack,channels:number,hz:number,seconds:number,signal:AbortSignal){
  const {AudioBufferSink}=await import('mediabunny');
  const length=Math.round(seconds*hz);
  const aac=await audio.getCodec()==='aac';
  if(aac&&await audio.getCodecParameterString()!=='mp4a.40.2')throw Error(unsupported);
  const first=Math.round((await audio.getFirstTimestamp())*hz);
  const packets=aac?(await audio.computePacketStats()).packetCount:0;
  if(length<1||!Number.isSafeInteger(first)||first>0||first< -8192||(!aac&&first!==0))throw Error(unsupported);
  const context=new OfflineAudioContext(channels,Math.round(seconds*rate),rate);
  const take=context.createBuffer(channels,length+(aac?9216:0),hz);
  let count=0,origin:number|undefined;
  for await(const {timestamp,buffer} of new AudioBufferSink(audio).buffers()){
    signal.throwIfAborted();
    const start=Math.round(timestamp*hz);
    origin??=start;
    if(!Number.isSafeInteger(start)||Math.abs(start-origin-count)>1||buffer.sampleRate!==hz||
      count+buffer.length>take.length)throw Error(unsupported);
    if(buffer.numberOfChannels!==channels){
      if(!aac||channels!==1||buffer.numberOfChannels!==2)throw Error(unsupported);
      const left=buffer.getChannelData(0),right=buffer.getChannelData(1);
      if(left.some((v,i)=>Math.abs(v-right[i])>.0001))throw Error(unsupported);
    }
    for(let i=0;i<channels;i++)take.getChannelData(i).set(buffer.getChannelData(i),count);
    count+=buffer.length;
  }
  const trim=aac?remainingLead(first,packets,count,length):0;
  if(origin===undefined||(origin!==first&&origin!==-trim)||(!aac&&count!==length))throw Error(unsupported);
  if(!aac&&hz===rate)return take;
  const source=context.createBufferSource();
  source.buffer=take;
  source.connect(context.destination);
  source.start(0,trim/hz,length/hz);
  return await awaitVideoRead(()=>context.startRendering(),signal);
}

export async function freshCutMix(frames:number,signal:AbortSignal){
  signal.throwIfAborted();
  const {total}=trackPlacement(frames,0,1);
  const {canEncodeAudio}=await import('mediabunny');
  await import('../../../lib/browserAacExport.ts');
  if(typeof OfflineAudioContext==='undefined'||!await canEncodeAudio('aac',{numberOfChannels:2,sampleRate:rate,bitrate})){
    throw Error('Dieser Browser kann keine AAC-Spur erzeugen. Die Originale bleiben unverändert.');
  }
  const context=new OfflineAudioContext(2,1,rate);
  signal.throwIfAborted();
  return context.createBuffer(2,total,rate);
}

/** Decode the original once at the common film clock. Bound the allocation
 * using the selected shot before decoding a recording with a long header. */
export async function decodeCutVoice(file:File,signal:AbortSignal,maxFrames=MAX_SPOKEN_FRAME_SECONDS*fps){
  signal.throwIfAborted();
  trackPlacement(maxFrames,0,1);
  if(file.size<44||file.size>MAX_VIDEO_EXPORT_BYTES)throw Error(unsupported);
  const {Input,BlobSource,MP4,WAVE}=await import('mediabunny');
  const input=new Input({source:new BlobSource(file),formats:[MP4,WAVE]});
  const stop=()=>input.dispose();
  let pcm:AudioBuffer;
  signal.addEventListener('abort',stop,{once:true});
  try{
    const audio=await input.getPrimaryAudioTrack();
    if(!audio||(await input.getTracks()).length!==1)throw Error(unsupported);
    const [codec,channels,sampleRate,seconds]=await Promise.all([
      audio.getCodec(),audio.getNumberOfChannels(),audio.getSampleRate(),audio.computeDuration(),
    ]);
    if(!codec||!['pcm-s16','pcm-s24','pcm-s32','pcm-f32','aac'].includes(codec)||
      ![1,2].includes(channels)||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000||
      !Number.isFinite(seconds)||seconds<=0||seconds>MAX_SPOKEN_FRAME_SECONDS+.05)throw Error(unsupported);
    if(seconds>maxFrames/fps+.05)throw Error('Aufnahme zu lang');
    signal.throwIfAborted();
    if(typeof OfflineAudioContext==='undefined'||!await audio.canDecode())throw Error(unsupported);
    pcm=await decodeTake(audio,channels,sampleRate,seconds,signal);
  }catch(error){
    signal.throwIfAborted();
    if(error instanceof Error&&error.message==='Aufnahme zu lang')throw Error('Die Aufnahme ist länger als der verfügbare Abschnitt. Bitte einen längeren Abschnitt oder eine kürzere Aufnahme wählen.');
    throw Error(unsupported);
  }finally{signal.removeEventListener('abort',stop);input.dispose();}
  signal.throwIfAborted();
  if(![1,2].includes(pcm.numberOfChannels)||pcm.sampleRate!==rate)throw Error(unsupported);
  trackPlacement(maxFrames,0,pcm.length);
  let peak=0;
  for(let i=0;i<pcm.numberOfChannels;i++){
    const source=pcm.getChannelData(i);
    for(let n=0;n<source.length;n++)peak=Math.max(peak,Math.abs(source[n]));
  }
  if(!Number.isFinite(peak)||peak<.0005)throw Error('Die gewählte Aufnahme ist stumm oder nicht lesbar.');
  return pcm;
}

/** Preserve the original continuous recording and its exact start. */
export async function voiceForCut(file:File,frames:number,start:number,signal:AbortSignal){
  signal.throwIfAborted();
  trackPlacement(frames,start,1);
  const pcm=await decodeCutVoice(file,signal);
  const {offset}=trackPlacement(frames,start,pcm.length);
  const mix=await freshCutMix(frames,signal);
  for(let i=0;i<2;i++)mix.getChannelData(i).set(pcm.getChannelData(i%pcm.numberOfChannels),offset);
  return mix;
}

// 20 ms RMS windows. Compare absolute times, allowing only AAC priming
// and codec smearing. A missing, shifted or silent track cannot pass.
const bin=rate/50;
function levels(buffer:AudioBuffer,values:Float64Array,offset:number){
  const a=buffer.getChannelData(0),b=buffer.getChannelData(1);
  for(let n=Math.max(0,-offset);n<a.length&&offset+n<values.length*bin;n++){
    values[Math.floor((n+offset)/bin)]+=a[n]*a[n]+b[n]*b[n];
  }
}
export function audioEnergyMatches(source:Float64Array,result:Float64Array){
  if(!source.length||source.length!==result.length)return false;
  let a=0,b=0;
  for(let i=0;i<source.length;i++){a+=source[i];b+=result[i];}
  if(!Number.isFinite(a+b)||a<=0||b<a*.45||b>a*1.65)return false;
  for(const shift of [0,-1,1]){
    let overlap=0;
    for(let n=0;n<source.length;n++)overlap+=Math.sqrt(source[n]*(result[n+shift]??0));
    if(overlap>=.86*Math.sqrt(a*b))return true;
  }
  return false;
}
/** Keep only scalar totals and short energy envelopes, not a second
 * full PCM track. The measured decoder lead selects the alignment. Never
 * search the signal for a better match or slide a delayed voice into place. */
export function recordingCheck(mix:AudioBuffer,first:number,packets:number){
  const n=mix.length;
  const source=new Float64Array(Math.ceil(n/bin));
  levels(mix,source,0);
  const a=mix.getChannelData(0),b=mix.getChannelData(1);
  const candidates=[0,1024,2048].map(removed=>-first-removed).filter(trim=>trim>=0)
    .map(trim=>({trim,values:new Float64Array(source.length),product:0}));
  let count=0;
  let origin:number|undefined;
  return {
    add(start:number,buffer:AudioBuffer){
      origin??=start;
      if(!Number.isSafeInteger(start)||Math.abs(start-origin-count)>1||buffer.numberOfChannels!==2||
        buffer.sampleRate!==rate||count+buffer.length>n+10240)throw Error(shifted);
      const left=buffer.getChannelData(0),right=buffer.getChannelData(1);
      for(const check of candidates){
        const offset=count-check.trim;
        levels(buffer,check.values,offset);
        for(let i=Math.max(0,-offset);i<buffer.length&&offset+i<n;i++){
          check.product+=left[i]*a[offset+i]+right[i]*b[offset+i];
        }
      }
      count+=buffer.length;
    },
    finish(){
      const trim=remainingLead(first,packets,count,n);
      const check=candidates.find(v=>v.trim===trim);
      if(!check||count-trim<n||(origin!==first&&origin!==-trim)||!audioEnergyMatches(source,check.values))throw Error(shifted);
      const power=(v:Float64Array)=>v.reduce((sum,x)=>sum+x,0);
      if(!(check.product>=.86*Math.sqrt(power(source)*power(check.values))))throw Error(shifted);
    },
  };
}

export async function checkCutAudio(track:InputAudioTrack,mix:AudioBuffer,signal:AbortSignal){
  if(await track.getCodecParameterString()!=='mp4a.40.2'||await track.getSampleRate()!==rate||await track.getNumberOfChannels()!==2)throw Error(shifted);
  const {AudioBufferSink}=await import('mediabunny');
  const check=recordingCheck(mix,Math.round(await track.getFirstTimestamp()*rate),(await track.computePacketStats()).packetCount);
  for await(const {timestamp,buffer} of new AudioBufferSink(track).buffers()){
    signal.throwIfAborted();
    check.add(Math.round(timestamp*rate),buffer);
  }
  check.finish();
}
