import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { AppendOnlyStreamTarget, BlobSource, Conversion, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, Output } from 'mediabunny';
import { createVideoChunkSink } from './videoChunkSink.ts';

import { copyRecorderVideo } from './copyRecorderVideo.ts';

registerAacEncoder();

/** Re-encode the temporary Opus track while copying the already encoded AVC track. */
export async function exportMp4WithAac(blob: Blob, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const sink = await createVideoChunkSink('video/mp4', signal);
  const input = new Input({ source: new BlobSource(blob), formats: [MP4] });
  let conversion: Conversion | undefined;
  let output: Output | undefined;
  const abort = () => { void output?.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    if (!video || await video.getCodec() !== 'avc' || await audio?.getCodec() !== 'opus') {
      throw new Error('Der Zwischenschnitt muss H.264-Video und Opus-Audio enthalten.');
    }
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented' }),
      target: new AppendOnlyStreamTarget(new WritableStream({
        write: async (bytes: Uint8Array<ArrayBuffer>) => {
          signal.throwIfAborted();
          await sink.append(new Blob([bytes]));
        },
      })),
    });
    const videoSource = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(videoSource);
    conversion = await Conversion.init({
      input, output, tracks: 'primary', composable: true, trim: { start: 0 },
      video: { discard: true },
      audio: { codec: 'aac', bitrate: 128_000 },
      showWarnings: false,
    });
    signal.throwIfAborted();
    if (!conversion.isValid || conversion.utilizedTracks.length !== 1) {
      throw new Error('Der Browser konnte die Sprecher-Tonspur nicht nach AAC umwandeln.');
    }
    await output.start();
    await Promise.all([copyRecorderVideo(video, videoSource, signal), conversion.execute()]);
    signal.throwIfAborted();
    await output.finalize();
    signal.throwIfAborted();
    const result = await sink.finalize();
    signal.throwIfAborted();
    return result;
  } catch (error) {
    await output?.cancel().catch(() => {});
    await conversion?.cancel().catch(() => {});
    await sink.abort();
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    input.dispose();
  }
}
