import { ltx23ClipDuration } from './fullSceneClips.ts';

export type ZeroGpuModel = 'ltx23' | 'ltx25' | 'sadtalker' | 'ltx25audio';
const contracts = {
  ltx23: { space: 'Lightricks/LTX-2-3', origin: 'https://lightricks-ltx-2-3.hf.space', endpoint: '/generate_video', parameters: ['input_image','prompt','duration','enhance_prompt','seed','randomize_seed','height','width'] },
  ltx25: { space: 'Lightricks/LTX-2.5', origin: 'https://lightricks-ltx-2-5.hf.space', endpoint: '/run', parameters: ['prompt','image_path','height','width','duration_s','seed','decoder','auto_len','randomize_seed','do_enhance'] },
  ltx25audio: { space: 'naicoi/ltx25-image-audio-to-video', origin: 'https://naicoi-ltx25-image-audio-to-video.hf.space', endpoint: '/generate', parameters: ['image','audio','prompt','aspect_ratio','resolution','seed','loras'] },
  sadtalker: { space: 'henrybit/SadTalker-Demo', origin: 'https://henrybit-sadtalker-demo.hf.space', endpoint: '/generate', parameters: ['source_image','driven_audio','preprocess','still_mode','pose_style','expression_scale'] },
} as const;
export function zeroGpuContract(model: ZeroGpuModel) {
  if (!Object.prototype.hasOwnProperty.call(contracts, model)) throw new Error('Unbekanntes ZeroGPU-Modell.');
  return contracts[model];
}
export function zeroGpuArguments(model: ZeroGpuModel, prompt: string, image: object | null, audio: object | null, seed: number, durationSec?: number, parameterOrder?: readonly string[], layout?: 'wide-v1'): unknown[] {
  if (durationSec !== undefined && model !== 'ltx23') throw new Error('Variable Clipdauer ist nur für LTX 2.3 bestätigt.');
  if (layout !== undefined && (layout !== 'wide-v1' || model !== 'ltx23' && model !== 'ltx25audio')) throw new Error('Ungültiges LTX-Querformat.');
  switch (model) {
    // Same pixel budget. These arguments are height, width, in that order.
    case 'ltx23': return [image,prompt,ltx23ClipDuration(durationSec ?? 3),false,seed,false,...(layout ? [512,768] : [768,512])];
    // Fixed duration, fast decoder, no separate prompt-enhancement request.
    case 'ltx25': return [prompt,image,832,512,3,seed,'conv',false,false,false];
    case 'ltx25audio': {
      if (!image || !audio) throw new Error('LTX Audio benötigt ein Startbild und eine vollständige WAV-Spur.');
      const values: Record<string, unknown> = { image, audio, prompt, aspect_ratio: layout ? '16:9' : '9:16', resolution: '512p', seed, loras: null };
      const order = parameterOrder ?? contracts.ltx25audio.parameters;
      if (order.length !== 7 || new Set(order).size !== 7 || !order.every(name => Object.prototype.hasOwnProperty.call(values, name))) throw new Error('LTX-Audio-API hat sich geändert.');
      return order.map(name => values[name]);
    }
    case 'sadtalker':
      if (!image || !audio) throw new Error('Porträt und WAV fehlen.');
      return [image,audio,'crop',false,0,1];
    default: throw new Error('Unbekanntes ZeroGPU-Modell.');
  }
}

/** The public SadTalker Space reserves max(90, 75 + 20 * seconds) GPU seconds.
 * A <=2s PCM WAV fits within the documented 120s anonymous daily quota when unused.
 * The provider remains authoritative; never cut the original narration to fit.
 */
export async function assertShortPcmWav(blob: Blob): Promise<void> {
  return assertZeroGpuPcmWav(blob, 2, 'SadTalker: vollständige PCM-WAV-Sprachaufnahme bis 2 Sekunden erforderlich (anonymes GPU-Kontingent).');
}

export async function assertZeroGpuPcmWav(blob: Blob, maxDuration: number, errorMessage: string, requireSignal = false, minDuration = 0): Promise<void> {
  const fail = () => new Error(errorMessage);
  if (!['audio/wav','audio/wave','audio/x-wav'].includes(blob.type) || blob.size < 44 || blob.size > 2 * 1024 * 1024) throw fail();
  const v = new DataView(await blob.arrayBuffer());
  const tag = (i: number) => String.fromCharCode(...new Uint8Array(v.buffer,i,4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || v.getUint32(4,true) + 8 !== v.byteLength) throw fail();
  let rate = 0, align = 0, data = 0, dataStart = 0, foundFmt = false, foundData = false;
  let offset = 12;
  while (offset + 8 <= v.byteLength) {
    const id = tag(offset), length = v.getUint32(offset+4,true), start = offset+8;
    if (start + length + (length % 2) > v.byteLength) throw fail();
    if (id === 'fmt ') {
      if (foundFmt || length < 16 || v.getUint16(start,true) !== 1) throw fail();
      foundFmt = true;
      const channels = v.getUint16(start+2,true), sampleRate = v.getUint32(start+4,true), bits = v.getUint16(start+14,true);
      rate = v.getUint32(start+8,true); align = v.getUint16(start+12,true);
      if (channels < 1 || channels > 2 || sampleRate < 8000 || sampleRate > 48000 || bits !== 16 || align !== channels*2 || rate !== sampleRate*align) throw fail();
    } else if (id === 'data') {
      if (foundData) throw fail();
      foundData = true; data = length; dataStart = start;
    }
    offset = start + length + (length % 2);
  }
  if (offset !== v.byteLength || !foundFmt || !foundData || !data || data % align || data/rate > maxDuration || data/rate < minDuration) throw fail();
  if (requireSignal) {
    // As in the decoded voice check, require changing PCM in a single channel
    // with at least 20 ms of active samples. Interleaved DC offsets or one
    // click must not authorize an audio-driven GPU request.
    const minimumActiveSamples = Math.ceil(0.02 * rate / align);
    for (let channel = 0; channel < align / 2; channel++) {
      let high = -Infinity, low = Infinity, active = 0;
      for (let offset = dataStart + channel * 2; offset < dataStart + data; offset += align) {
        const sample = v.getInt16(offset, true);
        if (Math.abs(sample) < 32) continue;
        active++;
        high = Math.max(high, sample);
        low = Math.min(low, sample);
        if (active >= minimumActiveSamples && high - low >= 64) return;
      }
    }
    throw fail();
  }
}

/** Stable seed supports repeatability, not guaranteed facial identity. */
export function sceneCharacterSeed(characterIds: readonly string[], sceneId: string): number {
  const key = characterIds.length ? JSON.stringify([...new Set(characterIds)].sort()) : JSON.stringify([sceneId]);
  let hash = 2166136261;
  for (const c of key) hash = Math.imul(hash ^ c.charCodeAt(0),16777619);
  return (hash >>> 0) % 2147483648;
}

/** Sequential batches stop at first provider failure; already assigned clips stay untouched. */
export async function generateMissingSceneClips<T extends { id: string; videoUrl?: string }>(scenes: readonly T[], generate: (scene: T) => Promise<void>, signal?: AbortSignal): Promise<number> {
  let completed = 0;
  for (const scene of scenes.filter(s => !s.videoUrl).slice(0,3)) {
    signal?.throwIfAborted();
    await generate(scene);
    signal?.throwIfAborted();
    completed++;
  }
  return completed;
}
