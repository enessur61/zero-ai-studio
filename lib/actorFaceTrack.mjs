import { sinInOut } from '../src/zero/vendor/d3-ease/sin.mjs';
import interpolateNumber from '../src/zero/vendor/d3-interpolate/number.mjs';

// Explicit authored normalized motion data, not facial capture.
// Key: time% : horizontal gaze% : brow% : eyelid openness% : head turn%.
const cache = new Map();
const unit = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
function compile(context) {
  const matches = [...context.matchAll(/(?:^|[.!?\n]\s*)Mimikspur:\s*([^\n.!?]{1,512})(?=[.!?\n]|$)/giu)];
  if (matches.length !== 1) return null;
  const keys = matches[0][1].trim().split(/\s*\|\s*/u);
  if (keys.length < 2 || keys.length > 12) return null;
  const frames = [];
  for (const key of keys) {
    if (!/^\d{1,3}(?::-?\d{1,3}){4}$/u.test(key)) return null;
    const [time,gaze,brow,eyes,head] = key.split(':').map(Number);
    if (time > 100 || Math.abs(gaze) > 100 || Math.abs(brow) > 100 ||
        eyes < 0 || eyes > 100 || Math.abs(head) > 100 ||
        (frames.length && time <= frames.at(-1).time)) return null;
    frames.push({time,gaze:gaze/100,brow:brow/100,eyes:eyes/100,head:head/100});
  }
  if (frames[0].time !== 0 || frames.at(-1).time !== 100) return null;
  return frames.slice(1).map((b,i) => {
    const a=frames[i];
    return {start:a.time,end:b.time,gaze:interpolateNumber(a.gaze,b.gaze),
      brow:interpolateNumber(a.brow,b.brow),eyes:interpolateNumber(a.eyes,b.eyes),
      head:interpolateNumber(a.head,b.head)};
  });
}
export function actorFaceAt(context, progress, amplitude = 0) {
  if (typeof context !== 'string' || context.length > 8192) return undefined;
  if (!cache.has(context)) {
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(context,compile(context));
  }
  const track=cache.get(context);
  if (!track) {
    if(/Mimikspur:/iu.test(context))return undefined;
    const matches=[...context.matchAll(/(?:^|[.!?\n]\s*)Mimik:\s*(dialog|spannung)(?=\s*[.!?\n]|\s*$)/giu)];
    if(matches.length!==1)return undefined;
    const p=unit(progress),voice=unit(amplitude),tension=matches[0][1].toLowerCase()==='spannung';
    const beat=sinInOut(Math.sin(Math.PI*p));
    return {gaze:Math.sin(p*Math.PI*2)*(tension?.45:.16),brow:tension?.35*beat:.6*voice,
      eyes:tension?1-.2*beat:1,head:Math.sin(p*Math.PI*2)*(tension?.25:.12)};
  }
  const time=unit(progress)*100;
  const segment=track.find(s=>time<=s.end) ?? track.at(-1);
  const p=sinInOut(unit((time-segment.start)/(segment.end-segment.start)));
  return {gaze:segment.gaze(p),brow:segment.brow(p),eyes:segment.eyes(p),head:segment.head(p)};
}
