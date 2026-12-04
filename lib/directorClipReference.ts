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
): Promise<{ image?: Blob; continuesShot: boolean; warning?: string }> {
  signal?.throwIfAborted();
  const cast = [...new Set(scene.characterIds ?? [])];
  const portrait = cast.length === 1 ? characters.find(character => character.id === cast[0])?.referenceImageUrl : undefined;
  const localImage = [scene.imageUrl, portrait].find(url => url && supportedImage(url));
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
      if (!localImage) throw error;
      warning = 'Letztes Schnittbild nicht verfügbar. ZERO verwendet die vorhandene Bildreferenz.';
    }
  }
  if (!localImage) return { continuesShot: false };
  const response = await fetch(localImage, { signal, redirect: 'error', credentials: 'same-origin' });
  if (!response.ok) throw new Error('Die gespeicherte Bildreferenz konnte nicht geladen werden.');
  const image = await response.blob();
  signal?.throwIfAborted();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || !image.size || image.size > 5 * 1024 * 1024) throw new Error('Die gespeicherte Bildreferenz besitzt kein unterstütztes Format oder überschreitet 5 MiB.');
  return { image, continuesShot: false, warning };
}
