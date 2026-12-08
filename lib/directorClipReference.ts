import { captureContinuationFrame, precedingClipForContinuity, type ContinuityScene } from './sceneClipContinuity.ts';
import type { CharacterProfile } from '../types/zero.ts';
import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';

type DirectorReferenceScene = ContinuityScene & { durationSec: number; imageUrl?: string };
const embeddedImage = /^data:image\/(?:jpeg|png|webp);base64,/i;
// Same-origin bundled images only; never fetch arbitrary remote or API URLs as references.
const bundledImage = /^\/assets\/images\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i;
const supportedImage = (url: string) => embeddedImage.test(url) || bundledImage.test(url);
const REFERENCE_MAX_BYTES = 5 * 1024 * 1024;
const REFERENCE_TIMEOUT_MS = 15000;
const invalidReference = 'Die gespeicherte Bildreferenz besitzt kein unterstütztes Format oder überschreitet 5 MiB.';

/** Reuse the frame that is visible at the cut, or an existing local reference. */
export async function prepareDirectorClipReference(
  scenes: readonly DirectorReferenceScene[],
  scene: DirectorReferenceScene,
  projectId: string,
  archived: ReadonlyMap<string, string>,
  characters: readonly Pick<CharacterProfile, 'id' | 'referenceImageUrl'>[],
  signal?: AbortSignal,
  capture = (url: string, duration: number, signal?: AbortSignal) =>
    captureContinuationFrame(url, signal, undefined, undefined, duration),
  fetcher: typeof fetch = fetch,
): Promise<{ image?: Blob; continuesShot: boolean; warning?: string }> {
  signal?.throwIfAborted();
  const cast = [...new Set(scene.characterIds ?? [])];
  // Missing metadata is not a competing portrait; different nonempty references are.
  const portraits = new Set(cast.length === 1 ? characters.filter(character => character.id === cast[0])
    .map(character => character.referenceImageUrl).filter((url): url is string => Boolean(url?.trim())) : []);
  const portrait = portraits.size === 1 ? [...portraits][0] : undefined;
  let localImage = [scene.imageUrl, portrait].find(url => url && supportedImage(url));
  const previous = scenes[scenes.findIndex(item => item.id === scene.id) - 1];
  const prior = previous && archived.has(previous.id)
    ? precedingClipForContinuity(scenes, scene.id, projectId, archived)
    : undefined;
  let warning: string | undefined;
  if (prior) {
    try {
      const image = await capture(prior, previous.durationSec, signal);
      signal?.throwIfAborted();
      return { image, continuesShot: true };
    } catch (error) {
      signal?.throwIfAborted();
      if (!localImage) {
        // Only a prior clip that passed the exact existing continuity check
        // may authorize its own saved image as a last-resort local reference.
        // Do not change successful historical input selection/signatures.
        const priorImage = previous.imageUrl;
        if (!priorImage || !supportedImage(priorImage)) throw error;
        localImage = priorImage;
        warning = 'Letztes Schnittbild nicht verfügbar. ZERO verwendet die gespeicherte Bildreferenz der passenden Vorgängerszene; exakte Bildfortsetzung ist unbestätigt.';
      } else {
        warning = 'Letztes Schnittbild nicht verfügbar. ZERO verwendet die vorhandene Bildreferenz.';
      }
    }
  }
  if (!localImage) return portraits.size > 1
    ? { continuesShot: false, warning: 'Widersprüchliche Figurenreferenzen im Archiv. ZERO wählt kein beliebiges Porträt.' }
    : { continuesShot: false };
  // Bound both the response wait and the streamed payload before any upload.
  // Preserve the exact bytes/MIME of valid historical references; no conversion,
  // alternate portrait selection, retry or new provider call is performed here.
  const deadline = AbortSignal.timeout(REFERENCE_TIMEOUT_MS);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const selected = localImage;
  try {
    const response = await awaitProviderResponse(() => fetcher(selected, { signal: active, redirect: 'error', credentials: 'same-origin' }), active);
    if (active.aborted) { discardProviderResponse(response); active.throwIfAborted(); }
    if (!response.ok) {
      discardProviderResponse(response);
      throw new Error('Die gespeicherte Bildreferenz konnte nicht geladen werden.');
    }
    const mimeType = response.headers.get('content-type')?.toLowerCase().trim() ?? '';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      discardProviderResponse(response);
      throw new Error(invalidReference);
    }
    const image = await readProviderMedia(response, active, {
      maxBytes: REFERENCE_MAX_BYTES, mimeType, missingMessage: invalidReference, oversizeMessage: invalidReference,
    });
    active.throwIfAborted();
    if (!image.size) throw new Error(invalidReference);
    return { image, continuesShot: false, warning };
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error('Zeitlimit beim Laden der gespeicherten Bildreferenz erreicht. Kein neuer KI-Auftrag gestartet.', { cause: error });
    throw error;
  }
}
