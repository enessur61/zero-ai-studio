/** One visible actor can be animated from an isolated role track even when
 * other roles speak off screen. This is not a multi-face neural adapter. */
export function mixedVisibleActor(scene: { characterIds?: readonly string[]; speechTurns?: readonly { speakerId: string; text: string }[] }): string | undefined {
  const id = Array.isArray(scene.characterIds) && scene.characterIds.length === 1 ? scene.characterIds[0] : undefined;
  const turns = scene.speechTurns;
  if (typeof id !== 'string' || id === 'narrator' || !/^[\w-]{1,100}$/u.test(id) || !Array.isArray(turns) || !turns.length || turns.length > 12 ||
      Array.from(turns).some(t => !t || typeof t.speakerId !== 'string' || !/^[\w-]{1,100}$/u.test(t.speakerId) || typeof t.text !== 'string' || !t.text.trim())) return undefined;
  return turns.some(t => t.speakerId === id) && turns.some(t => t.speakerId !== id) ? id : undefined;
}

type Range = { start: number; end: number };
type Span = { speakerId: string; startSample: number; endSample: number };
function audibleRange(pcm: Float32Array, start: number, end: number, rate: number): boolean {
  let active = 0, low = Infinity, high = -Infinity;
  for (let i = start; i < end; i++) {
    const sample = pcm[i];
    if (!Number.isFinite(sample)) return false;
    if (Math.abs(sample) < 0.001) continue;
    active++;
    low = Math.min(low, sample); high = Math.max(high, sample);
    if (active >= Math.ceil(0.02 * rate) && high - low >= 0.002) return true;
  }
  return false;
}

/** Called only after the existing cast digest and sample-clock verification.
 * Every retained actor take needs usable signal. Other role PCM is never copied. */
export function actorReferenceRanges(actor: string, spans: readonly Span[], pcm: Float32Array, rate: number, start: number, count: number): Range[] {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 48000 || !Number.isSafeInteger(start) || !Number.isSafeInteger(count) || start < 0 || count < 1 || start + count > pcm.length || !spans.length || spans.length > 12) throw new Error('LTX Audio: ungültiger Rollen-Sampletakt.');
  let previous = 0;
  for (const span of spans) {
    if (!Number.isSafeInteger(span.startSample) || !Number.isSafeInteger(span.endSample) || span.startSample < previous || span.endSample <= span.startSample || span.endSample > pcm.length) throw new Error('LTX Audio: ungültiger Rollen-Sampletakt.');
    previous = span.endSample;
  }
  const ranges = spans.filter(s => s.speakerId === actor).map(s => ({ start: Math.max(start, s.startSample), end: Math.min(start + count, s.endSample) }));
  if (!ranges.length || ranges.some(s => s.end <= s.start || !audibleRange(pcm, s.start, s.end, rate))) throw new Error('LTX Audio: hörbarer vollständiger Schauspieler-Take nicht bestätigt.');
  return ranges;
}

/** Write the animation-only PCM on the exact film clock. The full source is
 * immutable. Explicitly clear off-screen dialogue, narrator and clip padding. */
export function writeActorReferenceTrack(pcm: Float32Array, target: Float32Array, start: number, ranges: readonly Range[], gain: number, signal?: AbortSignal): void {
  signal?.throwIfAborted();
  if (pcm.buffer === target.buffer || !Number.isSafeInteger(start) || start < 0 || !Number.isFinite(gain) || gain < 0 || gain > 1 || !ranges.length) throw new Error('LTX Audio: ungültiger Ausgabepuffer.');
  let previous = start;
  for (const range of ranges) {
    if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < previous || range.end <= range.start || range.end > pcm.length || range.end - start > target.length) throw new Error('LTX Audio: ungültiger Ausgabepuffer.');
    previous = range.end;
  }
  target.fill(0);
  for (const range of ranges) {
    signal?.throwIfAborted();
    const offset = range.start - start;
    target.set(pcm.subarray(range.start, range.end), offset);
    if (gain < 1) for (let i = offset; i < offset + range.end - range.start; i++) target[i] *= gain;
  }
  signal?.throwIfAborted();
}
