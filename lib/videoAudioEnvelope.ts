import { fadeGain } from './vendor/hyperframes/audioFade.ts';

export interface VoiceSpan { offsetSec: number; durationSec: number; }
export interface GainPoint { timeSec: number; gain: number; }

function dialogueDuckEnvelope(filmDuration: number, voices: readonly VoiceSpan[], normal: number, ducked: number): GainPoint[] {
  if (!Number.isFinite(filmDuration) || filmDuration <= 0 || filmDuration > 1200) throw new RangeError('Ungültige Audio-Timeline.');
  const attack = 0.18, release = 0.45;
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
  return duck;
}

/** Duck around decoded voice-buffer spans, not around the entire scene. */
export function musicGainEnvelope(filmDuration: number, voices: readonly VoiceSpan[]): GainPoint[] {
  const normal = 0.85;
  const duck = dialogueDuckEnvelope(filmDuration, voices, normal, 0.22);
  const fadeIn = Math.min(0.35,filmDuration/2), fadeOut = Math.min(0.8,filmDuration/2);
  const times = [...new Set([0,fadeIn,filmDuration-fadeOut,filmDuration,...duck.map(p=>p.timeSec)])].sort((a,b)=>a-b);
  let segment = 0;
  return times.map(timeSec => {
    while (segment+1 < duck.length-1 && duck[segment+1].timeSec < timeSec) segment++;
    const a=duck[segment], b=duck[segment+1];
    const gain=a.gain+(b.gain-a.gain)*(timeSec-a.timeSec)/(b.timeSec-a.timeSec);
    const fade=fadeGain(timeSec,filmDuration,{fadeIn,fadeOut});
    return {timeSec,gain:Math.max(0,Math.min(normal,gain*fade))};
  });
}

/** Keep effects and ambience audible underneath dialogue without adding
 * buffers or changing their authored start/end times. */
export function sceneSoundDialogueEnvelope(filmDuration: number, voices: readonly VoiceSpan[]): GainPoint[] {
  return dialogueDuckEnvelope(filmDuration, voices, 1, 0.55);
}

function gainAt(points: readonly GainPoint[], time: number): number {
  const next = points.findIndex(point => point.timeSec >= time);
  if (next === 0) return points[0].gain;
  if (next < 0) return points.at(-1)!.gain;
  const a = points[next - 1], b = points[next];
  return a.gain + (b.gain - a.gain) * (time - a.timeSec) / (b.timeSec - a.timeSec);
}

export function duckSceneSound(points: readonly GainPoint[], dialogue: readonly GainPoint[]): GainPoint[] {
  if (points.length < 2 || dialogue.length < 2) return [...points];
  const start = points[0].timeSec, end = points.at(-1)!.timeSec;
  const times = [
    ...points.map(point => point.timeSec),
    ...dialogue.filter(point => point.timeSec > start && point.timeSec < end).map(point => point.timeSec),
  ];
  return [...new Set(times)].sort((a, b) => a - b).map(timeSec => ({
    timeSec,
    gain: gainAt(points, timeSec) * gainAt(dialogue, timeSec),
  }));
}

/** Schedule once on the same clock origin as the looping music source. */
export function scheduleMusicGain(param: Pick<AudioParam,'setValueAtTime'|'linearRampToValueAtTime'>, baseTime: number, points: readonly GainPoint[]): void {
  if (!Number.isFinite(baseTime) || baseTime < 0 || points.length === 0) throw new RangeError('Ungültige Audio-Automation.');
  param.setValueAtTime(points[0].gain,baseTime+points[0].timeSec);
  for (const point of points.slice(1)) param.linearRampToValueAtTime(point.gain,baseTime+point.timeSec);
}
