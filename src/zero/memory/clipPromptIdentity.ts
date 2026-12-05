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
    const signature = await signatureFor(prompt);
    signal?.throwIfAborted();
    if (signature === pendingSignature) return prompt;
  }
  return undefined;
}
