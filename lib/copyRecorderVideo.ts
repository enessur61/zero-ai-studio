import { EncodedPacketSink, type EncodedPacket, type EncodedVideoPacketSource, type InputVideoTrack } from 'mediabunny';

// Default AVC time base of the fragmented MP4 muxer used by this export.
const VIDEO_TIMESCALE = 57_600;
const MAX_KEYFRAME_BOUNDARY_SHIFT = VIDEO_TIMESCALE / 24;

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
  const pending: Array<{ packet: EncodedPacket; time: number }> = [];
  const toTicks = (seconds: number) => Math.round(seconds * VIDEO_TIMESCALE);
  async function writeSample(sample: { packet: EncodedPacket; time: number }, end: number) {
    signal.throwIfAborted();
    const ticks = end - sample.time;
    if (!Number.isSafeInteger(ticks) || ticks <= 0) {
      throw new Error('Die H.264-Aufnahme enthält ungültige oder ungeordnete Bildzeiten.');
    }
    await source.add(sample.packet.clone({
      timestamp: sample.time / VIDEO_TIMESCALE,
      duration: ticks / VIDEO_TIMESCALE,
    }), frame === 0 ? { decoderConfig: decoderConfig! } : undefined);
    frame++;
  }
  for await (const packet of packets.packets()) {
    signal.throwIfAborted();
    const time = toTicks(packet.timestamp);
    const last = pending.at(-1);
    if (!Number.isSafeInteger(time) || (last && time <= last.time)) {
      throw new Error('Die H.264-Aufnahme enthält ungültige oder ungeordnete Bildzeiten.');
    }
    pending.push({ packet, time });
    if (pending.length < 3) continue;
    const [previous, boundary, next] = pending.slice(-3);
    if (next.packet.type === 'key' && boundary.packet.type !== 'key') {
      // The muxer may use the previous frame interval as a minimum duration
      // just before a keyframe. Balance those two intervals before muxing.
      const midpoint = Math.floor((previous.time + next.time) / 2);
      if (midpoint < boundary.time && midpoint > previous.time) {
        if (boundary.time - midpoint <= MAX_KEYFRAME_BOUNDARY_SHIFT) {
          boundary.time = midpoint;
        } else {
          // A slow frame followed by a near-immediate keyframe can require
          // more than 1/24 s if only one delta is moved. Split the excess
          // across both deltas, leaving every keyframe and the track end
          // untouched. Moving the penultimate delta needs one frame lookahead
          // before we commit the duration of the preceding sample.
          const excess = (boundary.time - previous.time) - (next.time - boundary.time);
          const shift = Math.ceil(excess / 3);
          if (previous.packet.type === 'key' || shift > MAX_KEYFRAME_BOUNDARY_SHIFT ||
              previous.time + shift >= boundary.time - shift) {
            throw new Error('Die H.264-Aufnahme hat am Keyframe einen zu großen Zeitsprung.');
          }
          previous.time += shift;
          boundary.time -= shift;
        }
      }
    }
    if (pending.length === 4) {
      await writeSample(pending[0], pending[1].time);
      pending.shift();
    }
  }
  for (const [index, sample] of pending.entries()) {
    await writeSample(sample, pending[index + 1]?.time ?? toTicks(endTimestamp));
  }
  if (!frame || frame !== stats.packetCount) throw new Error('Die H.264-Aufnahme enthält unvollständige Videoframes.');
  source.close();
}
