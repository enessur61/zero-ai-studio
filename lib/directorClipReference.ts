import { captureContinuationFrame, precedingClipForContinuity, type ContinuityScene } from './sceneClipContinuity.ts';
import type { CharacterProfile } from '../types/zero.ts';

type DirectorReferenceScene = ContinuityScene & { durationSec: number; imageUrl?: string };
const embeddedImage = /^data:image\/(?:jpeg|png|webp);base64,/i;
// Same-origin bundled images only; never fetch arbitrary remote or API URLs as references.
const bundledImage = /^\/assets\/images\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i;
const supportedImage = (url: string) => embeddedImage.test(url) || bundledImage.test(url);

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
  const response = await fetcher(localImage, { signal, redirect: 'error', credentials: 'same-origin' });
  if (!response.ok) throw new Error('Die gespeicherte Bildreferenz konnte nicht geladen werden.');
  const image = await response.blob();
  signal?.throwIfAborted();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || !image.size || image.size > 5 * 1024 * 1024) throw new Error('Die gespeicherte Bildreferenz besitzt kein unterstütztes Format oder überschreitet 5 MiB.');
  return { image, continuesShot: false, warning };
}
