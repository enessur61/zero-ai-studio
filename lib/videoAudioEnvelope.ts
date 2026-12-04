export interface VoiceSpan { offsetSec: number; durationSec: number; }
export interface GainPoint { timeSec: number; gain: number; }

/** Duck around decoded voice-buffer spans, not around the entire scene. */
export function musicGainEnvelope(filmDuration: number, voices: readonly VoiceSpan[]): GainPoint[] {
  if (!Number.isFinite(filmDuration) || filmDuration <= 0 || filmDuration > 1200) throw new RangeError('Ungültige Audio-Timeline.');
  const normal = 0.85, ducked = 0.22, attack = 0.18, release = 0.45;
  const spans = voices.map(({offsetSec, durationSec}) => {
    if (!Number.isFinite(offsetSec) || !Number.isFinite(durationSec) || offsetSec < 0 || durationSec <= 0 || offsetSec >= filmDuration) throw new RangeError('Ungültige Sprecher-Timeline.');
    return {start: offsetSec, end: Math.min(filmDuration, offsetSec + durationSec)};
  }).sort((a,b) => a.start-b.start);
  const merged: typeof spans = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.start - last.end <= attack + release) last.end = Math.max(last.end, span.end);
    else merged.push({...span});
  }
  const duck: GainPoint[] = [];
  const add = (timeSec: number, gain: number) => {
    const last = duck.at(-1);
    if (last?.timeSec === timeSec) last.gain = Math.min(last.gain,gain);
    else duck.push({timeSec,gain});
  };
  for (const {start,end} of merged) {
    add(Math.max(0,start-attack), start === 0 ? ducked : normal);
    add(start,ducked);
    add(end,ducked);
    if (end < filmDuration) add(Math.min(filmDuration,end+release),normal);
  }
  if (duck[0]?.timeSec !== 0) duck.unshift({timeSec:0,gain:normal});
  if (duck.at(-1)?.timeSec !== filmDuration) add(filmDuration,normal);
  const fadeIn = Math.min(0.35,filmDuration/2), fadeOut = Math.min(0.8,filmDuration/2);
  const times = [...new Set([0,fadeIn,filmDuration-fadeOut,filmDuration,...duck.map(p=>p.timeSec)])].sort((a,b)=>a-b);
  let segment = 0;
  return times.map(timeSec => {
    while (segment+1 < duck.length-1 && duck[segment+1].timeSec < timeSec) segment++;
    const a=duck[segment], b=duck[segment+1];
    const gain=a.gain+(b.gain-a.gain)*(timeSec-a.timeSec)/(b.timeSec-a.timeSec);
    const fade=Math.min(1,timeSec/fadeIn,(filmDuration-timeSec)/fadeOut);
    return {timeSec,gain:Math.max(0,Math.min(normal,gain*fade))};
  });
}

/** Schedule once on the same clock origin as the looping music source. */
export function scheduleMusicGain(param: Pick<AudioParam,'setValueAtTime'|'linearRampToValueAtTime'>, baseTime: number, points: readonly GainPoint[]): void {
  if (!Number.isFinite(baseTime) || baseTime < 0 || points.length === 0) throw new RangeError('Ungültige Audio-Automation.');
  param.setValueAtTime(points[0].gain,baseTime+points[0].timeSec);
  for (const point of points.slice(1)) param.linearRampToValueAtTime(point.gain,baseTime+point.timeSec);
}
