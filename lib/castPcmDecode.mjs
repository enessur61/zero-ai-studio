import { castAudioDigest, readCastTimeline, verifyCastTimeline } from './castTimeline.mjs';

const PREFIX='data:audio/wav;base64,';
/** Decode only the exact canonical PCM16 mono WAV format emitted by ZERO's
 * roles mixer. Preserve the source sample clock instead of decodeAudioData's
 * implicit resampling. Web Audio handles output-device resampling on playback.
 * No network, new model, archive write or inferred speaker identity. */
export async function decodeVerifiedCastPcm(context,value,turns,url,signal){
  signal?.throwIfAborted();
  const timeline=readCastTimeline(value,turns);
  if(!timeline||typeof url!=='string'||!url.startsWith(PREFIX)||typeof atob!=='function')return undefined;
  const bytes=44+timeline.totalSamples*2;
  if(url.length!==PREFIX.length+4*Math.ceil(bytes/3)||url.length>16*1024*1024)return undefined;
  const digest=await castAudioDigest(url);
  signal?.throwIfAborted();
  if(digest!==timeline.audioDigest)return undefined;
  let binary;
  try{binary=atob(url.slice(PREFIX.length));}catch{return undefined;}
  if(binary.length!==bytes)return undefined;
  const u16=i=>binary.charCodeAt(i)+256*binary.charCodeAt(i+1);
  const u32=i=>u16(i)+65536*u16(i+2);
  const rate=timeline.sampleRate;
  if(binary.slice(0,4)!=='RIFF'||u32(4)!==bytes-8||binary.slice(8,16)!=='WAVEfmt '||
    u32(16)!==16||u16(20)!==1||u16(22)!==1||u32(24)!==rate||u32(28)!==rate*2||
    u16(32)!==2||u16(34)!==16||binary.slice(36,40)!=='data'||u32(40)!==bytes-44)return undefined;
  try{
    const buffer=context.createBuffer(1,timeline.totalSamples,rate);
    if(buffer.sampleRate!==rate||buffer.length!==timeline.totalSamples||buffer.numberOfChannels!==1)return undefined;
    const pcm=buffer.getChannelData(0);
    if(pcm.length!==timeline.totalSamples)return undefined;
    for(let i=0;i<pcm.length;i++){
      if((i&65535)===0)signal?.throwIfAborted();
      const sample=u16(44+2*i);
      pcm[i]=(sample>=32768?sample-65536:sample)/32768;
    }
    signal?.throwIfAborted();
    return {buffer,timeline};
  }catch(error){
    signal?.throwIfAborted();
    if(error?.name==='AbortError')throw error;
    // Unsupported AudioBuffer rate or allocation: preserve ordinary decoder.
    return undefined;
  }
}

/** The neural-clip path deliberately retains its existing decoder and fit.
 * Only local ensemble animation opts into exact source-rate PCM. */
export async function decodeCastPlayback(context,value,turns,url,decode,preserveSourceRate,signal){
  signal?.throwIfAborted();
  const native=preserveSourceRate?await decodeVerifiedCastPcm(context,value,turns,url,signal):undefined;
  if(native)return native;
  const buffer=await decode(url,signal);
  signal?.throwIfAborted();
  const timeline=await verifyCastTimeline(value,turns,url,buffer);
  signal?.throwIfAborted();
  return {buffer,timeline};
}
