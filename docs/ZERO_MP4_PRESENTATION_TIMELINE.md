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

## AAC priming and padding: explicit limits

AAC encoder delay and tail padding are only reported as known when an `elst` media range explicitly removes them. Without that signal, the parser reports `primingMetadata: not-signalled`, leaves the exact trim values unknown, and still validates the actual encoded audio PTS boundaries against video. It does not claim that the AAC payload is sample-accurately audible from its first encoded frame.

If `iTunSMPB` appears in the movie metadata, export fails closed because that override is not yet parsed. `cslg` composition-time shift metadata and non-rate-1 edit lists also fail closed. This avoids silently ignoring metadata that changes the presentation timeline. The parser does not decode AAC frames or inspect audible silence; metadata-only checks cannot prove the acoustic onset or subjective sync.

## Remaining acceptance

1. Run `npm run test:video-studio-dom` and `npm run lint` on the exact branch head in a real project runner; neither was available during this source-only review.
2. Capture and retain actual MP4 files from the target iPhone/Safari version for: video-only, video+WebAudio AAC, a 5-second timeslice, a 20-minute run, and background/suspend abort. Inspect their `moov`, `moof`, `mdat`, `elst`, `ctts` and `trun` layouts and add those exact fixtures.
3. On the physical iPhone, verify that the finished file opens in Photos/Files/QuickTime-compatible players, that audio is present and synchronized at the start/middle/end, and that a full 20-minute export does not exhaust memory or OPFS quota.
4. No CI workflow, paid service, cloud GPU, migration, deployment or PR #123 action is part of this acceptance.

## References

- [WebKit: MediaRecorder API](https://webkit.org/blog/11353/) — Safari's H.264/AAC MP4 MediaRecorder support and MediaStream input model.
- [AddPipe, 15 May 2026: Duration in MP4 Files Produced by Chrome/Safari](https://blog.addpipe.com/duration-in-mp4-files-produced-by-chrome-safari/) — actual Safari fragmented MP4 dump and zero `mvhd`/`tkhd`/`mdhd` duration example.
- [ISO/IEC MPEG contribution: Clarifications on ISOBMFF negative composition offsets](https://biblio.telecom-paristech.fr/cgi-bin/download.cgi?id=14941) — signed version-1 `ctts` composition offsets and B-frame ordering.
