import { graphicCue, parseDataFilmIdea } from '../../../lib/dataFilm.mjs';
import type { VideoRenderOptions } from '../../../lib/localVideoCompositor.ts';
import { createVideoChunkSink } from '../../../lib/videoChunkSink.ts';
import { VIDEO_EXPORT_FPS, type VideoFramePlanEntry } from '../../../lib/videoFramePlan.ts';
import { MAX_VIDEO_EXPORT_BYTES } from '../../../lib/videoValidation.ts';
import { MAX_VIDEO_DURATION_SEC } from '../../../server/filmLimits.ts';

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

/** Undefined means the local AVC configuration was unavailable before
 * recording. A failed or interrupted encode is never silently retried. */
export async function encodeGraphicFrames(
  canvas: HTMLCanvasElement, bitrate: number, sequence: FrameSequence,
): Promise<Blob | undefined> {
  const { signal } = sequence;
  signal.throwIfAborted();
  const { canEncodeVideo, CanvasSource, Output, Mp4OutputFormat, AppendOnlyStreamTarget } = await import('mediabunny');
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
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented' }),
      target: new AppendOnlyStreamTarget(new WritableStream({
        write: async (bytes: Uint8Array<ArrayBuffer>) => {
          signal.throwIfAborted();
          await sink.append(new Blob([bytes]));
        },
      })),
    });
    output.addVideoTrack(source, { frameRate: VIDEO_EXPORT_FPS });
    await output.start();
    await writeGraphicFrames(sequence, (time, duration, keyFrame) => source.add(time, duration, keyFrame ? { keyFrame } : undefined));
    await output.finalize();
    signal.throwIfAborted();
    const blob = await sink.finalize();
    signal.throwIfAborted();
    if (!blob.size || blob.size > MAX_VIDEO_EXPORT_BYTES) throw Error('Unzulässige Dateigröße des Datenfilms.');
    return blob.type === 'video/mp4' ? blob : blob.slice(0, blob.size, 'video/mp4');
  } catch (error) {
    abort();
    await cancel;
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
