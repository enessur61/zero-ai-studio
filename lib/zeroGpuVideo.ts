import { LTX_PROMPT_MAX_CHARS, validZeroGpuResultPath } from '../src/zero/core/mediaContracts.ts';
import { isDirectorClipEndpoint, isZeroGpuEventId, type DirectorClipJob } from './directorClipJobs.ts';
import { MAX_LTX_SCENE_DURATION_SEC } from './fullSceneClips.ts';
// Fixed public Spaces only. No account tokens, billing APIs, or fallback providers.
import { zeroGpuContract, zeroGpuArguments, assertShortPcmWav, assertZeroGpuPcmWav, type ZeroGpuModel } from './zeroGpuContracts.ts';
import { providerStreamFailure, ZeroGpuContractUnavailableError, ZeroGpuProductionPausedError, type ZeroGpuProviderLabel } from './zeroGpuDiagnostics.ts';
export { ZeroGpuProductionPausedError } from './zeroGpuDiagnostics.ts';
const MAX_BYTES = 20 * 1024 * 1024;
const providerLabels: Record<ZeroGpuModel, ZeroGpuProviderLabel> = { ltx23: 'LTX 2.3 (Video)', ltx25: 'LTX 2.5 (Video)', ltx25audio: 'LTX 2.5 Audio (Lippenanimation)', sadtalker: 'SadTalker (Porträt)' };
export const ZERO_GPU_VIDEO_MODEL = 'LTX 2.3 Distilled';
export interface ZeroGpuVideoInput { prompt: string; image?: Blob; seed?: number; model?: ZeroGpuModel; audio?: Blob; durationSec?: number; }

export function zeroGpuRequest(active: AbortSignal, fetcher: typeof fetch, provider: ZeroGpuProviderLabel = 'ZeroGPU') {
  return async (url: string, init: RequestInit = {}) => {
    active.throwIfAborted();
    let response: Response;
    try { response = await fetcher(url, { ...init, credentials: 'omit', redirect: 'error', signal: active, cache: 'no-store' }); }
    catch (error) {
      active.throwIfAborted();
      throw new Error(provider + ': Netzwerk-/Browserzugriff fehlgeschlagen; kein automatischer Neuversuch.', { cause: error });
    }
    active.throwIfAborted();
    if (!response.ok) {
      if (init.method === 'POST' && (response.status === 429 || response.status === 402)) {
        throw new ZeroGpuProductionPausedError(provider + ': Hugging Face hat den Auftrag abgelehnt (HTTP ' + response.status + '). Kostenloser Auftrag nicht bestätigt; kein automatischer Neuversuch.', response.status === 429 ? 'busy' : 'unknown', true);
      }
      throw new Error(`${provider}: ZeroGPU-Anfrage fehlgeschlagen (HTTP ${response.status}).`);
    }
    return response;
  };
}

export async function verifyZeroGpuContract(contract: { space: string; origin: string; endpoint: string; parameters: readonly string[] }, request: ReturnType<typeof zeroGpuRequest>, audioContract = false, provider: ZeroGpuProviderLabel = 'ZeroGPU') {
  const runtime = await (await request(`https://huggingface.co/api/spaces/${contract.space}/runtime`)).json();
  if (runtime?.stage !== 'RUNNING' || runtime?.hardware?.current !== 'zero-a10g' || runtime?.hardware?.requested !== 'zero-a10g') throw new ZeroGpuContractUnavailableError(provider + ': Öffentlicher ZeroGPU-Betrieb nicht bestätigt. Kein Auftrag gestartet.');
  const info = await (await request(contract.origin + '/gradio_api/info')).json();
  const expected = contract.parameters;
  if (audioContract) {
    // The documented A2V tool uses named parameters. Read their actual order from
    // the pinned host; never upload if the endpoint or input set has drifted.
    const candidates = ['/generate', '/ltx25_image_audio_to_video_generate'].flatMap(endpoint => {
      const params = info?.named_endpoints?.[endpoint]?.parameters;
      if (!Array.isArray(params)) return [];
      const names: string[] = params.map(p => p?.parameter_name);
      return names.length === expected.length && new Set(names).size === names.length &&
        expected.every(name => names.includes(name)) ? [{ endpoint, names }] : [];
    });
    if (candidates.length !== 1) throw new ZeroGpuContractUnavailableError(provider + ': ZeroGPU-Audio-API hat sich geändert oder ist mehrdeutig. Kein Auftrag gestartet.');
    return candidates[0];
  }
  const params = info?.named_endpoints?.[contract.endpoint]?.parameters;
  if (!Array.isArray(params) || params.length !== expected.length || !expected.every((name, i) => params[i]?.parameter_name === name)) throw new ZeroGpuContractUnavailableError(provider + ': ZeroGPU-API hat sich geändert. Kein Auftrag gestartet.');
  return { endpoint: contract.endpoint, names: expected };
}

/** Reads public metadata only. Clip generation and remaining quota are unverified. */
export async function checkZeroGpuAvailability(model: ZeroGpuModel, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<void> {
  return checkPublicZeroGpuContract(zeroGpuContract(model), providerLabels[model], model === 'ltx25audio', signal, fetcher);
}

/** Metadata-only readiness shared by video and voice; never spends GPU quota. */
export async function checkPublicZeroGpuContract(contract: Parameters<typeof verifyZeroGpuContract>[0], provider: ZeroGpuProviderLabel, audioContract: boolean, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<void> {
  const deadline = AbortSignal.timeout(10000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    await verifyZeroGpuContract(contract, zeroGpuRequest(active, fetcher, provider), audioContract, provider);
    active.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error(provider + ': Zeitlimit bei der ZeroGPU-Prüfung erreicht.');
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error(provider + ': ZeroGPU-Status konnte im Browser nicht gelesen werden.');
    throw error;
  }
}

export async function readZeroGpuResult(events: Response, active: AbortSignal, provider: ZeroGpuProviderLabel = 'ZeroGPU'): Promise<unknown> {
  const reader = events.body?.getReader();
  if (!reader) throw new Error(provider + ': ZeroGPU-Ergebnisstream fehlt.');
  const decoder = new TextDecoder();
  let pending = '', result: unknown;
  try {
    while (true) {
      active.throwIfAborted();
      const { done, value } = await reader.read();
      active.throwIfAborted();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // SSE accepts CR, LF and CRLF. Keep a trailing CR until the next chunk
      // to avoid splitting one CRLF into two line breaks.
      pending = pending.replace(/\r\n/g, '\n').replace(done ? /\r/g : /\r(?!$)/g, '\n');
      let end: number;
      while ((end = pending.indexOf('\n\n')) >= 0) {
        if (end > 256000) throw new Error(provider + ': ZeroGPU-Ergebnisstream zu groß.');
        const block = pending.slice(0, end); pending = pending.slice(end + 2);
        const event = block.split('\n').find(line => line.startsWith('event:'))?.slice(6).trim();
        const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (event === 'error') throw providerStreamFailure(data, provider);
        if (event === 'complete') {
          try { result = JSON.parse(data); } catch { throw new ZeroGpuProductionPausedError(provider + ': Ungültiges Auftragsergebnis. Kein automatischer Neuversuch.'); }
          break;
        }
      }
      if (result !== undefined) break;
      if (pending.length > 256000) throw new Error(provider + ': ZeroGPU-Ergebnisstream zu groß.');
      if (done) break;
    }
  } finally { void reader.cancel().catch(() => undefined); }
  active.throwIfAborted();
  if (result === undefined) throw new ZeroGpuProductionPausedError(provider + ': Ergebnisstream endete ohne Abschlussbestätigung. Kein automatischer Neuversuch.');
  return result;
}

interface DirectorVideoCheckpoint {
  begin(endpoint: string): void;
  accepted(eventId: string): void;
  result(path: string): void;
  rejected(): void;
}

export async function generateZeroGpuVideo(input: ZeroGpuVideoInput, signal?: AbortSignal, fetcher: typeof fetch = fetch, checkpoint?: DirectorVideoCheckpoint): Promise<Blob> {
  const model = input.model ?? 'ltx23';
  const contract = zeroGpuContract(model);
  const BASE = contract.origin;
  const API = BASE + '/gradio_api';
  const prompt = input.prompt.trim();
  // Validate the duration before any runtime check or media upload.
  if (input.durationSec !== undefined) {
    if (model !== 'ltx23') throw new Error('Variable Clipdauer ist nur für LTX 2.3 bestätigt.');
    zeroGpuArguments(model, prompt, null, null, 42, input.durationSec);
  }
  if ((!prompt && model !== 'sadtalker') || prompt.length > LTX_PROMPT_MAX_CHARS) throw new Error('Videoprompt muss 1 bis 2000 Zeichen enthalten.');
  if (input.image && (!['image/jpeg','image/png','image/webp'].includes(input.image.type) || input.image.size === 0 || input.image.size > 5 * 1024 * 1024)) throw new Error('Referenzbild: JPEG, PNG oder WebP bis 5 MiB.');
  signal?.throwIfAborted();
  if (model === 'sadtalker') {
    if (!input.image || !input.audio) throw new Error('SadTalker benötigt ein Porträt und eine eigene WAV-Sprachaufnahme.');
    await assertShortPcmWav(input.audio);
  } else if (model === 'ltx25audio') {
    if (!input.image || !input.audio) throw new Error('LTX Audio benötigt ein Startbild und eine vollständige WAV-Spur.');
    await assertZeroGpuPcmWav(input.audio, MAX_LTX_SCENE_DURATION_SEC, 'LTX Audio benötigt eine hörbare PCM-WAV-Datei von 1 bis 10 Sekunden. Keine Kürzung.', true, 1);
  } else if (input.audio) throw new Error('Dieses LTX-Demo akzeptiert keine eigene Audiodatei.');
  const deadline = AbortSignal.timeout(240000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const provider = providerLabels[model];
  const request = zeroGpuRequest(active, fetcher, provider);
  const verified = await verifyZeroGpuContract(contract, request, model === 'ltx25audio', provider);
  const upload = async (blob: Blob, name: string) => {
    const form = new FormData(); form.append('files', blob, name);
    const paths = await (await request(API + '/upload', { method: 'POST', body: form })).json();
    if (!Array.isArray(paths) || typeof paths[0] !== 'string' || !paths[0].startsWith('/')) throw new Error('Referenzdatei konnte nicht übernommen werden.');
    return { path: paths[0], orig_name: name, meta: { _type: 'gradio.FileData' } };
  };
  const image = input.image ? await upload(input.image, input.image.type === 'image/png' ? 'reference.png' : input.image.type === 'image/webp' ? 'reference.webp' : 'reference.jpg') : null;
  const audio = input.audio ? await upload(input.audio, 'speech.wav') : null;
  const seed = Number.isSafeInteger(input.seed) && input.seed! >= 0 && input.seed! <= 2147483647 ? input.seed! : 42;
  const call = API + '/call' + verified.endpoint;
  const body = JSON.stringify({ data: zeroGpuArguments(model, prompt, image, audio, seed, input.durationSec, verified.names) });
  active.throwIfAborted();
  checkpoint?.begin(verified.endpoint);
  let submitted: { event_id?: unknown };
  try {
    submitted = await (await request(call, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).json();
  } catch (error) {
    if (error instanceof ZeroGpuProductionPausedError && error.submissionRejected) checkpoint?.rejected();
    throw error;
  }
  if (!isZeroGpuEventId(submitted?.event_id)) throw new Error('ZeroGPU-Auftrag nicht bestätigt.');
  checkpoint?.accepted(submitted.event_id);
  return readDirectorVideoResult(BASE, call, submitted.event_id, active, provider, request, checkpoint);
}

export async function resumeDirectorZeroGpuVideo(job: DirectorClipJob, signal?: AbortSignal,
  fetcher: typeof fetch = fetch, checkpoint?: Pick<DirectorVideoCheckpoint, 'result' | 'rejected'>): Promise<Blob> {
  if (!isDirectorClipEndpoint(job.model, job.endpoint) || !isZeroGpuEventId(job.eventId)) {
    throw new Error('Status des vorherigen Videoauftrags unbekannt. Kein neuer KI-Auftrag gestartet.');
  }
  const deadline = AbortSignal.timeout(240000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const base = zeroGpuContract(job.model).origin;
  const provider = providerLabels[job.model];
  const request = zeroGpuRequest(active, fetcher, provider);
  if (job.resultPath !== undefined) {
    if (!validZeroGpuResultPath(job.resultPath)) throw new Error('Unerwartete Videoquelle im Videoauftrag.');
    return downloadZeroGpuVideo(verifiedVideoUrl(job.resultPath, base), active, request);
  }
  return readDirectorVideoResult(base, base + '/gradio_api/call' + job.endpoint, job.eventId, active, provider, request, checkpoint);
}

function verifiedVideoUrl(raw: string, base: string): URL {
  const url = new URL(raw, base);
  if (url.origin !== base || url.username || url.password || !validZeroGpuResultPath(url.pathname)) throw new Error('Unerwartete Videoquelle.');
  return url;
}

async function readDirectorVideoResult(base: string, call: string, eventId: string, active: AbortSignal,
  provider: ZeroGpuProviderLabel, request: ReturnType<typeof zeroGpuRequest>,
  checkpoint?: Pick<DirectorVideoCheckpoint, 'result' | 'rejected'>): Promise<Blob> {
  const events = await request(call + '/' + eventId);
  let result: unknown;
  try {
    result = await readZeroGpuResult(events, active, provider);
  } catch (error) {
    // Only an explicit terminal queue/quota event releases an accepted job.
    if (error instanceof ZeroGpuProductionPausedError && error.reason !== 'unknown') checkpoint?.rejected();
    throw error;
  }
  const output = Array.isArray(result) ? result[0] : null;
  const file = output?.video ?? output;
  if (typeof file?.url !== 'string') throw new Error(provider + ': Das Modell hat keinen Videoclip geliefert.');
  const url = verifiedVideoUrl(file.url, base);
  if (!url.search && !url.hash) checkpoint?.result(url.pathname);
  return downloadZeroGpuVideo(url, active, request);
}

async function downloadZeroGpuVideo(url: URL, active: AbortSignal, request: ReturnType<typeof zeroGpuRequest>): Promise<Blob> {
  const response = await request(url.href);
  const length = Number(response.headers.get('content-length'));
  if (length > MAX_BYTES) throw new Error('Videoclip überschreitet 20 MiB.');
  const body = response.body?.getReader();
  if (!body) throw new Error('Videodaten fehlen.');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    while (true) {
      active.throwIfAborted();
      const {done, value} = await body.read(); if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new Error('Videoclip überschreitet 20 MiB.');
      chunks.push(new Uint8Array(value));
    }
  } finally { void body.cancel().catch(() => undefined); }
  const clip = new Blob(chunks, { type: 'video/mp4' });
  const header = new Uint8Array(await clip.slice(0, 8).arrayBuffer());
  active.throwIfAborted();
  if (clip.size < 1024 || String.fromCharCode(...header.slice(4,8)) !== 'ftyp') throw new Error('ZeroGPU-Modell lieferte keinen gültigen MP4-Dateikopf.');
  return clip;
}
