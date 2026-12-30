import type { DirectorClipScope } from './directorClipScope.ts';
import { LTX_PROMPT_MAX_CHARS, validZeroGpuResultPath } from '../src/zero/core/mediaContracts.ts';
import { readProviderMedia } from '../src/zero/core/providerStream.ts';
import { isDirectorClipEndpoint, isZeroGpuEventId, type DirectorClipJob } from './directorClipJobs.ts';
import { MAX_LTX_SCENE_DURATION_SEC } from './fullSceneClips.ts';
// Fixed public Spaces only. Credentials and quota checks stay on the ZERO server.
import { zeroGpuContract, zeroGpuArguments, assertShortPcmWav, assertZeroGpuPcmWav, type ZeroGpuModel } from './zeroGpuContracts.ts';
import { ZeroGpuProductionPausedError, type ZeroGpuProviderLabel } from './zeroGpuDiagnostics.ts';
import { checkPublicZeroGpuContract, readZeroGpuJson, verifyZeroGpuContract, checkServerZeroGpuQuota, zeroGpuRequest, zeroGpuServerFetcher } from './zeroGpuReadiness.ts';
import { readZeroGpuResult } from './zeroGpuResult.ts';
export { checkPublicZeroGpuContract, verifyZeroGpuContract, checkServerZeroGpuQuota, zeroGpuRequest } from './zeroGpuReadiness.ts';
export { readZeroGpuResult } from './zeroGpuResult.ts';
export { ZeroGpuProductionPausedError } from './zeroGpuDiagnostics.ts';
const MAX_BYTES = 20 * 1024 * 1024;
const providerLabels: Record<ZeroGpuModel, ZeroGpuProviderLabel> = { ltx23: 'LTX 2.3 (Video)', ltx25: 'LTX 2.5 (Video)', ltx25audio: 'LTX 2.5 Audio (Lippenanimation)', sadtalker: 'SadTalker (Porträt)' };
export const ZERO_GPU_VIDEO_MODEL = 'LTX 2.3 Distilled';
export interface ZeroGpuVideoInput { prompt: string; image?: Blob; seed?: number; model?: ZeroGpuModel; audio?: Blob; durationSec?: number; clipLayout?: 'wide-v1'; }

/** Reads public metadata only. Clip generation and remaining quota are unverified. */
export async function checkZeroGpuAvailability(model: ZeroGpuModel, signal?: AbortSignal, fetcher: typeof fetch = zeroGpuServerFetcher(model, fetch), layout?: 'wide-v1'): Promise<void> {
  return checkPublicZeroGpuContract(zeroGpuContract(model), providerLabels[model], model === 'ltx25audio', signal, fetcher, layout);
}

interface DirectorVideoCheckpoint {
  begin(endpoint: string): void;
  accepted(eventId: string): void;
  result(path: string): void;
  rejected(): void;
}

export async function generateZeroGpuVideo(input: ZeroGpuVideoInput, signal?: AbortSignal, fetcher: typeof fetch = fetch, checkpoint?: DirectorVideoCheckpoint, directorClip?: DirectorClipScope): Promise<Blob> {
  const model = input.model ?? 'ltx23';
  const layout = input.clipLayout;
  if (layout !== undefined && (layout !== 'wide-v1' || model !== 'ltx23' && model !== 'ltx25audio')) throw new Error('Ungültiges LTX-Querformat.');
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
  const request = zeroGpuRequest(active, zeroGpuServerFetcher(model, fetcher, directorClip), provider);
  const verified = await verifyZeroGpuContract(contract, request, model === 'ltx25audio', provider, active, layout);
  await checkServerZeroGpuQuota(model, provider, active, fetcher);
  const upload = async (blob: Blob, name: string) => {
    const form = new FormData(); form.append('files', blob, name);
    const paths = await readZeroGpuJson(await request(API + '/upload', { method: 'POST', body: form }), active, provider, 128 * 1024);
    if (!Array.isArray(paths) || typeof paths[0] !== 'string' || !paths[0].startsWith('/')) throw new Error('Referenzdatei konnte nicht übernommen werden.');
    return { path: paths[0], orig_name: name, meta: { _type: 'gradio.FileData' } };
  };
  const image = input.image ? await upload(input.image, input.image.type === 'image/png' ? 'reference.png' : input.image.type === 'image/webp' ? 'reference.webp' : 'reference.jpg') : null;
  const audio = input.audio ? await upload(input.audio, 'speech.wav') : null;
  const seed = Number.isSafeInteger(input.seed) && input.seed! >= 0 && input.seed! <= 2147483647 ? input.seed! : 42;
  const call = API + '/call' + verified.endpoint;
  const body = JSON.stringify({ data: zeroGpuArguments(model, prompt, image, audio, seed, input.durationSec, verified.names, layout) });
  active.throwIfAborted();
  checkpoint?.begin(verified.endpoint);
  let submitted: { event_id?: unknown };
  try {
    submitted = await readZeroGpuJson(await request(call, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }), active, provider, 128 * 1024) as { event_id?: unknown };
  } catch (error) {
    if (error instanceof ZeroGpuProductionPausedError && error.submissionRejected) checkpoint?.rejected();
    throw error;
  }
  if (!isZeroGpuEventId(submitted?.event_id)) throw new Error('ZeroGPU-Auftrag nicht bestätigt.');
  checkpoint?.accepted(submitted.event_id);
  return readDirectorVideoResult(BASE, call, submitted.event_id, active, provider, request, checkpoint);
}

export async function resumeDirectorZeroGpuVideo(job: DirectorClipJob, signal?: AbortSignal,
  fetcher: typeof fetch = fetch, checkpoint?: Pick<DirectorVideoCheckpoint, 'result' | 'rejected'>, directorClip?: DirectorClipScope): Promise<Blob> {
  if (!isDirectorClipEndpoint(job.model, job.endpoint, job.surface) || !isZeroGpuEventId(job.eventId)) {
    throw new Error('Status des vorherigen Videoauftrags unbekannt. Kein neuer KI-Auftrag gestartet.');
  }
  const deadline = AbortSignal.timeout(240000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const base = zeroGpuContract(job.model).origin;
  const provider = providerLabels[job.model];
  const request = zeroGpuRequest(active, zeroGpuServerFetcher(job.model, fetcher, directorClip), provider);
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
  const clip = await readProviderMedia(response, active, {
    maxBytes: MAX_BYTES, mimeType: 'video/mp4', missingMessage: 'Videodaten fehlen.',
    oversizeMessage: 'Videoclip überschreitet 20 MiB.',
  });
  const header = new Uint8Array(await clip.slice(0, 8).arrayBuffer());
  active.throwIfAborted();
  if (clip.size < 1024 || String.fromCharCode(...header.slice(4,8)) !== 'ftyp') throw new Error('ZeroGPU-Modell lieferte keinen gültigen MP4-Dateikopf.');
  return clip;
}
