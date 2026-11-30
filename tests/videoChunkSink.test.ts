import assert from 'node:assert/strict';
import { createVideoChunkSink } from '../lib/videoChunkSink.ts';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value });
}
try {
  const writes: string[] = [];
  let removed = '';
  let closed = false;
  let aborted = false;
  const fileHandle = {
    async createWritable() {
      return {
        async write(blob: Blob) { writes.push(await blob.text()); },
        async close() { closed = true; },
        async abort() { aborted = true; },
      };
    },
    async getFile() { return new Blob([writes.join('')]) as File; },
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
  const streamed = await opfs.finalize();
  assert.equal(await streamed.text(), 'firstsecond');
  assert.equal(streamed.type, 'video/mp4');
  assert.equal(closed, true);
  assert.match(removed, /^zero-video-.*\.part$/);
  assert.equal(aborted, false);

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
          async getFile() { return new Blob(['unused']) as File; },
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
          async getFile() { return new Blob(); },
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

  console.log('videoChunkSink: OPFS streaming, snapshot finalization, memory fallback, setup failure, write failure and abort cleanup passed');
} finally {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
}
