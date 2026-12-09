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
