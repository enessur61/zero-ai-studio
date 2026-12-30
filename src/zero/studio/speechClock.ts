import type { ProjectAsset, FilmSpeechTurn } from '../../types/zero.ts';
import { castAudioDigest, readCastTimeline, type CastTimeline } from '../../../lib/castTimeline.mjs';
import { matchesLocalRoleTake } from '../memory/localCast.ts';
import { resolveLinkedRoleTake } from '../memory/roleTakeIdentity.ts';
import { piperTakeFromUrl, type PiperTake } from './piperTake.mjs';

type Voice = Pick<AudioBuffer,'sampleRate'|'numberOfChannels'|'length'|'getChannelData'>;

// A recording's duration information is useful only at the offset of that same
// recording in the final mix. Compare waveform samples over the entire line,
// allowing gain changes, PCM rounding, fades and decoder sample-rate conversion.
// This correspondence check supplements (and never replaces) the two digests.
function corresponds(take: PiperTake, rate: number, mix: Float32Array, start: number, end: number) {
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
