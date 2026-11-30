import assert from 'node:assert/strict';
import { createVideoChunkSink } from '../lib/videoChunkSink.ts';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value });
}
try {
  const writes: Blob[] = [];
  let removed = '';
  let closed = false;
  let aborted = false;
  let snapshot: File;
  const fileHandle = {
    async createWritable() {
      return {
        async write(blob: Blob) { writes.push(blob); },
        async close() { closed = true; },
        async abort() { aborted = true; },
      };
    },
    async getFile() { return snapshot; },
  };
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() { return fileHandle; },
      async removeEntry(name: string) { removed = name; },
    };
  } } });
  const opfs = await createVideoChunkSink('video/mp4');
  assert.equal(opfs.mode, 'opfs');
  await opfs.append(new Blob(['first']));
  await opfs.append(new Blob(['second']));
  snapshot = new File(['firstsecond'], 'zero-video-snapshot.part');
  const streamed = await opfs.finalize();
  assert.equal(streamed, snapshot, 'OPFS File snapshot is returned directly without an intermediate slice Blob');
  assert.equal(await streamed.text(), 'firstsecond');
  assert.equal(streamed.type, '', 'the OPFS snapshot MIME is not trusted; the MP4 signature sets the final MIME later');
  assert.equal(closed, true);
  assert.match(removed, /^zero-video-.*\.part$/);
  assert.equal(aborted, false);

  // Large chunks remain Blob objects all the way into the writable sink; the
  // sink does not call arrayBuffer(), text(), or construct a byte-array copy.
  const largeChunk = new Blob([new Uint8Array(16 * 1024 * 1024)]);
  let largeWritten: Blob | undefined;
  let largeRemoved = false;
  const largeSnapshot = new File([largeChunk], 'large.part');
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write(blob: Blob) { largeWritten = blob; }, async close() {}, async abort() {} };
          },
          async getFile() { return largeSnapshot; },
        };
      },
      async removeEntry() { largeRemoved = true; },
    };
  } } });
  const largeSink = await createVideoChunkSink('video/mp4');
  await largeSink.append(largeChunk);
  assert.equal(largeWritten, largeChunk, 'large Blob is passed directly to OPFS write');
  assert.equal((await largeSink.finalize()).size, largeChunk.size);
  assert.equal(largeRemoved, true);

  setNavigator({});
  const memory = await createVideoChunkSink('video/webm');
  assert.equal(memory.mode, 'memory');
  await memory.append(new Blob(['memory']));
  const inMemory = await memory.finalize();
  assert.equal(await inMemory.text(), 'memory');
  assert.equal(inMemory.type, 'video/webm');

  let abortCalled = false;
  let abortRemoved = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() { abortCalled = true; } };
          },
          async getFile() { return new File(['unused'], 'unused.part'); },
        };
      },
      async removeEntry() { abortRemoved = true; },
    };
  } } });
  const cancelled = await createVideoChunkSink('video/mp4');
  await cancelled.append(new Blob(['partial']));
  await cancelled.abort();
  assert.equal(abortCalled, true);
  assert.equal(abortRemoved, true);

  let setupRemoved = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return { async createWritable() { throw new Error('OPFS quota unavailable'); } };
      },
      async removeEntry() { setupRemoved = true; },
    };
  } } });
  const unsupported = await createVideoChunkSink('video/mp4');
  assert.equal(unsupported.mode, 'memory', 'OPFS setup failure falls back before recording starts');
  assert.equal(setupRemoved, true);

  let writeRemoved = false;
  let writerAborted = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              async write() { throw new Error('quota exceeded'); },
              async close() {},
              async abort() { writerAborted = true; },
            };
          },
          async getFile() { return new File([], 'unused.part'); },
        };
      },
      async removeEntry() { writeRemoved = true; },
    };
  } } });
  const failedWrite = await createVideoChunkSink('video/mp4');
  await assert.rejects(failedWrite.append(new Blob(['overflow'])), /quota exceeded/);
  await failedWrite.abort();
  assert.equal(writerAborted, true);
  assert.equal(writeRemoved, true);

  let mismatchRemoved = false;
  let mismatchAborted = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() { mismatchAborted = true; } };
          },
          async getFile() { return new File(['short'], 'short.part'); },
        };
      },
      async removeEntry() { mismatchRemoved = true; },
    };
  } } });
  const mismatch = await createVideoChunkSink('video/mp4');
  await mismatch.append(new Blob(['expected-longer']));
  await assert.rejects(mismatch.finalize(), /unvollständige Videodatei/);
  assert.equal(mismatchAborted, true, 'failed finalization aborts/closes the writable handle');
  assert.equal(mismatchRemoved, true, 'failed finalization removes the temporary OPFS entry');

  // Abort arriving while getFile() is resolving must win over finalization;
  // the snapshot must never escape as a successful completed export.
  let resolveSnapshot!: (file: File) => void;
  let raceRemoved = false;
  const raceSinkFactory = {
    async getFileHandle() {
      return {
        async createWritable() {
          return { async write() {}, async close() {}, async abort() {} };
        },
        async getFile() { return await new Promise<File>((resolve) => { resolveSnapshot = resolve; }); },
      };
    },
    async removeEntry() { raceRemoved = true; },
  };
  setNavigator({ storage: { async getDirectory() { return raceSinkFactory; } } });
  const racing = await createVideoChunkSink('video/mp4');
  await racing.append(new Blob(['race']));
  const racingFinalize = racing.finalize();
  for (let i = 0; i < 8 && !resolveSnapshot; i++) await Promise.resolve();
  assert.equal(typeof resolveSnapshot, 'function', 'finalization reached the asynchronous File snapshot');
  const racingAbort = racing.abort();
  resolveSnapshot(new File(['race'], 'race.part'));
  await assert.rejects(racingFinalize, (error: Error) => error.name === 'AbortError');
  await racingAbort;
  assert.equal(raceRemoved, true, 'abort/finalize race removes the temporary OPFS entry exactly through finalizer cleanup');

  console.log('videoChunkSink: direct OPFS File snapshot, large Blob streaming, memory fallback, setup/write/finalize failure and abort cleanup checks passed');
} finally {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
}
