import { graphicCue, parseDataFilmIdea } from '../../../lib/dataFilm.mjs';
import type { VideoRenderOptions } from '../../../lib/localVideoCompositor.ts';
import { createVideoChunkSink } from '../../../lib/videoChunkSink.ts';
import { VIDEO_EXPORT_FPS, type VideoFramePlanEntry } from '../../../lib/videoFramePlan.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import { MAX_VIDEO_DURATION_SEC } from '../../../server/filmLimits.ts';
import type { StreamTargetChunk } from 'mediabunny';
import { MAX_SPOKEN_FRAME_SECONDS } from '../evolution/exportReadiness.ts';
import { interleaveSpokenStart } from './spokenStart.ts';

/**
 * Frame-addressed encoding is deliberately narrow. Every scene must still
 * represent the corresponding authored graphic. Never discard an added
 * clip, cue, voice, soundtrack, subtitle, or provenance requirement.
 */
export function isExactSilentDataFilm(options: VideoRenderOptions): boolean {
  const { scenes, dataFilmSource } = options;
  if (options.spokenStoryboard || !dataFilmSource || !scenes.length || options.requireMp4 !== true || options.includeSceneVoiceovers !== false ||
      options.requireSceneVoiceovers || options.requireFullSceneClips || options.requireSceneStills ||
      options.audioUrl || options.expectedMusicSource || options.expectedSourceAudio || options.audioProvenanceProjectId ||
      options.reviewedClipBytes || options.reviewedClipProjectId || options.requiredMixedActorLipSync || options.requiredMixedActorSceneIds) return false;
  try {
    const film = parseDataFilmIdea(dataFilmSource, scenes.reduce((sum, scene) => sum + scene.durationSec, 0));
    if (!film || film.format !== options.aspectRatio || (film.resolution && film.resolution !== options.requestedResolution) ||
        film.shots.length !== scenes.length) return false;
    return film.shots.every((shot, index) => {
      const scene = scenes[index];
      return !shot.narration && shot.durationSec === scene.durationSec && scene.videoPrompt === graphicCue(shot.graphic) &&
        scene.cameraMovement === 'Statisch' && !scene.characterIds.length && !scene.imagePrompt &&
        !scene.imageUrl && !scene.videoUrl && !scene.audioDataUrl && !scene.soundCue && !scene.voiceover &&
        !scene.speechTurns?.length && !scene.narrationText && !scene.dialogueText && !scene.subtitleText;
    });
  } catch { return false; }
}

// A spoken Director storyboard may contain authored scene sounds, but
// never replace a clip, an image, a score or an approved source by a drawing.
export function isSpokenStoryboard(options: VideoRenderOptions): boolean {
  const { scenes } = options;
  return options.spokenStoryboard === true && !options.dataFilmSource && options.requireMp4 === true &&
    options.requireSceneVoiceovers === true && options.includeSceneVoiceovers === true &&
    !options.requireFullSceneClips && !options.requireSceneStills && !options.allowOwnServerCpuMp4 &&
    !options.audioUrl && !options.expectedMusicSource && !options.expectedSourceAudio && !options.audioProvenanceProjectId &&
    !options.reviewedClipBytes && !options.reviewedClipProjectId && !options.requiredMixedActorLipSync &&
    !options.requiredMixedActorSceneIds && scenes.length > 0 &&
    scenes.every(scene => !scene.imageUrl && !scene.videoUrl && scene.durationSec > 0 &&
      scene.audioDataUrl?.startsWith('data:audio/wav;base64,')) &&
    scenes.reduce((sum, scene) => sum + scene.durationSec, 0) <= MAX_SPOKEN_FRAME_SECONDS;
}

interface FrameSequence {
  plan: readonly VideoFramePlanEntry[];
  signal: AbortSignal;
  /** Optional bounded input decode. A drawing can be released again after
   * paint. Do not fetch or decode the whole sequence before encoding. */
  prepare?: (sceneIndex: number, localFrame: number) => Promise<void>;
  paint: (sceneIndex: number, localFrame: number) => void;
  progress?: (percent: number, label: string) => void;
  label?: string;
}

/** Source time comes from the same cumulative frame plan as the recorder.
 * A slow encoder increases wall-clock time, never the number of skipped frames. */
export async function writeGraphicFrames(
  { plan, signal, prepare, paint, progress, label = 'Datenfilm' }: FrameSequence,
  add: (timestamp: number, duration: number, keyFrame: boolean) => Promise<void>,
) {
  const fps = VIDEO_EXPORT_FPS;
  const total = plan.reduce((sum, entry) => sum + entry.frameCount, 0);
  if (!total || total > fps * MAX_VIDEO_DURATION_SEC ||
      plan.some(({frameCount}) => !Number.isSafeInteger(frameCount) || frameCount < 1)) {
    throw Error('Ungültiger Bildplan für den Datenfilm.');
  }
  let index = 0;
  for (const [scene, entry] of plan.entries()) {
    for (let frame = 0; frame < entry.frameCount; frame++) {
      signal.throwIfAborted();
      if(prepare){await prepare(scene,frame);signal.throwIfAborted();}
      paint(scene, frame);
      signal.throwIfAborted();
      await add(index / fps, 1 / fps, frame === 0);
      signal.throwIfAborted();
      index++;
      if (index % 12 === 0 || frame === entry.frameCount - 1) {
        progress?.(Math.round(10 + 87 * index / total), `${label} · Bild ${index} von ${total}`);
      }
    }
  }
  signal.throwIfAborted();
}

/**
 * WebKit may restart at zero when seeking inside a fragmented MP4. A
 * classic fast-start file writes its sample index back into a reserved
 * prefix. Keep only that prefix mutable, and append the rest to ZERO's
 * existing bounded OPFS/memory sink in order. With 28,800 frames the
 * single-track ISO sample table reservation fits inside 2 MiB, as
 * does the bounded two-track index for a 120 second spoken storyboard.
 */
export function createDataFilmTarget(append: (part: Blob) => Promise<void>) {
  const prefix = new Uint8Array(2 * 1024 * 1024);
  let size = 0;
  return {
    async write({ position, data }: StreamTargetChunk) {
      const end = position + data.byteLength;
      if (!Number.isSafeInteger(position) || position < 0 || end > MAX_VIDEO_EXPORT_BYTES) {
        throw Error('Ungültiger MP4-Schreibbereich im Datenfilm.');
      }
      if (end > prefix.length && Math.max(position, prefix.length) !== Math.max(size, prefix.length)) {
        throw Error('Der Datenfilm enthält eine Lücke oder einen rückwärts geschriebenen Medienblock.');
      }
      const head = Math.min(data.byteLength, Math.max(0, prefix.length - position));
      if (head) prefix.set(data.subarray(0, head), position);
      if (head < data.byteLength) await append(new Blob([data.subarray(head)]));
      size = Math.max(size, end);
    },
    complete(tail: Blob, spoken = false) {
      if (!size || tail.size !== Math.max(0, size - prefix.length)) throw Error('Unvollständige MP4-Daten.');
      const head = prefix.subarray(0, Math.min(size, prefix.length));
      const movie = new Blob([head, tail], {type:'video/mp4'});
      return spoken ? interleaveSpokenStart(head, movie) : movie;
    },
  };
}

const sampleRate = 48_000;
const audioBitrate = 128_000;
const avcConfig = (bitrate: number) => ({ fullCodecString: 'avc1.420028', bitrate, latencyMode: 'quality' as const });

async function supportsAvc(canvas: HTMLCanvasElement, bitrate: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const { canEncodeVideo } = await import('mediabunny');
  signal.throwIfAborted();
  const supported = await canEncodeVideo('avc', {
    ...avcConfig(bitrate), width: canvas.width, height: canvas.height, frameRate: VIDEO_EXPORT_FPS,
  }).catch(() => false);
  signal.throwIfAborted();
  return supported;
}

/** Undefined means the configuration was unavailable before recording.
 * A failed or interrupted encode is never silently retried. */
export async function encodeGraphicFrames(
  canvas: HTMLCanvasElement, bitrate: number, sequence: FrameSequence,
): Promise<Blob | undefined> {
  if (await supportsAvc(canvas, bitrate, sequence.signal)) return encodeFrames(canvas, bitrate, sequence);
}

/** Keep all voice/SFX mixing in the compositor. Supply its nodes with one
 * destination whose length is an exact integer number of PCM samples. */
export async function prepareSpokenFrames(
  canvas: HTMLCanvasElement, bitrate: number, frameCount: number, signal: AbortSignal,
) {
  if (!Number.isSafeInteger(frameCount) || frameCount < 1 || frameCount > VIDEO_EXPORT_FPS * MAX_SPOKEN_FRAME_SECONDS ||
      !await supportsAvc(canvas, bitrate, signal)) return undefined;
  const { canEncodeAudio } = await import('mediabunny');
  // WebKit can advertise AAC support yet emit overlapping packet timestamps
  // for offline PCM. Use the already bundled encoder's sample clock instead.
  await import('../../../lib/browserAacExport.ts');
  if (!await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate, bitrate: audioBitrate }).catch(() => false)) return undefined;
  signal.throwIfAborted();
  const mixer = new OfflineAudioContext(2, frameCount * (sampleRate / VIDEO_EXPORT_FPS), sampleRate);
  return {
    mixer,
    async encode(sequence: Omit<FrameSequence, 'signal'>) {
      signal.throwIfAborted();
      if (sequence.plan.reduce((sum, entry) => sum + entry.frameCount, 0) !== frameCount) {
        throw Error('Bild- und Tonplan passen nicht zusammen.');
      }
      const mix = await mixer.startRendering();
      signal.throwIfAborted();
      if (mix.length !== mixer.length || mix.sampleRate !== sampleRate || mix.numberOfChannels !== 2) {
        throw Error('Der gesprochene Film hat keine vollständige Stereospur.');
      }
      return encodeFrames(canvas, bitrate, { ...sequence, label: 'Storyboard mit Ton', signal }, mix);
    },
  };
}

async function encodeFrames(
  canvas: HTMLCanvasElement, bitrate: number, sequence: FrameSequence, mix?: AudioBuffer,
): Promise<Blob> {
  const { signal } = sequence;
  signal.throwIfAborted();
  const { AudioBufferSource, CanvasSource, Output, Mp4OutputFormat, StreamTarget } = await import('mediabunny');
  signal.throwIfAborted();
  const sink = await createVideoChunkSink('video/mp4', signal);
  let output: InstanceType<typeof Output> | undefined;
  let cancel: Promise<void> | undefined;
  const abort = () => {
    cancel ??= Promise.allSettled([output?.cancel(), sink.abort()]).then(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const source = new CanvasSource(canvas, { codec: 'avc', ...avcConfig(bitrate), keyFrameInterval: 2 });
    const target = createDataFilmTarget(part => sink.append(part));
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'reserve' }),
      target: new StreamTarget(new WritableStream({
        write: async (chunk: StreamTargetChunk) => {
          signal.throwIfAborted();
          await target.write(chunk);
        },
      })),
    });
    output.addVideoTrack(source, { frameRate: VIDEO_EXPORT_FPS,
      maximumPacketCount: sequence.plan.reduce((sum, item) => sum + item.frameCount, 0) });
    const audio = mix ? new AudioBufferSource({ codec: 'aac', bitrate: audioBitrate }) : undefined;
    // AAC-LC packets carry 1024 samples. Reserve for encoder priming and padding.
    if (audio && mix) output.addAudioTrack(audio, { maximumPacketCount: Math.ceil(mix.length / 1024) + 8 });
    await output.start();
    await Promise.all([
      writeGraphicFrames(sequence, (time, duration, keyFrame) =>
        source.add(time, duration, keyFrame ? { keyFrame } : undefined)).then(() => source.close()),
      audio && mix ? audio.add(mix).then(() => audio.close()) : undefined,
    ]);
    await output.finalize();
    signal.throwIfAborted();
    const blob = target.complete(await sink.finalize(), Boolean(mix));
    signal.throwIfAborted();
    return blob;
  } catch (error) {
    abort();
    await cancel;
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
