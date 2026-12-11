import { renderAdditionalSceneSound, type AdditionalSceneSound } from './sceneSoundDesign.ts';

export type SceneSound = 'rain' | 'wind' | 'knock' | 'buzz' | 'latch' | 'steps' | AdditionalSceneSound;
export const SCENE_SOUND_SAMPLE_RATE = 16000;
export const SCENE_SOUND_DURATION_SEC = 1.6;
export const SCENE_SOUND_GAIN = 0.045;
const MAX_SCENE_SOUND_CUES = 8;

export interface SceneSoundCue { kind: SceneSound; atSec?: number; untilSec?: number; pan?: -0.65 | 0.65; }

/** Effects use mono source buffers. The stereo panner's equal-power gains
 * stay below unity, preserving the existing per-channel peak estimate. */
export function connectSceneSoundGain(context: Pick<BaseAudioContext, 'createStereoPanner'>, gain: GainNode, destination: AudioNode, pan: SceneSoundCue['pan']): void {
  if (pan === undefined || typeof context.createStereoPanner !== 'function') {
    gain.connect(destination);
    return;
  }
  const panner = context.createStereoPanner();
  panner.pan.value = pan;
  gain.connect(panner).connect(destination);
}

function authoredPan(clause: string): SceneSoundCue['pan'] {
  const directions = new Set(Array.from(clause.matchAll(/\[(links|rechts|mitte|left|right|center|centre)\]/gu), ([, label]) =>
    label === 'links' || label === 'left' ? -0.65 : label === 'rechts' || label === 'right' ? 0.65 : 0));
  if (directions.size !== 1) return undefined;
  return directions.has(-0.65) ? -0.65 : directions.has(0.65) ? 0.65 : undefined;
}

const cues: ReadonlyArray<[SceneSound, RegExp]> = [
  ['heartbeat', /(?:herzschlag|herzklopfen|heartbeat)/u],
  ['thunder', /(?:donner|thunder)/u],
  ['door-slam', /(?:tür\s+(?:fällt\s+zu|knallt|schlägt\s+zu)|türknall|door\s+slam)/u],
  ['knock', /(?:(?<!herz)klopfen|klopft|knock)/u],
  ['buzz', /(?:vibrier|vibration|buzz)/u],
  ['latch', /(?:türklinke|klinke|türschloss|door latch)/u],
  ['steps', /(?:schritte|schrittgeräusch|footstep)/u],
  ['rain', /(?:regengeräusch|regentropfen|\bregen\b|\brain\b)/u],
  ['wind', /(?:windgeräusch|\bwind\b|\bstorm\b)/u],
];

export const isSceneAmbience = (kind: SceneSound) => kind === 'rain' || kind === 'wind';

/** Keep separated ambience windows, but union overlapping windows so the
 * same sound bed never plays twice at the same time. Invalid times remain
 * visible to the existing planner validation instead of being hidden by merging. */
function addSceneSoundCue(found: SceneSoundCue[], cue: SceneSoundCue): void {
  if (found.some(item => item.kind === cue.kind && item.atSec === cue.atSec && item.untilSec === cue.untilSec && item.pan === cue.pan)) return;
  if (!isSceneAmbience(cue.kind)) { if (found.length < MAX_SCENE_SOUND_CUES) found.push(cue); return; }
  const valid = (item: SceneSoundCue) => Number.isFinite(item.atSec ?? 0) &&
    (item.untilSec === undefined || Number.isFinite(item.untilSec) && item.untilSec > (item.atSec ?? 0));
  if (!valid(cue)) { if (found.length < MAX_SCENE_SOUND_CUES) found.push(cue); return; }
  let start = cue.atSec ?? 0, end = cue.untilSec ?? Infinity;
  let pan = cue.pan;
  let first = found.length;
  let explicitStart = cue.atSec !== undefined;
  // Revisit earlier windows if a later window expands the union backwards.
  for (let i = 0; i < found.length;) {
    const item = found[i];
    if (item.kind !== cue.kind || !valid(item) || (item.atSec ?? 0) > end || (item.untilSec ?? Infinity) < start) { i++; continue; }
    start = Math.min(start, item.atSec ?? 0);
    end = Math.max(end, item.untilSec ?? Infinity);
    explicitStart = explicitStart && item.atSec !== undefined;
    // Overlapping directions keep a single centered bed. Separated windows
    // keep their own positions instead of doubling the same correlated PCM.
    if (item.pan !== pan) pan = undefined;
    first = Math.min(first, i);
    found.splice(i, 1);
    i = 0;
  }
  if (found.length >= MAX_SCENE_SOUND_CUES) return;
  found.splice(first, 0, {
    kind: cue.kind,
    ...(start !== 0 || explicitStart ? { atSec: start } : {}),
    ...(Number.isFinite(end) ? { untilSec: end } : {}),
    ...(pan === undefined ? {} : { pan }),
  });
}

/** Stop only already-authored active ambience. Future windows and one-shot
 * effects are independent cues; an untimed exclusion remains clause-local. */
function endActiveAmbience(found: SceneSoundCue[], at: number, kinds: readonly SceneSound[]): void {
  if (!Number.isFinite(at) || at < 0) return;
  for (let i = found.length - 1; i >= 0; i--) {
    const item = found[i];
    const start = item.atSec ?? 0;
    if (!kinds.includes(item.kind) || !isSceneAmbience(item.kind) || !Number.isFinite(start) || start < 0 || start > at || (item.untilSec !== undefined && (!Number.isFinite(item.untilSec) || item.untilSec <= at))) continue;
    if (start === at) found.splice(i, 1);
    else found[i] = { ...item, untilSec: at };
  }
}

export function resolveSceneSounds(cue: string): SceneSoundCue[] {
  const found: SceneSoundCue[] = [];
  const phrases = cue.toLocaleLowerCase('de-DE').split(/[;\n!?]+|\.(?!\d)|\b(?:danach|dann|then|aber|but)\s+/u);
  for (const phrase of phrases) {
    let atSec: number | undefined;
    let untilSec: number | undefined;
    let excluded = false;
    const parts = phrase.split(/(,(?!\d)|\s+\b(?:und|and)\s+)/u);
    for (let index = 0; index < parts.length; index += 2) {
      const part = parts[index];
      // A time applies to coordinated effects until a new timestamp or phrase starts.
      const timestamp = part.match(/(?:\b(?:bei|ab|at)\s*|@)\s*(\d+(?:[.,]\d+)?)\s*(?:sekunden?|seconds?|sec|sek|s)\b/u);
      const endTimestamp = part.match(/\b(?:bis|until)\s*(\d+(?:[.,]\d+)?)\s*(?:sekunden?|seconds?|sec|sek|s)\b/u);
      if (timestamp) {
        atSec = Number(timestamp[1].replace(',', '.'));
        untilSec = undefined;
      }
      if (endTimestamp) untilSec = Number(endTimestamp[1].replace(',', '.'));
      if (timestamp || parts[index - 1] === ',') excluded = false;
      if (excluded) continue;
      const audiblePrefixEnd = part.search(/\b(?:kein\w*|ohne|stille|silent|silence|no|without)\b/u);
      excluded = audiblePrefixEnd >= 0;
      const audiblePart = excluded ? part.slice(0, audiblePrefixEnd) : part;
      if (excluded && timestamp && atSec !== undefined) {
        const exclusion = part.slice(audiblePrefixEnd);
        const kinds = /\b(?:stille|silent|silence)\b/u.test(exclusion)
          ? ['rain', 'wind'] as const
          : cues.filter(([kind, pattern]) => isSceneAmbience(kind) && pattern.test(exclusion)).map(([kind]) => kind);
        endActiveAmbience(found, atSec, kinds);
      }
      const pan = authoredPan(audiblePart);
      for (const [kind, pattern] of cues) {
        if (!pattern.test(audiblePart)) continue;
        addSceneSoundCue(found, { kind, ...(atSec === undefined ? {} : { atSec }), ...(untilSec === undefined ? {} : { untilSec }), ...(pan === undefined ? {} : { pan }) });
      }
    }
  }
  return found;
}

export function resolveSceneSound(cue: string): SceneSound | null {
  return resolveSceneSounds(cue)[0]?.kind ?? null;
}

/** Deterministic short sound-design accent. Not a sampled recording. */
export function renderSceneSound(kind: SceneSound): Float32Array {
  const rate = SCENE_SOUND_SAMPLE_RATE;
  if (kind === 'heartbeat' || kind === 'thunder' || kind === 'door-slam') return renderAdditionalSceneSound(kind, rate, SCENE_SOUND_DURATION_SEC);
  const samples = new Float32Array(rate * SCENE_SOUND_DURATION_SEC);
  let seed = 1640531527, low = 0;
  const impacts = kind === 'latch' ? [0.06, 0.16] : kind === 'steps' ? [0.12, 0.53, 0.95] : [0.12, 0.48];
  const pitch = kind === 'latch' ? 850 : kind === 'steps' ? 58 : 98;
  const decay = kind === 'latch' ? 55 : 24;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low = low * 0.94 + noise * 0.06;
    let value = 0;
    if (kind === 'rain') value = (noise - low) * 0.55;
    else if (kind === 'wind') value = low * (0.65 + 0.35 * Math.sin(t * Math.PI * 1.3));
    else if (kind === 'buzz') {
      const pulse = t % 0.65;
      if (pulse < 0.28) value = Math.sin(t * 2 * Math.PI * 165) * Math.sin(Math.PI * pulse / 0.28) * 0.75;
    } else {
      for (const onset of impacts) {
        const age = t - onset;
        if (age >= 0 && age < 0.25) value += ((kind === 'latch' ? noise - low : low) * 0.4 + Math.sin(age * 2 * Math.PI * pitch) * 0.6) * Math.exp(-age * decay) * Math.min(1, age * 500);
      }
    }
    const fade = Math.max(0, Math.min(1, t / 0.03, (samples.length - 1 - i) / (rate * 0.06)));
    samples[i] = Math.max(-1, Math.min(1, value * fade));
  }
  return samples;
}

/** Reusable periodic ambience, with the overlap blended into its loop seam.
 * Two short buffers for rain/wind, rather than a full-length film audio allocation.
 */
export function renderSceneSoundBed(kind: SceneSound): Float32Array {
  if (!isSceneAmbience(kind)) return renderSceneSound(kind);
  const rate = SCENE_SOUND_SAMPLE_RATE;
  const length = rate * 4, overlap = Math.round(rate * 0.2);
  const samples = new Float32Array(length + overlap);
  let seed = 1640531527, low = 0;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low = low * 0.94 + noise * 0.06;
    samples[i] = kind === 'rain' ? (noise - low) * 0.55
      : low * (0.65 + 0.35 * Math.sin(i / rate * Math.PI * 1.3));
  }
  for (let i = 0; i < overlap; i++) {
    const mix = i / (overlap - 1);
    samples[i] = samples[length + i] * (1 - mix) + samples[i] * mix;
  }
  return samples.subarray(0, length);
}

/** Ambience lasts throughout the authored scene; object effects remain one-shot. */
export function planSceneSound(kind: SceneSound, bufferDuration: number, filmDuration: number, sceneStart: number, sceneDuration: number, atSec?: number, untilSec?: number) {
  if (![bufferDuration, filmDuration, sceneStart, sceneDuration].every(Number.isFinite) || bufferDuration <= 0 || filmDuration <= 0 || filmDuration > 1200 || sceneStart < 0 || sceneStart >= filmDuration || sceneDuration <= 0) throw new RangeError('Ungültige Geräusch-Timeline.');
  const ambient = isSceneAmbience(kind);
  const available = Math.min(sceneDuration, filmDuration - sceneStart);
  const lead = atSec ?? (ambient ? 0 : Math.min(0.2, available / 4));
  if (!Number.isFinite(lead) || lead < 0 || lead >= available) throw new RangeError('Geräuschzeit liegt außerhalb der Szene.');
  if (untilSec !== undefined && (!Number.isFinite(untilSec) || untilSec <= lead)) throw new RangeError('Ungültiges Geräuschende.');
  const windowSec = Math.min(available, untilSec ?? available) - lead;
  const durationSec = ambient ? windowSec : Math.min(bufferDuration, SCENE_SOUND_DURATION_SEC, windowSec);
  const offsetSec = sceneStart + lead, end = offsetSec + durationSec;
  const attack = Math.min(ambient ? 0.25 : 0.008, durationSec / 3);
  const release = Math.min(ambient ? 0.4 : 0.015, durationSec / 3);
  return {
    timing: { offsetSec, durationSec, loop: ambient && durationSec > bufferDuration },
    points: [
      { timeSec: offsetSec, gain: 0 },
      { timeSec: offsetSec + attack, gain: SCENE_SOUND_GAIN },
      { timeSec: end - release, gain: SCENE_SOUND_GAIN },
      { timeSec: end, gain: 0 },
    ],
  };
}
