import { LTX_SCENE_MIN_SECONDS, MAX_VOICE_PLAYBACK_RATE } from '../src/zero/core/mediaContracts.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from './videoFramePlan.ts';

export interface VoiceScene { id: string; durationSec: number; audioDataUrl?: string; }
export interface VoiceScenePlan<T> { scenes: T[]; warnings: string[]; }

/** Validate the same timing contract before decoding any recordings. */
function validateTimeline(scenes: readonly VoiceScene[], maxDuration: number, maxSceneDuration: number, minSceneDuration: number) {
  if (!Number.isInteger(minSceneDuration) || minSceneDuration < 1 || !Number.isInteger(maxSceneDuration) || maxSceneDuration < minSceneDuration || maxSceneDuration > 1200) throw new RangeError('Ungültiges Szenenlimit.');
  if (!Number.isFinite(maxDuration) || maxDuration < minSceneDuration || maxDuration > 1200 + 1e-9) throw new RangeError('Ungültiges Filmlimit.');
  const ids = new Set(scenes.map(s => s.id));
  if (ids.size !== scenes.length || scenes.some(s => !Number.isFinite(s.durationSec) || s.durationSec <= 0)) throw new RangeError('Ungültige Szenen-Timeline.');
  // Enforce actual authored limits before quantization: 10.01 is not a
  // valid 10-second LTX shot, even if a rounded duration would fit.
  const normalized = scenes.map(s => Math.max(minSceneDuration, s.durationSec));
  const authoredTotal = normalized.reduce((sum, d) => sum + d, 0);
  if (authoredTotal > maxDuration + 1e-9) throw new RangeError('Szenen überschreiten das Filmlimit.');
  if (normalized.some(duration => duration > maxSceneDuration)) throw new RangeError('Eine Szene überschreitet das gewählte Clip-Limit.');
  // Preserve the established whole-second policy for integer cuts. For a
  // fractional cut use the exact same cumulative frame grid as the exporter.
  const units = normalized.some(d => !Number.isInteger(d)) || !Number.isInteger(maxDuration) ? VIDEO_EXPORT_FPS : 1;
  const durations = createVideoFramePlan(normalized, units).map(scene => scene.frameCount);
  const originalTotal = durations.reduce((sum, d) => sum + d, 0);
  const budget = Math.floor(maxDuration * units + 1e-9);
  const sceneCap = Math.floor(maxSceneDuration * units + 1e-9);
  if (originalTotal > budget || durations.some(d => d < minSceneDuration * units || d > sceneCap)) throw new RangeError('Ungültige Szenen-Framegrenzen.');
  return { durations, originalTotal, normalized, authoredTotal, units, budget, sceneCap };
}

/** Allocate whole timeline units by decreasing marginal recoverable speech. Inputs are
 * validated by the timeline planner; diminishing marginal gains make the greedy
 * allocation optimal for total covered audio, subject to the protected floors. */
function allocateCoverage(base: readonly number[], demand: readonly number[], caps: readonly number[], budget: number): number[] {
  const current = [...base];
  let remaining = budget - base.reduce((a, b) => a + b, 0);
  while (remaining > 0) {
    let best = -1;
    let bestGain = 0;
    for (let i = 0; i < demand.length; i++) {
      if (current[i] >= caps[i]) continue;
      const gain = Math.min(1, demand[i] - current[i]);
      // Strict comparison preserves scene order on equal gains.
      if (gain > bestGain) { best = i; bestGain = gain; }
    }
    if (best === -1) break;
    current[best]++;
    remaining--;
  }
  return current;
}

/** Preserve order and the original total when possible; use spare scene time before extending. */
export function planVoiceSceneDurations<T extends VoiceScene>(
  scenes: readonly T[], measured: ReadonlyMap<string, number>, maxDuration = 1200, maxSceneDuration = maxDuration, minSceneDuration = 2,
): VoiceScenePlan<T> {
  const { durations, originalTotal, normalized, authoredTotal, units, budget, sceneCap } = validateTimeline(scenes, maxDuration, maxSceneDuration, minSceneDuration);
  const initialDurations = [...durations];
  const sceneFloors = durations.map(duration => Math.max(minSceneDuration * units, Math.min(2 * units, duration)));
  const minimumsAtRate = (rate: number) => scenes.map((scene,i) => {
    if (!scene.audioDataUrl) return sceneFloors[i];
    const duration = measured.get(scene.id);
    // Unmeasured audio is not a donor: its existing scene time is protected.
    return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? Math.max(sceneFloors[i], Math.min(sceneCap, Math.ceil(duration * units / rate - 1e-9))) : durations[i];
  });
  let minimums = minimumsAtRate(1);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  // Prefer natural speech. At the hard duration limit, reserve sufficient time
  // for every recording at the lowest feasible common speed before reallocating.
  const fastest = sum(minimums) > budget ? minimumsAtRate(MAX_VOICE_PLAYBACK_RATE) : minimums;
  if (sum(minimums) > budget && sum(fastest) <= budget) {
    let low = 1, high = MAX_VOICE_PLAYBACK_RATE;
    for (let step = 0; step < 32; step++) {
      const middle = (low + high) / 2;
      if (sum(minimumsAtRate(middle)) <= budget) high = middle;
      else low = middle;
    }
    minimums = minimumsAtRate(high);
  }
  if (sum(fastest) > budget) {
    // Even the maximum supported rate cannot fit every recording. Protect the
    // original recoverable speech and unmeasured audio, then spend scarce timeline
    // units where they recover the most speech rather than on rounded deficits.
    const base = durations.map((duration, i) => Math.min(duration, fastest[i]));
    const demand = scenes.map((scene, i) => {
      const duration = measured.get(scene.id);
      return scene.audioDataUrl && typeof duration === 'number' && Number.isFinite(duration) && duration > 0
        ? duration * units / MAX_VOICE_PLAYBACK_RATE : base[i];
    });
    const allocated = allocateCoverage(base, demand, fastest, budget);
    allocated.forEach((duration, i) => { durations[i] = duration; });
  } else {
    const needs = durations.map((d,i) => Math.max(0,minimums[i]-d));
    const required = needs.reduce((sum,d)=>sum+d,0);
    const spare = durations.map((d,i)=>Math.max(0,d-minimums[i]));
    const availableSpare = spare.reduce((sum,d)=>sum+d,0);
    const allocation = Math.min(required, availableSpare + budget - originalTotal);
    let reclaimed = Math.min(allocation, availableSpare);
    for (let i=0;i<durations.length && reclaimed>0;i++) {
      const take = Math.min(spare[i],reclaimed);
      durations[i]-=take;
      reclaimed-=take;
    }
    if (required>0) {
      const exact = needs.map(n=>n*allocation/required);
      const additions=exact.map(Math.floor);
      let remaining=allocation-additions.reduce((sum,d)=>sum+d,0);
      const order=exact.map((d,i)=>({i,fraction:d-additions[i]})).sort((a,b)=>b.fraction-a.fraction || a.i-b.i);
      for (const {i} of order) if (remaining>0 && additions[i]<needs[i]) { additions[i]++; remaining--; }
      additions.forEach((d,i)=>{durations[i]+=d;});
    }
  }
  const total=durations.reduce((sum,d)=>sum+d,0);
  const reallocated = durations.some((d, i) => d !== initialDurations[i]);
  // No timing work needed: keep every authored cut, even off-grid timestamps.
  // Otherwise allocate on the output frame grid; a sub-frame remainder can
  // stay in a scene with spare capacity without changing any frame boundary.
  const seconds = reallocated ? durations.map(d => d / units) : [...normalized];
  if (reallocated && total === originalTotal && units > 1) {
    const remainder = authoredTotal - originalTotal / units;
    if (remainder > 1e-9) {
      for (let slot = seconds.length - 1; slot >= 0; slot--) {
        if (seconds[slot] + remainder <= maxSceneDuration) {
          seconds[slot] += remainder;
          break;
        }
      }
    }
  }
  const warnings:string[]=[];
  const finalTotal = seconds.reduce((sum, d) => sum + d, 0);
  const displaySeconds = (value: number) => Number(value.toFixed(6));
  if (total!==originalTotal) warnings.push(`Sprecher-Timeline: Filmlänge von ${displaySeconds(authoredTotal)}s auf ${displaySeconds(finalTotal)}s angepasst.`);
  else if (reallocated) warnings.push('Sprecher-Timeline: verfügbare Szenenzeit neu verteilt; Ausgabe-Frameanzahl unverändert.');
  scenes.forEach((s,i)=>{
    const duration=measured.get(s.id);
    const availableSeconds = durations[i] / units;
    if (s.audioDataUrl && typeof duration==='number' && Number.isFinite(duration) && duration>availableSeconds + 1e-9) {
      warnings.push(duration > availableSeconds * MAX_VOICE_PLAYBACK_RATE + 0.000001
        ? `Szene ${s.id}: Sprecheraufnahme passt nicht vollständig in die verfügbare Zeit; begrenzte Beschleunigung oder Kürzung beim Export erforderlich.`
        : `Szene ${s.id}: Sprecheraufnahme passt mit begrenzter Beschleunigung in die Szene.`);
    }
  });
  return {scenes:scenes.map((s,i)=>({...s,durationSec:seconds[i]})),warnings};
}

/** Measure sequentially to avoid retaining multiple decoded PCM buffers. */
export async function prepareVoiceSceneTiming<T extends VoiceScene>(
  scenes: readonly T[], measure: (url:string, signal?:AbortSignal)=>Promise<number>, signal?:AbortSignal, maxSceneDuration?: number, preserveCutTiming = false,
): Promise<VoiceScenePlan<T>> {
  signal?.throwIfAborted();
  const minSceneDuration = maxSceneDuration === undefined ? 2 : LTX_SCENE_MIN_SECONDS;
  const budget = maxSceneDuration === undefined ? 1200 : scenes.reduce((sum, scene) => sum + Math.max(minSceneDuration, scene.durationSec), 0);
  const fixedFrames = preserveCutTiming ? createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS) : undefined;
  if (fixedFrames) {
    if (!scenes.length || new Set(scenes.map(scene => scene.id)).size !== scenes.length ||
        scenes.some(scene => !scene.id || scene.durationSec <= 0) || fixedFrames.some(frame => frame.frameCount < 1) ||
        scenes.reduce((sum, scene) => sum + scene.durationSec, 0) > budget + 1e-9) throw new RangeError('Ungültiger geschützter Schnitt.');
  } else validateTimeline(scenes, budget, maxSceneDuration ?? budget, minSceneDuration);
  const measured=new Map<string,number>();
  const inlineDurations=new Map<string,number>();
  const warnings:string[]=[];
  for (const scene of scenes) {
    signal?.throwIfAborted();
    if (!scene.audioDataUrl) continue;
    try {
      const url = scene.audioDataUrl;
      // Inline data is immutable; only reuse successful measurements within this run.
      const inline = url.startsWith('data:');
      const duration = (inline ? inlineDurations.get(url) : undefined) ?? await measure(url,signal);
      signal?.throwIfAborted();
      if (!Number.isFinite(duration) || duration<=0) throw new RangeError('Ungültige Audiodauer.');
      if (inline) inlineDurations.set(url, duration);
      measured.set(scene.id,duration);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name==='AbortError') throw error;
      warnings.push(`Szene ${scene.id}: Audiodauer nicht ermittelbar; bisherige Szenenzeit bleibt geschützt.`);
    }
  }
  signal?.throwIfAborted();
  if (fixedFrames) {
    for (const [index, scene] of scenes.entries()) {
      const audio = measured.get(scene.id);
      if (audio === undefined) continue;
      const duration = fixedFrames[index].durationSec;
      if (audio > duration * MAX_VOICE_PLAYBACK_RATE + 1e-9) warnings.push(`Szene ${scene.id}: Stimme passt nicht in den geschützten Schnitt; ausdrückliche Schnitt- oder Sprachkorrektur erforderlich.`);
      else if (audio > duration + 1e-9) warnings.push(`Szene ${scene.id}: Stimme benötigt beschleunigte Wiedergabe innerhalb des bestehenden Schnitts.`);
    }
    return {scenes: [...scenes], warnings};
  }
  const plan=planVoiceSceneDurations(scenes,measured,budget,maxSceneDuration,minSceneDuration);
  return {...plan,warnings:[...warnings,...plan.warnings]};
}
