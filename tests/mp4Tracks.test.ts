import assert from 'node:assert/strict';
import { inspectMp4Tracks } from '../lib/mp4Tracks.ts';

function concat(...parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}
function box(type: string, payload: Uint8Array): Uint8Array {
  const output = new Uint8Array(8 + payload.length);
  new DataView(output.buffer).setUint32(0, output.length);
  output.set([...type].map((char) => char.charCodeAt(0)), 4);
  output.set(payload, 8);
  return output;
}
function track(kind: 'vide' | 'soun'): Uint8Array {
  const handlerPayload = new Uint8Array(24);
  handlerPayload.set([...kind].map((char) => char.charCodeAt(0)), 8);
  return box('trak', box('mdia', box('hdlr', handlerPayload)));
}
function extendedBox(type: string, payload: Uint8Array): Uint8Array {
  const output = new Uint8Array(16 + payload.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, 1);
  output.set([...type].map((char) => char.charCodeAt(0)), 4);
  view.setBigUint64(8, BigInt(output.length));
  output.set(payload, 16);
  return output;
}
function fixture(audio = true, video = true, extendedMoov = false): Blob {
  const ftypPayload = new Uint8Array(16);
  ftypPayload.set([... 'isom'].map((char) => char.charCodeAt(0)), 0);
  const tracks = [ ...(video ? [track('vide')] : []), ...(audio ? [track('soun')] : []) ];
  const moovPayload = tracks.reduce((parts, item) => concat(parts, item), new Uint8Array());
  const moov = extendedMoov ? extendedBox('moov', moovPayload) : box('moov', moovPayload);
  return new Blob([box('ftyp', ftypPayload), moov, box('mdat', new Uint8Array([1, 2, 3]))]);
}
assert.deepEqual(await inspectMp4Tracks(fixture(true)), { hasVideoTrack: true, hasAudioTrack: true });
assert.deepEqual(await inspectMp4Tracks(fixture(false)), { hasVideoTrack: true, hasAudioTrack: false });
assert.deepEqual(await inspectMp4Tracks(fixture(true, true, true)), { hasVideoTrack: true, hasAudioTrack: true },
  'extended-size moov boxes must preserve the correct nested box offset');
assert.deepEqual(await inspectMp4Tracks(fixture(true, false)), { hasVideoTrack: false, hasAudioTrack: true });
await assert.rejects(inspectMp4Tracks(new Blob([box('ftyp', new Uint8Array(8))])), /unvollständig/);
await assert.rejects(inspectMp4Tracks(new Blob([new Uint8Array([0, 0, 0, 4, 109, 111, 111, 118])])), /ungültige Größe/);
console.log('mp4Tracks: video/audio hdlr verification, video-only MP4, missing moov and malformed box bounds passed');
