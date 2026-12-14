import { ProjectVideoIntegrityError } from './projectVideoDecodeSource.ts';
import { captureContinuationFrame, precedingClipForContinuity, precedingContinuityScene, precedingCastReferenceScene, precedingReviewedCastFrame, type ContinuityScene } from './sceneClipContinuity.ts';
import type { CharacterProfile } from '../types/zero.ts';
import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';
import { awaitVideoRead } from './videoValidation.ts';
import { productionMediaDigest } from './productionSignature.ts';
import { isFeaturelessVisualSample } from './clipQuality.ts';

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
const incompleteCastReference = 'Nicht für jede Figur ist ein eindeutiges gespeichertes Porträt verfügbar; Kontinuität der übrigen Figuren ist unbestätigt.';

type CharacterPortrait = Pick<CharacterProfile, 'id' | 'referenceImageUrl'>;

function soloPortraitOptions(cast: readonly string[], characters: readonly CharacterPortrait[]) {
  const profiles = cast.length === 1 ? characters.filter(character => character.id === cast[0]) : [];
  // Missing metadata is not a competing portrait; different nonempty references are.
  return new Set(profiles.map(character => character.referenceImageUrl).filter((url): url is string => Boolean(url?.trim())));
}

/** Before speech synthesis, a solo shot needs a supported saved reference or
 * a shot that can supply a prior cut frame. This does not read media or prove
 * the image matches the actor. Actual decode and upload authorization remain mandatory. */
export function canPlanDirectorSpeechReference(
  scenes: readonly DirectorReferenceScene[], scene: DirectorReferenceScene, characters: readonly CharacterPortrait[],
  allowReviewedSpeechCut = false,
): boolean {
  const cast = [...new Set(scene.characterIds ?? [])];
  if (cast.length !== 1) return false;
  if (scene.imageUrl && supportedImage(scene.imageUrl)) return true;
  const portraits = soloPortraitOptions(cast, characters);
  return (portraits.size === 1 && supportedImage([...portraits][0])) || Boolean(precedingContinuityScene(scenes, scene.id)) ||
    (allowReviewedSpeechCut && Boolean(precedingCastReferenceScene(scenes, scene.id)));
}

function archivedContinuation(scenes: readonly DirectorReferenceScene[], scene: DirectorReferenceScene, projectId: string, archived: ReadonlyMap<string, string>) {
  const previous = scenes[scenes.findIndex(item => item.id === scene.id) - 1];
  if (!previous || !archived.has(previous.id)) return undefined;
  const url = precedingClipForContinuity(scenes, scene.id, projectId, archived);
  return url ? { previous, url } : undefined;
}

/** Consider a reviewed shot only when the normal reference selection has no image. */
export async function captureDirectorCastCutReference(
  scenes: readonly DirectorReferenceScene[], sceneId: string, projectId: string, reviewed: ReadonlyMap<string, string>,
  signal?: AbortSignal, capture = (url: string, duration: number, activeSignal?: AbortSignal) =>
    captureContinuationFrame(url, activeSignal, undefined, undefined, duration, true),
): Promise<Blob | undefined> {
  signal?.throwIfAborted();
  const reference = precedingReviewedCastFrame(scenes, sceneId, projectId, reviewed);
  if (!reference) return undefined;
  const image = await capture(reference.url, reference.scene.durationSec, signal);
  signal?.throwIfAborted();
  return image;
}

export type DirectorClipReference = {
  image?: Blob;
  continuesShot: boolean;
  warning?: string;
  referenceCharacterNames?: string[];
  referenceCharacterTraits?: string[];
  /** Keep exact historical input available, but never start a fresh job. */
  identityConflict?: true;
  reviewedCastCut?: true;
  /** Original bounded ensemble portraits, only for the fresh dispatch review. */
  referenceSources?: readonly Blob[];
};

/** Only an explicitly required single-speaker cut may borrow a reviewed
 * earlier image when the ordinary reference path has no image. A missing or
 * unreadable archive is not an authorization to generate a replacement. */
export async function prepareDirectorSpeechCutReference(
  reference: DirectorClipReference, scenes: readonly DirectorReferenceScene[], scene: DirectorReferenceScene,
  projectId: string, reviewed: ReadonlyMap<string, string>, signal?: AbortSignal,
  capture?: Parameters<typeof captureDirectorCastCutReference>[5],
): Promise<DirectorClipReference> {
  signal?.throwIfAborted();
  const ids = scene.characterIds;
  if (reference.image || !Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string' || ids[0] === 'narrator' ||
      !/^[\w-]{1,100}$/u.test(ids[0])) return reference;
  const image = await captureDirectorCastCutReference(scenes, scene.id, projectId, reviewed, signal, capture);
  if (!image) return reference;
  return { ...reference, image, continuesShot: false, reviewedCastCut: true,
    warning: [reference.warning, 'ZERO verwendet ein geprüftes Schnittbild derselben sichtbaren Figur als Referenz für die neue Einstellung. Tatsächliche Gesichtskonsistenz und Lippensynchronisation sind unbestätigt.'].filter(Boolean).join(' ') };
}

/** Applied only after exact archive and pending-job recovery, immediately
 * before a new provider submission. No historical input is re-signed. */
export function assertDirectorReferenceDispatch(reference: {identityConflict?: true}): void {
  if (reference.identityConflict) throw new Error('Verschiedenen Figuren sind identische Porträtbytes zugeordnet. Bitte eindeutige Referenzen zuordnen. Kein neuer KI-Auftrag gestartet.');
}

/** New requests only: decode the exact reference bytes locally and reject an
 * empty, malformed or nearly uniform image before provider upload. A montage
 * of portraits must not hide a blank cell. Never run this during exact recovery.
 * These bounded samples cannot confirm a person's identity. */
export async function reviewDirectorReferenceForDispatch(
  reference: { image?: Blob; referenceSources?: readonly Blob[]; identityConflict?: true; allowFeatureless?: boolean }, signal?: AbortSignal,
  createBitmap: (image: Blob) => Promise<ImageBitmap> = image => globalThis.createImageBitmap(image),
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
): Promise<void> {
  signal?.throwIfAborted();
  assertDirectorReferenceDispatch(reference);
  if (!reference.image) return;
  const images = [...new Set([...(reference.referenceSources ?? []), reference.image])];
  if (images.length > MAX_ENSEMBLE_REFERENCES + 1) throw new Error('Zu viele Bildreferenzen. Kein neuer KI-Auftrag gestartet.');
  const deadline = AbortSignal.timeout(REFERENCE_TIMEOUT_MS);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let canvas: HTMLCanvasElement | undefined;
  try {
    for (const image of images) {
      active.throwIfAborted();
      if (!(image instanceof Blob) || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || image.size <= 0 || image.size > REFERENCE_MAX_BYTES) throw new Error(invalidReference);
      const bitmap = await awaitVideoRead(() => createBitmap(image), active, value => value.close());
      try {
        active.throwIfAborted();
        if (!Number.isInteger(bitmap.width) || !Number.isInteger(bitmap.height) || bitmap.width <= 0 || bitmap.height <= 0) throw new Error(invalidReference);
        canvas ??= createCanvas();
        canvas.width = canvas.height = 48;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Bildreferenzprüfung nicht verfügbar.');
        ctx.drawImage(bitmap, 0, 0, 48, 48);
        const pixels = ctx.getImageData(0, 0, 48, 48).data;
        const hasVisiblePixel = pixels.some((value, index) => index % 4 === 3 && value >= 16);
        if (pixels.length !== 48 * 48 * 4 || !hasVisiblePixel || (!reference.allowFeatureless && isFeaturelessVisualSample(pixels))) throw new Error('Bildreferenz ist leer oder nahezu strukturlos. Bitte eine verwendbare Referenz auswählen.');
      } finally { bitmap.close(); }
    }
    active.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    const detail = error instanceof Error ? error.message : 'unbekannter Decoderfehler';
    throw new Error(`Bildreferenz nicht bestätigt: ${detail} Kein neuer KI-Auftrag gestartet.`, { cause: error });
  } finally {
    if (canvas) { canvas.width = canvas.height = 0; }
  }
}

/** Before ensemble references, a multi-actor cut without an explicit image
 * or a verified predecessor used text-only video. Used only for exact lookup. */
export function wasUnreferencedEnsembleCut(
  scenes: readonly DirectorReferenceScene[], scene: DirectorReferenceScene, projectId: string, archived: ReadonlyMap<string, string>,
): boolean {
  return new Set(scene.characterIds ?? []).size > 1 &&
    !(scene.imageUrl && supportedImage(scene.imageUrl)) && !archivedContinuation(scenes, scene, projectId, archived);
}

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
  const deadline = AbortSignal.timeout(REFERENCE_TIMEOUT_MS);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const bitmaps: ImageBitmap[] = [];
  let canvas: HTMLCanvasElement | undefined;
  try {
    for (const image of images) {
      active.throwIfAborted();
      // A native decoder may remain pending after a project switch.
      // Close any late native bitmap even though this production has ended.
      bitmaps.push(await awaitVideoRead(() => createBitmap(image), active, bitmap => bitmap.close()));
    }
    active.throwIfAborted();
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
    const result = await awaitVideoRead(() => new Promise<Blob>((resolve, reject) => {
      active.throwIfAborted();
      try {
        canvas!.toBlob(blob => {
          if (blob?.type === 'image/jpeg' && blob.size > 0 && blob.size <= REFERENCE_MAX_BYTES) resolve(blob);
          else reject(new Error(invalidReference));
        }, 'image/jpeg', 0.88);
      } catch (error) { reject(error); }
    }), active);
    active.throwIfAborted();
    return result;
  } finally {
    for (const bitmap of bitmaps) { try { bitmap.close(); } catch { /* detached */ } }
    if (canvas) canvas.width = canvas.height = 0;
  }
}

/** Reuse the frame that is visible at the cut, or an existing local reference. */
export async function prepareDirectorClipReference(
  scenes: readonly DirectorReferenceScene[],
  scene: DirectorReferenceScene,
  projectId: string,
  archived: ReadonlyMap<string, string>,
  characters: readonly (CharacterPortrait &
    Partial<Pick<CharacterProfile, 'name' | 'appearance' | 'clothing'>>)[],
  signal?: AbortSignal,
  capture = (url: string, duration: number, signal?: AbortSignal) =>
    captureContinuationFrame(url, signal, undefined, undefined, duration),
  fetcher: typeof fetch = fetch,
  composeSheet = composeCharacterReferenceSheet,
): Promise<DirectorClipReference> {
  signal?.throwIfAborted();
  const cast = [...new Set(scene.characterIds ?? [])];
  const portraits = soloPortraitOptions(cast, characters);
  const portrait = portraits.size === 1 ? [...portraits][0] : undefined;
  const ensemblePortraits = cast.length > 1 ? cast.flatMap(id => {
    const matches = characters.filter(character => character.id === id && character.referenceImageUrl?.trim());
    const urls = new Set(matches.map(character => character.referenceImageUrl));
    return urls.size === 1 && supportedImage([...urls][0])
      ? [{ ...referenceIdentity(matches.length === 1 ? matches[0] : undefined), url: [...urls][0] }] : [];
  }) : [];
  let localImage = [scene.imageUrl, portrait].find(url => url && supportedImage(url));
  const continuation = archivedContinuation(scenes, scene, projectId, archived);
  let warning: string | undefined;
  if (continuation) {
    const { previous, url } = continuation;
    try {
      const image = await capture(url, previous.durationSec, signal);
      signal?.throwIfAborted();
      return { image, continuesShot: true };
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof ProjectVideoIntegrityError) throw error;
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
  if (!localImage && !ensemblePortraits.length) {
    if (portraits.size > 1) return { continuesShot: false, warning: 'Widersprüchliche Figurenreferenzen im Archiv. ZERO wählt kein beliebiges Porträt.' };
    if (cast.length > 1) return { continuesShot: false, warning: incompleteCastReference };
    return { continuesShot: false };
  }
  // Bound both the response wait and the streamed payload before any upload.
  // Preserve the exact bytes/MIME of valid historical references; no conversion,
  // alternate portrait selection, retry or new provider call is performed here.
  const deadline = AbortSignal.timeout(REFERENCE_TIMEOUT_MS);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const selected = localImage;
  const selectedPortraits = selected ? [] : ensemblePortraits;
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
    // A different URL does not establish a different actor. Hash only the
    // bounded ensemble portraits, leaving the original sheet and prompt
    // unchanged for an exact historical archive/pending lookup.
    let identityConflict = false;
    if (selectedPortraits.length > 1) {
      const digests = new Set<string | null>();
      for (const portrait of references) {
        const digest = await productionMediaDigest(portrait, active);
        if (digests.has(digest)) identityConflict = true;
        digests.add(digest);
      }
    }
    const image = selected || references.length === 1
      ? references[0]
      : await awaitVideoRead(() => composeSheet(references, active), active);
    active.throwIfAborted();
    if (!image.size) throw new Error(invalidReference);
    const incompleteCastWarning = !selected && selectedPortraits.length < cast.length
      ? incompleteCastReference
      : undefined;
    return {
      image, continuesShot: false, warning: [warning, incompleteCastWarning, identityConflict ? 'Verschiedenen Figuren sind identische Porträtbytes zugeordnet; Figurenidentität ist unbestätigt.' : undefined].filter(Boolean).join(' ') || undefined,
      ...(identityConflict && { identityConflict: true as const }),
      ...(!selected && references.length > 1 && { referenceSources: Object.freeze([...references]) }),
      ...(selectedPortraits.length > 0 && {
        referenceCharacterNames: selectedPortraits.map((item, index) => {
          return item.name || `Figur ${index + 1}`;
        }),
        referenceCharacterTraits: selectedPortraits.map(item =>
          [item.appearance, item.clothing].filter(Boolean).join('; ')),
      }),
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error('Zeitlimit beim Laden der gespeicherten Bildreferenz erreicht. Kein neuer KI-Auftrag gestartet.', { cause: error });
    throw error;
  }
}
