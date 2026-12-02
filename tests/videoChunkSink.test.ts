import assert from 'node:assert/strict';
import { createVideoChunkSink } from '../lib/videoChunkSink.ts';
import { createOpfsProbeHandle, isOpfsProbeFile } from './helpers/opfsSnapshotProbe.mjs';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function setNavigator(value: {
  storage?: { getDirectory(): Promise<{ getFileHandle(name: string): Promise<unknown>; removeEntry(name: string): Promise<void> }> };
}, probeSnapshotSurvivesRemoval = true) {
  const storage = value.storage;
  const navigator = storage ? { storage: { async getDirectory() {
    const directory = await storage.getDirectory();
    let probeRemoved = false;
    return {
      getFileHandle(name: string) {
        return isOpfsProbeFile(name)
          ? Promise.resolve(createOpfsProbeHandle(() => !probeRemoved || probeSnapshotSurvivesRemoval))
          : directory.getFileHandle(name);
      },
      async removeEntry(name: string) {
        if (isOpfsProbeFile(name)) probeRemoved = true;
        else await directory.removeEntry(name);
      },
    };
  } } } : value;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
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

  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() { throw new Error('incompatible OPFS must not open the recording file'); },
      async removeEntry() { throw new Error('incompatible OPFS must not create the recording file'); },
    };
  } } }, false);
  const unreadableAfterRemoval = await createVideoChunkSink('video/mp4');
  assert.equal(unreadableAfterRemoval.mode, 'memory');
  await unreadableAfterRemoval.append(new Blob(['still readable']));
  assert.equal(await (await unreadableAfterRemoval.finalize()).text(), 'still readable');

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
  await assert.rejects(racingFinalize, (error: Error) => error.name === 'AbortError');
  await racingAbort;
  // Resolve the abandoned browser promise afterwards; it must not resurrect
  // a completed export or interfere with the already-cleaned temporary file.
  resolveSnapshot(new File(['race'], 'race.part'));
  assert.equal(raceRemoved, true, 'abort/finalize race removes the temporary OPFS entry exactly through finalizer cleanup');

  // Abort during OPFS setup must not silently fall back to RAM or leave
  // a newly-created temporary entry behind once createWritable resolves.
  let finishWriterSetup!: (writer: { write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }) => void;
  let setupAbortCalled = false;
  let setupAbortRemoved = false;
  const setupController = new AbortController();
  const { promise: setupStarted, resolve: markSetupStarted } = Promise.withResolvers<void>();
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return await new Promise((resolve) => { finishWriterSetup = resolve; markSetupStarted(); });
          },
          async getFile() { return new File([], 'unused.part'); },
        };
      },
      async removeEntry() { setupAbortRemoved = true; },
    };
  } } });
  const setupPending = createVideoChunkSink('video/mp4', setupController.signal);
  await Promise.race([setupStarted, setupPending.then(() => {
    throw new Error('OPFS writer setup did not start.');
  })]);
  setupController.abort();
  finishWriterSetup({ async write() {}, async close() {}, async abort() { setupAbortCalled = true; } });
  await assert.rejects(setupPending, (error: Error) => error.name === 'AbortError');
  assert.equal(setupAbortCalled, true);
  assert.equal(setupAbortRemoved, true);

  // A blocked write is actively aborted before cleanup; cleanup does not wait
  // forever for the write promise to settle.
  let unblockWrite!: () => void;
  let blockedWriteAbort = false;
  let blockedWriteRemoved = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              async write() { await new Promise<void>((resolve) => { unblockWrite = resolve; }); },
              async close() {},
              async abort() { blockedWriteAbort = true; },
            };
          },
          async getFile() { return new File([], 'unused.part'); },
        };
      },
      async removeEntry() { blockedWriteRemoved = true; },
    };
  } } });
  const blockedSink = await createVideoChunkSink('video/mp4');
  const blockedAppend = blockedSink.append(new Blob(['blocked']));
  for (let i = 0; i < 12 && !unblockWrite; i++) await Promise.resolve();
  assert.equal(typeof unblockWrite, 'function');
  await blockedSink.abort();
  assert.equal(blockedWriteAbort, true);
  assert.equal(blockedWriteRemoved, true);
  unblockWrite();
  await blockedAppend.catch(() => {});


  // Five-second MediaRecorder slices are opaque byte pieces: the individual
  // Blobs may split an MP4 box header or payload. OPFS must concatenate them
  // byte-for-byte in event order; the complete result is parsed only at stop.
  const recorderBytes = new Uint8Array(97);
  for (let index = 0; index < recorderBytes.length; index++) recorderBytes[index] = (index * 37) & 255;
  const recorderSlices = [recorderBytes.slice(0, 3), recorderBytes.slice(3, 11), recorderBytes.slice(11, 42), recorderBytes.slice(42, 43), recorderBytes.slice(43)];
  const recorderWrites: Blob[] = [];
  let recorderEntryRemoved = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              async write(blob: Blob) { recorderWrites.push(blob); },
              async close() {},
              async abort() {},
            };
          },
          async getFile() { return new File(recorderWrites, 'timeslice-concatenated.mp4'); },
        };
      },
      async removeEntry() { recorderEntryRemoved = true; },
    };
  } } });
  const timesliceSink = await createVideoChunkSink('video/mp4');
  for (const slice of recorderSlices) await timesliceSink.append(new Blob([slice], { type: 'video/mp4' }));
  const concatenated = await timesliceSink.finalize();
  assert.deepEqual(new Uint8Array(await concatenated.arrayBuffer()), recorderBytes, '5-second event slices concatenate byte-exactly without per-slice parsing or dropped/reordered bytes');
  assert.equal(recorderWrites.length, recorderSlices.length, 'every timeslice Blob is written exactly once in arrival order');
  assert.equal(recorderEntryRemoved, true, 'the completed concatenated OPFS staging file is unlinked after snapshot');


  // A quota failure after the OPFS sink has been selected is terminal. It
  // must never replace the active OPFS sink with a second in-memory buffer.
  let quotaWriterAbort = 0;
  let quotaEntryRemove = 0;
  let quotaGetFile = 0;
  const quotaFailure = Object.assign(new Error('OPFS quota exhausted'), { name: 'QuotaExceededError' });
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() { throw quotaFailure; }, async close() {}, async abort() { quotaWriterAbort++; } };
          },
          async getFile() { quotaGetFile++; return new File([], 'must-not-finalize.part'); },
        };
      },
      async removeEntry() { quotaEntryRemove++; },
    };
  } } });
  const quotaSink = await createVideoChunkSink('video/mp4');
  assert.equal(quotaSink.mode, 'opfs');
  await assert.rejects(quotaSink.append(new Blob(['quota'])), (error: Error) => error.name === 'QuotaExceededError');
  await assert.rejects(quotaSink.append(new Blob(['must-not-buffer'])), (error: Error) => error.name === 'QuotaExceededError');
  await Promise.all([quotaSink.abort(), quotaSink.abort()]);
  assert.equal(quotaSink.mode, 'opfs', 'the selected sink never changes to RAM after recording has begun');
  assert.equal(quotaWriterAbort, 1, 'repeated abort calls abort the writer exactly once');
  assert.equal(quotaEntryRemove, 1, 'repeated abort calls share one temporary-entry cleanup');
  assert.equal(quotaGetFile, 0, 'a failed OPFS write cannot produce a snapshot');

  // The 220-MiB boundary is enforced by both sink implementations as a
  // defense-in-depth guard, independently of the recorder event counter.
  const atLimit = new Blob(['x']);
  Object.defineProperty(atLimit, 'size', { configurable: true, value: 220 * 1024 * 1024 });
  const overLimit = new Blob(['y']);
  setNavigator({});
  const boundedMemory = await createVideoChunkSink('video/mp4');
  await boundedMemory.append(atLimit);
  await assert.rejects(boundedMemory.append(overLimit), /220-MiB/);
  await boundedMemory.abort();

  let boundedOpfsAborts = 0;
  let boundedOpfsRemoves = 0;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() { boundedOpfsAborts++; } };
          },
          async getFile() { return new File([], 'unused.part'); },
        };
      },
      async removeEntry() { boundedOpfsRemoves++; },
    };
  } } });
  const boundedOpfs = await createVideoChunkSink('video/mp4');
  await boundedOpfs.append(atLimit);
  await assert.rejects(boundedOpfs.append(overLimit), /220-MiB/);
  await boundedOpfs.abort();
  assert.equal(boundedOpfsAborts, 1);
  assert.equal(boundedOpfsRemoves, 1);

  // A NotReadableError from getFile() is terminal and cleans the staging entry.
  let unreadableAborted = false;
  let unreadableRemoved = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() { unreadableAborted = true; } };
          },
          async getFile() { throw Object.assign(new Error('snapshot unavailable'), { name: 'NotReadableError' }); },
        };
      },
      async removeEntry() { unreadableRemoved = true; },
    };
  } } });
  const unreadableSink = await createVideoChunkSink('video/mp4');
  await unreadableSink.append(new Blob(['snapshot']));
  await assert.rejects(unreadableSink.finalize(), (error: Error) => error.name === 'NotReadableError');
  assert.equal(unreadableAborted, true);
  assert.equal(unreadableRemoved, true);

  // A close() promise that hangs is raced against abort; late resolution cannot
  // resurrect a snapshot or repeat cleanup.
  let resolveClose!: () => void;
  let closeAbortCalls = 0;
  let closeRemoveCalls = 0;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              async write() {},
              async close() { await new Promise<void>((resolve) => { resolveClose = resolve; }); },
              async abort() { closeAbortCalls++; },
            };
          },
          async getFile() { throw new Error('getFile must not run after close abort'); },
        };
      },
      async removeEntry() { closeRemoveCalls++; },
    };
  } } });
  const closePendingSink = await createVideoChunkSink('video/mp4');
  await closePendingSink.append(new Blob(['close-pending']));
  const closeFinalizing = closePendingSink.finalize();
  for (let i = 0; i < 12 && !resolveClose; i++) await Promise.resolve();
  assert.equal(typeof resolveClose, 'function');
  await Promise.all([closePendingSink.abort(), closePendingSink.abort()]);
  await assert.rejects(closeFinalizing, (error: Error) => error.name === 'AbortError');
  resolveClose();
  assert.equal(closeAbortCalls, 1);
  assert.equal(closeRemoveCalls, 1);

  // A writer AbortError is preserved as cancellation and never converted to fallback.
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() { throw new DOMException('writer cancelled', 'AbortError'); }, async close() {}, async abort() {} };
          },
          async getFile() { return new File([], 'unused.part'); },
        };
      },
      async removeEntry() {},
    };
  } } });
  const abortedWriteSink = await createVideoChunkSink('video/mp4');
  await assert.rejects(abortedWriteSink.append(new Blob(['cancel'])), (error: Error) => error.name === 'AbortError');
  await abortedWriteSink.abort();

  // A rejected removeEntry is not treated as successful finalization: no
  // OPFS snapshot is transferred when the staging entry may still exist.
  let failedRemovalCount = 0;
  let failedRemovalWriterAbort = 0;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() { failedRemovalWriterAbort++; } };
          },
          async getFile() { return new File(['cannot-transfer'], 'cleanup-failed.part'); },
        };
      },
      async removeEntry() {
        failedRemovalCount++;
        throw Object.assign(new Error('simulated OPFS entry removal failure'), { name: 'SecurityError' });
      },
    };
  } } });
  const failedRemovalSink = await createVideoChunkSink('video/mp4');
  await failedRemovalSink.append(new Blob(['cannot-transfer']));
  await assert.rejects(failedRemovalSink.finalize(), /simulated OPFS entry removal failure/);
  assert.equal(failedRemovalCount, 1, 'failed staging removal is attempted exactly once');
  assert.equal(failedRemovalWriterAbort, 1, 'failed staging removal still aborts the writer once');

  // Abort during post-snapshot staging-entry removal must still win over
  // finalize(). The snapshot is not transferred until cleanup settles.
  let finishSnapshotRemoval!: () => void;
  let snapshotRemovalStarted = false;
  let snapshotWriterAbortCount = 0;
  let snapshotRemoveCount = 0;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() { snapshotWriterAbortCount++; } };
          },
          async getFile() { return new File(['snapshot-ready'], 'snapshot.part'); },
        };
      },
      async removeEntry() {
        snapshotRemovalStarted = true;
        snapshotRemoveCount++;
        await new Promise<void>((resolve) => { finishSnapshotRemoval = resolve; });
      },
    };
  } } });
  const snapshotRace = await createVideoChunkSink('video/mp4');
  await snapshotRace.append(new Blob(['snapshot-ready']));
  const snapshotFinalizing = snapshotRace.finalize();
  for (let i = 0; i < 12 && !snapshotRemovalStarted; i++) await Promise.resolve();
  assert.equal(snapshotRemovalStarted, true, 'finalize reached OPFS staging cleanup after obtaining the File snapshot');
  const snapshotAbort = snapshotRace.abort();
  finishSnapshotRemoval();
  await snapshotAbort;
  await assert.rejects(snapshotFinalizing, (error: Error) => error.name === 'AbortError',
    'abort during snapshot cleanup prevents the File from escaping as a successful export');
  assert.equal(snapshotWriterAbortCount, 1, 'snapshot/finalize abort shares one writer cleanup');
  assert.equal(snapshotRemoveCount, 1, 'snapshot/finalize abort shares one staging-entry cleanup');

  // Abort and remove are not declared complete by a cleanup timeout. They
  // remain pending until the browser's own cleanup promises settle.
  let finishWriterAbort!: () => void;
  let finishEntryRemove!: () => void;
  let delayedAbortStarted = false;
  let delayedRemoveStarted = false;
  setNavigator({ storage: { async getDirectory() {
    return {
      async getFileHandle() {
        return {
          async createWritable() {
            return { async write() {}, async close() {}, async abort() {
              delayedAbortStarted = true;
              await new Promise<void>((resolve) => { finishWriterAbort = resolve; });
            } };
          },
          async getFile() { return new File([], 'unused.part'); },
        };
      },
      async removeEntry() {
        delayedRemoveStarted = true;
        await new Promise<void>((resolve) => { finishEntryRemove = resolve; });
      },
    };
  } } });
  const delayedCleanupSink = await createVideoChunkSink('video/mp4');
  await delayedCleanupSink.append(new Blob(['partial']));
  let delayedAbortSettled = false;
  const delayedCleanup = delayedCleanupSink.abort().then(() => { delayedAbortSettled = true; });
  for (let i = 0; i < 12 && !delayedAbortStarted; i++) await Promise.resolve();
  assert.equal(delayedAbortStarted, true);
  assert.equal(delayedAbortSettled, false, 'abort does not claim completion while writer.abort is pending');
  finishWriterAbort();
  for (let i = 0; i < 12 && !delayedRemoveStarted; i++) await Promise.resolve();
  assert.equal(delayedRemoveStarted, true);
  assert.equal(delayedAbortSettled, false, 'abort waits for removeEntry after writer abort settles');
  finishEntryRemove();
  await delayedCleanup;
  assert.equal(delayedAbortSettled, true);

  console.log('videoChunkSink: direct OPFS File snapshot, large Blob streaming, memory fallback, setup/write/finalize failure and abort cleanup checks passed');
} finally {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
}
