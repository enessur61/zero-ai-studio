import assert from 'node:assert/strict';
import { describeBorrowedAudioSource } from '../lib/videoStudioAudioSource.ts';
for (const [url, kind] of [
  ['data:audio/wav;base64,AAAA', 'data'],
  ['blob:music-studio-owned-elsewhere', 'blob'],
  ['https://cdn.example.test/track.mp3', 'remote'],
] as const) {
  const source = describeBorrowedAudioSource(url);
  assert.equal(source.url, url);
  assert.equal(source.kind, kind);
  assert.equal(source.ownedByVideoStudio, false);
}
console.log('Video Studio borrowed audio source tests passed: data, Blob and remote URLs.');
