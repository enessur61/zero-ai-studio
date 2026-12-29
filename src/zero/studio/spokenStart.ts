import { reservedMp4Index } from '../../../lib/mp4Tracks.ts';

/**
 * Only for ZERO's 24 fps AVC + 48 kHz AAC-LC fast-start output. A full
 * half-second chunk of audio ahead of the first frame can stall WebKit
 * before loadedmetadata. Keep the priming packet and one audible packet
 * at the front. Move the rest of that chunk past the first video chunk.
 * No packet, timestamp, edit list, keyframe or later offset changes.
 */
export function interleaveSpokenStart(prefix: Uint8Array, movie: Blob): Blob {
  const { audio, video, free, mdat } = reservedMp4Index(prefix, movie.size);
  const keep = 2;
  if (audio.count <= keep || video.start < audio.start) return movie;
  if (audio.end !== video.start || video.end > Math.min(audio.offsets[1] ?? movie.size, video.offsets[1] ?? movie.size)) {
    throw Error('Die ersten Bild- und Tonblöcke sind nicht eindeutig abgrenzbar.');
  }
  const split = audio.start + audio.sizes[0] + audio.sizes[1];
  const moved = video.start - split;
  const offsets = [audio.start, video.end - moved, ...audio.offsets.slice(1)];
  const entries = [[1, keep, 1], [2, audio.count - keep, 1]];
  // A run starting at the old first chunk may cover further chunks.
  if (audio.offsets.length > 1 && audio.entries[1]?.firstChunk !== 2) {
    entries.push([3, audio.count, 1]);
  }
  for (const entry of audio.entries.slice(1)) entries.push([entry.firstChunk + 1, entry.samplesPerChunk, 1]);

  // Grow only stco and stsc, using the adjacent free box as scratch space.
  // Descending order keeps original positions valid for both insertions.
  const edits = [
    { box: audio.stco, words: [offsets.length, ...offsets] },
    { box: audio.stsc, words: [entries.length, ...entries.flat()] },
  ].sort((a, b) => b.box.offset - a.box.offset);
  const growth = (entries.length - audio.entries.length) * 12 + 4;
  if (free.size < growth + 8) throw Error('Zu wenig reservierter Platz für den MP4-Start.');
  const header = prefix.slice(0, mdat.offset);
  const view = new DataView(header.buffer);
  view.setUint32(video.stco.offset + 16, split);
  for (const parent of audio.parents) view.setUint32(parent.offset, parent.size + growth);
  let used = free.offset;
  for (const { box, words } of edits) {
    const size = 12 + 4 * words.length;
    header.copyWithin(box.offset + size, box.offset + box.size, used);
    view.setUint32(box.offset, size);
    words.forEach((value, i) => view.setUint32(box.offset + 12 + i * 4, value));
    used += size - box.size;
  }
  view.setUint32(used, free.size - growth);
  view.setUint32(used + 4, 0x66726565); // free
  // The first keyframe can extend beyond the in-memory prefix. Blob slices
  // let the rest of the film stay in the original bounded storage sink.
  const result = new Blob([header, movie.slice(mdat.offset, split),
    movie.slice(video.start, video.end), movie.slice(split, video.start), movie.slice(video.end)],
  { type: movie.type });
  if (result.size !== movie.size) throw Error('Die MP4-Größe hat sich beim Anordnen der Spuren verändert.');
  return result;
}
