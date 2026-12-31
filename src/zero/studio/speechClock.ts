import type { ProjectAsset, FilmSpeechTurn } from '../../types/zero.ts';
import { castAudioDigest, readCastTimeline, type CastTimeline } from '../../../lib/castTimeline.mjs';
import { isLocalVoice, matchesLocalRoleTake } from '../memory/localCast.ts';
import { embeddedStudioWav, readStudioPcmWav } from '../../../lib/localAudioEditor.ts';
import { resolveLinkedRoleTake } from '../memory/roleTakeIdentity.ts';
import { piperTakeFromUrl } from './piperTake.mjs';
import { corresponds } from './speechMatch.ts';

type Voice = Pick<AudioBuffer,'sampleRate'|'numberOfChannels'|'length'|'getChannelData'>;

/** eSpeak has no phoneme duration map. Only permit an energy comparison
 * when this very take starts at the original mix offset. The mixer can
 * shorten a quiet tail. Do not realign a clipped onset or a missing word. */
export async function confirmedLocalLine(turn:FilmSpeechTurn, voice:unknown, assets:readonly ProjectAsset[],
  pcm:Float32Array,rate:number,start:number,end:number,signal:AbortSignal) {
  signal.throwIfAborted();
  if(!isLocalVoice(voice)||voice==='de'||turn.speakerId==='narrator'||!turn.audioAssetId||
     !Number.isInteger(rate)||rate<16000||rate>48000||!Number.isInteger(start)||start<0||
     !Number.isInteger(end)||end>pcm.length||end-start<rate*.15)return false;
  const asset=resolveLinkedRoleTake(assets,turn);
  if(!asset||!matchesLocalRoleTake(asset,turn,voice)||asset.url.length>3*1024*1024)return false;
  const digest=await castAudioDigest(asset.url);
  signal.throwIfAborted();
  if(!digest||asset.audioDigest!==digest)return false;
  let wave;
  try { wave=await readStudioPcmWav(embeddedStudioWav(asset.url)); }
  catch { signal.throwIfAborted();return false; }
  signal.throwIfAborted();
  const length=Math.round((end-start)*22050/rate);
  if(wave.sampleRate!==22050||wave.channels.length!==1||wave.frames<length||
      wave.frames-length>22050*.65)return false;
  const samples=wave.channels[0];
  if(samples.subarray(length).some(x=>Math.abs(x)>.005))return false;
  return corresponds({sampleRate:22050,length,sample:i=>samples[i]},rate,pcm,start,end);
}

/** Only for an already verified local mono role mix. Each byte carries both
 * the original turn number and the shape. Zero means no evidence, including
 * ambiguous WSOLA overlaps. A known pause has a distinct, nonzero byte. */
export async function bindSpeechClock(clock:CastTimeline, turns:readonly FilmSpeechTurn[],
                                      assets:readonly ProjectAsset[], pcm:Voice, signal?:AbortSignal) {
  signal?.throwIfAborted();
  const timeline=readCastTimeline(clock,turns);
  if (!timeline || timeline.sampleRate!==pcm.sampleRate || timeline.totalSamples!==pcm.length ||
      pcm.numberOfChannels!==1) return;
  const samples=pcm.getChannelData(0);
  if (!(samples instanceof Float32Array) || samples.length!==pcm.length) return;
  let codes:Uint8Array | undefined;
  for (const [index,span] of timeline.spans.entries()) {
    if (span.speakerId==='narrator' || !turns[index].audioAssetId) continue;
    const asset=resolveLinkedRoleTake(assets, turns[index]);
    if (!asset || !matchesLocalRoleTake(asset,turns[index],'thorsten')) continue;
    const take=piperTakeFromUrl(asset.url);
    if (!take || !corresponds(take,pcm.sampleRate,samples,span.startSample,span.endSample)) continue;
    const digest=await castAudioDigest(asset.url);
    signal?.throwIfAborted();
    if (!digest || digest!==asset.audioDigest) continue;
    codes ??= new Uint8Array(pcm.length);
    let at=span.startSample;
    for (const [end,code] of take.cues) {
      const stop=end===take.length ? span.endSample
        : Math.min(span.endSample,span.startSample+Math.round(end*pcm.sampleRate/take.sampleRate));
      codes.fill(((index+1)<<4) | (code+1),at,stop);
      at=stop;
    }
  }
  return codes;
}
