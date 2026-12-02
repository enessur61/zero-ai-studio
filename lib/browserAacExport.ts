import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { AppendOnlyStreamTarget, BlobSource, Conversion, EncodedPacketSink, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, Output, type InputVideoTrack } from 'mediabunny';
import { createVideoChunkSink } from './videoChunkSink.ts';

registerAacEncoder();

async function copyRecorderVideo(track: InputVideoTrack, source: EncodedVideoPacketSource, signal: AbortSignal) {
  const [decoderConfig, firstTimestamp, endTimestamp, stats] = await Promise.all([
    track.getDecoderConfig(), track.getFirstTimestamp(), track.computeDuration(), track.computePacketStats(),
  ]);
  if (!decoderConfig) throw new Error('Dem Zwischenschnitt fehlt die H.264-Decoderkonfiguration.');
  const duration = (endTimestamp - firstTimestamp) / stats.packetCount;
  if (!(duration >= 1 / 120 && duration <= 0.25)) {
    throw new Error('Die H.264-Aufnahme besitzt keine gültige Bildrate.');
  }
  const packets = new EncodedPacketSink(track);
  let frame = 0;
  let previousTimestamp = -Infinity;
  for await (const packet of packets.packets()) {
    signal.throwIfAborted();
    // The local canvas recorder emits AVC in display order. Use even sample
    // spacing over its measured duration to avoid GOP boundary overlaps.
    const timestamp = firstTimestamp + frame * duration;
    if (packet.timestamp <= previousTimestamp || Math.abs(packet.timestamp - timestamp) > 0.25) {
      throw new Error('Die H.264-Aufnahme hat unregelmäßige Bildzeiten und konnte nicht sicher vertont werden.');
    }
    await source.add(packet.clone({ timestamp, duration }), frame === 0 ? { decoderConfig } : undefined);
    previousTimestamp = packet.timestamp;
    frame++;
  }
  if (frame !== stats.packetCount) throw new Error('Die H.264-Aufnahme enthält unvollständige Videoframes.');
  source.close();
}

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
