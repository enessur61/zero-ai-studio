import { readCastTimeline, verifyCastTimeline } from './castTimeline.mjs';
import { decodeVerifiedCastPcm } from './castPcmDecode.mjs';
import { CAST_VOICE_MODEL, castSpeechSignature, sceneSpeechText, type SceneSpeech } from './sceneSpeech.ts';
import { audioDrivenSceneFormat } from './directorVoiceTools.ts';
import { fitDecodedVoiceTiming, assertCompleteVoiceTiming } from './videoAudioMix.ts';
import { inspectVoiceBuffer, inspectVoicePcm } from './voicePcmQuality.ts';
import { audioBufferToWavBlob } from './localAudioSynth.ts';

type MixedScene = SceneSpeech & { characterIds?: readonly string[]; audioDataUrl?: string;
  voiceover?: { modelId: string; sourceText: string; castSignature?: string; castTimeline?: unknown } };

/** A new, explicitly required neural lip-sync route only. Keep the existing
 * sole-actor and optional separate-track paths/signatures unchanged. */
export function mixedActorId(scene: MixedScene): string | undefined {
  const actor = scene.characterIds?.length === 1 ? scene.characterIds[0] : undefined;
  const turns = scene.speechTurns;
  if (!actor || actor === 'narrator' || !/^[\w-]{1,100}$/u.test(actor) || !turns?.length || turns.length > 12 ||
      turns.some(t => !t.text.trim() || (t.speakerId !== actor && t.speakerId !== 'narrator')) ||
      !turns.some(t => t.speakerId === actor) || !turns.some(t => t.speakerId === 'narrator')) return undefined;
  return actor;
}

/** Only an explicitly required lip-sync intent may change the old mixed-role route. */
export function mixedActorRouteId(scene: MixedScene, required: boolean): string | undefined {
  return required ? mixedActorId(scene) : undefined;
}

/** An archive miss after exact signature lookup must not reinterpret a saved
 * mixed scene as permission for a replacement inference. */
export function assertMixedActorArchiveMiss(projectId: string, sceneId: string, assets: readonly {projectId: string; sceneId: string}[]): void {
  if (assets.some(asset => asset.projectId === projectId && asset.sceneId === sceneId)) {
    throw new Error('LTX Audio: vorhandener Szenenclip passt nicht zur exakten Schauspielerspur. Keine automatische Neuerzeugung.');
  }
}

/** Share the exact mixed-role source clock between preflight, animation WAV and
 * final playback. Keep the historical decoder when the context already runs at
 * the saved rate; otherwise use the existing hash-bound canonical PCM decoder.
 * Device output resampling happens only at playback, not before role masking. */
export async function decodeMixedActorSource(context: Pick<BaseAudioContext, 'createBuffer' | 'sampleRate'>, scene: MixedScene, decode: (url: string, signal?: AbortSignal) => Promise<AudioBuffer>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const turns = scene.speechTurns, voice = scene.voiceover, url = scene.audioDataUrl;
  if (!mixedActorId(scene) || !turns || !url || voice?.modelId !== CAST_VOICE_MODEL ||
      voice.castSignature !== castSpeechSignature(turns) || voice.sourceText !== sceneSpeechText(scene)) {
    throw new Error('LTX Audio: bestätigter Rollenmix mit Erzähler und sichtbarer Figur erforderlich.');
  }
  const timeline = readCastTimeline(voice.castTimeline, turns);
  if (timeline && timeline.sampleRate === context.sampleRate) {
    const buffer = await decode(url, signal);
    signal?.throwIfAborted();
    const verified = await verifyCastTimeline(timeline, turns, url, buffer);
    signal?.throwIfAborted();
    if (verified && buffer.sampleRate === timeline.sampleRate && buffer.length === timeline.totalSamples && buffer.numberOfChannels === 1) {
      return { buffer, timeline: verified };
    }
  } else if (timeline) {
    const native = await decodeVerifiedCastPcm(context, timeline, turns, url, signal);
    signal?.throwIfAborted();
    if (native) return native;
  }
  throw new Error('LTX Audio: exakter Rollen-Sampletakt fehlt. Keine Sprecherzuordnung geraten.');
}

function audibleRange(pcm: Float32Array, start: number, end: number, rate: number): boolean {
  let active = 0, low = Infinity, high = -Infinity;
  for (let i = start; i < end; i++) {
    const sample = pcm[i];
    if (Math.abs(sample) < 0.001) continue;
    active++;
    low = Math.min(low, sample); high = Math.max(high, sample);
    if (active >= Math.ceil(0.02 * rate) && high - low >= 0.002) return true;
  }
  return false;
}

/** Check actual archived mix identity and source sample clock before any clip
 * request. Never assign resampled or time-stretched samples to a speaker by
 * approximation. The original film audio and cast metadata remain immutable. */
export async function reviewMixedActorAudio(scene: MixedScene, input: AudioBuffer, frameDurationSec: number, clipDurationSec: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const actor = mixedActorId(scene), turns = scene.speechTurns, voice = scene.voiceover;
  const { rate, length } = audioDrivenSceneFormat(input, frameDurationSec, clipDurationSec);
  if (!actor || !turns || !scene.audioDataUrl || voice?.modelId !== CAST_VOICE_MODEL ||
      voice.castSignature !== castSpeechSignature(turns) || voice.sourceText !== sceneSpeechText(scene)) {
    throw new Error('LTX Audio: bestätigter Rollenmix mit Erzähler und sichtbarer Figur erforderlich.');
  }
  const timeline = await verifyCastTimeline(voice.castTimeline, turns, scene.audioDataUrl, input);
  signal?.throwIfAborted();
  if (!timeline || input.numberOfChannels !== 1 || timeline.sampleRate !== rate || timeline.totalSamples !== input.length) {
    throw new Error('LTX Audio: exakter Rollen-Sampletakt fehlt. Keine Sprecherzuordnung geraten.');
  }
  inspectVoiceBuffer(input);
  const fit = fitDecodedVoiceTiming(input, frameDurationSec, 0, frameDurationSec);
  assertCompleteVoiceTiming(fit, true, 'LTX Audio Rollenmix');
  if (fit.playbackRate !== 1) throw new Error('LTX Audio: gemischte Rollen benötigen natürliche Sprechgeschwindigkeit; bitte Schnittdauer passend planen.');
  const start = Math.floor((fit.sourceOffsetSec ?? 0) * rate);
  const count = Math.min(input.length - start, Math.round(fit.sourceDurationSec * rate));
  if (count < 1 || count > length) throw new Error('LTX Audio: vollständiger Rollenmix passt nicht in den Clip.');
  const pcm = input.getChannelData(0);
  const ranges = timeline.spans.filter(s => s.speakerId === actor).map(s => ({
    start: Math.max(start, s.startSample), end: Math.min(start + count, s.endSample),
  }));
  if (!ranges.length || ranges.some(s => s.end <= s.start || !audibleRange(pcm, s.start, s.end, rate))) {
    throw new Error('LTX Audio: hörbarer vollständiger Schauspieler-Take nicht bestätigt.');
  }
  const gain = inspectVoicePcm([pcm], start, start + count).gain;
  signal?.throwIfAborted();
  return { rate, length, start, ranges, gain };
}

/** The animation input keeps only the actor's samples on the existing film
 * clock; narrator, pauses and clip padding are digital silence. The final
 * compositor continues to use the original full cast mix. */
export async function buildMixedActorAudioWav(context: Pick<BaseAudioContext, 'createBuffer'>, scene: MixedScene, input: AudioBuffer, frameDurationSec: number, clipDurationSec: number, signal?: AbortSignal): Promise<Blob> {
  const { rate, length, start, ranges, gain } = await reviewMixedActorAudio(scene, input, frameDurationSec, clipDurationSec, signal);
  signal?.throwIfAborted();
  const output = context.createBuffer(1, length, rate);
  if (output.sampleRate !== rate || output.length !== length || output.numberOfChannels !== 1) throw new Error('LTX Audio: Ausgabe-Sampletakt stimmt nicht überein.');
  const pcm = input.getChannelData(0), target = output.getChannelData(0);
  if (target.length !== length) throw new Error('LTX Audio: ungültiger Ausgabepuffer.');
  for (const range of ranges) {
    signal?.throwIfAborted();
    const offset = range.start - start;
    target.set(pcm.subarray(range.start, range.end), offset);
    if (gain < 1) for (let i = offset; i < offset + range.end - range.start; i++) target[i] *= gain;
  }
  signal?.throwIfAborted();
  return audioBufferToWavBlob(output);
}
