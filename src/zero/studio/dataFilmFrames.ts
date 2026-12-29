import { graphicCue, parseDataFilmIdea } from '../../../lib/dataFilm.mjs';
import type { VideoRenderOptions } from '../../../lib/localVideoCompositor.ts';
import { createVideoChunkSink } from '../../../lib/videoChunkSink.ts';
import { VIDEO_EXPORT_FPS, type VideoFramePlanEntry } from '../../../lib/videoFramePlan.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import { MAX_VIDEO_DURATION_SEC } from '../../../server/filmLimits.ts';
import type { StreamTargetChunk } from 'mediabunny';

/**
 * Frame-addressed encoding is deliberately narrow. Every scene must still
 * represent the corresponding authored graphic. Never discard an added
 * clip, cue, voice, soundtrack, subtitle, or provenance requirement.
 */
export function isExactSilentDataFilm(options: VideoRenderOptions): boolean {
  const { scenes, dataFilmSource } = options;
  if (!dataFilmSource || !scenes.length || options.requireMp4 !== true || options.includeSceneVoiceovers !== false ||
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

interface FrameSequence {
  plan: readonly VideoFramePlanEntry[];
  signal: AbortSignal;
  paint: (sceneIndex: number, localFrame: number) => void;
  progress?: (percent: number, label: string) => void;
}

/** Source time comes from the same cumulative frame plan as the recorder.
 * A slow encoder increases wall-clock time, never the number of skipped frames. */
export async function writeGraphicFrames(
  { plan, signal, paint, progress }: FrameSequence,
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
      paint(scene, frame);
      signal.throwIfAborted();
      await add(index / fps, 1 / fps, frame === 0);
      signal.throwIfAborted();
      index++;
      if (index % 12 === 0 || frame === entry.frameCount - 1) {
        progress?.(Math.round(10 + 87 * index / total), `Datenfilm · Bild ${index} von ${total}`);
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
 * single-track ISO sample table reservation fits inside 2 MiB.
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
    complete(tail: Blob) {
      if (!size || tail.size !== Math.max(0, size - prefix.length)) throw Error('Unvollständige MP4-Daten.');
      return new Blob([prefix.subarray(0, Math.min(size, prefix.length)), tail], {type:'video/mp4'});
    },
  };
}

/** Undefined means the local AVC configuration was unavailable before
 * recording. A failed or interrupted encode is never silently retried. */
export async function encodeGraphicFrames(
  canvas: HTMLCanvasElement, bitrate: number, sequence: FrameSequence,
): Promise<Blob | undefined> {
  const { signal } = sequence;
  signal.throwIfAborted();
  const { canEncodeVideo, CanvasSource, Output, Mp4OutputFormat, StreamTarget } = await import('mediabunny');
  signal.throwIfAborted();
  // Baseline AVC at level 4.0 fits 1080p24 and avoids reordered frames.
  const config = { fullCodecString: 'avc1.420028', bitrate, latencyMode: 'quality' as const };
  const supported = await canEncodeVideo('avc', {
    ...config, width: canvas.width, height: canvas.height, frameRate: VIDEO_EXPORT_FPS,
  }).catch(() => false);
  signal.throwIfAborted();
  if (!supported) return undefined;
  const sink = await createVideoChunkSink('video/mp4', signal);
  let output: InstanceType<typeof Output> | undefined;
  let cancel: Promise<void> | undefined;
  const abort = () => {
    cancel ??= Promise.allSettled([output?.cancel(), sink.abort()]).then(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const source = new CanvasSource(canvas, { codec: 'avc', ...config, keyFrameInterval: 2 });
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
    await output.start();
    await writeGraphicFrames(sequence, (time, duration, keyFrame) => source.add(time, duration, keyFrame ? { keyFrame } : undefined));
    await output.finalize();
    signal.throwIfAborted();
    const blob = target.complete(await sink.finalize());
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
