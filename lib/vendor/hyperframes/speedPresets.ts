// Original HyperFrames source excerpt, Apache-2.0.
// Revision f5b57c46a5a8514ab4d3a26066c535a6865afd0e; packages/core/src/speedRamp.ts
// Blob c9c7e99afb43a2eee9dcfa7df37bd0681ff8ac80. Full license: docs/licenses/hyperframes-APACHE-2.0.txt.
// ZERO: retain original speed preset definitions; independent normalized visual-only integrator.
interface RatePreset {
  id: string;
  label: string;
  /** Points as [progress 0..1 through the clip, speed]. */
  points: ReadonlyArray<readonly [number, number]>;
}

/** The CapCut-style presets; `speedPresetLane` stretches one over a clip's duration. */
export const SPEED_PRESETS = [
  {
    id: "montage",
    label: "Montage",
    points: [
      [0, 0.9],
      [0.15, 0.3],
      [0.5, 2.5],
      [0.85, 0.3],
      [1, 0.9],
    ],
  },
  {
    id: "hero",
    label: "Hero",
    points: [
      [0, 1],
      [0.25, 1.6],
      [0.5, 0.25],
      [0.75, 1.6],
      [1, 1],
    ],
  },
  {
    id: "bullet",
    label: "Bullet",
    points: [
      [0, 3],
      [0.4, 3],
      [0.5, 0.15],
      [0.6, 3],
      [1, 3],
    ],
  },
  {
    id: "jump-cut",
    label: "Jump cut",
    points: [
      [0, 0.5],
      [0.24, 0.5],
      [0.26, 3],
      [0.5, 3],
      [0.52, 0.5],
      [0.74, 0.5],
      [0.76, 3],
      [1, 3],
    ],
  },
  {
    id: "flash-in",
    label: "Flash in",
    points: [
      [0, 0.3],
      [0.6, 0.6],
      [1, 5],
    ],
  },
  {
    id: "flash-out",
    label: "Flash out",
    points: [
      [0, 5],
      [0.4, 0.6],
      [1, 0.3],
    ],
  },
  {
    id: "ramp-in",
    label: "Ramp in",
    points: [
      [0, 0.5],
      [1, 1],
    ],
  },
  {
    id: "ramp-out",
    label: "Ramp out",
    points: [
      [0, 1],
      [1, 0.5],
    ],
  },
  {
    id: "slowmo-middle",
    label: "Slow-mo middle",
    points: [
      [0, 1],
      [1 / 3, 0.35],
      [2 / 3, 0.35],
      [1, 1],
    ],
  },
] as const satisfies readonly RatePreset[];

export type SpeedPresetId = (typeof SPEED_PRESETS)[number]["id"];
