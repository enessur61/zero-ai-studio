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


## Browser-native decode gate and audio evidence

After container/sample/timeline validation, the completed Blob is now opened through one temporary HTMLVideoElement and one object URL. ZERO waits for both loadedmetadata and canplay, checks finite duration and nonzero decoded dimensions, then seeks to the beginning, midpoint and near the end. At each position it requires a requestVideoFrameCallback frame whose mediaTime is close to the seek target. MediaError, missing frames, seek/decode timeouts and AbortSignal cancellation reject the export. A failed gate revokes its object URL; on success that same URL is transferred to the preview/share UI and later revoked by the component lifecycle. The Blob is passed directly to createObjectURL; the gate does not call arrayBuffer(), create a second full-file Blob or copy the 20-minute output into JavaScript memory.

The decode element is muted and inline. Safari permits muted inline video playback without the audible autoplay permission that applies to unmuted media; this avoids unexpected sound during validation. A play() rejection still fails closed rather than pretending that metadata is a decoded frame. requestVideoFrameCallback has been supported by WebKit since Safari 15.4. Older WebKit versions or embedded environments without it are rejected by this strict gate instead of silently falling back to timeupdate. The gate also observes MediaError during play and frame waits, bounds a pending play() promise, pauses again if that native promise resolves late, and ignores frame callbacks delivered after timeout/cancellation. It combines the caller AbortSignal with page lifecycle events: a hidden document (visibilitychange) or pagehide aborts the in-flight check and is not resumed after Safari returns to the foreground. This is intentionally fail-closed; the user must retry rather than receive success based on callbacks delayed across suspension. Pending event listeners, timers and frame callbacks are removed on settlement; late seeked/frame events cannot settle an already rejected wait. On failure, the gate revokes its one object URL exactly once. On success, it detaches and pauses the temporary video element and transfers that same URL to the caller, which owns its eventual revocation. Forced WebKit process termination remains outside JavaScript cleanup guarantees.

Audio evidence is deliberately separate:
- MP4 sample tables and the AAC-LC configuration prove only that an audio track and its sample bytes are structurally present and that the declared track timeline is plausible.
- HTMLMediaElement.audioTracks has limited browser availability and is treated as optional diagnostic information only. Its absence is reported as unknown, not as proof that the file has no audio.
- The decode gate keeps the element muted and does not claim that AAC frames were audibly rendered. ZERO reports audioPlaybackVerified=false. Real audible playback and A/V sync must still be checked by a person on the target iPhone and in the destination player.

The browser gate checks three representative presentation points, not every encoded frame and not uninterrupted 20-minute playback. A browser can still encounter a later decoder stall, device suspension, output-route problem or AAC payload error. Passing this gate is stronger than container metadata validation, but it is not a full-duration decode or audio listening test.

## Export handoff and preview ownership

Film Director owns the decoded preview URL through an explicit `ObjectUrlLease`. When the preview is replaced, the project changes, the export is shared/downloaded, or the component unmounts, it pauses the captured `<video>` element, removes its `src`, calls `load()` to detach the Safari media resource, and releases the URL lease. Lease release is idempotent, so overlapping project-switch/unmount cleanup cannot revoke the same URL twice. The separate `VideoObjectUrlRegistry` remains scoped to Video Studio scene/preview references; Film Director does not register its episode export in that registry.

The share/download action is single-flight. A successful native share or initiated browser download clears the exact preview that was handed off, releasing the component's Blob reference and preview URL. A cancelled share (`AbortError`) deliberately keeps the preview available and does not start a download. The download fallback owns a second short-lived URL for up to 60 seconds so Safari can begin consuming the file; its revocation callback is guarded to run once. A stale completion from an older share sheet cannot clear a newer export or display a success message for a different project.

Film Director passes the compositor's original Blob directly to `File`/download; it no longer fetches the preview URL to construct another full-size Blob when the optional `blob` field is missing. If the original Blob is unavailable, the action fails closed and asks for a fresh export. This avoids an explicit second full-file fetch/copy, but does not guarantee that WebKit's internal `File` or Web Share implementation is zero-copy. The 60-second download URL intentionally retains the underlying Blob until revocation; actual memory reclamation timing remains browser-controlled.

## Safari download URL lease and completion boundary

The browser-download fallback creates one object URL for the original Blob and dispatches a temporary anchor click. The URL is retained for a 60-second grace period after that dispatch. If Safari backgrounds the page, the expiry timer may be throttled or stopped; a timer callback that runs while the document is hidden does not revoke the URL. The lease resumes its absolute deadline check on `visibilitychange` to visible or `pageshow`. A `pagehide` event pauses the timer but deliberately does not revoke: the page may enter the back/forward cache or Safari may still be processing the handoff. If the document is actually discarded, the browser releases its document-scoped object URLs; if it is restored, `pageshow` resumes cleanup. If browser timers cannot be scheduled, ZERO retains the URL rather than risking premature revocation; it can then remain until a later lifecycle event or document discard.

An anchor `click()` returning only means the DOM activation call returned. It does not prove Safari accepted the download, finished writing it, or saved it to Files. iOS Safari exposes no standard web-platform event that confirms completion of an `<a download>` transfer. ZERO therefore reports that Safari was *asked* to download, not that the download completed. If anchor creation, insertion, or `click()` throws before activation returns, the unused URL is revoked immediately. Each export owns an independent idempotent lease, so repeated exports cannot revoke one another's URLs. No full Blob or ArrayBuffer copy is introduced: the download URL references the existing Blob directly. Actual physical memory reclamation remains controlled by WebKit after the final URL and other references are released.

## Acceptance still required

1. On the actual target iPhone/iOS build, verify OPFS feature detection and a write/close/getFile/delete round-trip.
2. Export a short MP4 and a full 20-minute MP4 while Safari remains foregrounded; record actual output size, elapsed time, memory behavior, and whether the OPFS path or memory fallback was selected.
3. Verify the browser-native decode gate on the physical iPhone, then separately listen to the AAC output and check A/V sync in iPhone Safari and after sharing to Files/Photos.
4. Verify cancellation during AudioContext activation, image/video loading, frame pacing, OPFS setup/write/finalization, and recorder stop; verify `visibilitychange`/`pagehide` interruption, storage quota exhaustion, device low-storage conditions and temporary-entry cleanup.

No physical iPhone test, 20-minute export, browser quota measurement, build or automated test run is claimed by this source review. The code review adds idempotent recorder stop handling, abort-aware media/audio waits, Safari background/pagehide interruption, bounded OPFS abort cleanup, and revocation of a final Blob URL when the pipeline is cancelled or rejects the returned export.

## Sources

- W3C, *MediaStream Recording*: https://www.w3.org/TR/mediastream-recording/ — individual timeslice Blobs need not be playable; the ordered completed concatenation must be playable.
- W3C, *ISO BMFF Byte Stream Format*: https://www.w3.org/TR/mse-byte-stream-format-isobmff/ — each media segment contains one `moof` followed by one or more `mdat` boxes.
- WebKit, *The File System API with Origin Private File System*: https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/
- WebKit, *New WebKit Features in Safari 15.4* (requestVideoFrameCallback): https://webkit.org/blog/12445/new-webkit-features-in-safari-15-4/
- WebKit, *New Video Policies for iOS* (muted inline playback and user-gesture rules): https://webkit.org/blog/6784/new-video-policies-for-ios/
- MDN, *HTMLMediaElement.audioTracks* (limited availability): https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/audioTracks
- Apple, *Safari 26.0 Release Notes* (File System WritableStream API): https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes
- WebKit, *WebKit Features in Safari 26.0*: https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
- Can I use, *FileSystemFileHandle.createWritable*: https://caniuse.com/mdn-api_filesystemfilehandle_createwritable
- Can I use, *Window.showSaveFilePicker*: https://caniuse.com/mdn-api_window_showsavefilepicker
