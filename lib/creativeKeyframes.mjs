import { sinInOut } from '../src/zero/vendor/d3-ease/sin.mjs';
import { expInOut } from '../src/zero/vendor/d3-ease/exp.mjs';
import { bounceOut } from '../src/zero/vendor/d3-ease/bounce.mjs';

export const KEYFRAME_CURVES = Object.freeze(['linear', 'sanft', 'dramatisch', 'abprall']);
const unit = p => Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
export function easeKeyframe(curve, progress) {
  const p = unit(progress);
  if (p === 0 || p === 1) return p;
  if (curve === 'linear') return p;
  if (curve === 'dramatisch') return unit(expInOut(p));
  if (curve === 'abprall') return unit(bounceOut(p));
  return unit(sinInOut(p));
}

/** A bounded integer timeline, 0..100 percent. Every endpoint is exact;
 * adjacent keys must have distinct times. No values are inferred or sorted. */
export function validKeyframes(keys, ranges, maxKeys = 12) {
  return Array.isArray(keys) && keys.length >= 2 && keys.length <= maxKeys &&
    keys[0]?.[0] === 0 && keys.at(-1)?.[0] === 100 && Array.from(keys).every((row, i) =>
      Array.isArray(row) && row.length === ranges.length + 1 &&
      Array.from(row).every((v, j) => Number.isSafeInteger(v) && (j === 0 ?
        v >= 0 && v <= 100 && (!i || (Array.isArray(keys[i-1]) && v > keys[i-1][0])) : v >= ranges[j-1][0] && v <= ranges[j-1][1])));
}
export function parseKeyframes(text, ranges, maxKeys = 12) {
  if (typeof text !== 'string' || text.length > 2048) return undefined;
  const rows = text.trim().split(/\s*\|\s*/u);
  if (rows.length > maxKeys || rows.some(row => !/^\d{1,3}(?::-?\d{1,3})+$/u.test(row))) return undefined;
  const keys = rows.map(row => row.split(':').map(Number));
  return validKeyframes(keys, ranges, maxKeys) ? keys : undefined;
}
export function encodeKeyframes(keys, ranges, maxKeys = 12) {
  if (!validKeyframes(keys, ranges, maxKeys)) throw new Error('Ungültige Keyframes: Zeit, Werte oder Reihenfolge.');
  return keys.map(row => row.join(':')).join('|');
}
/** Caller compiles and validates once. Interpolate only inside the current
 * segment so stylized bounce never overshoots a channel's authored bounds. */
export function sampleKeyframes(keys, progress, curve = 'sanft') {
  const time = unit(progress) * 100;
  const i = Math.max(1, keys.findIndex(row => row[0] >= time));
  const a = keys[i-1], b = keys[i];
  const t = easeKeyframe(curve, (time - a[0]) / (b[0] - a[0]));
  return a.slice(1).map((value, j) => value + (b[j+1] - value) * t);
}
/** Add a key to the largest gap, sampled at the current curve. Existing
 * times/values are never redistributed. Insertion does change the curve. */
export function insertKeyframe(keys, ranges, curve, maxKeys = 12) {
  if (!validKeyframes(keys, ranges, maxKeys) || keys.length >= maxKeys) return undefined;
  let slot = 1;
  for (let i=2;i<keys.length;i++) if (keys[i][0]-keys[i-1][0] > keys[slot][0]-keys[slot-1][0]) slot=i;
  const time = Math.floor((keys[slot-1][0]+keys[slot][0])/2);
  if (time <= keys[slot-1][0]) return undefined;
  const row = [time, ...sampleKeyframes(keys, time/100, curve).map(Math.round)];
  const next = keys.map(row=>[...row]); next.splice(slot,0,row); return next;
}

// Shared canonical body-track format used by the editor and the local motion
// reuse selector. A legacy/BVH cue is never silently turned into an editable one.
export const BODY_KEYFRAME_RANGES = Object.freeze(Array.from({length:14},(_,i)=>Object.freeze([i===1?0:-100,100])));
export function readAuthoredBodyCue(prompt) {
  if (typeof prompt !== 'string' || prompt.length > 8192) return undefined;
  const start = prompt.lastIndexOf('Körperspur: ');
  if (start < 0) return undefined;
  const cue = prompt.slice(start);
  const match = /^Körperspur: ([0-9:|\-]+)\. Körperspur-Kurve: (linear|sanft|dramatisch|abprall)\. ZERO Keyframe-Regie: v1\.$/u.exec(cue);
  if (!match) return undefined;
  const base = prompt.slice(0,start).trimEnd();
  if (!base || !/[.!?]$/u.test(base) || /Körperspur(?: HD)?:|Choreografie:|Bewegungszeit:|Körperspur-Kurve:|ZERO Keyframe-Regie:/iu.test(base)) return undefined;
  const keys = parseKeyframes(match[1],BODY_KEYFRAME_RANGES);
  if (!keys || `${base} ${cue}` !== prompt || encodeKeyframes(keys,BODY_KEYFRAME_RANGES)!==match[1]) return undefined;
  return {base,cue,keys,curve:match[2]};
}
