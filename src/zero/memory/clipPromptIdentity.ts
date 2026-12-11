import { productionMediaDigest, productionSignature } from '../../../lib/productionSignature.ts';
import { awaitVideoRead } from '../../../lib/videoValidation.ts';

type ClipInput = {
  model: string;
  prompt: string;
  durationSec: number;
  seed: number;
  image?: Blob;
  audio?: Blob;
};

/** Bind every prompt variant to the same exact model, timing, seed and bytes. */
export async function prepareDirectorClipIdentity<T extends ClipInput>(
  base: T, prompt: string, historicalPrompts: ReadonlySet<string>, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  // Snapshot the authored inputs before any asynchronous native read. Blob
  // contents are immutable; the caller's object and prompt set need not be.
  const input = Object.freeze({ ...base, prompt });
  const variants = [...historicalPrompts];
  const image = await productionMediaDigest(input.image, signal);
  signal?.throwIfAborted();
  const audio = await productionMediaDigest(input.audio, signal);
  signal?.throwIfAborted();
  const signatureFor = (candidate: string) => productionSignature({
    model: input.model, prompt: candidate, durationSec: input.durationSec, seed: input.seed, image, audio,
  }, signal);
  const signature = await signatureFor(prompt);
  signal?.throwIfAborted();
  return {
    input,
    signature,
    async archiveSignatures() {
      const signatures = [signature];
      for (const candidate of variants) {
        signal?.throwIfAborted();
        if (candidate !== prompt) signatures.push(await signatureFor(candidate));
      }
      signal?.throwIfAborted();
      return signatures;
    },
    async exactInput(exactSignature: string) {
      signal?.throwIfAborted();
      if (exactSignature === signature) return input;
      const matched = await resolvePendingClipPrompt(
        variants.filter(candidate => candidate !== prompt), exactSignature, signatureFor, signal);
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

/** Search a current cut identity first, then its precisely reconstructed
 * historical duration. A historical archive is only reusable after the caller
 * reviews its full current frame coverage. A failed review is not an archive
 * miss, and the historical input is never returned as a fresh work request. */
export async function locateDirectorCutIdentity<T>(
  current: T, identify: (input: T) => Promise<CutIdentity<T>>,
  lookup: (signatures: readonly string[]) => Promise<string | undefined>,
  historical: () => Promise<T | undefined>, signal?: AbortSignal,
): Promise<{input: T; signature: string; archive?: string}> {
  signal?.throwIfAborted();
  const preferred = await identify(current);
  signal?.throwIfAborted();
  const signatures = await preferred.archiveSignatures();
  signal?.throwIfAborted();
  const archive = await lookup(signatures);
  signal?.throwIfAborted();
  if (archive !== undefined) return {input: preferred.input, signature: preferred.signature, archive};
  const old = await historical();
  signal?.throwIfAborted();
  if (old !== undefined) {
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
): Promise<T | undefined> {
  signal?.throwIfAborted();
  const preferred = await identify(current);
  signal?.throwIfAborted();
  const exact = await preferred.exactInput(signature);
  signal?.throwIfAborted();
  if (exact !== undefined) return exact;
  const old = await historical();
  signal?.throwIfAborted();
  if (old === undefined) return undefined;
  const prior = await identify(old);
  signal?.throwIfAborted();
  const recovered = await prior.exactInput(signature);
  signal?.throwIfAborted();
  return recovered;
}
