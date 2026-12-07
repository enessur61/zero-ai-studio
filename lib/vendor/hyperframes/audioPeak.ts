// Copyright 2026 HeyGen, Inc.
// SPDX-License-Identifier: Apache-2.0
// Selected original functions from heygen-com/hyperframes at f5b57c46a5a8514ab4d3a26066c535a6865afd0e.
// packages/core/src/audioAnalysis.ts (blob 0d8bdbbfb8888fb34fc6a1485a4d6bf2961e49e7): peak kernel and truePeak.
// packages/core/src/audioGain.ts (blob 2974388cc95d177b7a3fd80b56a93750ec651ce2): dB conversions.
// ZERO added provenance and the truePeak export; full license: docs/licenses/hyperframes-APACHE-2.0.txt.

const TRUE_PEAK_OVERSAMPLE = 4;
const TRUE_PEAK_TAPS = 12;

const TRUE_PEAK_KERNELS = Array.from({ length: TRUE_PEAK_OVERSAMPLE - 1 }, (_, phase) => {
  const offset = (phase + 1) / TRUE_PEAK_OVERSAMPLE;
  return Float64Array.from({ length: 2 * TRUE_PEAK_TAPS }, (_, tap) => {
    const x = tap - TRUE_PEAK_TAPS + 1 - offset;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    return sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / TRUE_PEAK_TAPS));
  });
});

/**
 * The 4× oversampled peak, interpolated only between samples at least half the sample peak: overshooting both
 * neighbours by 6 dB takes energy near Nyquist that real program material does not carry.
 */
export function truePeak(channel: Float32Array): number {
  let samplePeak = 0;
  for (let i = 0; i < channel.length; i++) samplePeak = Math.max(samplePeak, Math.abs(channel[i]!));
  const floor = samplePeak / 2;
  const taps = 2 * TRUE_PEAK_TAPS;
  let peak = samplePeak;
  for (let n = 0; n + taps <= channel.length; n++) {
    if (
      Math.abs(channel[n + TRUE_PEAK_TAPS - 1]!) < floor &&
      Math.abs(channel[n + TRUE_PEAK_TAPS]!) < floor
    )
      continue;
    for (const kernel of TRUE_PEAK_KERNELS) {
      let y = 0;
      for (let tap = 0; tap < taps; tap++) y += channel[n + tap]! * kernel[tap]!;
      if (y > peak) peak = y;
      else if (-y > peak) peak = -y;
    }
  }
  return peak;
}

/** Linear gain from a decibel value. Owner of the dB → gain formula. */
export function audioDbToGain(db: number): number {
  return 10 ** (db / 20);
}
/** Inverse of `audioDbToGain`. Caller must pass a positive finite gain. */
export function audioGainToDb(gain: number): number {
  return 20 * Math.log10(gain);
}
