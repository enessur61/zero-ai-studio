import { readCastTimeline } from './castTimeline.mjs';
import { sceneSpeechIdentity } from './sceneSpeech.ts';
import { hasAudioDataUrl } from '../src/zero/core/mediaContracts.ts';
import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';
import { awaitVideoRead } from './videoValidation.ts';
import { readSourceAudioProvenance, readAudioByteIdentity, type AudioByteIdentity, type SourceAudioProvenance, type SourceVoiceIdentity } from './directorExportResume.mjs';
import type { FilmScene } from '../src/types/zero.ts';

// One compressed recording at a time; no full-episode audio byte cache.
export const MAX_SOURCE_AUDIO_BYTES = 32 * 1024 * 1024;
const mismatch = () => new Error('Gesicherte Tonspur oder Rollenzeitdaten stimmen nicht ueberein. Kein automatischer Neuauftrag.');
async function sha256(bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const digest = await awaitVideoRead(() => crypto.subtle.digest('SHA-256', bytes), signal);
  signal?.throwIfAborted();
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function sameAudioByteIdentity(a: AudioByteIdentity | undefined | null, b: AudioByteIdentity | undefined | null): boolean {
  return Boolean(a && b && readAudioByteIdentity(a) && a.sha256 === b.sha256 && a.sizeBytes === b.sizeBytes);
}
/** Hash compressed source bytes before decodeAudioData can detach the buffer.
 * Embedded recordings are immutable; selected external tracks are fetched once,
 * with the same credentials policy as the existing renderer and no retry. */
export async function readProductionAudio(url: string, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ bytes: Uint8Array<ArrayBuffer>; identity: AudioByteIdentity }> {
  signal?.throwIfAborted();
  let bytes: Uint8Array<ArrayBuffer>;
  if (url.startsWith('data:')) {
    // Reject oversized envelopes before regex/atob and allocation.
    if (url.length > Math.ceil(MAX_SOURCE_AUDIO_BYTES / 3) * 4 + 128 || !hasAudioDataUrl(url)) throw mismatch();
    const encoded = url.slice(url.indexOf(',') + 1);
    const binary = atob(encoded);
    if (!binary.length || binary.length > MAX_SOURCE_AUDIO_BYTES) throw mismatch();
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } else {
    const deadline = AbortSignal.timeout(60_000);
    const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const response = await awaitProviderResponse(() => fetcher(url, { signal: active, cache: 'no-store' }), active);
    if (!response.ok || response.status !== 200) { discardProviderResponse(response); throw mismatch(); }
    const blob = await readProviderMedia(response, active, { maxBytes: MAX_SOURCE_AUDIO_BYTES, mimeType: 'application/octet-stream', missingMessage: 'Tonspur fehlt.', oversizeMessage: 'Tonspur ueberschreitet 32 MiB.' });
    if (!blob.size) throw mismatch();
    bytes = new Uint8Array(await awaitVideoRead(() => blob.arrayBuffer(), active));
    active.throwIfAborted();
  }
  const identity = { sha256: await sha256(bytes, signal), sizeBytes: bytes.byteLength };
  return { bytes, identity };
}
async function speechDigest(scene: FilmScene, signal?: AbortSignal): Promise<string> {
  const voice = scene.voiceover;
  const timeline = readCastTimeline(voice?.castTimeline, scene.speechTurns);
  // Bind even invalid supplied metadata as data, not as verified role timing.
  // Valid clocks use their canonical form (stable across JSONB key ordering).
  const metadata = [sceneSpeechIdentity(scene), voice?.modelId ?? null, voice?.sourceText ?? null,
    voice?.castSignature ?? null, timeline ?? voice?.castTimeline ?? null];
  return sha256(new TextEncoder().encode(JSON.stringify(metadata)), signal);
}
/** Proof records exactly the requested voice slots and music, including silence.
 * A failed optional decode must not publish a complete source proof. */
export function createSourceAudioReview(projectId: string, scenes: readonly FilmScene[], includeVoices: boolean, musicUrl?: string, expected?: SourceAudioProvenance) {
  if (!projectId || !Array.isArray(scenes) || new Set(scenes.map(scene => scene.id)).size !== scenes.length) throw mismatch();
  const slots = includeVoices ? scenes.filter(scene => Boolean(scene.audioDataUrl)) : [];
  const proof = expected === undefined ? undefined : readSourceAudioProvenance(expected, projectId);
  if (expected !== undefined && (!proof || proof.includeVoices !== includeVoices || Boolean(proof.music) !== Boolean(musicUrl) ||
      proof.voices.length !== slots.length || slots.some((s, i) => s.id !== proof.voices[i].sceneId))) throw mismatch();
  const voices: SourceVoiceIdentity[] = [];
  let music: AudioByteIdentity | null = null;
  let pendingMusic: AudioByteIdentity | undefined;
  const pendingVoices = new Map<string, SourceVoiceIdentity>();
  const review = {
    async readMusic(signal?: AbortSignal, fetcher?: typeof fetch) {
      if (!musicUrl) throw mismatch();
      const source = await readProductionAudio(musicUrl, signal, fetcher);
      if (proof && (!proof.music || !sameAudioByteIdentity(source.identity, proof.music))) throw mismatch();
      pendingMusic = { ...source.identity };
      return source;
    },
    acceptMusic(identity: AudioByteIdentity) {
      if (!pendingMusic || !sameAudioByteIdentity(pendingMusic, identity) || music) throw mismatch();
      music = pendingMusic; pendingMusic = undefined;
    },
    async readVoice(scene: FilmScene, signal?: AbortSignal, fetcher?: typeof fetch) {
      if (!scene.audioDataUrl || !slots.some(slot => slot.id === scene.id)) throw mismatch();
      const speechSha256 = await speechDigest(scene, signal);
      const expectedVoice = proof?.voices.find(entry => entry.sceneId === scene.id);
      if (proof && (!expectedVoice || expectedVoice.speechSha256 !== speechSha256)) throw mismatch();
      const source = await readProductionAudio(scene.audioDataUrl, signal, fetcher);
      const identity = { ...source.identity, sceneId: scene.id, speechSha256 };
      if (expectedVoice && !sameAudioByteIdentity(identity, expectedVoice)) throw mismatch();
      pendingVoices.set(scene.id, { ...identity });
      return { bytes: source.bytes, identity };
    },
    acceptVoice(identity: SourceVoiceIdentity) {
      const checked = pendingVoices.get(identity.sceneId);
      if (!checked || !sameAudioByteIdentity(checked, identity) || checked.speechSha256 !== identity.speechSha256 || voices.some(v => v.sceneId === identity.sceneId)) throw mismatch();
      pendingVoices.delete(identity.sceneId); voices.push(checked);
    },
    finish(): SourceAudioProvenance | undefined {
      const complete = voices.length === slots.length && slots.every((s, i) => s.id === voices[i]?.sceneId) && Boolean(music) === Boolean(musicUrl);
      const result = complete ? readSourceAudioProvenance({ format: 1, projectId, includeVoices, voices, music }, projectId) : undefined;
      if (proof && (!result || JSON.stringify(result) !== JSON.stringify(proof))) throw mismatch();
      return result;
    },
  };
  return review;
}
/** Read-only confirmation for a finished MP4. No inference, synthesis or
 * replacement recording is authorized by the stored source manifest. */
export async function confirmSourceAudio(projectId: string, scenes: readonly FilmScene[], includeVoices: boolean, musicUrl: string | undefined, proof: SourceAudioProvenance, signal?: AbortSignal, fetcher?: typeof fetch) {
  const review = createSourceAudioReview(projectId, scenes, includeVoices, musicUrl, proof);
  if (musicUrl) review.acceptMusic((await review.readMusic(signal, fetcher)).identity);
  if (includeVoices) for (const scene of scenes) {
    signal?.throwIfAborted();
    if (scene.audioDataUrl) review.acceptVoice((await review.readVoice(scene, signal, fetcher)).identity);
  }
  signal?.throwIfAborted();
  return review.finish();
}
