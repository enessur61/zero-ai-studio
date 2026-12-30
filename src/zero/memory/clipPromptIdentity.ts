import { canonicalProductionInput, productionMediaDigest, productionSignature, type ProductionInput } from '../../../lib/productionSignature.ts';
import { sceneSpeechIdentity, castSpeechSignature, sceneSpeechText, CAST_VOICE_MODEL } from '../../../lib/sceneSpeech.ts';
import { readCastTimeline, sameCastTimeline, type CastTimeline } from '../../../lib/castTimeline.mjs';
import { VIDEO_EXPORT_FPS, type VideoFramePlanEntry } from '../../../lib/videoFramePlan.ts';
import { requireClipByteIdentity, type ClipByteIdentity } from '../../../lib/projectVideoDecodeSource.ts';
import type { CharacterProfile, FilmScene } from '../../types/zero.ts';
import { awaitVideoRead } from '../../../lib/videoValidation.ts';

type ClipInput = {
  model: string;
  clipLayout?: 'wide-v1';
  prompt: string;
  durationSec: number;
  seed: number;
  image?: Blob;
  audio?: Blob;
};

type PerformanceScene = Pick<FilmScene, 'id' | 'durationSec' | 'characterIds' | 'videoPrompt' | 'imagePrompt' |
  'cameraMovement' | 'location' | 'timeOfDay' | 'speechTurns' | 'narrationText' | 'dialogueText' | 'voiceover'>;
type VisualProfile = Pick<CharacterProfile, 'id' | 'name' | 'appearance' | 'faceFeatures' | 'clothing' | 'consistencyPrompt'>;
export type DirectorReferenceOrigin = Readonly<{sceneId: string; archiveUrl: string; captureSec: number; bytes: ClipByteIdentity}>;

/** A local, versioned semantic input to the existing signed clip key. It is
 * not a provider signature or proof that a model actually drew the actor. */
export function directorPerformanceContext(scene: PerformanceScene, frame: VideoFramePlanEntry,
  characters: readonly VisualProfile[], audioDriven: boolean, verifiedClock?: CastTimeline,
  referenceOrigin?: DirectorReferenceOrigin): ProductionInput {
  const startFrame = Math.round(frame.startSec * VIDEO_EXPORT_FPS);
  if (!Number.isSafeInteger(startFrame) || startFrame < 0 || !Number.isSafeInteger(frame.frameCount) ||
      frame.frameCount < 1 || frame.frameCount > 10 * VIDEO_EXPORT_FPS ||
      Math.abs(frame.startSec * VIDEO_EXPORT_FPS - startFrame) > 1e-6 ||
      Math.abs(frame.durationSec * VIDEO_EXPORT_FPS - frame.frameCount) > 1e-6 ||
      !Number.isFinite(scene.durationSec) || scene.durationSec <= 0 || scene.durationSec > 10 ||
      !/^[\w-]{1,128}$/u.test(scene.id) || !Array.isArray(scene.characterIds) || scene.characterIds.length > 16 ||
      new Set(scene.characterIds).size !== scene.characterIds.length ||
      scene.characterIds.some(id => typeof id !== 'string' || id === 'narrator' || !/^[\w-]{1,100}$/u.test(id))) {
    throw new Error('Filmrolle oder Schnittgrenze nicht eindeutig. Kein neuer KI-Auftrag.');
  }
  // Preserve portrait/cast order rather than the sorted seed alone. A missing
  // historical profile is explicit; contradictory duplicates cannot choose a
  // new identity. No reference data URLs or private character notes enter the key.
  const cast = scene.characterIds.map(id => {
    const profiles = new Set(characters.filter(p => p.id === id).map(p => canonicalProductionInput({
      name: p.name ?? null, appearance: p.appearance ?? null, faceFeatures: p.faceFeatures ?? null, clothing: p.clothing ?? null, consistencyPrompt: p.consistencyPrompt ?? null,
    })));
    if (profiles.size > 1) throw new Error('Widersprüchliche gespeicherte Figurenprofile. Kein neuer KI-Auftrag.');
    return { id, profile: [...profiles][0] ?? null };
  });
  const turns = scene.speechTurns ?? [];
  const clock = audioDriven && verifiedClock ? readCastTimeline(verifiedClock, turns) : undefined;
  if (audioDriven && verifiedClock && (!clock || scene.voiceover?.modelId !== CAST_VOICE_MODEL ||
    scene.voiceover.sourceText !== sceneSpeechText(scene) || scene.voiceover.castSignature !== castSpeechSignature(turns) ||
    !sameCastTimeline(scene.voiceover.castTimeline, clock, turns))) throw new Error('Rollenzeitdaten stimmen nicht mit der Filmrolle überein. Kein neuer KI-Auftrag.');
  let origin: ProductionInput = null;
  if (referenceOrigin) {
    const { sceneId, archiveUrl, captureSec } = referenceOrigin;
    const bytes = requireClipByteIdentity(referenceOrigin.bytes);
    if (!/^[\w-]{1,128}$/u.test(sceneId) || sceneId === scene.id || !/^\/api\/projects\/[^/]+\/videos\/[\w-]+$/u.test(archiveUrl) ||
        !Number.isFinite(captureSec) || captureSec <= 0 || captureSec > 10) throw new Error('Schnittreferenz nicht eindeutig. Kein neuer KI-Auftrag.');
    origin = { sceneId, archiveUrl, captureSec, sha256: bytes.sha256, sizeBytes: bytes.sizeBytes, contentType: bytes.contentType };
  }
  return {
    version: 1, sceneId: scene.id, fps: VIDEO_EXPORT_FPS, startFrame, frameCount: frame.frameCount, authoredSec: scene.durationSec,
    cast, direction: { video: scene.videoPrompt, image: scene.imagePrompt, camera: scene.cameraMovement, location: scene.location, time: scene.timeOfDay },
    // A separate-track shot should not be invalidated solely by a replacement
    // voice asset; its authored acting/role assignment still matters.
    speech: audioDriven ? sceneSpeechIdentity(scene) : { narration: scene.narrationText, dialogue: scene.dialogueText,
      turns: turns.map(t => [t.speakerId, t.text, t.performance ?? null]) },
    actor: audioDriven && cast.length === 1 ? cast[0].id : null,
    clock: clock ? { sampleRate: clock.sampleRate, totalSamples: clock.totalSamples, audioDigest: clock.audioDigest,
      spans: clock.spans.map(s => [s.speakerId, s.startSample, s.endSample]) } : null,
    origin,
  };
}

/** An exact archive miss is not permission to replace an existing scene take.
 * Call on the fresh archive list immediately before a new Director submission. */
export function assertDirectorArchiveMiss(projectId: string, sceneId: string,
  assets: readonly {projectId: string; sceneId: string}[]): void {
  if (assets.some(a => a.projectId === projectId && a.sceneId === sceneId)) {
    throw new Error('Vorhandener Szenenclip passt nicht zur exakten Produktionsidentität. Keine automatische Neuerzeugung.');
  }
}

/** Bind every prompt variant to the same exact model, timing, seed and bytes. */
export async function prepareDirectorClipIdentity<T extends ClipInput>(
  base: T, prompt: string, historicalPrompts: ReadonlySet<string>, signal?: AbortSignal,
  performanceContext?: ProductionInput,
) {
  signal?.throwIfAborted();
  // Snapshot the authored inputs before any asynchronous native read. Blob
  // contents are immutable; the caller's object and prompt set need not be.
  const input = Object.freeze({ ...base, prompt });
  if (input.clipLayout !== undefined && (input.clipLayout !== 'wide-v1' ||
      input.model !== 'ltx23' && input.model !== 'ltx25audio')) throw new Error('Ungültiges KI-Szenenformat.');
  // Never look up or resume a portrait request under the wide signature.
  // Omit the field entirely for the pre-existing archive format.
  const layout: Record<string,string> = {};
  if (input.clipLayout) layout.clipLayout = input.clipLayout;
  const variants = [...new Set([prompt, ...historicalPrompts])];
  const context = performanceContext === undefined ? undefined : canonicalProductionInput(performanceContext);
  const image = await productionMediaDigest(input.image, signal);
  signal?.throwIfAborted();
  const audio = await productionMediaDigest(input.audio, signal);
  signal?.throwIfAborted();
  const signatureFor = (candidate: string) => productionSignature({
    model: input.model, prompt: candidate, durationSec: input.durationSec, seed: input.seed, image, audio, ...layout,
  }, signal);
  const signature = context === undefined ? await signatureFor(prompt) : await productionSignature({
    model: input.model, prompt, durationSec: input.durationSec, seed: input.seed, image, audio, ...layout, performanceContext: context,
    imageFormat: input.image ? [input.image.type, input.image.size] : null, audioFormat: input.audio ? [input.audio.type, input.audio.size] : null,
  }, signal);
  signal?.throwIfAborted();
  return {
    input,
    signature,
    async archiveSignatures() {
      const signatures = [signature];
      for (const candidate of variants) {
        signal?.throwIfAborted();
        if (context !== undefined || candidate !== prompt) signatures.push(await signatureFor(candidate));
      }
      signal?.throwIfAborted();
      return [...new Set(signatures)];
    },
    async exactInput(exactSignature: string) {
      signal?.throwIfAborted();
      if (exactSignature === signature) return input;
      const matched = await resolvePendingClipPrompt(
        variants.filter(candidate => context !== undefined || candidate !== prompt), exactSignature, signatureFor, signal);
      return matched === undefined ? undefined : Object.freeze({ ...input, prompt: matched });
    },
  };
}

/** Resolve only existing, explicitly known prompt variants against an exact
 * stored signature. Never infer identity from a scene title or similar text. */
export async function resolvePendingClipPrompt(
  candidates: readonly string[],
  pendingSignature: string,
  signatureFor: (prompt: string) => Promise<string>,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (!/^[a-f0-9]{64}$/.test(pendingSignature)) throw new Error('Ungültige Videoauftrag-Signatur.');
  for (const prompt of new Set(candidates)) {
    signal?.throwIfAborted();
    const signature = await awaitVideoRead(() => signatureFor(prompt), signal);
    signal?.throwIfAborted();
    if (signature === pendingSignature) return prompt;
  }
  return undefined;
}

interface CutIdentity<T> {
  input: T;
  signature: string;
  archiveSignatures(): Promise<readonly string[]>;
  exactInput(signature: string): Promise<T | undefined>;
}

/** Reconstruct text-only inputs solely for archive and pending-job lookup. */
export function unreferencedDirectorCutInputs<M extends string>(
  { model, prompt, seed }: { model: M; prompt: string; seed: number },
  { requestSec, legacyRequestSec }: { requestSec: number; legacyRequestSec: number },
) {
  const current = { model, prompt, seed, durationSec: requestSec, image: undefined, audio: undefined };
  const historical = async () => legacyRequestSec === requestSec ? undefined : { ...current, durationSec: legacyRequestSec };
  return { current, historical };
}

/** Preserve exact earlier duration and audio variants for recovery only.
 * Generate alternatives lazily so current matches do not redo PCM work. */
async function* historicalCutInputs<T>(historical: () => Promise<T | undefined>, signal?: AbortSignal,
  alternatives?: () => AsyncIterable<T>): AsyncGenerator<T> {
  signal?.throwIfAborted();
  const old = await historical();
  signal?.throwIfAborted();
  if (old !== undefined) yield old;
  if (alternatives) {
    signal?.throwIfAborted();
    for await (const candidate of alternatives()) {
      signal?.throwIfAborted();
      yield candidate;
    }
  }
  signal?.throwIfAborted();
}

/** Search a current cut identity first, then its precisely reconstructed
 * historical duration. A historical archive is only reusable after the caller
 * reviews its full current frame coverage. A failed review is not an archive
 * miss, and the historical input is never returned as a fresh work request. */
export async function locateDirectorCutIdentity<T>(
  current: T, identify: (input: T) => Promise<CutIdentity<T>>,
  lookup: (signatures: readonly string[]) => Promise<string | undefined>,
  historical: () => Promise<T | undefined>, signal?: AbortSignal,
  alternatives?: () => AsyncIterable<T>,
): Promise<{input: T; signature: string; archive?: string}> {
  signal?.throwIfAborted();
  const preferred = await identify(current);
  signal?.throwIfAborted();
  const signatures = await preferred.archiveSignatures();
  signal?.throwIfAborted();
  const archive = await lookup(signatures);
  signal?.throwIfAborted();
  if (archive !== undefined) return {input: preferred.input, signature: preferred.signature, archive};
  for await (const old of historicalCutInputs(historical, signal, alternatives)) {
    const prior = await identify(old);
    signal?.throwIfAborted();
    const signatures = await prior.archiveSignatures();
    signal?.throwIfAborted();
    const saved = await lookup(signatures);
    signal?.throwIfAborted();
    if (saved !== undefined) return {input: prior.input, signature: prior.signature, archive: saved};
  }
  return {input: preferred.input, signature: preferred.signature};
}

/** Pending jobs may retain their original duration and audio bytes. A match
 * grants only exact recovery; a miss must never authorize a replacement. */
export async function resolveDirectorPendingCut<T>(
  signature: string, current: T, identify: (input: T) => Promise<CutIdentity<T>>,
  historical: () => Promise<T | undefined>, signal?: AbortSignal,
  alternatives?: () => AsyncIterable<T>,
): Promise<T | undefined> {
  signal?.throwIfAborted();
  const preferred = await identify(current);
  signal?.throwIfAborted();
  const exact = await preferred.exactInput(signature);
  signal?.throwIfAborted();
  if (exact !== undefined) return exact;
  for await (const old of historicalCutInputs(historical, signal, alternatives)) {
    const prior = await identify(old);
    signal?.throwIfAborted();
    const recovered = await prior.exactInput(signature);
    signal?.throwIfAborted();
    if (recovered !== undefined) return recovered;
  }
  return undefined;
}
