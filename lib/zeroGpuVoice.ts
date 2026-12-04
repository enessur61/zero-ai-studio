import { assertZeroGpuPcmWav } from './zeroGpuContracts.ts';
import { checkPublicZeroGpuContract, readZeroGpuResult, verifyZeroGpuContract, zeroGpuRequest } from './zeroGpuVideo.ts';

const contract = {
  space: 'Qwen/Qwen3-TTS', origin: 'https://qwen-qwen3-tts.hf.space',
  endpoint: '/generate_custom_voice', parameters: ['text', 'language', 'speaker', 'instruct', 'model_size'],
} as const;
const MAX_WAV_BYTES = 2 * 1024 * 1024;
const provider = 'Qwen3-TTS (Sprache)' as const;

export function checkQwenAvailability(signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<void> {
  return checkPublicZeroGpuContract(contract, provider, false, signal, fetcher);
}
export type QwenGermanVoice = 'Vivian' | 'Ryan';

export async function generateQwenGermanTake(text: string, voice: QwenGermanVoice, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<Blob> {
  const spoken = text.trim();
  if (!spoken || spoken.length > 420 || !['Vivian', 'Ryan'].includes(voice)) throw new Error('Die Qwen-Rollenaufnahme benötigt eine gültige Stimme und höchstens 420 Zeichen.');
  const deadline = AbortSignal.timeout(105_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const request = zeroGpuRequest(active, fetcher, provider);
  await verifyZeroGpuContract(contract, request, false, provider);
  const endpoint = contract.origin + '/gradio_api/call' + contract.endpoint;
  const submitted = await (await request(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [spoken, 'German', voice, '', '0.6B'] }),
  })).json();
  if (typeof submitted?.event_id !== 'string' || !/^[\w-]{1,128}$/.test(submitted.event_id)) throw new Error('Qwen hat den Sprachauftrag nicht bestätigt.');
  const result = await readZeroGpuResult(await request(endpoint + '/' + submitted.event_id), active, provider);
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

export const QWEN_ROLE_MODEL = 'Qwen3-TTS 0.6B ZeroGPU';

/** Stable role identifier, not a mutable display name. */
export function qwenRoleLabel(speakerId: string, voice: QwenGermanVoice): string {
  const label = `Qwen:${voice}:${speakerId}`;
  if (!/^[\w-]{1,100}$/.test(speakerId) || label.length > 100) throw new Error('Ungültige Qwen-Rollen-ID.');
  return label;
}

type RoleProject = Pick<import('../src/types/zero.ts').StudioProject, 'id' | 'version' | 'scenes' | 'assets'>;
type RoleAsset = import('../src/types/zero.ts').ProjectAsset;
type SpeechTurn = import('../src/types/zero.ts').FilmSpeechTurn;

/** Prepare each missing character take once. Persist every successful take before requesting the next.
 * A resumed run can recover exact takes even if the previous run stopped before saving scene bindings.
 */
export async function prepareQwenCast<P extends RoleProject>(
  project: P,
  chooseVoice: (speakerId: string) => QwenGermanVoice,
  io: {
    synthesize: (turn: SpeechTurn, voice: QwenGermanVoice, signal?: AbortSignal) => Promise<string>;
    save: (asset: Pick<RoleAsset, 'type' | 'title' | 'url' | 'modelId' | 'sourceText' | 'voiceLabel'>, signal?: AbortSignal) => Promise<{ asset: RoleAsset; project: P }>;
  },
  signal?: AbortSignal,
  maxNewTakes = 12,
  includeNarrator = false,
): Promise<P> {
  if (!Number.isInteger(maxNewTakes) || maxNewTakes < 0 || maxNewTakes > 200) throw new Error('Ungültiges Rollenlimit.');
  const signature = (p: RoleProject) => JSON.stringify(p.scenes.map(s => [s.id, s.speechTurns, s.narrationText, s.dialogueText]));
  const original = signature(project);
  let latest = project;
  let count = 0;
  const bindings = new Map<string, SpeechTurn[]>();
  for (const scene of project.scenes) {
    if (!scene.speechTurns?.length) continue;
    const turns: SpeechTurn[] = [];
    for (const turn of scene.speechTurns) {
      signal?.throwIfAborted();
      if (turn.speakerId === 'narrator' && !includeNarrator && !turn.audioAssetId) { turns.push(turn); continue; }
      const linked = latest.assets.find(a => a.id === turn.audioAssetId && a.type === 'audio');
      // Preserve explicit non-Qwen recordings, but never silently accept a
      // generated Qwen take belonging to another speaker or edited line.
      if (linked && linked.modelId !== QWEN_ROLE_MODEL && !linked.voiceLabel?.startsWith('Qwen:') &&
          (linked.sourceText === undefined || linked.sourceText === turn.text)) { turns.push(turn); continue; }
      if (linked && linked.modelId === QWEN_ROLE_MODEL &&
          linked.sourceText === turn.text && linked.url.startsWith('data:audio/wav;base64,') &&
          (['Vivian', 'Ryan'] as const).some(voice => linked.voiceLabel === qwenRoleLabel(turn.speakerId, voice))) {
        turns.push(turn); continue;
      }
      const voices = (['Vivian', 'Ryan'] as const).filter(voice => latest.assets.some(a =>
        a.type === 'audio' && a.modelId === QWEN_ROLE_MODEL && a.voiceLabel === qwenRoleLabel(turn.speakerId, voice)));
      if (voices.length > 1) throw new Error(`Mehrdeutige Qwen-Stimme für ${turn.speakerId}. Bitte eine Stimme zuordnen.`);
      const voice = voices[0] ?? chooseVoice(turn.speakerId);
      const voiceLabel = qwenRoleLabel(turn.speakerId, voice);
      const matches = (a: RoleAsset) => a.type === 'audio' && a.modelId === QWEN_ROLE_MODEL &&
        a.voiceLabel === voiceLabel && a.sourceText === turn.text && a.url.startsWith('data:audio/wav;base64,');
      let take = latest.assets.find(matches);
      if (!take) {
        if (count >= maxNewTakes) throw new Error('Rollenaufnahmen gespeichert. Kostenloses Produktionskontingent dieses Durchlaufs erreicht; Episode fortsetzen.');
        if (latest.assets.length >= 200) throw new Error('Projekt-Assetlimit erreicht.');
        count++;
        const url = await io.synthesize(turn, voice, signal);
        signal?.throwIfAborted();
        if (!url.startsWith('data:audio/wav;base64,') || url.length > 3 * 1024 * 1024) throw new Error('Ungültige Qwen-Sprachaufnahme.');
        const saved = await io.save({ type: 'audio', title: `Qwen ${voice} · ${turn.text.slice(0, 60)}`, url,
          modelId: QWEN_ROLE_MODEL, sourceText: turn.text, voiceLabel }, signal);
        signal?.throwIfAborted();
        if (saved.project.id !== project.id || signature(saved.project) !== original) throw new Error('Drehbuch wurde zwischenzeitlich geändert. Episode neu öffnen.');
        take = saved.project.assets.find(a => a.id === saved.asset.id && matches(a));
        if (!take) throw new Error('Rollenaufnahme wurde nicht im Projekt bestätigt.');
        latest = saved.project;
      }
      turns.push({ ...turn, audioAssetId: take.id });
    }
    bindings.set(scene.id, turns);
  }
  signal?.throwIfAborted();
  const scenes = latest.scenes.map(scene => {
    const turns = bindings.get(scene.id);
    return turns && JSON.stringify(turns) !== JSON.stringify(scene.speechTurns)
      ? { ...scene, speechTurns: turns, audioDataUrl: undefined, voiceover: undefined } : scene;
  });
  return { ...latest, scenes };
}
