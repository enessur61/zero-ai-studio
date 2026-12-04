# ZERO MP4 presentation timeline

Status: source-level implementation on `feat/zero-phase-closeout`; no local test/build or physical iPhone acceptance is claimed.

## Container evidence from Safari MediaRecorder

WebKit documents Safari MediaRecorder output as MP4 with H.264 video and AAC audio. Its MediaRecorder API is designed to record arbitrary MediaStream tracks, including canvas video and Web Audio, which is the architecture used by ZERO. See [WebKit's MediaRecorder API note](https://webkit.org/blog/11353/).

A 15 May 2026 field report with an actual Safari MediaRecorder MP4 dump describes Safari output as fragmented MP4, with `ftyp`, `moov`, then `moof`/`mdat` fragment pairs. Its inspected Safari init segment has `mvhd`, `tkhd` and `mdhd` durations all set to zero; the report notes that Safari MediaRecorder's `moov` does not carry total-duration metadata. ZERO therefore treats zero header durations as unspecified and derives final duration from the completed fragment sample timelines. This is important: zero `mdhd` is not interpreted as a zero-length audio/video track. See [AddPipe's Safari/Chrome MP4 duration report](https://blog.addpipe.com/duration-in-mp4-files-produced-by-chrome-safari/).

The report establishes the fragmented container layout and zero-duration-header case; it does **not** establish one universal AAC edit-list or priming layout for every Safari/iOS release. ZERO does not invent one.

## Timing model implemented

- Classic tracks: DTS is the cumulative sum of `stts` sample deltas. PTS is DTS plus the matching `ctts` composition offset.
- Fragmented tracks: DTS begins at `tfdt`; sample durations resolve in ISO precedence order `trun` per-sample duration, then `tfhd` default, then `trex` default. PTS is DTS plus `trun` composition-time offset.
- `ctts` version 0 and `trun` version 0 offsets are unsigned. Version 1 offsets are signed, so negative B-frame offsets are preserved.
- DTS must remain contiguous across every fragment. PTS intervals are sorted in presentation order (not decode order, because B-frame reordering is valid) and must not contain material gaps or overlaps.
- The parser checks PTS start/end boundaries and compares A/V duration, start and end drift. A/V boundary tolerance is 250 ms; sample-interval gap/overlap tolerance is 1 ms.
- Rate-1 `elst` entries are mapped from movie timescale to media timescale. `media_time = -1` is a leading/empty edit. A positive `media_time` trims the media timeline; its start is treated as explicit encoder priming only for AAC `mp4a`. The unreferenced media tail is reported as explicit padding.
- `mdhd` is checked against decode-time sample-duration sum when nonzero. `tkhd` is checked against the edited track duration when nonzero. `mvhd` is checked against the longest edited track when nonzero. All three may be zero in a Safari MediaRecorder fragmented init segment and are then treated as unspecified, not as evidence of a zero-length recording.
- Sample-description switching is not inferred: each media track must expose one sample description, and fragment defaults/overrides must continue to reference entry 1. Metadata parsing is bounded to 64 MiB, 250,000 samples per track and 500,000 samples total. This covers the intended 20-minute 24-fps video plus 48-kHz AAC track without expanding unbounded sample metadata.
- The export gate applies the resulting timeline check before it returns the Blob/object URL to the share/download layer. The 1,200-second cap is applied to video, audio and movie presentation endpoints (with 1 ms numerical allowance only).


## Sample-byte mapping and MediaRecorder chunk assembly

The byte validator runs before the timeline validator and before the compositor creates the final object URL:

- Classic MP4 sample sizes from `stsz`/`stz2` are grouped by `stsc` and resolved through `stco`/`co64`. Every complete chunk byte range must fit inside one actual `mdat` payload range; the sample-description index must resolve to the one supported `stsd` entry.
- Fragmented MP4 resolves each sample size using `trun` per-sample size, then `tfhd` default size, then `trex` default size. A run is a contiguous byte range. Every run must fit wholly inside an `mdat` payload associated with its own `moof`, before the next `moof`.
- `tfhd.base_data_offset` is an absolute file offset and takes precedence when present. Otherwise `default-base-is-moof` anchors the offset at the enclosing `moof`; legacy implicit addressing uses the first `moof` or the end of the preceding `traf` data. A simultaneous `base-data-offset-present` and `default-base-is-moof` flag is accepted with the explicit base offset taking precedence (the latter flag is ignored in that case).
- `trun.data_offset` is decoded as a signed 32-bit value and added to the resolved base. Negative offsets are supported only when the resulting absolute byte position is safe and points into the associated `mdat` payload.
- One `moof` may own multiple following `mdat` boxes. Each `trun` must fit wholly inside one of them; a run cannot bridge an intervening MP4 box header. Each referenced byte range is claimed once. Overlapping ranges between chunks, runs, tracks or fragments fail closed.
- The parser rejects fragments with no following `mdat` before the next `moof`, references into an earlier fragment's `mdat`, references that jump past the next `moof`, missing sample bytes, zero/unknown sample sizes, malformed trailing fields, duplicate track IDs, unknown `trex` track IDs, and unsupported/multiple sample-description entries.

### Five-second MediaRecorder slices

ZERO calls `MediaRecorder.start(5000)` for long renders. These `dataavailable` Blobs are **not parsed or required to be individually playable**. The OPFS sink serializes writes in event arrival order and writes each Blob byte-for-byte; it does not strip, rewrite, or add MP4 headers. Only after the final `dataavailable` event and `stop` does ZERO snapshot the complete OPFS file and run the whole-file MP4 checks.

This matches the MediaStream Recording specification: individual Blobs emitted by `timeslice` or `requestData()` need not be playable, while the concatenation of all Blobs from a completed recording must be playable. AddPipe's Safari capture report shows Safari emits fragmented MP4 with `ftyp`/`moov` followed by `moof`/`mdat` pairs and that timeslice events carry actual data; it does not guarantee every iOS/Safari release uses identical chunk boundaries. Therefore the source-level contract is byte-preserving concatenation, not an assumption that every five-second Blob is a standalone fragment.

The tests split a byte stream at arbitrary positions—including inside box headers and payloads—and verify that the OPFS sink's final snapshot exactly matches the original byte sequence. Separate parser fixtures cover a single `moof` with multiple `mdat` boxes, multiple `moof`/`mdat` pairs, absolute and signed relative offsets, missing payload bytes, cross-fragment references and overlapping ranges. These are synthetic fixtures, not captures from a physical iPhone.

### Deliberate limits

- Only one sample-description entry (index 1) per media track is accepted. Codec/sample-description switching is not implemented.
- Explicit external `dref` entries are rejected; only a self-contained `url ` data-reference entry is accepted when a `dinf/dref` table is present. If no `dinf` is present, all referenced sample bytes must still resolve inside the file's own `mdat` payloads. Encrypted sample entries (`encv`/`enca`, `sinf`/`schm`/`tenc`) and fragment auxiliary-data boxes (`senc`/`saiz`/`saio`) fail closed.
- Fragment data references are restricted to `mdat` boxes after the current `moof` and before the next `moof`, matching the W3C ISO-BMFF media-segment layout used by browser Media Source pipelines. Exotic files that intentionally reference data outside this segment layout fail closed.
- The validator verifies byte ranges and sample sizes, not the contents of H.264/AAC elementary streams. A byte-complete MP4 can still contain undecodable or silent codec payloads; actual iPhone playback and audible A/V acceptance remain necessary.


## Codec configuration and decoder plausibility

The byte/sample validator now also validates the decoder configuration attached to each supported sample description. This is a structural codec-header check, not a software decoder:

- Video accepts avc1 and avc3 H.264 sample entries only. Exactly one avcC box is required. The parser checks AVCDecoderConfigurationRecord version/reserved bits/NAL length-size, SPS/PPS lengths and NAL unit types, and verifies that SPS profile/compatibility/level bytes match the avcC declaration. avc1 requires at least one SPS and PPS. avc3 may omit out-of-band SPS/PPS because that sample-entry type permits in-band parameter sets; ZERO does not currently decode the media payload to prove those in-band parameter sets are present.
- Audio accepts mp4a AAC-LC only. Exactly one esds is required. Descriptor lengths and nesting are bounds-checked; the MPEG-4 Audio object type, audio stream type, DecoderSpecificInfo and AudioSpecificConfig are parsed. AAC-LC object type, channel configuration and sampling frequency must agree with the mp4a AudioSampleEntry fields. Truncated, duplicated or contradictory codec configuration fails closed.
- The first video sample must be a sync/keyframe. Classic stss is checked when present (absence retains the ISO meaning that all samples are sync samples). Fragmented sample flags are resolved in trun per-sample / first-sample, tfhd, then trex default precedence. A first video sample marked non-sync is rejected.
- A fragmented file must have ftyp and moov before the first moof, exactly one mvex, and a trex default for every supported audio/video track. Each moof may contain at most one traf for a given track ID; every tfhd ID must map to a track in the initialization segment. Fragment decode-time continuity remains validated separately by mp4Timeline.ts through tfdt/trun.
- These checks prove that the declared sample entry and decoder configuration are internally plausible and consistent. They do not parse every H.264 slice, prove SPS/PPS references are valid throughout the stream, decode AAC access units, or guarantee a browser/Photos player will accept the result. A file can still contain corrupted elementary-stream bytes despite valid mdat ranges and headers.

### Safari codec scope

WebKit documents Safari MediaRecorder MP4 output using H.264 video and AAC audio. ZERO requests an explicit H.264/AAC-LC MIME type on its MP4 path, and accepts H.264 avc1/avc3 configuration variants rather than pinning a single H.264 profile/level. Safari 18.4 also documents WebM/Opus, an MP4 example combining H.264 with Opus, fragmented MP4, HEVC/AV1 video, and ALAC/PCM audio. Those are valid Safari capabilities, but are not the current ZERO export contract: Opus-in-MP4, HEVC/AV1, WebM, ALAC and PCM sample entries are rejected rather than being mislabeled as H.264/AAC MP4. AAC HE-AAC and other AudioObjectTypes are also outside the current AAC-LC contract. If ZERO later requests those MIME types, their sample-entry/config parsers and playback acceptance must be added explicitly.

The H.264 configuration parser checks the declared SPS/PPS framing and consistency but does not parse the full SPS/PPS syntax or slice payloads. For avc3, in-band parameter-set presence is not proven. The AAC parser checks AAC-LC AudioSpecificConfig and metadata agreement but does not decode AAC frames or inspect priming/padding acoustically. Therefore a successful structural validation is not equivalent to a decode test.

## Browser decode gate boundary

The compositor now runs a browser-native HTMLVideoElement check after byte/sample/codec/timeline validation. It requires loadedmetadata, canplay, nonzero video dimensions and three requestVideoFrameCallback presentation frames following seeks near the start, midpoint and end. A MediaError, seek timeout, missing frame or abort prevents the export result and revokes the internal object URL. The Blob is handed directly to URL.createObjectURL; no full-file ArrayBuffer or duplicate Blob is made. The same verified URL is returned to the UI and revoked by the component lifecycle. This is representative video decoding only, not a full 20-minute playback proof.

The video element is muted during the check. HTMLMediaElement.audioTracks is optional and has limited availability, so it is only diagnostic; ZERO does not infer audio presence from its absence. MP4 AAC sample mapping/configuration and track timing are structural evidence only. audioPlaybackVerified remains false: the browser gate does not establish audible AAC output or listening quality.

## AAC priming and padding: explicit limits

AAC encoder delay and tail padding are only reported as known when an `elst` media range explicitly removes them. Without that signal, the parser reports `primingMetadata: not-signalled`, leaves the exact trim values unknown, and still validates the actual encoded audio PTS boundaries against video. It does not claim that the AAC payload is sample-accurately audible from its first encoded frame.

If `iTunSMPB` appears in the movie metadata, export fails closed because that override is not yet parsed. `cslg` composition-time shift metadata and non-rate-1 edit lists also fail closed. This avoids silently ignoring metadata that changes the presentation timeline. The parser does not decode AAC frames or inspect audible silence; metadata-only checks cannot prove the acoustic onset or subjective sync.

## Remaining acceptance

1. Run `npm run test:video-studio-dom` and `npm run lint` on the exact branch head in a real project runner; neither was available during this source-only review.
2. Capture and retain actual MP4 files from the target iPhone/Safari version for: video-only, video+WebAudio AAC, a 5-second timeslice, a 20-minute run, and background/suspend abort. Inspect their `moov`, `moof`, `mdat`, `elst`, `ctts` and `trun` layouts and add those exact fixtures.
3. On the physical iPhone, verify that the finished file opens in Photos/Files/QuickTime-compatible players, that audio is present and synchronized at the start/middle/end, and that a full 20-minute export does not exhaust memory or OPFS quota.
4. No CI workflow, paid service, cloud GPU, migration, deployment or PR #123 action is part of this acceptance.

## References

- [W3C: MediaStream Recording](https://www.w3.org/TR/mediastream-recording/) — individual timeslice Blobs need not be playable; the ordered concatenation of a completed recording must be playable.
- [W3C: ISO BMFF Byte Stream Format](https://www.w3.org/TR/mse-byte-stream-format-isobmff/) — a media segment is one `moof` followed by one or more `mdat` boxes; all referenced samples must be present in those boxes.
- [WebKit: MediaRecorder API](https://webkit.org/blog/11353/) — Safari's H.264/AAC MP4 MediaRecorder path.
- [WebKit: Safari 18.4 media format support](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/) — additional HEVC/AV1 video and ALAC/PCM recording capabilities.
- [AddPipe, 15 May 2026: Duration in MP4 Files Produced by Chrome/Safari](https://blog.addpipe.com/duration-in-mp4-files-produced-by-chrome-safari/) — actual Safari fragmented MP4 dump and zero `mvhd`/`tkhd`/`mdhd` duration example.
- [ISO/IEC MPEG contribution: Clarifications on ISOBMFF negative composition offsets](https://biblio.telecom-paristech.fr/cgi-bin/download.cgi?id=14941) — signed version-1 `ctts` composition offsets and B-frame ordering.
