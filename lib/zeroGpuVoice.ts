import { assertZeroGpuPcmWav } from './zeroGpuContracts.ts';
import { readZeroGpuResult, verifyZeroGpuContract, zeroGpuRequest } from './zeroGpuVideo.ts';

const contract = {
  space: 'Qwen/Qwen3-TTS', origin: 'https://qwen-qwen3-tts.hf.space',
  endpoint: '/generate_custom_voice', parameters: ['text', 'language', 'speaker', 'instruct', 'model_size'],
} as const;
const MAX_WAV_BYTES = 2 * 1024 * 1024;
export type QwenGermanVoice = 'Vivian' | 'Ryan';

export async function generateQwenGermanTake(text: string, voice: QwenGermanVoice, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<Blob> {
  const spoken = text.trim();
  if (!spoken || spoken.length > 420 || !['Vivian', 'Ryan'].includes(voice)) throw new Error('Die Qwen-Rollenaufnahme benötigt eine gültige Stimme und höchstens 420 Zeichen.');
  const deadline = AbortSignal.timeout(105_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const request = zeroGpuRequest(active, fetcher);
  await verifyZeroGpuContract(contract, request);
  const endpoint = contract.origin + '/gradio_api/call' + contract.endpoint;
  const submitted = await (await request(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [spoken, 'German', voice, '', '0.6B'] }),
  })).json();
  if (typeof submitted?.event_id !== 'string' || !/^[\w-]{1,128}$/.test(submitted.event_id)) throw new Error('Qwen hat den Sprachauftrag nicht bestätigt.');
  const result = await readZeroGpuResult(await request(endpoint + '/' + submitted.event_id), active);
  const file = Array.isArray(result) ? result[0] : null;
  if (typeof file?.url !== 'string') throw new Error('Qwen hat keine Sprachaufnahme geliefert.');
  const url = new URL(file.url, contract.origin);
  if (url.origin !== contract.origin || url.username || url.password || !/^\/(?:gradio_api\/)?file=/.test(url.pathname)) {
    throw new Error('Qwen hat eine unerwartete Audioquelle geliefert.');
  }
  const response = await request(url.href);
  if (Number(response.headers.get('content-length')) > MAX_WAV_BYTES) throw new Error('Die Rollenaufnahme überschreitet 2 MiB.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Qwen hat keine Audiodaten geliefert.');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      active.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_WAV_BYTES) throw new Error('Die Rollenaufnahme überschreitet 2 MiB.');
      chunks.push(new Uint8Array(value));
    }
  } finally { void reader.cancel().catch(() => undefined); }
  const blob = new Blob(chunks, { type: 'audio/wav' });
  await assertZeroGpuPcmWav(blob, 45, 'Qwen hat keine vollständige hörbare PCM-WAV-Datei geliefert.', true);
  active.throwIfAborted();
  return blob;
}
