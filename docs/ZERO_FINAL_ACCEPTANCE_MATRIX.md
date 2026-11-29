# ZERO – Final Acceptance Matrix

Stand: 2026-11-29  
Branch: `feat/zero-phase-closeout`  
Current closeout revision before this document: `713f3e1f14acda9ddd230e71013b2735ac5345bc`

This matrix separates repository implementation from external acceptance. A green CI run does not prove a live provider, a physical iPhone, a production restore, or a release is operationally accepted.

## Phase status

| Phase | Scope | Repository status | Remaining acceptance |
|---|---|---|---|
| 1 | Inventory and backup foundation | Implemented | Operational backup evidence must be checked in the actual deployment environment before release. |
| 2 | ZERO Core and 0 EUR security architecture | Implemented; policy and PostgreSQL controls covered by CI | Verify actual deployment configuration and billing controls before any provider enablement. |
| 3 | Model Hub and adapters | Catalog and fail-closed activation policy implemented; 49 catalog entries and 12 auto-managed free-cloud entries covered by tests | Fresh live test per provider/model, verified license/terms and current free-tier/billing confirmation. No provider has been activated by this closeout. |
| 4 | Audio Studio and speech pipeline | Implemented in repository | Device/runtime acceptance for each selected native engine remains separate; no unverified local model weights are implied. |
| 5 | Persistent Memory | PostgreSQL persistence and backup/restore code present | Controlled restore rehearsal against an isolated, representative backup is outstanding. Do not run against production without explicit operational authorization and a rollback plan. |
| 6 | Image Studio | Local editing and bounded 2x upscale implemented and regression-tested | Vision and generative image features remain gated on a supported provider's live verification. |
| 7 | Video Studio | Local compositor, export and 60-second hard limit implemented | Physical-device playback/export acceptance remains an operational check. No generative video capability is claimed without a verified GPU worker. |
| 8 | Music Studio | Procedural audio and offline WAV export implemented | Product-level listening/acceptance on the target iPhone remains outstanding. |
| 9 | Character Engine | Character profiles and studio handoff implemented | End-to-end visual/voice consistency depends on the separately verified media engines selected for production. |
| 10 | Film Director | Multi-step film pipeline and scene handoff implemented | End-to-end production acceptance depends on image, voice and video engines that are actually available and verified. |
| 11 | Automation and web intelligence | Bounded plan creation and confirmation gate implemented and tested; confirmation does not execute work | Real execution modules and a supervised end-to-end practice run remain outstanding. Search grounding remains provider-gated. |
| 12 | Native iOS integration | Unsigned Simulator/device builds and 46 Swift 6 XCTest cases passed in CI; Core ML toolchain provenance audit passed | Install/run on the physical iPhone 16 Pro Max and validate actual on-device model inference with verified model artifacts. |

## Verified on closeout revision

On `713f3e1f14acda9ddd230e71013b2735ac5345bc`, the three relevant workflow runs completed successfully:

- Full ZERO CI: `46277360727`
- PostgreSQL 16.16 Resource Guard integration: `46277360774`
- Native iOS build and toolchain audit: `46277360812`

The PR records six required green checks, including browser E2E, lint, application tests, PostgreSQL revision/concurrency integration, production build/server smoke, ARM64/Piper container smoke and Compose/Caddy validation. The native iOS workflow built unsigned Simulator and iPhone-device targets and passed 46 Swift 6 XCTest cases.

These are CI results, not proof of production deployment or physical-device acceptance.

## Security and release gates

1. **TLA+ trust:** Do not execute or enable the currently investigated TLA+ artifacts as a production trust root until the source, immutable release, artifact digest/signature and maintainer key binding are independently authenticated. The current evidence and blockers are documented in PR #124.
2. **Model/provider activation:** Keep providers disabled until a fresh live test, verified terms, free-tier status and all shared/provider-specific cost gates are independently confirmed. No paid fallback.
3. **Physical iPhone:** Run the app on the actual target device; verify installation, permissions, memory behavior, audio/video paths and real inference using authenticated model artifacts.
4. **Memory recovery:** Rehearse restore on an isolated database copy, validate row counts/integrity and document rollback before any production restore procedure.
5. **Automation:** Execute only allowlisted local actions in a supervised practice run; prove that external actions remain confirmation-gated and that failures/retries are safe.
6. **Release:** Review and merge the stacked PRs in dependency order, then perform a separately authorized deployment and production smoke test. This closeout does not authorize merge or deployment.

## Current safety boundary

- PR #124 remains Draft and unmerged; PR #123 remains unchanged and Draft.
- Issue #71 remains untouched.
- No production migration, production restore, deployment, Render operation, provider call, paid service or GPU reservation was performed.
- No physical iPhone test is claimed.
