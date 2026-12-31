import {readPiperTake,type PiperTake} from './piperTake.mjs';

// A recording's duration information is useful only at the offset of that same
// recording in the final mix. Compare waveform samples over the entire line,
// allowing gain changes, PCM rounding, fades and decoder sample-rate conversion.
// This correspondence check supplements (and never replaces) the two digests.
export function corresponds(take: Omit<PiperTake,'cues'>, rate: number, mix: Float32Array, start: number, end: number) {
  const ratio = rate / take.sampleRate;
  if (Math.abs(take.length * ratio - (end - start)) > 3) return false;
  const stride = Math.max(1, Math.floor(take.length / 4096));
  let dot=0, voice=0, power=0;
  for (let i=0; i<take.length; i+=stride) {
    const pos = i * ratio, j = Math.floor(pos);
    if (start + j + 1 >= end) break;
    const a=take.sample(i);
    const b=mix[start+j]+(mix[start+j+1]-mix[start+j])*(pos-j);
    dot+=a*b;
    voice+=a*a;
    power+=b*b;
  }
  return voice>1e-6 && power>1e-6 && dot / Math.sqrt(voice*power) >= .94;
}

// Sample the same centre as speechCues, clipping the last partial frame to
// the actual recording. A synthesized pause has code zero. Missing timing
// falls back to analysis of the signal, never to a different role's clock.
export function isolatedSpeechClock(raw:Uint8Array,pcm:Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>,fps:number){
  const take=readPiperTake(raw);
  if(!take||pcm.numberOfChannels!==1||!Number.isInteger(fps)||fps<1||fps>60||
    !Number.isInteger(pcm.sampleRate)||pcm.sampleRate<16000||pcm.sampleRate>192000||
    !Number.isSafeInteger(pcm.length)||pcm.length<1)return;
  const samples=pcm.getChannelData(0);
  if(!(samples instanceof Float32Array)||samples.length!==pcm.length||
    !corresponds(take,pcm.sampleRate,samples,0,pcm.length))return;
  const stride=pcm.sampleRate/fps;
  const codes=new Uint8Array(Math.ceil(pcm.length/stride));
  let cue=0;
  for(let f=0;f<codes.length;f++){
    const from=Math.floor(f*stride),to=Math.min(pcm.length,Math.ceil((f+1)*stride));
    const point=Math.floor((from+to-1)/2);
    while(cue+1<take.cues.length&&Math.round(take.cues[cue][0]*pcm.sampleRate/take.sampleRate)<=point)cue++;
    codes[f]=take.cues[cue][1];
  }
  return codes;
}
