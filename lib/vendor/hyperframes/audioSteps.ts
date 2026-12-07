// Copyright 2026 HeyGen, Inc.
// SPDX-License-Identifier: Apache-2.0
// Vendored from heygen-com/hyperframes, packages/core/src/audioSteps.ts
// Revision f5b57c46a5a8514ab4d3a26066c535a6865afd0e; original blob b81508cb60f3dd4da7d8c5d3b7fee04c1bcf7806.
// ZERO added provenance; audioResample uses an explicit .ts import. License: docs/licenses/hyperframes-APACHE-2.0.txt.

/** A long computation that yields between short pieces of work, so a caller can pause it. */
export type Steps<T> = Generator<void, T, void>;

export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
