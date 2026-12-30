import { assertDurableRoleTake } from './directorRoleScope.ts';
import { castMixSpans, castAudioDigest, readCastTimeline } from './castTimeline.mjs';
import { hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
import { mixVoiceTake } from './voicePerformance.ts';
import { castSpeechLevel, castRoleTrims } from './castLoudness.mjs';
import { compactCastGapSeconds, directedCastGapSeconds } from './castDialogueGap.mjs';
import { isNarratorDirection, type NarratorDirection } from './narratorDirection.ts';
import { resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { PIPER_ROLE_MODEL, piperTakeFromUrl } from '../src/zero/studio/piperTake.mjs';
import { canSynthesizeUnboundTurn } from './localVoiceFallback.ts';
import type { FilmSpeechTurn, ProjectAsset } from '../src/types/zero.ts';
import { CAST_VOICE_MODEL, type GeminiCastVoice } from './sceneSpeech.ts';
import { audioBufferToWavBlob } from './localAudioSynth.ts';
import { fitVideoVoiceTiming, hasUsableVoiceSignal, voiceCaptionWindow } from './videoAudioMix.ts';
import { inspectVoiceBuffer, inspectVoicePcm } from './voicePcmQuality.ts';

/** Bound the final audio handoff as well as synthesis. Cancellation is not
 * permission to discard an accepted provider job or regenerate its take. */
export async function audioFileDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(30_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const result = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    let settled = false;
    const finish = (error?: unknown, value?: string) => {
      if (settled) return;
      settled = true;
      active.removeEventListener('abort', aborted);
      reader.onload = reader.onerror = reader.onabort = null;
      if (error || !value) reject(error ?? new Error('Die Sprachaufnahme konnte nicht gelesen werden.'));
      else resolve(value);
    };
    const aborted = () => {
      finish(signal?.aborted ? signal.reason : new Error('Zeitlimit beim Lesen der Sprachaufnahme erreicht.'));
      try { reader.abort(); } catch { /* read already stopped */ }
    };
    reader.onload = () => finish(undefined, typeof reader.result === 'string' && hasAudioDataUrl(reader.result) ? reader.result : undefined);
    reader.onerror = () => finish(new Error('Die Sprachaufnahme konnte nicht gelesen werden.'));
    reader.onabort = () => finish(new DOMException('Spracherzeugung abgebrochen.', 'AbortError'));
    active.addEventListener('abort', aborted, { once: true });
    if (active.aborted) aborted();
    else {
      try { reader.readAsDataURL(blob); } catch (error) { finish(error); }
    }
  });
  signal?.throwIfAborted();
  if (deadline.aborted) throw new Error('Zeitlimit beim Lesen der Sprachaufnahme erreicht.');
  return result;
}

/** Rank only channels with a usable changing signal. Capped energy prevents
 * isolated outliers from winning over sustained speech. PCM was validated first. */
// A DC-biased microphone channel can otherwise outscore a clean quiet
// performance and turn the entire pause into apparent speech. Keep source
// buffers immutable and leave small offsets untouched.
export function centerCastChannel(samples: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  let total = 0;
  for (const sample of samples) total += sample;
  const offset = total / samples.length;
  if (Math.abs(offset) < 0.01) return samples;
  return samples.map(sample => sample - offset);
}

function speechEnergy(samples: Float32Array, sampleRate: number): number {
  let energy = 0, active = 0, high = -Infinity, low = Infinity;
  for (const sample of samples) {
    if (Math.abs(sample) < 0.001) continue;
    active++;
    high = Math.max(high, sample);
    low = Math.min(low, sample);
    energy += Math.min(1, sample * sample);
  }
  return active >= Math.ceil(0.02 * sampleRate) && high - low >= 0.002 ? energy : -1;
}

/** Punctuation and authored performance cues shape brief, bounded speech gaps. */
export function castGapSeconds(previous: FilmSpeechTurn, next: FilmSpeechTurn, direction?: NarratorDirection): number {
  return directedCastGapSeconds(previous, next, direction);
}

export async function renderFilmCast(
  turns: readonly FilmSpeechTurn[],
  assets: readonly ProjectAsset[],
  context: Pick<BaseAudioContext, 'createBuffer' | 'sampleRate'>,
  decode: (url: string, signal?: AbortSignal) => Promise<AudioBuffer>,
  narrate: (text: string, signal: AbortSignal | undefined, speakerId: string, direction?: NarratorDirection) => Promise<string>,
  speakerLabel: (id: string) => string,
  signal?: AbortSignal,
  synthesizeRole?: (text: string, voice: GeminiCastVoice, signal: AbortSignal | undefined, speakerId: string, direction?: NarratorDirection) => Promise<string>,
  localRoleFallback = false,
  performanceDirection?: (turn: FilmSpeechTurn) => NarratorDirection | undefined,
  balanceRoles = false,
  compactDialogue = false,
  roleContext?: {projectId:string;sceneId:string},
) {
  signal?.throwIfAborted();
  if (!Number.isInteger(context.sampleRate) || context.sampleRate < 8000 || context.sampleRate > 192000) {
    throw new Error('Ungültiger Rollen-Sampletakt.');
  }
  if (!Array.isArray(turns) || !turns.length || turns.length > 12 || Array.from(turns).some(turn => !turn ||
    typeof turn.speakerId !== 'string' || !/^[\w-]{1,100}$/u.test(turn.speakerId) || typeof turn.text !== 'string' || !turn.text.trim() ||
    (turn.performance !== undefined && !isNarratorDirection(turn.performance)))) throw new Error('Ungültige Sprecherrollen.');
  const sources: (string|undefined)[] = [];
  const timed = new Map<string,number>();
  for(const [turnIndex,turn] of turns.entries()){
    if (canSynthesizeUnboundTurn(turn, Boolean(synthesizeRole), localRoleFallback)) { sources.push(undefined); continue; }
    if (!assets.some(item => item.id === turn.audioAssetId && item.type === 'audio')) throw new Error(`Aufnahme fehlt für ${speakerLabel(turn.speakerId)}: „${turn.text.slice(0, 65)}“.`);
    const asset = resolveLinkedRoleTake(assets, turn);
    if (!asset) throw new Error(`Aufnahme passt nicht zur Rolle oder zum Text von ${speakerLabel(turn.speakerId)}. Bitte die passende Aufnahme zuordnen.`);
    await assertDurableRoleTake(asset,turn,roleContext&&{...roleContext,turnIndex},signal);
    if (asset.modelId === PIPER_ROLE_MODEL && !timed.has(asset.url)) {
      const take = piperTakeFromUrl(asset.url);
      if (!take || !asset.audioDigest || await castAudioDigest(asset.url) !== asset.audioDigest) {
        throw new Error('Die Thorsten-Aufnahme oder ihre Lautzeiten haben sich verändert.');
      }
      timed.set(asset.url,take.length*context.sampleRate/take.sampleRate);
      signal?.throwIfAborted();
    }
    sources.push(asset.url);
  }
  const clips: Float32Array[] = new Array(turns.length);
  const directions = turns.map(turn => turn.performance ?? performanceDirection?.(turn));
  const gaps = turns.map((turn, index) => index
    ? Math.round(context.sampleRate * (compactDialogue
      ? compactCastGapSeconds(turns[index - 1], turn, directions[index - 1])
      : castGapSeconds(turns[index - 1], turn, directions[index - 1])))
    : 0);
  const peakGains: number[] = new Array(turns.length);
  const levels: Array<number|undefined> = new Array(turns.length);
  let length = gaps.reduce((sum, gap) => sum + gap, 0);
  const archivedPcm = new Map<string, { clip: Float32Array; gain: number; level?:number }>();
  async function prepareClip(index: number, url: string, linked = false) {
    signal?.throwIfAborted();
    const turn = turns[index];
    let prepared = linked ? archivedPcm.get(url) : undefined;
    if (!prepared) {
      const audio = await decode(url, signal);
      signal?.throwIfAborted();
      if (audio.sampleRate !== context.sampleRate || !Number.isSafeInteger(audio.length) || audio.length < 1 ||
          !Number.isFinite(audio.duration) || audio.duration <= 0 || Math.abs(audio.duration * audio.sampleRate - audio.length) > 0.5) {
        throw new Error(`Ungültiger Rollen-Sampletakt für ${speakerLabel(turn.speakerId)}.`);
      }
      if (audio.duration > 90 || !hasUsableVoiceSignal(audio)) {
        throw new Error(`Ungültige oder stumme Aufnahme für ${speakerLabel(turn.speakerId)}.`);
      }
      inspectVoiceBuffer(audio);
      let best: ReturnType<AudioBuffer['getChannelData']> | undefined;
      let bestEnergy = -1;
      for (let channel = 0; channel < audio.numberOfChannels; channel++) {
        const samples = centerCastChannel(audio.getChannelData(channel));
        const energy = speechEnergy(samples, audio.sampleRate);
        if (energy > bestEnergy) { best = samples; bestEnergy = energy; }
      }
      if (!best) throw new Error(`Kein hörbares Sprachsignal für ${speakerLabel(turn.speakerId)}.`);
      const timing = fitVideoVoiceTiming(audio.duration, audio.duration, 0, audio.duration);
      const selected = best;
      const { startSec, endSec } = voiceCaptionWindow({
        sampleRate: audio.sampleRate, length: audio.length, numberOfChannels: 1,
        getChannelData: () => selected,
      }, timing);
      // Preserve the clock origin of takes with native phone durations.
      // All legacy recordings keep the existing edge trim.
      const preciseLength = timed.get(url);
      if (preciseLength !== undefined && Math.abs(preciseLength-audio.length)>3) {
        throw new Error('Die Lautzeiten der Thorsten-Aufnahme passen nicht zum dekodierten Ton.');
      }
      const from = preciseLength !== undefined ? 0 : Math.max(0, Math.floor((startSec - 0.035) * audio.sampleRate));
      const to = preciseLength !== undefined ? audio.length : Math.min(audio.length, Math.ceil((endSec + 0.045) * audio.sampleRate));
      const clip = selected.subarray(from, to);
      if (speechEnergy(clip, audio.sampleRate) < 0) throw new Error(`Kein hörbares Sprachsignal für ${speakerLabel(turn.speakerId)}.`);
      prepared = { clip, gain: inspectVoicePcm([clip]).gain,
        level:balanceRoles?castSpeechLevel(clip,audio.sampleRate):undefined };
      if (linked) archivedPcm.set(url, prepared);
    }
    length += prepared.clip.length;
    if (length > Math.min(context.sampleRate * 90, (12 * 1024 * 1024 - 44) / 2)) throw new Error('Der Rollenmix ist länger als 90 Sekunden. Bitte die Szene teilen.');
    clips[index] = prepared.clip;
    peakGains[index] = prepared.gain;
    levels[index] = prepared.level;
  }
  // Validate and retain every linked take before requesting missing speech.
  // Repeated exact archive links share read-only PCM within this mix only.
  // A failed archive read is not permission to synthesize a replacement.
  for (const [index, url] of sources.entries()) {
    if (url !== undefined) await prepareClip(index, url, true);
  }
  for (const [index, turn] of turns.entries()) {
    signal?.throwIfAborted();
    if (sources[index] !== undefined) continue;
    const url = turn.geminiVoice && synthesizeRole
      ? await synthesizeRole(turn.text, turn.geminiVoice, signal, turn.speakerId, directions[index])
      : await narrate(turn.text, signal, turn.speakerId, directions[index]);
    await prepareClip(index, url);
  }
  signal?.throwIfAborted();
  const output = context.createBuffer(1, length, context.sampleRate);
  if (output.sampleRate !== context.sampleRate || output.length !== length || output.numberOfChannels !== 1) {
    throw new Error('Rollenmix: Ausgabe-Sampletakt stimmt nicht überein.');
  }
  const samples = output.getChannelData(0);
  if (!(samples instanceof Float32Array) || samples.length !== length || clips.some(clip => clip.buffer === samples.buffer)) {
    throw new Error('Rollenmix: ungültiger Ausgabepuffer.');
  }
  // Preserve the clock's digital silence, even if a host supplies reused PCM.
  samples.fill(0);
  const spans = castMixSpans(turns, clips.map(clip=>clip.length), gaps);
  const trims=balanceRoles?castRoleTrims(turns,levels,peakGains,directions):undefined;
  for (const [index, clip] of clips.entries()) {
    const cursor = spans[index].startSample;
    mixVoiceTake(samples, cursor, clip, peakGains[index]*(trims?.[index]??1), directions[index]);
    // De-click each independent take at its edges, without changing its duration
    // or altering the original recording in the project archive.
    const fade = Math.min(Math.floor(clip.length / 4), Math.max(1, Math.round(context.sampleRate * 0.005)));
    for (let i = 0; i < fade; i++) {
      const gain = i / fade;
      samples[cursor + i] *= gain;
      samples[cursor + clip.length - 1 - i] *= gain;
    }
  }
  const audioDataUrl = await audioFileDataUrl(audioBufferToWavBlob(output), signal);
  signal?.throwIfAborted();
  const audioDigest=await castAudioDigest(audioDataUrl);
  signal?.throwIfAborted();
  const castTimeline=readCastTimeline({version:1,sampleRate:context.sampleRate,totalSamples:length,audioDigest,spans},turns);
  return { audioDataUrl, modelUsed: CAST_VOICE_MODEL, ...(castTimeline?{castTimeline}:{}) };
}
