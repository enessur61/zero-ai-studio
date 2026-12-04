# ZERO Film Production and Continuity

The release candidate adds an autonomous, bounded film-production workflow and a persistent continuity workspace.

## Film Director

- Creates a German-language film concept, screenplay and a bounded scene plan.
- Allows a user-selected total runtime from 20 to 1,200 seconds; the server and local renderer enforce the 20-minute ceiling.
- Validates camera movement values and keeps character appearance prompts consistent.
- Can attach the project to a continuity series. Existing contradictions stop generation until they are resolved.
- Scene revisions are versioned. A targeted correction must be explicitly confirmed and is rejected if the conflict remains.

## Autonomous production

The production pipeline coordinates project/scene persistence, available voiceovers, and local timeline rendering. Missing or unreachable scene images/clips fall back to the local storyboard treatment instead of aborting the whole export. The renderer verifies that every expected frame was recorded before reporting success. New Wan jobs are disabled because ZERO does not use cloud GPUs. Previously archived project clips may still be restored for playback or local editing. Temporary Blob URLs are kept out of persisted project JSON and revoked when their owner is released.

The current Video Studio also persists timeline edits with optimistic project-version checks. Wan job history is normalized before it reaches the iPhone UI, and queued/running jobs can be cancelled through the authenticated worker proxy.

## Continuity and dramaturgy

Continuity state is stored with the ZERO database and initialized when older database or backup payloads are loaded. It tracks series, character knowledge, events, relationships, locations, scene versions, semantic conflicts, and dramaturgy analyses.

The dramaturgy analysis endpoint uses only an enabled, tested free model through ZERO's provider gates. Cloudflare Workers AI is blocked until both free-plan attestations are explicitly enabled. Gemini requests remain blocked unless the free-tier-only switch is explicitly confirmed. There is no paid fallback.

## Wan and Piper limits

- New Wan/GPU generation is hard-disabled in ZERO product code. Legacy readiness/history code remains for compatibility; environment flags cannot authorize new GPU jobs.
- Previously archived project clips may still be played or included in local timeline exports; this does not start new inference.
- Piper uses the pinned German Thorsten model revision and validates model integrity. CI validates metadata, cache behavior and the ARM64 container, but does not download voice weights or synthesize speech.
- The Render preview service does not automatically include the optional GPU/Piper workers. Their URLs and tokens must be configured separately; no production secrets are copied.

## Validation boundary

Automated tests do not prove a 20-minute export on a physical iPhone, MP4 codec availability in the installed Safari version, real Piper inference, or production hosting readiness. Those require separate acceptance checks.
