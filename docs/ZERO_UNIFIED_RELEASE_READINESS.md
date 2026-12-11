# Unified ZERO main studio: rollout evidence (2026-12-02)

This is the existing main studio's release candidate, not a second application.
Baseline: a483edb88710c07afee042451d9e080b8e845a32. Main live: 65a4efa4e66aa0caacf15d4771b24a9909c0eddd. Preview live: 9ac135836b41cd36e6c91ba06a574965f26bbb32. Both are ancestors of the candidate. PR 123 is not part of this rollout.

## Piper compatibility

The existing free service is deployed at 33bad1679fa52ecd86e8bd1b83e47832ecfa0845. It supports the pinned model and accepts fresh requests, but does not implement a worker-side idempotency journal. Fresh synthesis still requires the existing health, authentication and cost gates. For an existing reservation, the studio may poll its PostgreSQL cache; it must not resend a synthesis to an unverified worker. New worker code advertises the SQLite protocol, not a durability guarantee.

Leave ZERO_PIPER_WORKER_REPLAY_PERSISTENCE_CONFIRMED unset on the existing free infrastructure. Only a separately verified durable journal, covering all still-recoverable reservations (including across worker upgrades and restarts), permits enabling this flag. No paid storage or worker upgrade is authorized by this document.

The rollout tests use mocked request/response dependencies and actual handler code, not real Piper inference. Live model loading, intelligibility, and a real audio response through the authenticated studio still need verification.

## Release blockers

- Full npm build/CI-equivalent validation cannot be run in the current partial local checkout. The registry probe failed with EAI_AGAIN. Do not equate focused module tests with a production build.
- The candidate introduces database-scoped migrations 5 through 12. Production startup invokes ensureZeroCostResourceSchema, which calls applyZeroSchemaMigrationsWithClient; starting this release can mutate the database. Do not deploy it before explicit production migration approval, a verified backup and schema preflight.
- The existing Render preview PostgreSQL is not a verified production database. Its external IP allowlist is empty, and a read-only metadata query was refused. Do not open the database's network access merely for this test.
- The native Node service must separately prove FFmpeg/FFprobe readiness before optional CPU export is enabled; the fallback remains opt-in.
- No new web service, database, paid resource, workflow run, migration, or deployment is created by this candidate.

Release acceptance order: full build and targeted smoke tests; read-only production schema assessment and backup; explicitly authorized migration/deploy to the existing main URL; authenticated Piper WAV test; actual iPhone episode creation and MP4 playback. Preserve the existing deployment and database until these gates are satisfied.
