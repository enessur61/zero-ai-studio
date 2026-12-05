import { linkedRoleTakeMatches } from '../src/zero/memory/roleTakeIdentity.ts';
import { canSynthesizeUnboundTurn } from './localVoiceFallback.ts';
import type { FilmSpeechTurn, ProjectAsset } from '../src/types/zero.ts';
import { CAST_VOICE_MODEL, type GeminiCastVoice } from './sceneSpeech.ts';
import { audioBufferToWavBlob } from './localAudioSynth.ts';
import { fitVideoVoiceTiming, hasUsableVoiceSignal, voiceCaptionWindow } from './videoAudioMix.ts';
import { inspectVoiceBuffer, inspectVoicePcm } from './voicePcmQuality.ts';

export function audioFileDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Die Sprachaufnahme konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function variation(samples: Float32Array): number {
  let high = -Infinity, low = Infinity;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) continue;
    high = Math.max(high, sample);
    low = Math.min(low, sample);
  }
  return high - low;
}

/** Brief, authored speech boundaries keep replies natural without long silent gaps. */
export function castGapSeconds(previous: FilmSpeechTurn, next: FilmSpeechTurn): number {
  if (previous.speakerId === next.speakerId) return 0.1;
  return /[?!…][»”’"]?$/u.test(previous.text.trim()) ? 0.22 : 0.16;
}

export async function renderFilmCast(
  turns: readonly FilmSpeechTurn[],
  assets: readonly ProjectAsset[],
  context: Pick<BaseAudioContext, 'createBuffer' | 'sampleRate'>,
  decode: (url: string, signal?: AbortSignal) => Promise<AudioBuffer>,
  narrate: (text: string, signal?: AbortSignal) => Promise<string>,
  speakerLabel: (id: string) => string,
  signal?: AbortSignal,
  synthesizeRole?: (text: string, voice: GeminiCastVoice, signal: AbortSignal | undefined, speakerId: string) => Promise<string>,
  localRoleFallback = false,
) {
  const sources = turns.map(turn => {
    if (canSynthesizeUnboundTurn(turn, Boolean(synthesizeRole), localRoleFallback)) return undefined;
    const asset = assets.find(item => item.id === turn.audioAssetId && item.type === 'audio');
    if (!asset) throw new Error(`Aufnahme fehlt für ${speakerLabel(turn.speakerId)}: „${turn.text.slice(0, 65)}“.`);
    if (!linkedRoleTakeMatches(asset, turn)) throw new Error(`Aufnahme passt nicht zur Rolle oder zum Text von ${speakerLabel(turn.speakerId)}. Bitte die passende Aufnahme zuordnen.`);
    return asset.url;
  });
  const clips: Float32Array[] = new Array(turns.length);
  const gaps = turns.map((turn, index) => index ? Math.round(context.sampleRate * castGapSeconds(turns[index - 1], turn)) : 0);
  const peakGains: number[] = new Array(turns.length);
  let length = gaps.reduce((sum, gap) => sum + gap, 0);
  async function prepareClip(index: number, url: string) {
    signal?.throwIfAborted();
    const turn = turns[index];
    const audio = await decode(url, signal);
    signal?.throwIfAborted();
    if (audio.sampleRate !== context.sampleRate || audio.duration > 90 || !hasUsableVoiceSignal(audio)) {
      throw new Error(`Ungültige oder stumme Aufnahme für ${speakerLabel(turn.speakerId)}.`);
    }
    inspectVoiceBuffer(audio);
    const timing = fitVideoVoiceTiming(audio.duration, audio.duration, 0, audio.duration);
    const { startSec, endSec } = voiceCaptionWindow(audio, timing);
    const from = Math.max(0, Math.floor((startSec - 0.035) * audio.sampleRate));
    const to = Math.min(audio.length, Math.ceil((endSec + 0.045) * audio.sampleRate));
    const clip = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel).subarray(from, to))
      .reduce((loudest, candidate) => variation(candidate) > variation(loudest) ? candidate : loudest);
    if (variation(clip) < 0.002) throw new Error(`Kein hörbares Sprachsignal für ${speakerLabel(turn.speakerId)}.`);
    length += clip.length;
    if (length > Math.min(context.sampleRate * 90, (12 * 1024 * 1024 - 44) / 2)) throw new Error('Der Rollenmix ist länger als 90 Sekunden. Bitte die Szene teilen.');
    clips[index] = clip;
    peakGains[index] = inspectVoicePcm([clip]).gain;
  }
  // Validate and retain every linked take before requesting missing speech.
  // A failed archive read is not permission to synthesize a replacement.
  for (const [index, url] of sources.entries()) {
    if (url !== undefined) await prepareClip(index, url);
  }
  for (const [index, turn] of turns.entries()) {
    signal?.throwIfAborted();
    if (sources[index] !== undefined) continue;
    const url = turn.geminiVoice && synthesizeRole
      ? await synthesizeRole(turn.text, turn.geminiVoice, signal, turn.speakerId)
      : await narrate(turn.text, signal);
    await prepareClip(index, url);
  }
  signal?.throwIfAborted();
  const output = context.createBuffer(1, length, context.sampleRate);
  const samples = output.getChannelData(0);
  let cursor = 0;
  for (const [index, clip] of clips.entries()) {
    cursor += gaps[index];
    samples.set(clip, cursor);
    const peakGain = peakGains[index];
    if (peakGain < 1) for (let i = 0; i < clip.length; i++) samples[cursor + i] *= peakGain;
    // De-click each independent take at its edges, without changing its duration
    // or altering the original recording in the project archive.
    const fade = Math.min(Math.floor(clip.length / 4), Math.max(1, Math.round(context.sampleRate * 0.005)));
    for (let i = 0; i < fade; i++) {
      const gain = i / fade;
      samples[cursor + i] *= gain;
      samples[cursor + clip.length - 1 - i] *= gain;
    }
    cursor += clip.length;
  }
  const audioDataUrl = await audioFileDataUrl(audioBufferToWavBlob(output));
  signal?.throwIfAborted();
  return { audioDataUrl, modelUsed: CAST_VOICE_MODEL };
}
