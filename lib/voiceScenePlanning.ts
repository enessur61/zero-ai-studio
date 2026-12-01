export interface VoiceScene { id: string; durationSec: number; audioDataUrl?: string; }
export interface VoiceScenePlan<T> { scenes: T[]; warnings: string[]; }

/** Preserve order and the original total when possible; use spare scene time before extending. */
export function planVoiceSceneDurations<T extends VoiceScene>(scenes: readonly T[], measured: ReadonlyMap<string, number>, maxDuration = 1200): VoiceScenePlan<T> {
  if (!Number.isInteger(maxDuration) || maxDuration < 2 || maxDuration > 1200) throw new RangeError('Ungültiges Filmlimit.');
  const ids = new Set(scenes.map(s => s.id));
  if (ids.size !== scenes.length || scenes.some(s => !Number.isFinite(s.durationSec) || s.durationSec <= 0)) throw new RangeError('Ungültige Szenen-Timeline.');
  const durations = scenes.map(s => Math.max(2, Math.round(s.durationSec)));
  const originalTotal = durations.reduce((sum,d) => sum+d,0);
  if (originalTotal > maxDuration) throw new RangeError('Szenen überschreiten das Filmlimit.');
  const minimums = scenes.map((scene,i) => {
    if (!scene.audioDataUrl) return 2;
    const duration = measured.get(scene.id);
    // Unmeasured audio is not a donor: its existing scene time is protected.
    return typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? Math.max(2, Math.min(maxDuration, Math.ceil(duration))) : durations[i];
  });
  const needs = durations.map((d,i) => Math.max(0,minimums[i]-d));
  const required = needs.reduce((sum,d)=>sum+d,0);
  const spare = durations.map((d,i)=>Math.max(0,d-minimums[i]));
  const availableSpare = spare.reduce((sum,d)=>sum+d,0);
  const allocation = Math.min(required, availableSpare + maxDuration - originalTotal);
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
  const total=durations.reduce((sum,d)=>sum+d,0);
  const warnings:string[]=[];
  if (total!==originalTotal) warnings.push(`Sprecher-Timeline: Filmlänge von ${originalTotal}s auf ${total}s angepasst.`);
  else if (durations.some((d,i)=>d!==Math.max(2,Math.round(scenes[i].durationSec)))) warnings.push('Sprecher-Timeline: verfügbare Szenenzeit neu verteilt; Filmlänge unverändert.');
  scenes.forEach((s,i)=>{
    const duration=measured.get(s.id);
    if (s.audioDataUrl && typeof duration==='number' && Number.isFinite(duration) && duration>durations[i]) warnings.push(`Szene ${s.id}: Sprecheraufnahme passt nicht vollständig in die verfügbare Zeit; begrenzte Beschleunigung oder Kürzung beim Export erforderlich.`);
  });
  return {scenes:scenes.map((s,i)=>({...s,durationSec:durations[i]})),warnings};
}

/** Measure sequentially to avoid retaining multiple decoded PCM buffers. */
export async function prepareVoiceSceneTiming<T extends VoiceScene>(scenes: readonly T[], measure: (url:string, signal?:AbortSignal)=>Promise<number>, signal?:AbortSignal): Promise<VoiceScenePlan<T>> {
  const measured=new Map<string,number>();
  const warnings:string[]=[];
  signal?.throwIfAborted();
  for (const scene of scenes) {
    signal?.throwIfAborted();
    if (!scene.audioDataUrl) continue;
    try {
      const duration=await measure(scene.audioDataUrl,signal);
      signal?.throwIfAborted();
      if (!Number.isFinite(duration) || duration<=0) throw new RangeError('Ungültige Audiodauer.');
      measured.set(scene.id,duration);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name==='AbortError') throw error;
      warnings.push(`Szene ${scene.id}: Audiodauer nicht ermittelbar; bisherige Szenenzeit bleibt geschützt.`);
    }
  }
  signal?.throwIfAborted();
  const plan=planVoiceSceneDurations(scenes,measured);
  return {...plan,warnings:[...warnings,...plan.warnings]};
}
