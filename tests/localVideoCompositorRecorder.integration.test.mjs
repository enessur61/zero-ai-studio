import assert from 'node:assert/strict';
import { createVideoCompositorHarness } from './helpers/videoCompositorHarness.mjs';
import { createVideoExportCheckpointStore } from '../lib/videoExportCheckpoint.ts';

const harness = await createVideoCompositorHarness();
const { window } = harness;
try {
  const initialCarrierStarts = harness.carrierStartCount, initialCarrierStops = harness.carrierStopCount;
  let run = await harness.render('success'); const result = await run.promise;
  assert.equal(harness.carrierStartCount, initialCarrierStarts + 1);
  assert.equal(harness.carrierStopCount, initialCarrierStops + 1, 'continuous audio carrier is disposed on success');
  assert.ok(result.sizeBytes > 0); assert.ok(result.mimeType.startsWith('video/webm'));
  assert.ok(harness.tracks.length >= 2 && harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'canvas backing store must be released after recording');
  assert.equal(harness.createdCanvases.at(-1)?.height, 0, 'canvas backing store must be released after recording');
  assert.equal(harness.audioCloseCount, run.beforeClose + 1); assert.equal(harness.sourceStopCount, run.beforeSourceStop + 1);
  assert.equal(result.videoDecodeVerified, true, 'the compositor returns only after browser-native frame decode succeeds');
  assert.equal(result.audioPlaybackVerified, false, 'a decoded video never implies audible AAC output');
  assert.equal(result.audioTrackMetadataVerified, false, 'WebM audio is not claimed as MP4 sample-table verified');

  // The actual renderer uses the same verified source bytes for the decoder
  // and manifest. Changed music at an exact-rebuild boundary cannot record.
  const pinned = await harness.render('success', false, {
    audioProvenanceProjectId: 'audio-proof-project', audioUrl: 'data:audio/wav;base64,AAECAwQ=',
  });
  const pinnedResult = await pinned.promise;
  assert.deepEqual(pinnedResult.sourceAudioProvenance?.music, {
    sha256: '08bb5e5d6eaac1049ede0893d30ed022b1a4d9b5b48db414871f51c9cb35283d', sizeBytes: 5,
  });
  const beforeChangedMusic = harness.createdObjectUrls;
  const changedMusic = await harness.render('success', false, {
    audioProvenanceProjectId: 'audio-proof-project', audioUrl: 'data:audio/wav;base64,AAECAwU=',
    expectedSourceAudio: pinnedResult.sourceAudioProvenance,
  });
  await assert.rejects(changedMusic.promise, /Tonspur.*Neuauftrag/);
  assert.equal(harness.createdObjectUrls, beforeChangedMusic);

  harness.supportsMp4 = true;
  harness.recordedContainer = 'mp4';
  try {
    const beforeAudioClockFailures = harness.createdObjectUrls;
    for (const [mode, error] of [
      ['audio-interrupted-during-recording', /Audiowiedergabe wurde während des Exports unterbrochen/],
      ['audio-clock-frozen', /Audio- und Aufnahmezeit sind.*auseinandergelaufen/],
    ]) {
      run = await harness.render(mode, true, { requireMp4: true });
      await assert.rejects(run.promise, error);
      assert.ok(harness.recordedFrameClockMs < 1000, 'audio faults stop capture before finishing a misleading file');
      assert.ok(harness.tracks.every(track => track.stopped));
      assert.equal(harness.createdObjectUrls, beforeAudioClockFailures);
    }
    run = await harness.render('audio-clock-slow', true, { requireMp4: true, burnSubtitles: true });
    const withAudioClock = await run.promise;
    assert.equal(withAudioClock.audioTrackMetadataVerified, true);
    assert.equal(withAudioClock.mp4Recovery.allowRecorderLeadIn, true,
      'locally recorded native MP4 uses the same bounded timeline validation when restored');
    assert.equal(withAudioClock.durationSec, 2);
    assert.match(withAudioClock.subtitleSrt, /00:00:02,000/);
    assert.ok(harness.recordedFrameClockMs > 2020 && harness.recordedFrameClockMs < 2100,
      'picture pacing follows the running audio clock while the planned SRT is unchanged');
  } finally {
    harness.supportsMp4 = false;
    harness.recordedContainer = 'webm';
  }

  const foleyScene = { ...harness.scene, narrationText: '', subtitleText: '',
    soundCue: 'Regen; bei 0,25s Türklinke; bei 0,6s Schritte' };
  const foley = await harness.render('success', false, { scenes: [foleyScene] });
  assert.equal((await foley.promise).hasAudioTrack, true);
  assert.deepEqual(harness.audioSourceStarts.map(source => source.when), [0, 0.25, 0.6]);
  assert.equal(harness.sourceStopCount, foley.beforeSourceStop + 3);
  const continuous = await harness.render('success', false, { scenes: [
    { ...foleyScene, soundCue: 'Regen' }, { ...foleyScene, id: 'continued', index: 2, soundCue: 'Regen; bei 0,25s Türklinke' },
  ] });
  assert.equal((await continuous.promise).hasAudioTrack, true);
  assert.deepEqual(harness.audioSourceStarts.map(source => [source.when, source.duration]), [[0, 4], [2.25, 1.6]]);

  const spatialContext = new globalThis.AudioContext();
  const panners = [];
  spatialContext.createStereoPanner = () => {
    const node = { pan: { value: 0 }, connect(destination) { this.destination = destination; } };
    panners.push(node);
    return node;
  };
  const positionedScenes = [
    { ...foleyScene, soundCue: 'Regen [links]' },
    { ...foleyScene, id: 'continued', index: 2, soundCue: 'Regen [links]; bei 0,25s Türklinke [rechts]' },
    { ...foleyScene, id: 'repositioned', index: 3, soundCue: 'Regen [rechts]' },
  ];
  const spatial = await harness.render('success', false, { scenes: positionedScenes, audioContext: spatialContext });
  assert.equal((await spatial.promise).hasAudioTrack, true);
  assert.deepEqual(harness.audioSourceStarts.map(source => [source.when, source.duration]), [[0, 4], [2.25, 1.6], [4, 2]]);
  assert.deepEqual(panners.map(node => node.pan.value), [-0.65, 0.65, 0.65]);
  assert.ok(panners.every(node => node.destination?.stream.getAudioTracks().length === 1), 'panned effects reach the recorder destination');

  const spatialFallback = await harness.render('success', false, { scenes: [{ ...foleyScene, soundCue: 'Türklinke [rechts]' }] });
  assert.equal((await spatialFallback.promise).hasAudioTrack, true, 'the same effect remains audible without StereoPannerNode');
  assert.deepEqual(harness.audioSourceStarts.map(source => source.when), [0.2]);

  // Optional scene assets may fail without discarding valid soundtrack sources.
  const optionalMediaFetch = globalThis.fetch;
  const optionalMediaImage = globalThis.Image;
  try {
    globalThis.fetch = async (input, init) => {
      if (String(input) === 'data:audio/broken-fixture') return { ok: false, status: 404 };
      return optionalMediaFetch(input, init);
    };
    globalThis.Image = class BrokenImage {
      onload = null; onerror = null; crossOrigin = ''; _src = '';
      set src(value) { this._src = value; if (value) queueMicrotask(() => this.onerror?.()); }
      get src() { return this._src; }
    };
    const brokenScene = { ...harness.scene, audioDataUrl: 'data:audio/broken-fixture', imageUrl: 'data:image/broken-fixture' };
    run = await harness.render('success', true, { scenes: [brokenScene] });
    const withMusic = await run.promise;
    assert.equal(withMusic.hasAudioTrack, true, 'valid background audio survives a broken optional voiceover');
    assert.equal(withMusic.mediaWarnings.length, 2);
    assert.ok(withMusic.mediaWarnings.some(warning => warning.includes('Sprecheraufnahme')));
    assert.ok(withMusic.mediaWarnings.some(warning => warning.includes('Szenenbild')));
    assert.equal(harness.sourceStopCount, run.beforeSourceStop + 1);
    const silentCarrierStarts = harness.carrierStartCount;
    run = await harness.render('success', false, { scenes: [brokenScene] });
    const silent = await run.promise;
    assert.equal(silent.hasAudioTrack, false, 'all-invalid optional voiceovers must not advertise an audio track');
    assert.equal(harness.carrierStartCount, silentCarrierStarts, 'silence alone never creates an audio track');
    assert.equal(silent.mediaWarnings.length, 2);
    assert.ok(harness.tracks.every(track => track.stopped), 'unused destination track is stopped');
    run = await harness.render('success', false, { scenes: [{ ...brokenScene, audioDataUrl: 'data:audio/valid-fixture' }] });
    const withNarration = await run.promise;
    assert.equal(withNarration.hasAudioTrack, true, 'valid narration survives a broken optional image');
    assert.equal(withNarration.mediaWarnings.length, 1);
    assert.equal(harness.sourceStopCount, run.beforeSourceStop + 1);
    run = await harness.render('success', false, { audioUrl: 'data:audio/broken-fixture' });
    await assert.rejects(run.promise, /ausgewählte Audiospur/, 'explicitly selected soundtrack errors remain terminal');
    run = await harness.render('success', false, { scenes: [{ ...brokenScene, audioDataUrl: undefined }], requireSceneStills: true });
    await assert.rejects(run.promise, /Montagebild.*Kein Storyboard-Ersatz/, 'an explicit montage never replaces a broken selected picture');
    assert.ok(harness.tracks.every(track => track.stopped));
  } finally {
    globalThis.fetch = optionalMediaFetch;
    globalThis.Image = optionalMediaImage;
  }
  const keepAliveContext = new globalThis.AudioContext();
  const silentKeepAlive = keepAliveContext.createOscillator();
  const beforeKeepAliveStop = harness.keepAliveStopCount;
  run = await harness.render('success', true, { audioContext: keepAliveContext, audioKeepAlive: silentKeepAlive });
  await run.promise;
  assert.equal(harness.keepAliveStopCount, beforeKeepAliveStop + 1, 'gesture-authorized silent oscillator must stop after real audio sources are scheduled');
  run = await harness.render('start-throws', false);
  await assert.rejects(run.promise, /fake-recorder-start-failure/);
  assert.ok(harness.tracks.every((track) => track.stopped), 'MediaRecorder.start failure stops all stream harness.tracks');
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'MediaRecorder.start failure releases canvas backing memory');
  run = await harness.render('empty'); await assert.rejects(run.promise, /keine Videodaten/i);
  assert.ok(harness.tracks.every((track) => track.stopped)); assert.equal(harness.audioCloseCount, run.beforeClose + 1);
  run = await harness.render('oversized'); await assert.rejects(run.promise, /220-MiB-Speicherlimit/);
  assert.ok(harness.tracks.every((track) => track.stopped), 'oversized output must stop every stream track');
  run = await harness.render('error'); await assert.rejects(run.promise, /fake-recorder-error/);
  assert.ok(harness.tracks.every((track) => track.stopped)); assert.equal(harness.audioCloseCount, run.beforeClose + 1);
  run = await harness.render('early-stop'); await assert.rejects(run.promise, /vorzeitig (?:gestoppt|beendet)/);
  assert.ok(harness.tracks.every((track) => track.stopped)); assert.equal(harness.audioCloseCount, run.beforeClose + 1);
  run = await harness.render('audio-suspended'); await assert.rejects(run.promise, /Audiospur nicht starten/);
  assert.ok(harness.tracks.every((track) => track.stopped)); assert.equal(harness.audioCloseCount, run.beforeClose + 1);
  const abortController = new AbortController();
  run = await harness.render('success', true, { signal: abortController.signal, onProgress: (percent) => { if (percent > 10) abortController.abort(); } });
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  assert.ok(harness.tracks.every((track) => track.stopped), 'cancel must stop every stream track');
  assert.equal(harness.audioCloseCount, run.beforeClose + 1, 'cancel must close AudioContext');
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'cancel must release canvas backing memory');

  // Abort while Safari's AudioContext.resume() is unresolved must not hang
  // before MediaRecorder setup; audio harness.tracks and canvas are still released.
  const resumeAbort = new AbortController();
  run = await harness.render('audio-resume-pending', true, { signal: resumeAbort.signal });
  for (let i = 0; i < 12 && !harness.resolveAudioResume; i++) await Promise.resolve();
  assert.equal(typeof harness.resolveAudioResume, 'function', 'AudioContext.resume is pending');
  resumeAbort.abort();
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  harness.resolveAudioResume?.(); // settle the fake browser promise after ZERO has detached from it
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'abort during AudioContext activation releases canvas');

  // A background transition during pre-recorder AudioContext activation
  // is also observed; lifecycle monitoring starts before asynchronous setup.
  const earlyVisibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  run = await harness.render('audio-resume-pending', true);
  for (let i = 0; i < 12 && !harness.resolveAudioResume; i++) await Promise.resolve();
  assert.equal(typeof harness.resolveAudioResume, 'function');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await assert.rejects(run.promise, /Hintergrund verschoben/);
  harness.resolveAudioResume?.();
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'backgrounding during audio setup releases canvas');
  if (earlyVisibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', earlyVisibilityDescriptor);
  else delete window.document.visibilityState;

  // OPFS quota exhaustion after recorder start is terminal: stop once,
  // abort/remove the OPFS staging file, release media resources and never
  // create a decoder/share object URL.
  harness.installOpfsTestMode('quota');
  const urlsBeforeQuotaFailure = harness.createdObjectUrls;
  const stopsBeforeQuotaFailure = harness.recorderStopCount;
  const closesBeforeQuotaFailure = harness.audioCloseCount;
  const sourceStopsBeforeQuotaFailure = harness.sourceStopCount;
  run = await harness.render('success');
  await assert.rejects(run.promise, /Zwischenspeicher konnte einen Recorder-Abschnitt nicht sichern/);
  assert.equal(harness.recorderStopCount, stopsBeforeQuotaFailure + 1, 'OPFS write failure stops MediaRecorder exactly once');
  assert.equal(harness.audioCloseCount, closesBeforeQuotaFailure + 1, 'OPFS write failure closes AudioContext');
  assert.equal(harness.sourceStopCount, sourceStopsBeforeQuotaFailure + 1, 'OPFS write failure stops scheduled audio sources');
  assert.equal(harness.opfsWriterAbortCount, 1, 'OPFS writer is aborted after quota failure');
  assert.equal(harness.opfsEntryRemoveCount, 1, 'quota failure removes the temporary OPFS entry once');
  assert.equal(harness.opfsGetFileCount, 0, 'quota failure never snapshots or finalizes partial bytes');
  assert.equal(harness.createdObjectUrls, urlsBeforeQuotaFailure, 'failed OPFS bytes never reach decoder or share URL creation');
  assert.ok(harness.tracks.every((track) => track.stopped), 'quota failure releases every MediaStream track');
  assert.equal(harness.createdCanvases.at(-1)?.width, 0, 'quota failure releases canvas backing memory');
  harness.installOpfsTestMode('off');

  // A NotReadableError from the OPFS snapshot rejects finalization before
  // decoder/share handoff and still releases the recorder's resources.
  harness.installOpfsTestMode('unreadable');
  const urlsBeforeSnapshotFailure = harness.createdObjectUrls;
  const stopsBeforeSnapshotFailure = harness.recorderStopCount;
  const closesBeforeSnapshotFailure = harness.audioCloseCount;
  const sourceStopsBeforeSnapshotFailure = harness.sourceStopCount;
  run = await harness.render('success');
  await assert.rejects(run.promise, /simulated snapshot read failure/);
  assert.equal(harness.recorderStopCount, stopsBeforeSnapshotFailure + 1);
  assert.equal(harness.audioCloseCount, closesBeforeSnapshotFailure + 1, 'snapshot failure closes AudioContext');
  assert.equal(harness.sourceStopCount, sourceStopsBeforeSnapshotFailure + 1, 'snapshot failure stops scheduled audio sources');
  assert.equal(harness.opfsGetFileCount, 1);
  assert.equal(harness.opfsWriterAbortCount, 1);
  assert.equal(harness.opfsEntryRemoveCount, 1);
  assert.equal(harness.createdObjectUrls, urlsBeforeSnapshotFailure, 'unreadable OPFS snapshot never reaches browser decoder');
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);
  harness.installOpfsTestMode('off');

  // A pending OPFS write plus Safari backgrounding must abort the writer,
  // reject the harness.render, and never wait for the unresolved write to complete.
  harness.installOpfsTestMode('pending-write');
  const urlsBeforeSuspendedWrite = harness.createdObjectUrls;
  const closesBeforeSuspendedWrite = harness.audioCloseCount;
  const sourceStopsBeforeSuspendedWrite = harness.sourceStopCount;
  const stopsBeforeSuspendedWrite = harness.recorderStopCount;
  run = await harness.render('success');
  await new Promise(setImmediate);
  assert.equal(typeof harness.resolvePendingOpfsWrite, 'function', 'the OPFS write is intentionally pending');
  const suspendedVisibility = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await assert.rejects(run.promise, /Hintergrund verschoben/);
  assert.equal(harness.recorderStopCount, stopsBeforeSuspendedWrite + 1, 'backgrounding during OPFS write stops MediaRecorder exactly once');
  assert.equal(harness.audioCloseCount, closesBeforeSuspendedWrite + 1, 'backgrounding during OPFS write closes AudioContext');
  assert.equal(harness.sourceStopCount, sourceStopsBeforeSuspendedWrite + 1, 'backgrounding during OPFS write stops scheduled audio sources');
  assert.equal(harness.opfsWriterAbortCount, 1, 'backgrounding aborts the pending OPFS writer');
  assert.equal(harness.opfsEntryRemoveCount, 1, 'backgrounding removes the temporary entry best-effort');
  assert.equal(harness.createdObjectUrls, urlsBeforeSuspendedWrite, 'suspended incomplete output never reaches decode/share');
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);
  harness.resolvePendingOpfsWrite();
  if (suspendedVisibility) Object.defineProperty(window.document, 'visibilityState', suspendedVisibility);
  else delete window.document.visibilityState;
  harness.installOpfsTestMode('off');

  // MediaRecorder.onerror can race the asynchronous onstop finalizer after
  // the OPFS File snapshot exists but before its staging entry is removed.
  // The recorder error must win: no preview URL is created and cleanup is
  // shared with the in-flight finalize operation.
  harness.installOpfsTestMode('pending-removal');
  const urlsBeforeRecorderErrorRace = harness.createdObjectUrls;
  run = await harness.render('success', false);
  await new Promise(setImmediate);
  assert.equal(harness.opfsGetFileCount, 1, 'onstop finalizer obtained the OPFS snapshot');
  assert.equal(typeof harness.resolvePendingOpfsRemoval, 'function', 'onstop finalizer is waiting for OPFS removal');
  harness.latestRecorder.onerror?.({ error: new Error('simulated recorder error during snapshot cleanup') });
  // Resolve the shared removeEntry promise so both finalize and abort cleanup
  // can settle; the harness.render must not claim cleanup before this point.
  harness.resolvePendingOpfsRemoval();
  await assert.rejects(run.promise, /simulated recorder error during snapshot cleanup/);
  assert.equal(harness.opfsWriterAbortCount, 1, 'recorder error and finalizer share one writer abort');
  assert.equal(harness.opfsEntryRemoveCount, 1, 'recorder error and finalizer share one staging-entry removal');
  assert.equal(harness.createdObjectUrls, urlsBeforeRecorderErrorRace, 'recorder error during finalize never creates a decoder/share URL');
  harness.resolvePendingOpfsRemoval();
  await Promise.resolve();
  harness.installOpfsTestMode('off');

  // Abort while detectRecordedContainer is waiting for its 16-byte header
  // read. The pending Blob read may finish later, but it must not allocate a
  // decoder/share ObjectURL or revive the completed harness.render.
  const originalBlobSlice = Blob.prototype.slice;
  let resolvePendingContainerRead = null;
  Blob.prototype.slice = function(start, end, contentType) {
    const part = originalBlobSlice.call(this, start, end, contentType);
    if (harness.recorderMode === 'container-header-pending' && this.size === 6 && start === 0) {
      return { arrayBuffer: () => new Promise((resolve) => {
        resolvePendingContainerRead = () => { void part.arrayBuffer().then(resolve); };
      }) };
    }
    return part;
  };
  const containerAbort = new AbortController();
  const urlsBeforeContainerAbort = harness.createdObjectUrls;
  run = await harness.render('container-header-pending', false, { signal: containerAbort.signal });
  await new Promise(setImmediate);
  assert.equal(typeof resolvePendingContainerRead, 'function', 'container signature read is deferred');
  containerAbort.abort();
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  assert.equal(harness.createdObjectUrls, urlsBeforeContainerAbort, 'aborted container signature read never creates a decoder URL');
  resolvePendingContainerRead();
  Blob.prototype.slice = originalBlobSlice;
  harness.recorderMode = 'success';

  // Abort during an unresolved image load must actively cancel the image
  // request and settle the export without waiting for a future load event.
  const originalImage = globalThis.Image;
  const pendingImages = [];
  globalThis.Image = class PendingImage {
    width = 100; height = 100; crossOrigin = ''; onload = null; onerror = null; _src = '';
    constructor() { pendingImages.push(this); }
    set src(value) { this._src = value; }
    get src() { return this._src; }
  };
  const loadAbort = new AbortController();
  run = await harness.render('success', false, { scenes: [{ ...harness.scene, imageUrl: 'https://example.test/pending.jpg' }], signal: loadAbort.signal });
  for (let i = 0; i < 12 && pendingImages.length === 0; i++) await Promise.resolve();
  assert.equal(pendingImages.length, 1, 'image loading is pending before cancellation');
  loadAbort.abort();
  await assert.rejects(run.promise, (error) => error.name === 'AbortError');
  assert.equal(pendingImages[0].src, '', 'abort clears the pending image source');
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);
  globalThis.Image = originalImage;

  // A Safari background transition aborts the export, and simultaneous
  // external abort/background events must still call MediaRecorder.stop once.
  const visibilityDescriptor = Object.getOwnPropertyDescriptor(window.document, 'visibilityState');
  const visibilityAbort = new AbortController();
  const beforeStopCount = harness.recorderStopCount;
  run = await harness.render('success', false, { signal: visibilityAbort.signal });
  for (let i = 0; i < 12 && (!harness.latestRecorder || harness.latestRecorder.state !== 'recording'); i++) await Promise.resolve();
  Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  visibilityAbort.abort();
  await assert.rejects(run.promise, /Hintergrund verschoben|AbortError/);
  assert.equal(harness.recorderStopCount, beforeStopCount + 1, 'racing lifecycle aborts stop the recorder exactly once');
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);
  if (visibilityDescriptor) Object.defineProperty(window.document, 'visibilityState', visibilityDescriptor);
  else delete window.document.visibilityState;

  // pagehide is handled independently from visibilitychange and also
  // prevents a navigation from leaving an active recorder behind.
  run = await harness.render('success', false);
  for (let i = 0; i < 12 && (!harness.latestRecorder || harness.latestRecorder.state !== 'recording'); i++) await Promise.resolve();
  window.dispatchEvent(new window.Event('pagehide'));
  await assert.rejects(run.promise, /ZERO-Seite verlassen/);
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);

  // stop may be delivered asynchronously by Safari; the final dataavailable
  // event must be flushed before the OPFS/memory sink is finalized.
  run = await harness.render('delayed-stop', false);
  const delayed = await run.promise;
  assert.ok(delayed.sizeBytes > 0);
  assert.ok(harness.tracks.every((track) => track.stopped));

  // MediaRecorder's final dataavailable must precede stop. Any non-standard
  // late data or duplicate stop event is ignored, never appended after finalize.
  run = await harness.render('late-data', false);
  const lateDataResult = await run.promise;
  assert.equal(lateDataResult.sizeBytes, 6, 'dataavailable after stop is ignored');
  assert.ok(harness.tracks.every((track) => track.stopped));
  run = await harness.render('duplicate-stop', false);
  const duplicateStopResult = await run.promise;
  assert.equal(duplicateStopResult.sizeBytes, 6, 'duplicate stop event does not finalize twice');
  assert.ok(harness.tracks.every((track) => track.stopped));

  // If Safari changes recorder state but never dispatches stop, the 60s
  // watchdog rejects the export and still releases all media resources.
  run = await harness.render('stop-no-event', false);
  for (let i = 0; i < 200 && !harness.longTimers.some((timer) => timer.delay === 60_000 && !timer.cleared); i++) await Promise.resolve();
  harness.fireLongTimer(60_000);
  await assert.rejects(run.promise, /kein stop-Event/);
  assert.ok(harness.tracks.every((track) => track.stopped));
  assert.equal(harness.createdCanvases.at(-1)?.width, 0);

  const originalUserAgent = window.navigator.userAgent;
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
  harness.supportsMp4 = true;
  harness.recordedContainer = 'mp4';
  const carrierStopsBeforeCodec = harness.carrierStopCount;
  run = await harness.render('unsupported-mp4-codec', true, { requireMp4: true });
  await assert.rejects(run.promise, /H\.264.*AAC-LC/);
  assert.equal(harness.carrierStopCount, carrierStopsBeforeCodec + 1, 'early codec rejection releases the audio carrier');
  assert.ok(harness.recordedFrameClockMs < 2000, 'known incompatible codecs stop before the full scene is recorded');
  run = await harness.render('success');
  const iphoneMp4 = await run.promise;
  assert.equal(iphoneMp4.mimeType, 'video/mp4', 'iPhone export must be based on actual MP4 container signature');
  assert.equal(iphoneMp4.hasAudioTrack, true);
  assert.equal(iphoneMp4.audioTrackMetadataVerified, true, 'MP4 audio must be confirmed from sample tables and mdat payload');
  assert.equal(iphoneMp4.audioPlaybackVerified, false, 'MP4 AAC samples are not proof of audible audio playback');
  harness.recordedContainer = 'mp4';
  // A real compositor call with synthetic browser/recorder media: initial
  // image I/O precedes the recording clock, and a pending next image never
  // delays the 80s timeline or the four narration start offsets.
  const beforePreloadImage = globalThis.Image;
  const syncImages = [];
  try {
    harness.recordedContainer = 'mp4-audio-tail';
    globalThis.Image = class ControlledImage {
      width = 720; height = 1280; crossOrigin = ''; onload = null; onerror = null; _src = '';
      constructor() { syncImages.push(this); }
      set src(value) { this._src = value; }
      get src() { return this._src; }
    };
    const syncScenes = Array.from({ length: 4 }, (_, index) => ({
      ...harness.scene, id: 'sync-' + index, index: index + 1,
      title: 'Szene ' + (index + 1), durationSec: 20,
      narrationText: 'Deutsche Erzählerstimme für Szene ' + (index + 1),
      subtitleText: 'Deutsche Erzählerstimme für Szene ' + (index + 1),
      audioDataUrl: 'data:audio/voice-' + index,
      ...(index < 2 ? { imageUrl: 'data:image/scene-' + index } : {}),
    }));
    run = await harness.render('success', false, {
      scenes: syncScenes, aspectRatio: '16:9', requestedResolution: '1080p', burnSubtitles: true,
    });
    for (let i = 0; i < 100 && syncImages.length === 0; i++) await Promise.resolve();
    assert.equal(syncImages.length, 1, 'first image preloads before recording');
    assert.equal(harness.latestRecorder.state, 'inactive', 'initial image loading does not consume recorded time');
    syncImages[0].onload?.();
    const synced = await run.promise;
    assert.equal(synced.mimeType, 'video/mp4');
    assert.equal(synced.durationSec, 80);
    assert.equal(synced.hasAudioTrack, true);
    assert.equal(synced.audioTrackMetadataVerified, true);
    assert.equal(synced.audioPlaybackVerified, false);
    assert.equal(synced.mp4Recovery.width, 1920);
    assert.equal(synced.mp4Recovery.height, 1080);
    assert.match(synced.subtitleSrt, /00:01:00,000 --> 00:01:01,000\nDeutsche Erzählerstimme für Szene 4/);
    assert.ok(Math.abs(harness.recordedFrameClockMs - 80_000) < 0.001, 'media lookahead never extends the recording clock');
    assert.deepEqual(harness.audioSourceStarts.map(source => source.when), [0, 20, 40, 60]);
    assert.deepEqual(harness.audioSourceStarts.map(source => source.duration), [1, 1, 1, 1]);
    assert.equal(syncImages.length, 2);
    assert.equal(syncImages[1].src, '', 'pending lookahead image is cancelled at its scene boundary');
    assert.equal(synced.mediaWarnings.length, 1);
    assert.ok(synced.mediaWarnings[0].includes('Szene 2'));

    // Both freshly rendered and older V1 checkpoints need the video's
    // presentation endpoint even if there is 200 ms of trailing AAC.
    let checkpointBlob;
    const checkpointDirectory = async () => ({
      async getFileHandle(_name, options) {
        if (!checkpointBlob && !options?.create) throw new DOMException('missing checkpoint', 'NotFoundError');
        return {
          async getFile() { return checkpointBlob; },
          async createWritable() {
            const parts = [];
            return { async write(blob) { parts.push(blob); }, async close() { checkpointBlob = new Blob(parts); }, async abort() {} };
          },
        };
      },
      async removeEntry() { checkpointBlob = undefined; },
    });
    const identity = { id: 'episode', ownerId: 'owner', version: 1, updatedAt: '2026-12-08T00:00:00Z' };
    const store = createVideoExportCheckpointStore(checkpointDirectory);
    assert.equal(await store.save(identity, synced), true);
    assert.equal((await store.read(identity)).manifest.recovery.allowRecorderLeadIn, true);
    const legacyRecovery = { ...synced.mp4Recovery, allowRecorderLeadIn: false, useVideoPresentationEnd: false };
    assert.equal(await store.save(identity, { ...synced, mp4Recovery: legacyRecovery }), true);
    const stored = await createVideoExportCheckpointStore(checkpointDirectory).read(identity);
    assert.ok(stored);
    const { restoreTimelineVideo } = await import('../lib/localVideoCompositor.ts');
    const recovered = await restoreTimelineVideo(stored);
    assert.equal(recovered.durationSec, 80);
    assert.equal(recovered.hasAudioTrack, true);
    assert.equal(recovered.videoDecodeVerified, true);
    assert.equal(recovered.subtitleSrt, synced.subtitleSrt);
    assert.deepEqual(new Uint8Array(await recovered.blob.arrayBuffer()), new Uint8Array(await synced.blob.arrayBuffer()));
  } finally {
    globalThis.Image = beforePreloadImage;
    harness.recordedContainer = 'mp4';
  }

  const maxDurationScenes = Array.from({ length: 120 }, (_, index) => ({
    ...harness.scene, id: 'long-' + index, index: index + 1, durationSec: 10,
    subtitleText: 'Untertitel ' + (index + 1), narrationText: '',
  }));
  run = await harness.render('success', true, {
    scenes: maxDurationScenes, aspectRatio: '9:16', requestedResolution: '1080p', burnSubtitles: true,
  });
  const longExport = await run.promise;
  assert.equal(longExport.durationSec, 1200);
  assert.equal(longExport.hasAudioTrack, true);
  assert.equal(longExport.mp4Recovery.width, 720);
  assert.equal(longExport.mp4Recovery.height, 1280);
  assert.ok(longExport.mediaWarnings.some(warning => warning.includes('720p statt gewünschter 1080p')));
  assert.match(longExport.subtitleSrt, /120\n00:19:50,000 --> 00:20:00,000\nUntertitel 120$/);

  const revokedBeforeWrongDimensions = harness.revokedObjectUrls;
  run = await harness.render('wrong-dimensions', false);
  await assert.rejects(run.promise, /geplanten .* Pixel/);
  assert.equal(harness.revokedObjectUrls, revokedBeforeWrongDimensions + 1);

  const urlsBeforeMp4DecoderFailure = harness.createdObjectUrls, revokedBeforeMp4DecoderFailure = harness.revokedObjectUrls;
  run = await harness.render('browser-decoder-error', false);
  await assert.rejects(run.promise, /konnte das MP4 nicht decodieren/);
  assert.equal(harness.createdObjectUrls, urlsBeforeMp4DecoderFailure + 1);
  assert.equal(harness.revokedObjectUrls, revokedBeforeMp4DecoderFailure + 1, 'a structurally valid but undecodable MP4 never reaches preview/share');
  harness.recordedContainer = 'mp4-no-audio';
  run = await harness.render('success');
  await assert.rejects(run.promise, /keine Audio-Samples/);
  assert.ok(harness.tracks.every((track) => track.stopped));
  harness.recordedContainer = 'mp4-unexpected-audio';
  run = await harness.render('success', false);
  await assert.rejects(run.promise, /unerwartete Audiospur/);
  assert.ok(harness.tracks.every((track) => track.stopped));
  harness.recordedContainer = 'mp4';
  run = await harness.render('success', false);
  assert.equal((await run.promise).hasAudioTrack, false);
  const urlsBeforeInvalidByteMap = harness.createdObjectUrls;
  run = await harness.render('bad-mp4-offset', false);
  await assert.rejects(run.promise, /mdat-Nutzdatenbox/);
  assert.equal(harness.createdObjectUrls, urlsBeforeInvalidByteMap, 'an MP4 with sample offsets outside mdat is rejected before a shareable object URL is created');
  assert.ok(harness.tracks.every((track) => track.stopped));
  const urlsBeforeDecoderFailure = harness.createdObjectUrls, revokedBeforeDecoderFailure = harness.revokedObjectUrls;
  run = await harness.render('browser-decoder-error', false);
  await assert.rejects(run.promise, /konnte das MP4 nicht decodieren/);
  assert.equal(harness.createdObjectUrls, urlsBeforeDecoderFailure + 1, 'a private decode URL is created for the media element');
  assert.equal(harness.revokedObjectUrls, revokedBeforeDecoderFailure + 1, 'a failed decode URL is revoked and never returned for sharing');
  const urlsBeforeInvalidCodec = harness.createdObjectUrls;
  run = await harness.render('bad-mp4-codec', false);
  await assert.rejects(run.promise, /SPS-NAL passt nicht/);
  assert.equal(harness.createdObjectUrls, urlsBeforeInvalidCodec, 'MP4 with inconsistent AVC decoder configuration is rejected before a shareable URL is created');
  harness.supportsMp4 = false;
  run = await harness.render('success');
  await assert.rejects(run.promise, /Safari hat keinen MP4-Container|keinen MP4-Export/);

  // Some browser builds leave MediaRecorder.mimeType empty when the default
  // recorder is selected. Verify that the final bytes, not a guessed WebM
  // fallback, decide whether the iPhone MP4 export is accepted.
  harness.forceEmptyMime = true;
  harness.recordedContainer = 'mp4';
  run = await harness.render('success');
  const defaultRecorderMp4 = await run.promise;
  assert.equal(defaultRecorderMp4.mimeType, 'video/mp4');
  assert.equal(defaultRecorderMp4.videoDecodeVerified, true);
  assert.equal(defaultRecorderMp4.audioPlaybackVerified, false);
  assert.equal(defaultRecorderMp4.audioTrackMetadataVerified, true);
  assert.equal(defaultRecorderMp4.blob?.type, 'video/mp4');
  assert.equal(defaultRecorderMp4.mp4Recovery.width, 1080);
  assert.equal(defaultRecorderMp4.mp4Recovery.height, 1920);
  harness.forceEmptyMime = false;
  harness.recordedContainer = 'webm';
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: originalUserAgent });
  console.log('renderTimelineVideo JSDOM/FakeMediaRecorder integration: MP4/WebM, abort during image load, Safari background, idempotent stop, delayed/missing stop event and cleanup checks passed');
} finally { harness.close(); }
