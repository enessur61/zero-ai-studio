// Copyright 2026 HeyGen, Inc.
// SPDX-License-Identifier: Apache-2.0
// Original analysis excerpt: heygen-com/hyperframes f5b57c46a5a8514ab4d3a26066c535a6865afd0e,
// packages/core/src/audioAnalysis.ts blob 0d8bdbbfb8888fb34fc6a1485a4d6bf2961e49e7.
// Full license: docs/licenses/hyperframes-APACHE-2.0.txt.
export const windowSizeFor = (sampleRate: number, seconds: number): number =>
  2 ** Math.round(Math.log2(sampleRate * seconds));

/** Level in dB of one window, or -Infinity for silence. */
export function windowDb(samples: Float32Array, from: number, count: number): number {
  let sum = 0;
  let n = 0;
  for (let i = from; i < from + count; i++) {
    const s = samples[i];
    if (s === undefined) break;
    sum += s * s;
    n += 1;
  }
  if (n === 0) return Number.NEGATIVE_INFINITY;
  const rms = Math.sqrt(sum / n);
  return rms > 0 ? 20 * Math.log10(rms) : Number.NEGATIVE_INFINITY;
}

