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
const MAX_ENSEMBLE_REFERENCES = 4;
const REFERENCE_CELL_SIZE = 384;
const invalidReference = 'Die gespeicherte Bildreferenz besitzt kein unterstütztes Format oder überschreitet 5 MiB.';

function profileText(value: string | undefined, limit: number): string | undefined {
  if (!value) return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || /(?:data:|blob:|https?:\/\/|\/api\/projects\/|\/assets\/images\/)/iu.test(text)) return undefined;
  return text.slice(0, limit);
}

function referenceIdentity(profile: { name?: string; appearance?: string; clothing?: string } | undefined) {
  return {
    name: profileText(profile?.name, 40),
    appearance: profileText(profile?.appearance, 90),
    clothing: profileText(profile?.clothing, 90),
  };
}

export async function composeCharacterReferenceSheet(
  images: readonly Blob[],
  signal?: AbortSignal,
  createBitmap: (image: Blob) => Promise<ImageBitmap> = image => globalThis.createImageBitmap(image),
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
): Promise<Blob> {
  if (images.length < 2 || images.length > MAX_ENSEMBLE_REFERENCES) throw new RangeError('Ungültige Anzahl an Figurenreferenzen.');
  const bitmaps: ImageBitmap[] = [];
  let canvas: HTMLCanvasElement | undefined;
  try {
    for (const image of images) {
      signal?.throwIfAborted();
      bitmaps.push(await createBitmap(image));
    }
    signal?.throwIfAborted();
    const columns = Math.ceil(Math.sqrt(bitmaps.length));
    const rows = Math.ceil(bitmaps.length / columns);
    canvas = createCanvas();
    canvas.width = columns * REFERENCE_CELL_SIZE;
    canvas.height = rows * REFERENCE_CELL_SIZE;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Figurenreferenztafel konnte nicht gezeichnet werden.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    bitmaps.forEach((bitmap, index) => {
      if (!Number.isInteger(bitmap.width) || !Number.isInteger(bitmap.height) || bitmap.width <= 0 || bitmap.height <= 0) {
        throw new Error('Eine Figurenreferenz besitzt ungültige Abmessungen.');
      }
      const scale = Math.min(REFERENCE_CELL_SIZE / bitmap.width, REFERENCE_CELL_SIZE / bitmap.height);
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const x = (index % columns) * REFERENCE_CELL_SIZE + Math.floor((REFERENCE_CELL_SIZE - width) / 2);
      const y = Math.floor(index / columns) * REFERENCE_CELL_SIZE + Math.floor((REFERENCE_CELL_SIZE - height) / 2);
      context.drawImage(bitmap, x, y, width, height);
    });
    const result = await new Promise<Blob>((resolve, reject) => {
      signal?.throwIfAborted();
      try {
        canvas!.toBlob(blob => {
          if (blob?.type === 'image/jpeg' && blob.size > 0 && blob.size <= REFERENCE_MAX_BYTES) resolve(blob);
          else reject(new Error(invalidReference));
        }, 'image/jpeg', 0.88);
      } catch (error) { reject(error); }
    });
    signal?.throwIfAborted();
    return result;
  } finally {
    for (const bitmap of bitmaps) bitmap.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}

/** Reuse the frame that is visible at the cut, or an existing local reference. */
export async function prepareDirectorClipReference(
  scenes: readonly DirectorReferenceScene[],
  scene: DirectorReferenceScene,
  projectId: string,
  archived: ReadonlyMap<string, string>,
  characters: readonly (Pick<CharacterProfile, 'id' | 'referenceImageUrl'> &
    Partial<Pick<CharacterProfile, 'name' | 'appearance' | 'clothing'>>)[],
  signal?: AbortSignal,
  capture = (url: string, duration: number, signal?: AbortSignal) =>
    captureContinuationFrame(url, signal, undefined, undefined, duration),
  fetcher: typeof fetch = fetch,
  composeSheet = composeCharacterReferenceSheet,
): Promise<{ image?: Blob; continuesShot: boolean; warning?: string; referenceCharacterNames?: string[]; referenceCharacterTraits?: string[] }> {
  signal?.throwIfAborted();
  const cast = [...new Set(scene.characterIds ?? [])];
  // Missing metadata is not a competing portrait; different nonempty references are.
  const soloProfiles = cast.length === 1 ? characters.filter(character => character.id === cast[0]) : [];
  const portraits = new Set(soloProfiles.map(character => character.referenceImageUrl).filter((url): url is string => Boolean(url?.trim())));
  const portrait = portraits.size === 1 ? [...portraits][0] : undefined;
  const soloProfile = soloProfiles.length === 1 && portrait ? referenceIdentity(soloProfiles[0]) : undefined;
  const ensemblePortraits = cast.length > 1 ? cast.flatMap(id => {
    const matches = characters.filter(character => character.id === id && character.referenceImageUrl?.trim());
    const urls = new Set(matches.map(character => character.referenceImageUrl));
    return urls.size === 1 && supportedImage([...urls][0])
      ? [{ ...referenceIdentity(matches.length === 1 ? matches[0] : undefined), url: [...urls][0] }] : [];
  }) : [];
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
        if (priorImage && supportedImage(priorImage)) {
          localImage = priorImage;
          warning = 'Letztes Schnittbild nicht verfügbar. ZERO verwendet die gespeicherte Bildreferenz der passenden Vorgängerszene; exakte Bildfortsetzung ist unbestätigt.';
        } else if (ensemblePortraits.length) {
          warning = 'Letztes Schnittbild nicht verfügbar. ZERO verwendet vorhandene Figurenporträts; exakte Bildfortsetzung ist unbestätigt.';
        } else {
          throw error;
        }
      } else {
        warning = 'Letztes Schnittbild nicht verfügbar. ZERO verwendet die vorhandene Bildreferenz.';
      }
    }
  }
  if (!localImage && !ensemblePortraits.length) return portraits.size > 1
    ? { continuesShot: false, warning: 'Widersprüchliche Figurenreferenzen im Archiv. ZERO wählt kein beliebiges Porträt.' }
    : cast.length > MAX_ENSEMBLE_REFERENCES && ensemblePortraits.length > MAX_ENSEMBLE_REFERENCES
      ? { continuesShot: false, warning: 'Mehr als vier Figurenporträts verfügbar. ZERO wählt keine Teilmenge als Referenz.' }
      : { continuesShot: false };
  // Bound both the response wait and the streamed payload before any upload.
  // Preserve the exact bytes/MIME of valid historical references; no conversion,
  // alternate portrait selection, retry or new provider call is performed here.
  const deadline = AbortSignal.timeout(REFERENCE_TIMEOUT_MS);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const selected = localImage;
  const selectedPortraits = selected ? [] : ensemblePortraits;
  const referencePortraits = selected ? selected === portrait && soloProfile ? [soloProfile] : [] : selectedPortraits;
  if (selectedPortraits.length > MAX_ENSEMBLE_REFERENCES) {
    return { continuesShot: false, warning: 'Mehr als vier Figurenporträts verfügbar. ZERO wählt keine Teilmenge als Referenz.' };
  }
  const urls = selected ? [selected] : selectedPortraits.map(item => item.url);
  try {
    const references: Blob[] = [];
    for (const url of urls) {
      const response = await awaitProviderResponse(() => fetcher(url, { signal: active, redirect: 'error', credentials: 'same-origin' }), active);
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
      references.push(await readProviderMedia(response, active, {
        maxBytes: REFERENCE_MAX_BYTES, mimeType, missingMessage: invalidReference, oversizeMessage: invalidReference,
      }));
    }
    const image = selected || references.length === 1
      ? references[0]
      : await composeSheet(references, active);
    active.throwIfAborted();
    if (!image.size) throw new Error(invalidReference);
    const incompleteCastWarning = !selected && selectedPortraits.length < cast.length
      ? 'Nicht für jede Figur ist ein eindeutiges gespeichertes Porträt verfügbar; Kontinuität der übrigen Figuren ist unbestätigt.'
      : undefined;
    return {
      image, continuesShot: false, warning: [warning, incompleteCastWarning].filter(Boolean).join(' ') || undefined,
      ...(referencePortraits.length > 0 && {
        referenceCharacterNames: referencePortraits.map((item, index) => {
          return item.name || `Figur ${index + 1}`;
        }),
        referenceCharacterTraits: referencePortraits.map(item =>
          [item.appearance, item.clothing].filter(Boolean).join('; ')),
      }),
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error('Zeitlimit beim Laden der gespeicherten Bildreferenz erreicht. Kein neuer KI-Auftrag gestartet.', { cause: error });
    throw error;
  }
}
