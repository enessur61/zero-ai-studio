// Copyright 2026 HeyGen, Inc.
// SPDX-License-Identifier: Apache-2.0
// Vendored from heygen-com/hyperframes, packages/core/src/mediaDisplaySize.ts
// Revision f5b57c46a5a8514ab4d3a26066c535a6865afd0e; original blob 2746a7cf3ad627eb3ba1a6154f77c8ee96da8bcb.
// ZERO added this provenance header only. License: docs/licenses/hyperframes-APACHE-2.0.txt.

/** A video file's facts as ffprobe reports them, as far as its shown size needs. */
export interface MediaDisplayFacts {
  width: number;
  height: number;
  sampleAspectRatio?: number;
  rotation?: number;
}

/** The size a browser lays a video file out at: narrow pixels make it taller, wide ones wider, then it turns. */
export function naturalVideoSize(facts: MediaDisplayFacts): { width: number; height: number } {
  const ratio = facts.sampleAspectRatio ?? 1;
  const width = ratio > 1 ? Math.round(facts.width * ratio) : facts.width;
  const height = ratio < 1 ? Math.round(facts.height / ratio) : facts.height;
  return Math.abs(facts.rotation ?? 0) % 180 === 90
    ? { width: height, height: width }
    : { width, height };
}

export function parseSampleAspectRatio(value: string | undefined): number | undefined {
  const [num, den] = (value ?? "").split(":").map(Number);
  if (!num || !den || !Number.isFinite(num) || !Number.isFinite(den)) return undefined;
  const ratio = num / den;
  return Math.abs(ratio - 1) < 1e-3 ? undefined : ratio;
}

/** The turn ffprobe reports for a stream, from its display matrix or its older `rotate` tag. */
export function streamRotation(stream: {
  side_data_list?: { rotation?: number | string }[];
  tags?: Record<string, string | undefined>;
}): number | undefined {
  const turn = Number(
    stream.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ??
      stream.tags?.rotate ??
      0,
  );
  return Number.isFinite(turn) && turn % 360 !== 0 ? turn : undefined;
}
