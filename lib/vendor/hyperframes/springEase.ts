// Original HyperFrames source excerpt, Apache-2.0.
// Revision f5b57c46a5a8514ab4d3a26066c535a6865afd0e; packages/core/src/parsers/springEase.ts
// Blob 7c0c0e1f1297f2fdb440b2042e897e8ff37752d7. Full license: docs/licenses/hyperframes-APACHE-2.0.txt.
// ZERO: retain independent spring evaluator, omit unrelated package re-export.
function clampBounce(bounce: number): number {
  return Math.max(0, Math.min(1, bounce));
}

/** Evaluate Studio's deterministic, endpoint-normalized damped-cosine spring. */
export function evaluateSpringEase(progress: number, bounce: number): number {
  if (!Number.isFinite(progress)) return progress;
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;

  const normalizedBounce = clampBounce(bounce);
  const decay = 12 - normalizedBounce * 6;
  const angularFrequency = Math.PI * 2 * (1 + normalizedBounce * 1.5);
  const endpoint = 1 - Math.exp(-decay) * Math.cos(angularFrequency);
  return (1 - Math.exp(-decay * progress) * Math.cos(angularFrequency * progress)) / endpoint;
}
