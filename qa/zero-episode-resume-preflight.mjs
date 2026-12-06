// Read-only handoff for the existing verified historical episode, not a provider runner.
import { readFile, lstat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fitDecodedVoiceTiming, hasUsableVoiceSignal, assertCompleteVoiceTiming } from '../lib/videoAudioMix.ts';
const PLAN_HASH = '231dd9b54676309c2dcd1c891c273af77563dfc10c93b10f052bc21311b0eebd';
const EPISODE = 'zero-die-nachricht-80-v2';
const sha = data => createHash('sha256').update(data).digest('hex');
if (process.argv.length !== 3) throw Error('Provide exactly one extracted checkpoint directory. No files are modified.');
const dir = resolve(process.argv[2]);
const shots = JSON.parse(await readFile(new URL('./zero-episode-plan.json', import.meta.url), 'utf8'));
if (sha(JSON.stringify(shots)) !== PLAN_HASH || shots.reduce((n,s)=>n+s.durationSec,0)!==80) throw Error('Original episode plan mismatch');
async function readBounded(name, max) {
  const path = join(dir,name), stat = await lstat(path);
  if (!stat.isFile() || stat.size<=0 || stat.size>max) throw Error('Invalid checkpoint file: '+name);
  const data = await readFile(path);
  if(data.length!==stat.size) throw Error('Checkpoint changed: '+name);
  return data;
}
const manifest = JSON.parse(await readBounded('manifest.json',128*1024));
if(manifest.episodeId!==EPISODE || manifest.planHash!==PLAN_HASH || !manifest.shots || typeof manifest.shots!=='object' || Array.isArray(manifest.shots)) throw Error('Checkpoint identity mismatch');
function pcm16(bytes) {
  if(bytes.length<44 || bytes.toString('ascii',0,4)!=='RIFF' || bytes.toString('ascii',8,12)!=='WAVE' || bytes.readUInt32LE(4)+8!==bytes.length) throw Error('Invalid WAV');
  let fmt, data, p=12;
  while(p+8<=bytes.length){
    const kind=bytes.toString('ascii',p,p+4), size=bytes.readUInt32LE(p+4), start=p+8, end=start+size;
    if(end+(size%2)>bytes.length) throw Error('Truncated WAV chunk');
    if(kind==='fmt '){ if(fmt||size<16)throw Error('Invalid WAV format'); fmt={format:bytes.readUInt16LE(start),channels:bytes.readUInt16LE(start+2),rate:bytes.readUInt32LE(start+4),byteRate:bytes.readUInt32LE(start+8),align:bytes.readUInt16LE(start+12),bits:bytes.readUInt16LE(start+14)}; }
    if(kind==='data'){if(data)throw Error('Duplicate WAV data');data=bytes.subarray(start,end);}
    p=end+size%2;
  }
  if(p!==bytes.length||!fmt||!data?.length||fmt.format!==1||fmt.bits!==16||fmt.channels<1||fmt.channels>2||fmt.rate<8000||fmt.rate>48000||fmt.align!==fmt.channels*2||fmt.byteRate!==fmt.rate*fmt.align||data.length%fmt.align) throw Error('Unsupported or invalid PCM WAV');
  const length=data.length/fmt.align, channels=Array.from({length:fmt.channels},()=>new Float32Array(length));
  for(let i=0;i<length;i++)for(let c=0;c<fmt.channels;c++)channels[c][i]=data.readInt16LE(i*fmt.align+c*2)/32768;
  return {duration:length/fmt.rate,sampleRate:fmt.rate,length,numberOfChannels:fmt.channels,getChannelData:c=>channels[c]};
}
const known=new Set(shots.map(s=>s.id)), saved=new Map();
for(const [id,entry] of Object.entries(manifest.shots)) {
  if(!known.has(id)||!entry||typeof entry!=='object'||Array.isArray(entry))throw Error('Unknown shot');
  for(const [kind,meta] of Object.entries(entry)) {
    if(!['voice','mix','raw','clip'].includes(kind))throw Error('Unknown media kind');
    const audio=kind==='voice'||kind==='mix', name=id+'-'+kind+(audio?'.wav':'.mp4');
    if(meta?.name!==name || !Number.isSafeInteger(meta.bytes)||! /^[a-f0-9]{64}$/.test(meta.sha256))throw Error('Invalid media metadata: '+name);
    const bytes=await readBounded(name,audio?16*1024*1024:100*1024*1024);
    if(bytes.length!==meta.bytes||sha(bytes)!==meta.sha256)throw Error('Media integrity mismatch: '+name);
    // Container check here is not a new codec or decoder acceptance.
    if(!audio&&(bytes.length<12||bytes.toString('ascii',4,8)!=='ftyp'))throw Error('Invalid MP4 signature: '+name);
    saved.set(id+':'+kind,audio?pcm16(bytes):{bytes:bytes.length});
  }
}
let start=0;
const report=shots.map(shot=>{
  const {id,durationSec}=shot;
  const voice=saved.get(id+':voice'),mix=saved.get(id+':mix');
  const timing = mix ? fitDecodedVoiceTiming(mix,80,start,durationSec) : undefined;
  let mixFits=false;
  if(timing){try{assertCompleteVoiceTiming(timing,true,id);mixFits=hasUsableVoiceSignal(mix,timing);}catch{}}
  const originalVoiceTiming=voice?fitDecodedVoiceTiming(voice,80,start,durationSec):undefined;
  const clip=Boolean(saved.get(id+':clip')),raw=Boolean(saved.get(id+':raw'));
  // Existing media is never deleted or assigned a new production signature.
  const next=clip?(mixFits&&voice?'reuse-review':'review-existing-media'):!voice?'missing-voice':!mix?'missing-mix':!mixFits?'review-existing-mix':raw?'review-raw':'missing-clip';
  const r={id,startSec:start,durationSec,speaker:shot.speaker,voice:shot.voice,plannedModel:shot.speaker==='elena'?'ltx25audio':'ltx23',storedVoice:Boolean(voice),storedMix:Boolean(mix),storedClip:clip,storedRaw:raw,originalVoiceSec:voice?.duration,mixSec:mix?.duration,mixFits,timing,originalVoiceTiming,next};
  start+=durationSec;return r;
});
console.log(JSON.stringify({episodeId:EPISODE,planHash:PLAN_HASH,verifiedMedia:saved.size,plannedSec:80,storedClipCoverageSec:report.filter(r=>r.storedClip).reduce((n,r)=>n+r.durationSec,0),missingVoices:report.filter(r=>!r.storedVoice).map(r=>r.id),missingClips:report.filter(r=>!r.storedClip).map(r=>r.id),nextMissing:report.find(r=>!r.storedClip)?.id,report,limitations:['Read-only local preflight. No provider requests, no new media, no permission to transmit references.','Existing clip hashes are verified, but clip duration, quality and lip sync require separate acceptance.','No automatic binding to a current Studio project or production signature.']},null,2));
