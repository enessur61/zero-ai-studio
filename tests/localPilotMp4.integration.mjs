import assert from 'node:assert/strict';
import { openAsBlob } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { inspectMp4Tracks } from '../lib/mp4Tracks.ts';
import { inspectMp4Timeline, assertMp4TimelineMatches } from '../lib/mp4Timeline.ts';

// Manual acceptance test for the actual 80-second PROJECT ZERO pilot export.
// Requires an existing rendered MP4, ffprobe and ffmpeg. Never synthesizes
// a fixture or launches a provider, CI job or deployment.
const file = process.argv[2];
assert.ok(file, 'Provide the actual PROJECT ZERO pilot MP4 path.');
const blob = await openAsBlob(file, { type: 'video/mp4' });
const tracks = await inspectMp4Tracks(blob);
assert.ok(tracks.hasVideoSamples && tracks.hasAudioSamples, 'Both media tracks must contain samples.');
const timeline = await inspectMp4Timeline(blob);
assertMp4TimelineMatches(timeline, 80, true);

const probe = JSON.parse(execFileSync('ffprobe', [
  '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file,
], { encoding: 'utf8' }));
const video = probe.streams.find(stream => stream.codec_type === 'video');
const audio = probe.streams.find(stream => stream.codec_type === 'audio');
assert.equal(video?.codec_name, 'h264');
const lowResolution = process.argv[3] === '--720p';
assert.ok(process.argv[3] === undefined || lowResolution, 'Only --720p is supported as an explicit alternate profile.');
assert.equal(video.width, lowResolution ? 720 : 1080);
assert.equal(video.height, lowResolution ? 1280 : 1920);
assert.equal(audio?.codec_name, 'aac');
assert.equal(audio.profile, 'LC');
assert.ok(Math.abs(Number(probe.format.duration) - 80) <= 0.25);

// Decode every video frame and every audio sample; fail on a decoder error.
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', file,
  '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });

// The actual pilot has narration in each 10-second scene. Measure decoded
// audio, rather than treating an AAC track header as evidence of speech.
// This proves signal presence, not voice identity, intelligibility or listening.
const rate = 16000;
const pcm = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', file,
  '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'],
  { maxBuffer: 8 * 1024 * 1024 });
const scenes = [];
for (let index = 0; index < 8; index++) {
  const start = index * 10 * rate * 4;
  const end = Math.min(pcm.length, start + 10 * rate * 4);
  let energy = 0, peak = 0, active = 0;
  for (let at = start; at + 4 <= end; at += 4) {
    const sample = pcm.readFloatLE(at);
    assert.ok(Number.isFinite(sample));
    energy += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
    if (Math.abs(sample) > 0.002) active++;
  }
  assert.ok(active >= rate / 4, `Scene ${index + 1} has no substantial decoded audio signal.`);
  assert.ok(peak <= 1, `Scene ${index + 1} exceeds full scale in the decoded mono check.`);
  scenes.push({ scene: index + 1, activeSeconds: active / rate,
    rms: Math.sqrt(energy / ((end - start) / 4)), peak });
}
console.log(JSON.stringify({ bytes: blob.size, videoFrames: tracks.videoSampleCount,
  audioSamples: tracks.audioSampleCount, durationSec: Number(probe.format.duration),
  avEndDeltaSec: timeline.avEndDeltaSec, scenes, fullDecodePassed: true,
  audioPlaybackVerified: false }, null, 2));
