# ZERO – iOS Safari MP4 streaming and storage boundary

**Review date:** 30 November 2026  
**Target:** iPhone Safari, zero-cost browser-only delivery

## What Safari supports

- WebKit's Origin Private File System (OPFS) is a private storage area owned by the web origin. It is not a normal folder in the iPhone Files app and is not directly visible to Photos.
- WebKit documents OPFS availability in Safari from iOS 15.2. Private Browsing is an exception where OPFS is unavailable.
- The File System WritableStream API, including `FileSystemFileHandle.createWritable()`, is supported in Safari/iOS 26 and later. Safari versions before 26 have OPFS handles but do not expose this writable-stream path.
- The user-facing file picker API `showSaveFilePicker()` is not a supported iOS Safari route. ZERO must not assume it can stream directly into a user-selected Files/Photos destination.
- OPFS quotas are browser-managed and device-dependent. API presence does not guarantee enough free space for a 20-minute export, persistence under storage pressure, or successful sharing on every device.

## ZERO implementation

The compositor feature-detects all OPFS pieces it needs: `navigator.storage.getDirectory()`, `getFileHandle()`, `createWritable()` and `getFile()`. If the complete path is available, each MediaRecorder Blob chunk is serialized into the private file stream rather than retained as a JavaScript BlobPart array. At stop, the writer is closed, the resulting File snapshot is checked against the number of bytes written, and the temporary OPFS entry is removed. If OPFS or writable streams are unavailable (including private-browsing or older Safari cases), ZERO uses the bounded in-memory fallback.

Both paths retain the 220 MiB hard ceiling. The limit is checked before each chunk is queued to the sink; a chunk that would cross the cap is rejected and recording is stopped. OPFS moves encoded chunks off the JavaScript heap; it does not eliminate storage quota limits, browser process memory used by canvas/decoders, the cost of obtaining a File snapshot, or memory pressure during native share/download. Five-second MediaRecorder timeslices reduce per-event/Blob overhead; they do not reduce total encoded bytes. Individual timeslice Blobs are not assumed to be playable or complete MP4 fragments: the MediaStream Recording specification requires only the ordered concatenation of all Blobs from a completed recording to be playable. ZERO therefore writes every non-empty Blob unchanged and in event arrival order, then validates the completed file's `moof`/`mdat` sample references after `stop`. The export path reads only a small container header for MIME detection and bounded MP4 metadata/sample tables; it does not call `arrayBuffer()` on the complete finished video.

The OPFS file is temporary browser-private staging. The compositor now returns the `getFile()` snapshot directly rather than creating an additional `slice()` Blob wrapper; the temporary OPFS entry is then removed while the immutable snapshot remains the export source. For native sharing, ZERO must still construct a named `File` with the verified MIME type because the OPFS snapshot has a temporary name and may have an empty `type`. The File API accepts the snapshot as a Blob part, but web standards do not promise that every browser implements this wrapper as zero-copy. Therefore ZERO removes an avoidable intermediate wrapper, but does not claim zero-copy RAM behavior or a guaranteed memory peak. Final delivery still uses the Web Share API or browser download path. The Film Director hands the compositor-verified container MIME to the share helper, which constructs the named `File` and invokes `navigator.share()` synchronously before its first asynchronous wait; this preserves Safari's transient user activation. Non-verified callers retain byte-signature inspection, but that asynchronous inspection cannot promise a user-activation-preserving share call. ZERO does not claim that a web app can directly write a finished MP4 into the iPhone Photos library.

## 20-minute estimate and limits

For the long iPhone profile (1.1 Mbit/s video + 96 kbit/s audio), a 1,200-second export is approximately 179.4 MB of encoded payload before MP4/container overhead. The 220 MiB ceiling is a rejection boundary, not a promise that every iPhone has enough OPFS quota or RAM. The export can still fail earlier because of Safari suspension, quota exhaustion, thermal/resource pressure, MediaRecorder limitations, audio muxing, or native share constraints. ZERO now aborts the render when `visibilitychange` reports a hidden document or `pagehide` fires; the 60-second recorder-stop watchdog and 22-minute overall watchdog are best-effort browser timers and cannot execute while iOS has fully suspended or terminated the page. If iOS terminates the WebKit process without delivering a lifecycle event, JavaScript cleanup cannot run; a temporary OPFS entry may remain until the origin's storage is reclaimed. ZERO cannot guarantee cleanup after forced process termination.

## Acceptance still required

1. On the actual target iPhone/iOS build, verify OPFS feature detection and a write/close/getFile/delete round-trip.
2. Export a short MP4 and a full 20-minute MP4 while Safari remains foregrounded; record actual output size, elapsed time, memory behavior, and whether the OPFS path or memory fallback was selected.
3. Verify that MP4 contains real video and audio samples and plays with audible sound in iPhone Safari and after sharing to Files/Photos.
4. Verify cancellation during AudioContext activation, image/video loading, frame pacing, OPFS setup/write/finalization, and recorder stop; verify `visibilitychange`/`pagehide` interruption, storage quota exhaustion, device low-storage conditions and temporary-entry cleanup.

No physical iPhone test, 20-minute export, browser quota measurement, build or automated test run is claimed by this source review. The code review adds idempotent recorder stop handling, abort-aware media/audio waits, Safari background/pagehide interruption, bounded OPFS abort cleanup, and revocation of a final Blob URL when the pipeline is cancelled or rejects the returned export.

## Sources

- W3C, *MediaStream Recording*: https://www.w3.org/TR/mediastream-recording/ — individual timeslice Blobs need not be playable; the ordered completed concatenation must be playable.
- W3C, *ISO BMFF Byte Stream Format*: https://www.w3.org/TR/mse-byte-stream-format-isobmff/ — each media segment contains one `moof` followed by one or more `mdat` boxes.
- WebKit, *The File System API with Origin Private File System*: https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/
- Apple, *Safari 26.0 Release Notes* (File System WritableStream API): https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes
- WebKit, *WebKit Features in Safari 26.0*: https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
- Can I use, *FileSystemFileHandle.createWritable*: https://caniuse.com/mdn-api_filesystemfilehandle_createwritable
- Can I use, *Window.showSaveFilePicker*: https://caniuse.com/mdn-api_window_showsavefilepicker
