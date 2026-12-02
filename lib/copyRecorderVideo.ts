import { EncodedPacketSink, type EncodedPacket, type EncodedVideoPacketSource, type InputVideoTrack } from 'mediabunny';

export async function copyRecorderVideo(track: InputVideoTrack, source: EncodedVideoPacketSource, signal: AbortSignal) {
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
  let pending: EncodedPacket | undefined;
  // Canvas frames are not necessarily equally spaced. Keep their presentation
  // times and end each sample where the next one starts.
  async function writeSample(packet: EncodedPacket, end: number) {
    signal.throwIfAborted();
    const sampleDuration = end - packet.timestamp;
    if (!Number.isFinite(sampleDuration) || sampleDuration <= 0) {
      throw new Error('Die H.264-Aufnahme enthält ungültige oder ungeordnete Bildzeiten.');
    }
    await source.add(packet.clone({ duration: sampleDuration }), frame === 0 ? { decoderConfig: decoderConfig! } : undefined);
    frame++;
  }
  for await (const packet of packets.packets()) {
    signal.throwIfAborted();
    if (pending) await writeSample(pending, packet.timestamp);
    pending = packet;
  }
  if (pending) await writeSample(pending, endTimestamp);
  if (!frame || frame !== stats.packetCount) throw new Error('Die H.264-Aufnahme enthält unvollständige Videoframes.');
  source.close();
}
