import type { DialogueMouthShape } from '../../../lib/dialogueVisemes.ts';
import { edges, layers } from './speechWeights.ts';

// Predict rig controls, never words, identity, authorization or timing.
// The caller has already checked the role, mix digest and fitted sample clock.
export interface MouthCue { code: number; confidence: number; source: 'spectrum' | 'synthesis' }
const size = 512;
const hann = Float64Array.from({ length: 400 }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / 399));
const cosine = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos(-2 * Math.PI * i / size));
const sine = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin(-2 * Math.PI * i / size));
const reversed = Uint16Array.from({ length: 400 }, (_, i) => {
  let bits = 0;
  for (let n = 0; n < 9; n++) { bits = bits * 2 + (i & 1); i >>= 1; }
  return bits;
});

// Bounded storage is reused across a scene. A 25 ms window is wholly within
// one labelled video frame, including both endpoints of the interpolator.
export function createSpectrumReader() {
  const re = new Float64Array(size), im = new Float64Array(size);
  const a = new Float64Array(32), b = new Float64Array(32);
  return (pcm: Float32Array, rate: number, start: number, end: number): MouthCue | undefined => {
    if (!(pcm instanceof Float32Array) || !Number.isInteger(rate) || rate < 16_000 || rate > 192_000 ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > pcm.length ||
        end - start < Math.ceil(rate * .025)) return;
    re.fill(0); im.fill(0);
    const center = (start + end - 1) / 2;
    let energy = 0, sum = 0;
    for (let i = 0; i < hann.length; i++) {
      const cursor = center + (i - 199.5) * rate / 16000, lo = Math.floor(cursor);
      const hi = Math.ceil(cursor);
      if (lo < start || hi >= end) return;
      const sample = pcm[lo] + (pcm[hi] - pcm[lo]) * (cursor - lo);
      if (!Number.isFinite(sample) || Math.abs(sample) > 1.001) return;
      sum += sample;
      energy += sample * sample;
      re[reversed[i]] = sample * hann[i];
    }
    if (energy / 400 - (sum / 400) ** 2 < .003 ** 2) return;
    for (let block = 2; block <= size; block *= 2) {
      const half = block / 2;
      for (let base = 0; base < size; base += block) {
        for (let i = 0; i < half; i++) {
          const index = i * size / block, u = base + i, v = u + half;
          const x = re[v] * cosine[index] - im[v] * sine[index];
          const y = re[v] * sine[index] + im[v] * cosine[index];
          re[v] = re[u] - x; im[v] = im[u] - y;
          re[u] += x; im[u] += y;
        }
      }
    }
    let peak = 0;
    for (let i = 0; i < 32; i++) {
      let value = 0;
      for (let k = edges[i]; k < edges[i+1]; k++) value += re[k] ** 2 + im[k] ** 2;
      a[i] = value / (edges[i+1] - edges[i]);
      peak = Math.max(peak, a[i]);
    }
    if (!(peak > 0)) return;
    for (let i = 0; i < 32; i++) a[i] = Math.log10(Math.max(1e-6, a[i] / peak)) / 6;
    let input = a, output = b;
    for (const layer of layers) {
      for (let i = 0; i < layer.length; i++) {
        const weights = layer[i];
        let value = weights[weights.length-1];
        for (let k = 0; k < weights.length-1; k++) value += weights[k] * input[k];
        output[i] = layer === layers[2] ? value : Math.max(0, value);
      }
      const temp = input; input = output; output = temp;
    }
    let best = 0;
    for (let i = 1; i < 8; i++) if (input[i] > input[best]) best = i;
    let total = 0;
    for (let i = 0; i < 8; i++) total += Math.exp(input[i] - input[best]);
    return { code: best + 1, confidence: 1 / total, source: 'spectrum' };
  };
}

type Timing = { sourceOffsetSec?: number; playbackRate: number; durationSec: number };
type Track = { frames: Float32Array; labels: Int16Array };
type Voice = Pick<AudioBuffer,'sampleRate'|'numberOfChannels'|'length'|'getChannelData'>;

export function speechCues(pcm: Voice, timing: Timing, fps: number, track: Track,
                           allowed: readonly boolean[], synthesis?: Uint8Array): (MouthCue | undefined)[] | undefined {
  const rate = pcm.sampleRate, count = track.frames.length;
  const offset = (timing.sourceOffsetSec ?? 0) * rate;
  if (!Number.isSafeInteger(rate) || rate < 16_000 || rate > 192_000 || pcm.numberOfChannels !== 1 ||
      !Number.isFinite(timing.playbackRate) || timing.playbackRate <= 0 || timing.playbackRate > 1.15 ||
      !Number.isInteger(fps) || fps < 1 || fps > 60 || !Number.isFinite(offset) ||
      offset < 0 || Math.abs(offset - Math.round(offset)) > 1e-6 ||
      !count || count > 5401 || count !== track.labels.length || count !== Math.ceil(timing.durationSec * fps) ||
      !allowed.length || allowed.length > 12 || (!allowed.some(Boolean) && !synthesis)) return;
  const samples = pcm.getChannelData(0);
  if (!(samples instanceof Float32Array) || samples.length !== pcm.length) return;
  const read = allowed.some(Boolean) ? createSpectrumReader() : undefined;
  const result = Array<MouthCue | undefined>(count);
  const origin = Math.round(offset), step = rate * timing.playbackRate;
  for (let frame = 0; frame < count; frame++) {
    const turn = track.labels[frame];
    if (turn < 0 || turn >= allowed.length || !(track.frames[frame] > 0 && track.frames[frame] <= 1)) continue;
    const from = origin + Math.floor(frame * (step / fps));
    const to = Math.min(pcm.length, origin + Math.ceil(Math.min((frame + 1) / fps, timing.durationSec) * step));
    if (to <= from) continue;
    if (!allowed[turn]) {
      const point = Math.floor((from + to - 1)/2);
      const marker = synthesis?.length===pcm.length ? synthesis[point] : 0;
      const code = (marker & 15)-1;
      if ((marker>>4)===turn+1 && code>=0 && code<=8) result[frame]={code,confidence:1,source:'synthesis'};
      continue;
    }
    const cue = read?.(samples, rate, from, to);
    // Softmax is a blending heuristic, not a calibrated probability of correct speech.
    if (cue && cue.confidence >= .70) result[frame] = cue;
  }
  return result;
}

// width, jaw aperture. 0 is the synthesizer's pause, 1 a bilabial seal.
// The actual audible envelope remains authoritative, including for vowels.
const poses = [[1,0],[1,0],[1.14,.16],[1.32,.37],[1.07,1],[.69,.82],[.54,.48],[.74,.34],[1,.38]];
export function articulateMouth(cue: MouthCue | undefined, amplitude: number,
                                estimate?: DialogueMouthShape): DialogueMouthShape | undefined {
  if (!Number.isFinite(amplitude) || amplitude < 0 || amplitude > 1) return;
  if (!amplitude) return {width:1, opening:0};
  if (!cue || !Number.isInteger(cue.code) || !poses[cue.code] ||
      !Number.isFinite(cue.confidence) || cue.confidence < .7 || cue.confidence > 1) return estimate;
  const [width, opening] = poses[cue.code];
  const direct = cue.source === 'synthesis';
  const weight = direct || !estimate ? 1 : .40 + (cue.confidence-.7)*1.48;
  const aperture = opening * Math.sqrt(amplitude);
  if (cue.code <= 1 && (direct || cue.confidence >= .94)) return {width:1,opening:0};
  return {
    width: (estimate?.width ?? width) * (1-weight) + width*weight,
    opening: (estimate?.opening ?? aperture) * (1-weight) + aperture*weight,
  };
}
