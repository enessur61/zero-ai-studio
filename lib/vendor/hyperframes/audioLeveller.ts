// Copyright 2026 HeyGen, Inc.
// SPDX-License-Identifier: Apache-2.0
// Original analysis excerpt: heygen-com/hyperframes f5b57c46a5a8514ab4d3a26066c535a6865afd0e,
// packages/core/src/audioLeveller.ts blob 9cb0cdeeb11df0851647ae81435029f2ce5340e1.
// ZERO adapts imports and uses only the pure analysis (no HyperFrames graph).
// Full license: docs/licenses/hyperframes-APACHE-2.0.txt.
import { windowDb, windowSizeFor } from './audioLevelWindows.ts';
interface HfAutomationPoint { t: number; v: number }

/** One window per emitted point; the hop keeps the lane inside its budget. */
const FRAME_SECONDS = 4096 / 48_000;
const POINT_BUDGET = 400;
/** Below this, a window is silence rather than a quiet passage worth lifting. */
const FLOOR_BELOW_PEAK_DB = 42;
/** How far a correction may go. Beyond this, lifting a whisper only lifts the room. */
const MAX_LIFT_DB = 12;
const MAX_CUT_DB = 12;
/** Ignore differences smaller than this — they are not audible and they add points. */
const SNAP_DB = 0.4;
/** Attack/release in seconds, so a correction rides the phrase and not the syllable. */
const ATTACK_S = 0.35;
const RELEASE_S = 0.9;

export interface HfLevellerSettings {
  /** 0 = leave it alone, 1 = as even as this can make it. */
  strength: number;
}

export const DEFAULT_LEVELLER: HfLevellerSettings = { strength: 0.5 };

export interface HfLevellerProfile {
  /** How much of the measured difference to correct. */
  correction: number;
}

/**
 * One knob to a profile, the shape `carveProfile` established.
 *
 * At full strength this still corrects only most of the difference: driving a
 * track to a flat line removes the performance along with the inconsistency.
 */
export function levellerProfile(strength: number): HfLevellerProfile {
  const s = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0.5;
  return { correction: Number((0.25 + s * 0.6).toFixed(3)) };
}

/**
 * Measure a track and return the gain moves that even it out, in dB against
 * clip-local seconds. Empty when there is nothing worth correcting.
 */
export function analyseLevelling(
  samples: Float32Array,
  sampleRate: number,
  strength = DEFAULT_LEVELLER.strength,
): HfAutomationPoint[] {
  if (samples.length === 0 || sampleRate <= 0) return [];
  const profile = levellerProfile(strength);
  const FRAME = windowSizeFor(sampleRate, FRAME_SECONDS);
  const hop = Math.max(FRAME, Math.ceil(samples.length / POINT_BUDGET));

  const levels: number[] = [];
  const times: number[] = [];
  for (let start = 0; start < samples.length; start += hop) {
    levels.push(windowDb(samples, start, FRAME));
    times.push((start + FRAME / 2) / sampleRate);
  }
  const speaking = levels.filter((d) => Number.isFinite(d));
  if (speaking.length === 0) return [];

  const peak = Math.max(...speaking);
  const floor = peak - FLOOR_BELOW_PEAK_DB;
  /**
   * The target is a level the track ALREADY REACHES — the 80th percentile of
   * its speaking windows — not an absolute one.
   *
   * Anchoring it to an absolute figure means an already-even track gets pulled
   * bodily up or down to meet it, which is a volume change wearing a
   * levelling label. Against a level the track reaches, its loud passages
   * correct to roughly nothing and only the quiet ones move, which is what
   * evening out means. It is a percentile rather than the peak so one loud
   * word cannot set the target for the whole track.
   */
  const sorted = [...speaking].sort((a, b) => a - b);
  const target = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8))] ?? peak;

  const attack = 1 - Math.exp(-(hop / sampleRate) / ATTACK_S);
  const release = 1 - Math.exp(-(hop / sampleRate) / RELEASE_S);

  let applied = 0;
  const raw: HfAutomationPoint[] = [];
  levels.forEach((db, i) => {
    // Silence is left alone. Lifting a pause only lifts the room with it.
    const wanted =
      Number.isFinite(db) && db > floor
        ? Math.max(-MAX_CUT_DB, Math.min(MAX_LIFT_DB, (target - db) * profile.correction))
        : 0;
    applied += (wanted > applied ? attack : release) * (wanted - applied);
    const v = Math.abs(applied) < SNAP_DB ? 0 : Number(applied.toFixed(1));
    raw.push({ t: Number((times[i] ?? 0).toFixed(3)), v });
  });

  // Keep only the moves. A run of equal values is held by keeping the last of
  // the run, or interpolation would slide across a passage that is steady.
  const points: HfAutomationPoint[] = [];
  let lastKept = 0;
  let keptIndex = -1;
  raw.forEach((pt, i) => {
    if (i !== raw.length - 1 && Math.abs(pt.v - lastKept) < SNAP_DB) return;
    if (i > 0 && keptIndex !== i - 1) {
      const prev = raw[i - 1];
      if (prev) points.push(prev);
    }
    points.push(pt);
    lastKept = pt.v;
    keptIndex = i;
  });

  // A lane of zeroes is not a correction, it is a lane that says nothing. An
  // author who runs this on an even track should be told there was nothing to
  // do, not handed an inert envelope to wonder about.
  if (points.length === 0 || points.every((p) => p.v === 0)) return [];
  // A lane's first point has to sit at the clip's start, or everything before
  // it is drawn from wherever the first move happens to be.
  if ((points[0]?.t ?? 0) > 0) points.unshift({ t: 0, v: points[0]?.v ?? 0 });
  return points;
}

