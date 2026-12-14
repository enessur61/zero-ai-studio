import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { ensureRecordedMp4Aac, inspectMp4Tracks } from '../lib/mp4Tracks.ts';
import { inspectMp4Timeline, assertMp4TimelineMatches } from '../lib/mp4Timeline.ts';

// Real FFmpeg AVC/AAC-LC files, generated offline with German eSpeak speech.
// Preserve the exact top-level headers and complete moov/moof byte ranges,
// together with their original file offsets and length. No synthetic sample
// tables, no invented mdat payload. The sparse reader rejects any other read.
// Full media decoding remains separate from this metadata regression.
const fixtures = [
  {
    name: 'fragmented 80s',
    size: 77457,
    duration: 80,
    videoSamples: 1920,
    audioSamples: 1251,
    metadataSha1: 'b86e33e3cad3b783297887cf11ad375022c19e93',
    fileSha256: '99ed2bd60335e722eec84e8f302ba83a4cc3df7c0ddaf1d39767e3b4521b7878',
    packedSha1: '20698ee47355716ea11a4b02b08ca1fd33c85cc2',
    packed: `Y2AAAwEglkkrqSzILM43ZWBgAonJMDCw3ADh3Pz8MiA/J7csI4UBBTC/AFOMYIQAjKiq0PkODHgB0HLGPyVFidlAdkxJNthOZjym
k2YviCgAS87ITclMBDIUclPQ/WUAJkOPgCndjJScIphMWWZKKrLKMCA/3yMxLyUnFaSG0Tk3My8NyBApywUbiuwElRSInExKUWoa
khN5SotyFKDByFxckpQDZG8vLilOQVKzPLEs2RBnADgAveQBpD1gKkR9gOrNDPUMLfUMDQwVcjKTKozMTJB0SPz/D/IaUJUzo9MB
rv8PGcTSgfQtgd+MAqDgBhHMDB+VshgZWDLO8Z8ApZGCxOICqPUgLJJUUlQCMY19PwQzCBSXlBQjWQPkFycj8UWA/Co0xwPVJOcj
Rdp+PHHPhC3WGUlOc4zRuOPergFX3Bfnl+YhqwwG8lOQ4p4NGvcCxbkohhIR7wynoPFehxbvebkFJokYXmIEZ1ioUxnMUotTwIHO
3NDQoAoMIxYgLe4gCpbkfQfCrEARVhGOsKcMbEAWIxNq9EHUUCf6GDxyy1IrQEFbUgSmGZCSDDJAlmfCIp9YmlIC8nlkbmoJLAQU
kaMDGIVFiQUFOciadDJzikGeUllZkp8PDvJEsGaw4cA8kQbME+bALGEMLNe+MDAEOIAwsHwDR1tuWgZS0NsEANMhONpKQOJMDBYQ
cVZhoHsbIYmOQaQkLaUE1eU2EiVFoHTCzArME8AICvCAJFqIPmgS5hqlR+lRepQepUfpUXqUHqVH6VF6lB6lR+lRepQepUfpUXqU
HqVH6VF6lB6lR+lRepQepUfpUXqUHqVH6VF6lB6lR+lRepQepUfpUXqUHqVH6VF6lB6lR+lRepQepUfpUXqUHqVH6VF6IGnhG1j2
EwMlWUDbikWhG9ux7CcWXgDZT8wEFGZ5zMAwdz9IPXTb+0cgfgjE14F4LxAfAOKDULwZiE9AxUC72c8DcQcQbwVioDkM94B4H0Qt
I2hffzMDxDFomAmohmkNEAPtYGIH4pdA9SDxgxB3MHkAsRcQGwL5q4B4HhBPhdrxAsgOAmIzIJYDYg7oVuxvQHwViF8B8R3Q9neo
ex7hcIMuEP8C6q0G8r8CaWkg5oHuK48AEpeA+AaQrQ7EILOA7mC4wgA+6YFxLpAGbRpfB2RPAdJrgXg3kP0dGk6LgHg1lH0MiE8C
8U7s7mB4CnTHX0hYMh4H4kNAPB+IO4EYGEeMMUDsBbX7ONSdIkA26LCF51C/AtUzTIGEIcNbIL4JxD+B+BoQX8Rh7ygexchYdDQM
RvEoHs3/o3gUj+LR/D+KR/EoHs3/o3gUj2J64lDQsZoCDAw33uemJJYwMDCFsrH+/8/AqKcMEWfIy00rAp1BqF0CpAE=`,
  },
  {
    name: 'classic 4s',
    size: 22483,
    duration: 4,
    videoSamples: 96,
    audioSamples: 64,
    metadataSha1: 'b968cf8a211bf39195581058aebf00f859c5d7ba',
    packedSha1: '4ac4a759affeeecf0888fc6f9de42f4968840967',
    packed: `Y2AAAwEgVkgrqSzILM7PZWBgAokpMDDwFIFwbn5+GZCfk1uWkcKAAphfMDDwH2BgZAAhBGBEVYXOd2DAC5gZGNgLSooSs4HsmJJs
sJ3MmKbxL8DQSYy9IKIAzFVJTSkpBtIyqTnFJQgdUHPBetle5KZkJoLCIjcF3e8GQHyAIfQImKObkZJTBJMpy0xJRVYZBuTneyTm
peSkgtSwTc7NzEsDMkTKcsGGIjtTJQUiJ5NSlJqG5A2e0qIcBQibLbi4JCkHyN5eXFKcgqRmeWJZsiGOoAB5vIDBA0h7wFSI+gDV
mxnqGVrqGRoYKuRkJlUYmZkg6ZD4/x/kNaAqZ0anA1z/HzKIpQPpWwK/GQVAUQIimBk+KmUxMrBknOM/AUpHBYnFBVDrQVgkqaQI
GrY8eRDMIFFcAg53mDMToOlNBOgdZHEgZjoBFEuGilkhmcsITRNMUDYLkjgrkjgbkjg7kjgHkjgnkjgXkjg3kjgPkjgvkjgfkjg/
krggkrgQkrgwctggiYsiiYshiYsjiUsgiUsiiUshiUsjicsgicshicsjiSsgiSsiiSshiSsjiasgiasiiashiasjiWsgiWsiiWsh
iWsjiesiieshiesjiRsgiRsiiRshiRsjiZsgiZsiiZshiZsjiVsgiSOnOWskcRskcVskcTskcXuEOOMUYDquQspaoDTfCE1vo3hA
MCNPcUlyPjQ+gHHFux2YbS2B2RWYXoSBaVUEqEbkNjBrLgVmSWDcibsCsyCwHJC4B8x+m4DZrgGY3YBlk/RXYFbbx8AguxWYzeYC
sxfQTAVgulEEiil5AzFQjVIhEHcC8XQgXg/MOuXArAFMc9rAfKYLTKsGwDRtCEw7JsDywRSYjs37GBgsHwGTGTAv2QLdYN/LwOCo
w8DgBMyLzsCywqWagcH1KAOD21tgeQ4svzyB+rxkgfgPA4P3LwYGnwcMDL5A+/2WMTD4zwHiVUB8CIhvATGwzg4AejkIaH8o0E9h
p4DFpy6e+pYJWt8eQK5ZGUmv53HVtwfAxTdYL/NS3PWtXQNIDbb6tji/NA9ZZTCQn4Kob5kDoPWtQHEuiqFE1LXMItC6tg6trs3L
LTBJxPA2I7ghBXIqCJilFqeAKzTmhoYGVWA4sgBpcQdRsGTbDhBmBYqwinCEPWVgA7IYmVCrTIgaLFWmA6TGY5BBqh4ZUTGjCFqR
4wCq8qEx9xGIHwLxdSDeC27HMDAchOLNQHwCKgYK7PNA3AHEwOTN8BiIgcmfYR9ELSOoqm+GVr9omAmohmkNEAPtYAJWvUwvgepB
4gch7mACtkOYvIAYWIQzApMn4zwgngq1A5hEGYOAGFhEMwKrLkYOaCB/A+KrQPwKiO8A8Smoex7hcAOwOmECZgdGYHZhAGZTRgGk
LA8MD55FwEQBLO4FnYHZHugeYWBWFAHaJ/IUmO13ArN9CzDbRwKDH1glS3wCZvs9wGw/BZjlgU1kGWC2k7kEzPb7gdl+IzDbVwJT
rR8w2wPDTikeiIFqlFqBeDIQrwZioHmq3cBsDywStIFZWdcdmO2BxYQh0J8mwKxr6gbM9jOA2R7oRxtgmNi+B2Z7YHHhCHSnE9Af
zsAiyaUfmO2B8eEODAwPYJb3BBYPXkDsDUx1PkD/+nwBZnug/X67gNkclPWBceB/DYifADGwaAgAFmlBQPtD/YHZHhRuUsXpBSmg
kC3Kz8mBVVfgVp9McVI6uJkMlYGmOjCdWJpSAkr7kbmpJbA8oIicIYGZuCixoCAHOVPqZEJyvcrKkvx8cKZLBGsGxyuwJZoGbIma
AxuiwCjgmQTtkXCkFaUCW9LelrlAxUDxWRBxCP8eEwO4AQsA`,
  },
];

for (const fixture of fixtures) {
  const packed = Buffer.from(fixture.packed, 'base64');
  assert.equal(createHash('sha1').update(packed).digest('hex'), fixture.packedSha1);
  const bytes = inflateRawSync(packed);
  assert.equal(createHash('sha1').update(bytes).digest('hex'), fixture.metadataSha1);
  const ranges: Array<{ offset: number; bytes: Buffer }> = [];
  for (let cursor = 0; cursor < bytes.length;) {
    assert.ok(cursor + 8 <= bytes.length);
    const offset = bytes.readUInt32BE(cursor);
    const length = bytes.readUInt32BE(cursor + 4);
    cursor += 8;
    assert.ok(cursor + length <= bytes.length && offset + length <= fixture.size);
    ranges.push({ offset, bytes: bytes.subarray(cursor, cursor + length) });
    cursor += length;
  }
  const sparse = {
    size: fixture.size,
    slice(start: number, end: number) {
      const range = ranges.find(part => start >= part.offset && end <= part.offset + part.bytes.length);
      assert.ok(range, 'validator requested uncaptured original file bytes');
      return new Blob([new Uint8Array(range.bytes.subarray(start - range.offset, end - range.offset))]);
    },
  } as unknown as Blob;
  const native = await ensureRecordedMp4Aac(sparse, new AbortController().signal, async () => {
    throw Error('Verified native AAC must not request local conversion.');
  });
  assert.equal(native.blob, sparse);
  const tracks = native.tracks;
  assert.equal(tracks.hasVideoSamples, true);
  assert.equal(tracks.hasAudioSamples, true);
  assert.equal(tracks.videoSampleCount, fixture.videoSamples);
  assert.equal(tracks.audioSampleCount, fixture.audioSamples);
  const timeline = await inspectMp4Timeline(sparse);
  assert.equal(timeline.video.codec, 'avc1');
  assert.equal(timeline.audio?.codec, 'mp4a');
  assertMp4TimelineMatches(timeline, fixture.duration, true);
  assert.throws(() => assertMp4TimelineMatches(timeline, fixture.duration + 1, true));
  console.log('Real FFmpeg metadata passed:', fixture.name, timeline.avDurationDeltaSec);
  if (fixture.name === 'classic 4s') {
    // Duplicate the authentic video track with a distinct ID. This is a
    // deliberately mutated metadata fixture, not a decodable media file.
    const moov = ranges.find(r => r.bytes.toString('ascii', 4, 8) === 'moov' && r.bytes.readUInt32BE(0) === r.bytes.length);
    assert.ok(moov);
    let clonedTrack: Buffer | undefined;
    for (let offset = 8; offset < moov.bytes.length;) {
      const size = moov.bytes.readUInt32BE(offset);
      assert.ok(size >= 8 && offset + size <= moov.bytes.length);
      if (moov.bytes.toString('ascii', offset + 4, offset + 8) === 'trak') {
        const candidate = Buffer.from(moov.bytes.subarray(offset, offset + size));
        for (let child = 8; child < candidate.length;) {
          const childSize = candidate.readUInt32BE(child);
          assert.ok(childSize >= 8 && child + childSize <= candidate.length);
          if (candidate.toString('ascii', child + 4, child + 8) === 'tkhd') {
            const idOffset = child + 8 + (candidate[child + 8] === 1 ? 20 : 12);
            if (candidate.readUInt32BE(idOffset) === timeline.video.id) {
              candidate.writeUInt32BE(999, idOffset);
              clonedTrack = candidate;
            }
            break;
          }
          child += childSize;
        }
      }
      if (clonedTrack) break;
      offset += size;
    }
    assert.ok(clonedTrack);
    const ambiguousMoov = Buffer.concat([moov.bytes, clonedTrack]);
    ambiguousMoov.writeUInt32BE(ambiguousMoov.length, 0);
    await assert.rejects(inspectMp4Timeline(new Blob([new Uint8Array(ambiguousMoov)])), /genau einen Videotrack/);
  }
}

// Optional full-file mode: use the same validators against actual on-disk
// MP4 files, without importing a complete media file into the JS heap.
// Arguments are duration/path pairs, e.g. 80 followed by a local MP4 path.
const args = process.argv.slice(2);
assert.equal(args.length % 2, 0, 'expected duration/path pairs');
for (let index = 0; index < args.length; index += 2) {
  const duration = Number(args[index]);
  const blob = await openAsBlob(args[index + 1], { type: 'video/mp4' });
  const tracks = await inspectMp4Tracks(blob);
  assert.ok(tracks.hasVideoSamples && tracks.hasAudioSamples);
  const timeline = await inspectMp4Timeline(blob);
  assertMp4TimelineMatches(timeline, duration, true);
  console.log('Real full-file metadata passed:', args[index + 1], timeline.avDurationDeltaSec);
}
