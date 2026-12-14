import assert from 'node:assert/strict';
import { BufferSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, MP4, Mp4OutputFormat, Output } from 'mediabunny';
import { copyRecorderVideo } from '../lib/copyRecorderVideo.ts';
import { inspectMp4Timeline } from '../lib/mp4Timeline.ts';

// Two seconds of black AVC video. The recorder switches from 6 to 24 frames/s.
// Its presentation clock deviates by over 250 ms from a uniform frame grid.
const fixture = Buffer.from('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', 'base64');
const input = new Input({ source: new BufferSource(fixture), formats: [MP4] });
const track = await input.getPrimaryVideoTrack();
assert.ok(track);
const target = new BufferTarget();
const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented' }), target });
const source = new EncodedVideoPacketSource('avc');
output.addVideoTrack(source);
await output.start();
await copyRecorderVideo(track, source, new AbortController().signal);
await output.finalize();
assert.ok(target.buffer);
const result = new Input({ source: new BufferSource(target.buffer), formats: [MP4] });
const saved = await result.getPrimaryVideoTrack();
assert.ok(saved);
async function timestamps(sink: EncodedPacketSink) {
  const values: number[] = [];
  for await (const packet of sink.packets()) values.push(packet.timestamp);
  return values;
}
const expected = await timestamps(new EncodedPacketSink(track));
const actual = await timestamps(new EncodedPacketSink(saved));
assert.equal(actual.length, expected.length);
assert.ok(expected.some((time, index) => Math.abs(time - index * 2 / expected.length) > 0.25));
actual.forEach((time, index) => assert.ok(Math.abs(time - expected[index]) < 0.0001));
assert.ok(Math.abs(await saved.computeDuration() - await track.computeDuration()) < 0.0001);

// An irregular GOP boundary: the 60 ms step just before the final
// non-keyframe is longer than the 20 ms step into the next keyframe.
const fixtures: import('mediabunny').EncodedPacket[] = [];
for await (const packet of new EncodedPacketSink(track).packets()) {
  fixtures.push(packet);
  if (fixtures.length === 3) break;
}
assert.equal(fixtures[0].type, 'key');
assert.equal(fixtures[2].type, 'delta');
async function remuxBoundary(boundaryTimes: number[], end = .24, count = 3) {
  const fixtureTarget = new BufferTarget();
  const fixtureOutput = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: fixtureTarget });
  const fixtureSource = new EncodedVideoPacketSource('avc');
  fixtureOutput.addVideoTrack(fixtureSource);
  const decoderConfig = await track.getDecoderConfig();
  assert.ok(decoderConfig);
  await fixtureOutput.start();
  for (const [index, time] of boundaryTimes.entries()) {
    const duration = (boundaryTimes[index + 1] ?? end) - time;
    await fixtureSource.add(fixtures[index % count].clone({ timestamp: time, duration }), index === 0 ? { decoderConfig } : undefined);
  }
  await fixtureOutput.finalize();
  assert.ok(fixtureTarget.buffer);
  const boundaryInput = new Input({ source: new BufferSource(fixtureTarget.buffer), formats: [MP4] });
  const boundaryVideo = await boundaryInput.getPrimaryVideoTrack();
  assert.ok(boundaryVideo);
  const remuxTarget = new BufferTarget();
  const remux = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 0.1 }), target: remuxTarget });
  const remuxSource = new EncodedVideoPacketSource('avc');
  remux.addVideoTrack(remuxSource);
  await remux.start();
  try {
    await copyRecorderVideo(boundaryVideo, remuxSource, new AbortController().signal);
  } catch (error) {
    boundaryInput.dispose();
    await remux.cancel();
    throw error;
  }
  await remux.finalize();
  assert.ok(remuxTarget.buffer);
  const timing = await inspectMp4Timeline(new Blob([remuxTarget.buffer]));
  assert.equal(timing.video.sampleCount, boundaryTimes.length);
  assert.equal(timing.video.presentationEndSec, end);
  const remuxInput = new Input({ source: new BufferSource(remuxTarget.buffer), formats: [MP4] });
  const remuxedTrack = await remuxInput.getPrimaryVideoTrack();
  assert.ok(remuxedTrack);
  const stamps = await timestamps(new EncodedPacketSink(remuxedTrack));
  boundaryInput.dispose();
  remuxInput.dispose();
  return stamps;
}
assert.deepEqual(await remuxBoundary([0, .04, .1, .12, .16, .2]), [0, .04, .08, .12, .16, .2]);
// A real-time recorder stalls for 130 ms then reaches the next keyframe
// 10 ms later. A single 60 ms correction would exceed the per-frame guard.
// Here both adjacent deltas move by 40 ms, with a contiguous decode clock.
const stalled = [0,.04,.17,.18,.22,.26,.30,.34,.47,.48,.52,.56];
const retimed = await remuxBoundary(stalled,.60);
assert.deepEqual(retimed, [0,.08,.13,.18,.22,.26,.30,.38,.43,.48,.52,.56]);
assert.ok(retimed.every((time,i)=>Math.abs(time-stalled[i]) <= 1/24));
await assert.rejects(remuxBoundary([0,.04,.18,.19,.23,.27],.31), /Zeitsprung/);
await assert.rejects(remuxBoundary([0,.13,.14,.18],.22,2), /Zeitsprung/);
result.dispose();
input.dispose();
console.log('Variable recorder timestamps and track end preserved.');
