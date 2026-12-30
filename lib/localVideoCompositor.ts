import { acquireProjectVideoDecodeSource, isImmutableProjectVideoArchive, type ProjectVideoDecodeSource, type ClipByteIdentity, requireClipByteIdentity } from './projectVideoDecodeSource.ts';
import type { ExportRecoveryOptions, StoredMp4 } from './videoExportCheckpoint.ts';
import { paintLocalShot, singleSceneCharacterKey } from './localShotComposition.mjs';
import { compileLocalEdit, focusedCover, localTransitionKind, localRhythmFrames, drawLocalTransition, type LocalFocus } from './localSceneEdit.mjs';
import { compileSceneImageFocusTrack, trackedImageCover, type ImageFocusTrack } from './imageFocusTrack.mjs';
import { compileSceneCameraRhythm, type CameraRhythm } from './sceneCameraRhythm.ts';
import { compileVisualEffects, drawVisualEffects, type VisualEffectPlan } from './proceduralMedia.mjs';
import { connectSceneSoundGain, isSceneAmbience, renderSceneSoundBed, planSceneSound, resolveSceneSounds, SCENE_SOUND_SAMPLE_RATE, type SceneSound, type SceneSoundCue } from './sceneSound.ts';
import { cinematicCamera, hasActorDialogue, mouthAtFrame, speechMouthFrames, smoothSpeechMouthFrames, sceneTransitionAlphas } from './cinematicMotion.ts';
import { planSceneEdit } from './filmStyleIntent.ts';
import { hasDataFrameEncoder, hasSpokenFrameEncoder } from '../src/zero/evolution/exportReadiness.ts';
import { dialogueShots, dialogueShotAt, type DialogueShot } from '../src/zero/studio/dialogueCamera.ts';
import { articulateMouth, speechCues, type MouthCue } from '../src/zero/studio/speechSpectrum.ts';
import { LOCAL_ROLE_MODEL, matchesLocalRoleTake } from '../src/zero/memory/localCast.ts';
import { bindSpeechClock } from '../src/zero/studio/speechClock.ts';
import { harborCallFrame } from '../src/zero/studio/signalRoom.ts';
import { resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { encodeGraphicFrames, isExactSilentDataFilm, isSpokenStoryboard, prepareSpokenFrames } from '../src/zero/studio/dataFilmFrames.ts';
import { sceneSpeechText, castSpeechSignature, CAST_VOICE_MODEL } from './sceneSpeech.ts';
import { castCaptionWindows } from './castCaptionWindows.mjs';
import { castFrameVoice, type CastPlaybackClock } from './castTimeline.mjs';
import { decodeCastPlayback } from './castPcmDecode.mjs';
import { decodeMixedActorSource, mixedActorRouteId } from './mixedActorAudio.ts';
import { castActorTrack, localCastActorId, localCastMotionMode } from './castActorFrames.mjs';
import { compileDialogueVisemes, dialogueArticulation, dialogueVisemeAt, type DialogueVisemeTrack } from './dialogueVisemes.ts';
import { compileEnsemble, ensembleSingleSpeaker, type EnsembleVoice } from './ensembleStage.mjs';
import { resolveNarrativeAction } from './narrativeActionMotion.ts';
import { narratorSceneGain, narratorDirectionForScene, actorDirectionForLine, type NarratorDirection } from './narratorDirection.ts';
import { shapeNarratorVoiceEnvelope } from './voicePerformance.ts';
import { createVoiceLevelReviewer, applyVoiceLevelCorrection } from './voiceLevelCorrection.ts';
import { createProductionVoiceDecoder, reviewVerifiedRoleMix } from './directorVoiceTools.ts';
import { inspectVoiceBuffer, hasValidVoicePcm } from './voicePcmQuality.ts';
import { measureNarratorRegister, wantsDarkNarratorRegister, darkNarratorRegisterWarning } from './narratorRegisterReview.ts';
import type { FilmScene } from '../types/zero.ts';
import { MAX_VIDEO_DURATION_SEC, normalizeSceneDurationsForRender } from '../server/filmLimits.ts';
import { drawProceduralScene } from './proceduralMotion.ts';
import { createSceneLayerRenderer } from './sceneLayer.ts';
import { ensureRecordedMp4Aac, inspectMp4Tracks, type Mp4TrackPresence } from './mp4Tracks.ts';
import { assertMp4TimelineMatches, inspectMp4Timeline } from './mp4Timeline.ts';
import { createVideoChunkSink } from './videoChunkSink.ts';
import { verifyBrowserVideoDecode } from './browserVideoDecode.ts';
import { MAX_VIDEO_EXPORT_BYTES, readVideoBlobRange, throwIfVideoAborted } from './videoValidation.ts';
import { finalizeMontageWebm } from './montageWebm.ts';
import { createVideoFrameClock, createVideoFramePlan, createVideoRecordingBitrates, VIDEO_EXPORT_FPS } from './videoFramePlan.ts';
import { loadOptionalSceneMedia } from './optionalSceneMedia.ts';
import { createSceneMediaPreload, remainingFrameDelayMs, selectRealtimeFrame } from './sceneMediaPreload.ts';
import { gradeImagePixels } from './technicalImageGrade.ts';
import { createSceneStillFinisher, loadFinishedSceneStill, releaseSceneStill, type SceneStill } from './sceneStillFinishing.ts';
import { getRecordingMimeError, videoRecorderMimeCandidates } from './videoRecorderMime.ts';
import { chooseProductionRecorder, cpuMp4Ready, convertRecordedWebmOnOwnServer } from './cpuMp4Client.ts';
import { CPU_MP4_MAX_INPUT_BYTES, CPU_MP4_MAX_DURATION_SEC } from './cpuMp4ExportPolicy.ts';
import { createContinuousAudioCarrier } from './continuousAudioCarrier.ts';
import { fitVoiceAudioBuffer } from './fitVoiceAudioBuffer.ts';
import { buildVideoSubtitleCues, subtitleAtFrame, videoSubtitlesToSrt, drawCurrentSceneSubtitle, type SubtitleCue } from './videoSubtitles.ts';
import { videoAudioGains, videoAudioTiming, fitDecodedVoiceTiming, hasUsableVoiceSignal, voiceCaptionWindow, speechDuckSpans, assertCompleteVoiceTiming, startVideoAudioSource, voiceGainEnvelope, type VideoAudioTiming } from './videoAudioMix.ts';
import { duckSceneSound, musicGainEnvelope, sceneSoundDialogueEnvelope, scheduleMusicGain, type GainPoint, type VoiceSpan } from './videoAudioEnvelope.ts';
import { createMixPeakReader, masterAudioHeadroom } from './masterAudioHeadroom.ts';
import { assertClipCoversScene, captureSourceClipProvenance } from './fullSceneClips.ts';
import { readSourceClipProvenance, readSourceAudioProvenance, readVerifiedMusicSource, type SourceClipProvenance, type SourceAudioProvenance, type AudioByteIdentity } from './directorExportResume.mjs';
import { createSourceAudioReview, readProductionAudio, sameAudioByteIdentity } from './sourceAudioProvenance.ts';

export interface VideoRenderOptions {
  scenes: FilmScene[];
  /** Original authored data instructions, only passed by the silent local Director. */
  dataFilmSource?: string;
  /** Only the local Director can opt into bounded, clock-independent narration. */
  spokenStoryboard?: boolean;
  /** Existing, role-bound source takes of this Director project only. */
  localRoleAssets?: readonly import('../src/types/zero.ts').ProjectAsset[];
  aspectRatio: '16:9' | '9:16';
  requestedResolution?: '720p' | '1080p';
  burnSubtitles: boolean;
  audioUrl?: string;
  /** Optional confirmed score: the selected bytes must reach the audio mix. */
  expectedMusicSource?: AudioByteIdentity;
  includeSceneVoiceovers?: boolean;
  narratorGenre?: string;
  requireSceneVoiceovers?: boolean;
  requireMp4?: boolean;
  requireFullSceneClips?: boolean;
  /** Strict Director pins the exact reviewed bytes for every archive URL. */
  reviewedClipBytes?: ReadonlyMap<string, ClipByteIdentity>;
  reviewedClipProjectId?: string;
  /** Scope source audio proof to the confirmed project; exact rebuild pins it. */
  audioProvenanceProjectId?: string;
  expectedSourceAudio?: SourceAudioProvenance;
  /** Explicit image montage: a missing still must never become a storyboard. */
  requireSceneStills?: boolean;
  /** Strict Director mixed actor route: keep the reference and film voice clocks identical. */
  requiredMixedActorLipSync?: boolean;
  /** New numbered plans scope the mixed-actor clock to exact scene IDs. */
  requiredMixedActorSceneIds?: ReadonlySet<string>;
  preserveSceneTiming?: boolean;
  /** Explicit opt-in: temporary WebM may be sent only to the own authenticated CPU server. */
  allowOwnServerCpuMp4?: boolean;
  signal?: AbortSignal;
  audioContext?: AudioContext;
  audioContextReady?: Promise<void>;
  audioKeepAlive?: OscillatorNode;
  onProgress?: (pct: number, label: string) => void;
}

export interface VideoRenderResult {
  videoUrl: string;
  mimeType: string;
  blob?: Blob;
  durationSec: number;
  sizeBytes: number;
  hasAudioTrack: boolean;
  audioTrackMetadataVerified: boolean;
  videoDecodeVerified: boolean;
  audioPlaybackVerified: false;
  browserAudioTrackDetected: boolean | null;
  mediaWarnings?: string[];
  /** Full-length scene clip playback checked; does not certify motion quality or lip sync. */
  fullSceneClipsUsed?: boolean;
  /** Same estimated frame-based cues as the rendered captions. */
  subtitleSrt?: string;
  /** Original validated recorder path, retained for revalidation after recovery. */
  mp4Recovery?: ExportRecoveryOptions;
  /** Historical source-byte proof for the complete strict cut. */
  sourceClipProvenance?: SourceClipProvenance;
  sourceAudioProvenance?: SourceAudioProvenance;
  /** Exact source bytes used in the score mix; persisted as historical input evidence, not an audible quality claim. */
  verifiedMusicSource?: AudioByteIdentity;
}

function abortError(message = 'Videoexport wurde abgebrochen.'): DOMException {
  return new DOMException(message, 'AbortError');
}

function awaitWithAbort<T>(value: PromiseLike<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return Promise.resolve(value);
  if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(signal.reason instanceof Error ? signal.reason : abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(value).then(
      (result) => { signal.removeEventListener('abort', onAbort); resolve(result); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

function loadImage(src: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      img.src = '';
      reject(signal?.reason instanceof Error ? signal.reason : abortError());
    };
    img.crossOrigin = 'anonymous';
    img.onload = () => { cleanup(); resolve(img); };
    img.onerror = () => { cleanup(); reject(new Error(`Bild konnte nicht geladen werden: ${src.slice(0, 64)}`)); };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    img.src = src;
  });
}

const videoDecodeSources = new WeakMap<HTMLVideoElement, ProjectVideoDecodeSource>();
async function loadVideo(src: string, signal?: AbortSignal, expected?: ClipByteIdentity): Promise<HTMLVideoElement> {
  const source = await acquireProjectVideoDecodeSource(src, signal, undefined, expected);
  return new Promise((resolve, reject) => {
    let video: HTMLVideoElement;
    try { video = document.createElement('video'); } catch (error) { source.release(); reject(error); return; }
    const cleanup = () => {
      video.onloadeddata = null;
      video.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* detached */ }
      source.release();
      reject(signal?.reason instanceof Error ? signal.reason : abortError());
    };
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.loop = true; // A 5-second Wan shot fills its full scene duration without freezing.
    video.preload = 'auto';
    video.onloadeddata = () => { cleanup(); videoDecodeSources.set(video, source); resolve(video); };
    video.onerror = () => { cleanup(); source.release(); reject(new Error('Ein generierter Szenenclip konnte nicht geladen werden.')); };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    try { video.src = source.url; video.load(); }
    catch (error) { cleanup(); source.release(); reject(error); }
  });
}

function waitForFrame(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : abortError());
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(signal?.reason instanceof Error ? signal.reason : abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}


async function detectRecordedContainer(blob: Blob, signal?: AbortSignal): Promise<'video/mp4' | 'video/webm'> {
  throwIfVideoAborted(signal);
  const header = await readVideoBlobRange(blob, 0, Math.min(blob.size, 16), signal);
  throwIfVideoAborted(signal);
  const isMp4 = header.length >= 8 && String.fromCharCode(...header.slice(4, 8)) === 'ftyp';
  const isWebm = header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
  if (!isMp4 && !isWebm) {
    throw new Error('ZERO hat einen unbekannten Video-Container erhalten. Die Datei wird nicht mit einer falschen MP4-/WebM-Endung ausgegeben.');
  }
  const detectedMime = isMp4 ? 'video/mp4' : 'video/webm';
  const blobMime = blob.type.split(';')[0].trim().toLowerCase();
  const declaredMime = blobMime.startsWith('video/') ? blobMime : '';
  if (declaredMime && declaredMime !== detectedMime) {
    throw new Error(`Der MediaRecorder meldet ${declaredMime}, aber die tatsächlichen Videodaten sind ${detectedMime}. Der Export wurde aus Sicherheitsgründen abgebrochen.`);
  }
  return detectedMime;
}

export async function decodeAudioFromUrl(ctx: AudioContext, url: string, signal?: AbortSignal): Promise<AudioBuffer> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = await res.arrayBuffer();
    if (!arr.byteLength) throw new Error('leere Audiodatei');
    return await awaitWithAbort(ctx.decodeAudioData(arr), signal);
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw signal?.reason instanceof Error ? signal.reason : abortError();
    throw new Error(
      'Eine ausgewählte Audiospur konnte nicht geladen oder dekodiert werden. Bitte eine gültige WAV-, MP3- oder M4A-Datei auswählen.'
    );
  }
}

/** Zero means the embedded file is unusable, not that a remote request failed. */
export async function inspectVideoVoiceDuration(ctx: AudioContext, url: string, signal?: AbortSignal): Promise<number> {
  let buffer: AudioBuffer;
  try {
    buffer = await decodeAudioFromUrl(ctx, url, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'AbortError') throw error;
    if (url.startsWith('data:audio/')) return 0;
    throw error;
  }
  signal?.throwIfAborted();
  return hasValidVoicePcm(buffer) && hasUsableVoiceSignal(buffer) ? buffer.duration : 0;
}

/** Measure existing audio with the same decoder used for rendering. */
export async function measureVideoVoiceDuration(ctx: AudioContext, url: string, signal?: AbortSignal): Promise<number> {
  return (await decodeAudioFromUrl(ctx, url, signal)).duration;
}

function drawCoverFrame(
  sceneLayer: ReturnType<typeof createSceneLayerRenderer>,
  ctx: CanvasRenderingContext2D,
  img: SceneStill | HTMLVideoElement | null,
  width: number,
  height: number,
  progress: number,
  movement: FilmScene['cameraMovement'],
  title: string,
  subtitle: string,
  alpha = 1,
  sceneIndex = 0,
  sceneLocation = '',
  sceneTimeOfDay = '',
  sceneContext = '',
  durationSec = 4,
  characterKey?: string,
  actionContext?: string,
  mouthOpen = 0,
  effects?: VisualEffectPlan,
  focus?: LocalFocus,
  characterIds?: readonly string[],
  ensembleVoice?: EnsembleVoice,
  imageFocusTrack?: ImageFocusTrack,
  cameraRhythm?: CameraRhythm
): void {
  const cameraProgress = img && !(img instanceof HTMLVideoElement) && cameraRhythm ? cameraRhythm(progress) : progress;
  const camera = cinematicCamera(movement, cameraProgress, actionContext);

  if (!img) {
    sceneLayer.draw(ctx, alpha, (ctx) => {
      // Geometry follows the camera; particles and finishing stay in output space.
      paintLocalShot(ctx, width, height, camera, ctx => {
        drawProceduralScene({
        ctx,
        width,
        height,
        progress,
        title,
        location: sceneLocation,
        timeOfDay: sceneTimeOfDay,
        sceneContext: [subtitle, sceneContext].filter(Boolean).join(' '),
        sceneIndex,
        durationSec,
        characterKey,
        characterIds,
        ensembleVoice,
        actionContext,
        mouthOpen,
        sceneText: subtitle,
        });
      }, ctx => drawVisualEffects(ctx, width, height, progress, durationSec, effects));
    });
  } else {
    const paintMedia = (ctx: CanvasRenderingContext2D) => {
      const sourceWidth = img instanceof HTMLVideoElement ? img.videoWidth : img.width;
      const sourceHeight = img instanceof HTMLVideoElement ? img.videoHeight : img.height;
      const tracked = trackedImageCover(imageFocusTrack, imageFocusTrack?.clock === 'scene' ? progress : cameraProgress, width, height, sourceWidth, sourceHeight, img instanceof HTMLVideoElement);
      if (tracked) {
        ctx.drawImage(img, tracked.x, tracked.y, tracked.drawW, tracked.drawH);
        return;
      }
      const baseScale = Math.max(width / sourceWidth, height / sourceHeight);
      const drawW = sourceWidth * baseScale * camera.zoom;
      const drawH = sourceHeight * baseScale * camera.zoom;
      const { x: drawX, y: drawY } = focusedCover(img instanceof HTMLVideoElement ? undefined : focus, width, height, drawW, drawH, camera.x, camera.y);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    };
    if (effects && !(img instanceof HTMLVideoElement)) {
      sceneLayer.draw(ctx, alpha, layer => {
        paintMedia(layer);
        drawVisualEffects(layer, width, height, progress, durationSec, effects);
      });
    } else {
      ctx.save();
      try { ctx.globalAlpha = alpha; paintMedia(ctx); }
      finally { ctx.restore(); }
    }
  }
}

/** A saved Blob is not a trusted decoder result. Repeat the same MP4
 * structure/timeline checks and browser frame validation without rendering. */
export async function restoreTimelineVideo(stored: StoredMp4, signal?: AbortSignal): Promise<VideoRenderResult> {
  const { blob, manifest } = stored;
  const { recovery } = manifest;
  if (manifest.verifiedMusicSource !== undefined && !readVerifiedMusicSource(manifest)) throw new Error('Ungültiger Musiknachweis der lokalen MP4-Sicherung.');
  if (blob.size !== manifest.sizeBytes || await detectRecordedContainer(blob, signal) !== 'video/mp4') throw new Error('Lokale Sicherung ist kein gültiger MP4-Container.');
  const tracks = await inspectMp4Tracks(blob, signal);
  if (!tracks.hasVideoTrack || !tracks.hasVideoSamples || tracks.hasAudioTrack !== manifest.hasAudioTrack ||
      (manifest.hasAudioTrack && !tracks.hasAudioSamples)) throw new Error('Spuren der lokalen MP4-Sicherung stimmen nicht überein.');
  const timeline = await inspectMp4Timeline(blob, signal, { allowRecorderLeadIn: recovery.allowRecorderLeadIn });
  assertMp4TimelineMatches(timeline, manifest.durationSec, manifest.hasAudioTrack);
  const decoded = await verifyBrowserVideoDecode(blob, manifest.durationSec, signal, {
    videoPresentationStartSec: timeline.video.presentationStartSec,
    videoPresentationEndSec: timeline.video.presentationEndSec,
  });
  try {
    throwIfVideoAborted(signal);
    if (decoded.width !== recovery.width || decoded.height !== recovery.height) throw new Error('Auflösung der lokalen MP4-Sicherung stimmt nicht überein.');
    return { videoUrl: decoded.videoUrl, mimeType: 'video/mp4', blob, durationSec: manifest.durationSec,
      sizeBytes: blob.size, hasAudioTrack: tracks.hasAudioTrack, audioTrackMetadataVerified: true,
      videoDecodeVerified: true, audioPlaybackVerified: false, browserAudioTrackDetected: decoded.audioTrackDetected,
      fullSceneClipsUsed: manifest.fullSceneClipsUsed, subtitleSrt: manifest.subtitleSrt, mp4Recovery: recovery,
      sourceClipProvenance: readSourceClipProvenance(manifest.sourceClipProvenance, manifest.project.id, manifest.durationSec),
      sourceAudioProvenance: readSourceAudioProvenance(manifest.sourceAudioProvenance, manifest.project.id),
      verifiedMusicSource: readVerifiedMusicSource(manifest) };
  } catch (error) {
    URL.revokeObjectURL(decoded.videoUrl);
    throw error;
  }
}

export async function renderTimelineVideo(
  options: VideoRenderOptions
): Promise<VideoRenderResult> {
  const { scenes, aspectRatio, burnSubtitles, audioUrl, includeSceneVoiceovers = true, signal, audioContext: suppliedAudioContext, audioContextReady, audioKeepAlive, onProgress } =
    options;
  const mediaWarnings: string[] = [];
  let lifecycleError: Error | null = null;
  const lifecycleController = new AbortController();
  const renderSignal = lifecycleController.signal;
  let stopRecorderForLifecycle: ((reason: Error) => void) | null = null;
  const abortLifecycle = (reason: Error) => {
    if (lifecycleError) return;
    lifecycleError = reason;
    lifecycleController.abort(reason);
  };
  const handleExternalAbort = () => {
    const reason = abortError();
    if (stopRecorderForLifecycle) stopRecorderForLifecycle(reason);
    else abortLifecycle(reason);
  };
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      const reason = new Error('Safari hat ZERO in den Hintergrund verschoben. Der Videoexport wurde sicher abgebrochen; bitte ZERO während des Renderns im Vordergrund geöffnet lassen.');
      if (stopRecorderForLifecycle) stopRecorderForLifecycle(reason);
      else abortLifecycle(reason);
    }
  };
  const handlePageHide = () => {
    const reason = new Error('Safari hat die ZERO-Seite verlassen. Der unvollständige Videoexport wurde verworfen.');
    if (stopRecorderForLifecycle) stopRecorderForLifecycle(reason);
    else abortLifecycle(reason);
  };
  const removeLifecycleListeners = () => {
    signal?.removeEventListener('abort', handleExternalAbort);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pagehide', handlePageHide);
  };
  const throwIfAborted = () => {
    if (lifecycleError) throw lifecycleError;
    if (signal?.aborted || renderSignal.aborted) throw abortError();
  };
  throwIfAborted();
  const preserveSceneTiming = options.requireFullSceneClips || options.preserveSceneTiming;
  const renderScenes = normalizeSceneDurationsForRender(scenes, preserveSceneTiming).map(scene => ({...scene,
    ...(options.audioProvenanceProjectId ? { speechTurns: scene.speechTurns ? structuredClone(scene.speechTurns) : undefined,
      voiceover: scene.voiceover ? structuredClone(scene.voiceover) : undefined } : {})}));
  if (options.expectedSourceAudio && !options.audioProvenanceProjectId) throw new Error('Tonspur-Provenienz benötigt eine Projektzuordnung.');
  const audioReview = options.audioProvenanceProjectId
    ? createSourceAudioReview(options.audioProvenanceProjectId, renderScenes, includeSceneVoiceovers, audioUrl, options.expectedSourceAudio) : undefined;
  let sourceAudioProvenance: SourceAudioProvenance | undefined;
  let verifiedMusicSource: AudioByteIdentity | undefined;
  const expectedMusicSource=options.expectedMusicSource ? {...options.expectedMusicSource} : undefined;
  if (expectedMusicSource && (!audioUrl || !sameAudioByteIdentity(expectedMusicSource,expectedMusicSource))) throw Error('Bestätigte Musikspur fehlt oder ist ungültig.');
  if (options.requireFullSceneClips && renderScenes.some(scene => !scene.videoUrl)) throw new Error('Vollständiger Clip-Modus benötigt einen Videoclip für jede Szene.');
  const reviewedClipBytes = options.reviewedClipBytes ? new Map(renderScenes.map(scene => [scene.videoUrl!, requireClipByteIdentity(options.reviewedClipBytes!.get(scene.videoUrl!))])) : undefined;
  if (reviewedClipBytes && (!options.requireFullSceneClips || !options.reviewedClipProjectId)) throw new Error('Quellclip-Nachweis benötigt einen vollständigen, eindeutig zugeordneten Schnitt.');
  const sourceClipProvenance = reviewedClipBytes
    ? captureSourceClipProvenance(options.reviewedClipProjectId!, renderScenes, reviewedClipBytes) : undefined;
  if (options.requireSceneStills && renderScenes.some(scene => !scene.imageUrl || scene.videoUrl)) throw new Error('Die Bildmontage benötigt ein bestätigtes Bild für jeden Schnitt.');
  if (!renderScenes.length) {
    throw new Error('Keine Szenen zum Rendern vorhanden.');
  }

  // HARD CAP: MAXIMAL 1200 SEKUNDEN (20 MINUTEN)
  const rawTotal = renderScenes.reduce((sum, scene) => sum + scene.durationSec, 0);
  if (rawTotal > MAX_VIDEO_DURATION_SEC) {
    throw new Error(
      `Videolimit überschritten (${rawTotal}s > ${MAX_VIDEO_DURATION_SEC}s). ZERO AI STUDIO erlaubt maximal 20 Minuten pro Video.`
    );
  }

  // Observe page lifecycle before any asynchronous audio/OPFS preparation.
  signal?.addEventListener('abort', handleExternalAbort, { once: true });
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
  if (signal?.aborted) handleExternalAbort();
  else if (document.visibilityState === 'hidden') handleVisibilityChange();
  try { throwIfAborted(); }
  catch (error) { removeLifecycleListeners(); throw error; }

  const isAppleMobileBrowser =
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Preserve 1080p for normal 75–90 second social videos. For long iPhone
  // exports, use a 720p profile to reduce canvas, decoder and output memory.
  const longMobileExport = isAppleMobileBrowser && rawTotal >= 600;
  const reducedResolution = longMobileExport || options.requestedResolution === '720p';
  if (longMobileExport && options.requestedResolution === '1080p') mediaWarnings.push('Der lange iPhone-Export verwendet zum Speicherschutz 720p statt gewünschter 1080p.');
  let width = aspectRatio === '9:16'
    ? (reducedResolution ? 720 : 1080)
    : (reducedResolution ? 1280 : 1920);
  let height = aspectRatio === '9:16'
    ? (reducedResolution ? 1280 : 1920)
    : (reducedResolution ? 720 : 1080);
  const fps = VIDEO_EXPORT_FPS;
  const framePlan = createVideoFramePlan(renderScenes.map((scene) => scene.durationSec), fps);
  const totalFrames = framePlan.reduce((sum, entry) => sum + entry.frameCount, 0);
  const renderDuration = totalFrames / fps;
  let audioKeepAliveStopped = false;
  const stopAudioKeepAlive = () => {
    if (audioKeepAliveStopped) return;
    audioKeepAliveStopped = true;
    try { audioKeepAlive?.stop(); } catch { /* already stopped or context closed */ }
    try { audioKeepAlive?.disconnect(); } catch { /* context closed */ }
  };
  if (!totalFrames || renderDuration > MAX_VIDEO_DURATION_SEC ||
      (preserveSceneTiming && framePlan.some(scene => scene.frameCount === 0))) {
    removeLifecycleListeners();
    stopAudioKeepAlive();
    // Canvas has not been allocated yet.
    throw new Error('Die gerasterte Videozeit überschreitet das 20-Minuten-Limit oder enthält eine Szene ohne Frames.');
  }
  const MAX_RECORDED_BYTES = MAX_VIDEO_EXPORT_BYTES;

  // Decode only the current scene and its predecessor. Loading every source
  // image/video at once can exhaust Safari memory on long iPhone timelines.
  const loadedImages: Array<SceneStill | null> = new Array(renderScenes.length).fill(null);
  const loadedVideos: Array<HTMLVideoElement | null> = new Array(renderScenes.length).fill(null);

  const canvas = document.createElement('canvas');
  let sceneLayer = createSceneLayerRenderer(width, height);
  const releaseCanvas = () => { sceneLayer.release(); canvas.width = 0; canvas.height = 0; };
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) { removeLifecycleListeners(); stopAudioKeepAlive(); releaseCanvas(); throw new Error('Canvas 2D Kontext nicht verfügbar.'); }

  const finishFrameFilm = async (blob: Blob, captions?: SubtitleCue[][]): Promise<VideoRenderResult> => {
    const spoken = captions !== undefined;
    onProgress?.(98, 'Prüfe Bildzahl und MP4-Zeitachse');
    const tracks = await inspectMp4Tracks(blob, renderSignal);
    const timeline = await inspectMp4Timeline(blob, renderSignal);
    assertMp4TimelineMatches(timeline, renderDuration, spoken);
    if (!tracks.hasVideoTrack || !tracks.hasVideoSamples || tracks.hasAudioTrack !== spoken ||
        (spoken ? !tracks.hasAudioSamples || timeline.audio?.codec !== 'mp4a' : Boolean(timeline.audio)) ||
        !['avc1', 'avc3'].includes(timeline.video.codec ?? '') || timeline.video.sampleCount !== totalFrames ||
        Math.abs(timeline.video.durationSec - renderDuration) > 1 / fps) {
      throw Error('Bildzahl oder Spuren stimmen nicht mit dem Schnittplan überein.');
    }
    const decoded = await verifyBrowserVideoDecode(blob, renderDuration, renderSignal, {
      videoPresentationStartSec: timeline.video.presentationStartSec,
      videoPresentationEndSec: timeline.video.presentationEndSec,
    });
    try {
      throwIfAborted();
      if (decoded.width !== width || decoded.height !== height) throw Error('Die Auflösung stimmt nicht mit dem Schnittplan überein.');
      onProgress?.(100, spoken ? 'Storyboard mit Ton im Browser decodiert und geprüft' : 'Datenfilm im Browser decodiert und geprüft');
      throwIfAborted();
      return {
        videoUrl: decoded.videoUrl, mimeType: 'video/mp4', blob, durationSec: renderDuration, sizeBytes: blob.size,
        ...(captions ? { subtitleSrt: videoSubtitlesToSrt(captions, fps) } : {}),
        hasAudioTrack: spoken, audioTrackMetadataVerified: true, videoDecodeVerified: true, audioPlaybackVerified: false,
        browserAudioTrackDetected: decoded.audioTrackDetected, mediaWarnings, fullSceneClipsUsed: false,
        mp4Recovery: { width, height, allowRecorderLeadIn: false, useVideoPresentationEnd: true },
      };
    } catch (error) { URL.revokeObjectURL(decoded.videoUrl); throw error; }
  };

  if (options.dataFilmSource && hasDataFrameEncoder() && isExactSilentDataFilm({ ...options, scenes: renderScenes })) {
    // The local data route has no wall-clock audio or media to follow. Use
    // exact frame timestamps while retaining the same shot painter and cuts.
    let useRecorder = false;
    const watchdog = setTimeout(() => abortLifecycle(new Error('Zeitlimit des lokalen Datenfilm-Exports erreicht.')),
      MAX_VIDEO_DURATION_SEC * 1000 + 120_000);
    try {
      const edits = renderScenes.map((scene, i) => planSceneEdit(renderScenes[i - 1], scene, framePlan[i].frameCount, fps));
      const draw = (scene: FilmScene, progress: number, alpha: number) => drawCoverFrame(
        sceneLayer, ctx, null, width, height, progress, scene.cameraMovement, scene.title, '', alpha,
        scene.index, scene.location, scene.timeOfDay, scene.videoPrompt, scene.durationSec, undefined, scene.videoPrompt,
      );
      const { videoBitsPerSecond } = createVideoRecordingBitrates(renderDuration, isAppleMobileBrowser, false, MAX_RECORDED_BYTES);
      const blob = await encodeGraphicFrames(canvas, videoBitsPerSecond, {
        plan: framePlan,
        signal: renderSignal,
        progress: onProgress,
        paint: (index, frame) => {
          const scene = renderScenes[index];
          const { transitionFrames, introFadeFrames } = edits[index];
          const progress = frame / Math.max(1, framePlan[index].frameCount - 1);
          ctx.fillStyle = '#090B10';
          ctx.fillRect(0, 0, width, height);
          if (index && frame < transitionFrames) {
            const blend = sceneTransitionAlphas((frame + 1) / transitionFrames, scene.videoPrompt);
            draw(renderScenes[index - 1], 1, blend.previous);
            draw(scene, progress, blend.current);
          } else {
            draw(scene, progress, frame < introFadeFrames ? (frame + 1) / introFadeFrames : 1);
          }
        },
      });
      throwIfAborted();
      if (blob) {
        return await finishFrameFilm(blob);
      }
      useRecorder = true; // H.264 configuration unavailable before any frame was submitted.
    } finally {
      clearTimeout(watchdog);
      if (!useRecorder) { removeLifecycleListeners(); stopAudioKeepAlive(); releaseCanvas(); }
    }
  }

  let spokenFrames: Awaited<ReturnType<typeof prepareSpokenFrames>>;
  if (hasSpokenFrameEncoder() && isSpokenStoryboard({ ...options, scenes: renderScenes })) {
    try {
      const { videoBitsPerSecond } = createVideoRecordingBitrates(renderDuration, isAppleMobileBrowser, true, MAX_RECORDED_BYTES);
      spokenFrames = await prepareSpokenFrames(canvas, videoBitsPerSecond, totalFrames, renderSignal);
      throwIfAborted();
    } catch (error) {
      removeLifecycleListeners();
      stopAudioKeepAlive();
      releaseCanvas();
      throw error;
    }
  }

  if (!spokenFrames && (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function')) {
    removeLifecycleListeners();
    stopAudioKeepAlive();
    releaseCanvas();
    throw new Error(
      'Dein Browser unterstützt den ZERO-Videoexport nicht. Bitte öffne ZERO in Safari auf einem aktuellen iPhone oder iPad.'
    );
  }

  let canvasStream: MediaStream | undefined;
  try { if (!spokenFrames) canvasStream = canvas.captureStream(fps); }
  catch (error) { removeLifecycleListeners(); stopAudioKeepAlive(); releaseCanvas(); throw error; }
  const combinedTracks: MediaStreamTrack[] = canvasStream?.getVideoTracks() ?? [];

  // Optional real audio mixing via WebAudio MediaStreamAudioDestinationNode
  let audioCtx: AudioContext | null = null;
  let audioDestination: MediaStreamAudioDestinationNode | null = null;
  let hasAudioTrack = false;
  const scheduledSources: AudioBufferSourceNode[] = [];
  const sourceTimings = new Map<AudioBufferSourceNode, VideoAudioTiming>();
  let backgroundAutomation: { param: AudioParam; points: GainPoint[]; peak: number } | null = null;
  const voiceSpans: VoiceSpan[] = [];
  let narratorRegisterReviews = 0;
  const reviewVoiceLevel = createVoiceLevelReviewer(renderSignal);
  const voiceAutomation: Array<{ param: AudioParam; points: GainPoint[]; peak: number }> = [];
  const voiceSubtitleWindows = new Map<number, ReturnType<typeof voiceCaptionWindow>>();
  const voiceMouthByScene = new Map<number, Float32Array>();
  const shotsByScene = new Map<number,DialogueShot[]>();
  const ensembleMouthByScene = new Map<number, {
    speakerId?:string;frames:Float32Array;timeline?:CastPlaybackClock;
    timing?:{durationSec:number;playbackRate:number;sourceOffsetSec?:number};
    ids?:string[];directions?:Array<NarratorDirection|undefined>;
    visemes?:Array<DialogueVisemeTrack|undefined>;articulation?:Float32Array;
    cues?: (MouthCue | undefined)[];
    harborCall?:number;
  }>();
  const ensembleVoiceAt = (index:number,frame:number):EnsembleVoice|undefined => {
    const voice=ensembleMouthByScene.get(index);
    if(voice?.timeline&&voice.timing&&voice.ids){const active=castFrameVoice(voice.timeline,voice.timing,voice.frames,frame,fps,voice.ids);
      const shot=dialogueShotAt(shotsByScene.get(index),frame);
      const harborResponseSec=voice.harborCall===undefined?undefined:(frame-voice.harborCall)/fps;
      if (!active) return shot || harborResponseSec!==undefined ? {speakerId:'',amplitude:0,shot,harborResponseSec} : undefined;
      const estimate = dialogueVisemeAt(voice.visemes?.[active.turnIndex],
        voice.articulation?.[frame]??active.turnProgress,active.amplitude);
      return {...active,shot,harborResponseSec,direction:voice.directions?.[active.turnIndex],
        mouthShape:articulateMouth(voice.cues?.[frame],active.amplitude,estimate)};
    }
    return voice?.speakerId?{speakerId:voice.speakerId,amplitude:mouthAtFrame(voice.frames,frame)}:undefined;
  };
  const voiceActivityByScene = new Map<number, Float32Array>();
  const castCaptionsByScene = new Map<number, SubtitleCue[]>();

  const soundCuesByScene = renderScenes.map(scene => resolveSceneSounds(scene.soundCue || ''));
  const hasSceneSounds = soundCuesByScene.some(cues => cues.length > 0);
  const hasVoiceovers = includeSceneVoiceovers && renderScenes.some((s) => Boolean(s.audioDataUrl));
  if (audioUrl || hasVoiceovers || hasSceneSounds) {
    try {
      onProgress?.(8, 'Dekodiere Audiospuren...');
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = suppliedAudioContext ?? new AudioCtx();
      if (audioContextReady) {
        try { await awaitWithAbort(audioContextReady, renderSignal); }
        catch (error) {
          if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw abortError();
          throw new Error('ZERO konnte die Audiospur nicht starten, weil Safari die Audio-Aktivierung durch die Export-Schaltfläche verweigert hat. Bitte erneut direkt auf „Film erstellen“ tippen.');
        }
      }
      if (audioCtx.state === 'suspended') await awaitWithAbort(audioCtx.resume(), renderSignal);
      if (audioCtx.state !== 'running') throw new Error('ZERO konnte die Audiospur nicht starten, weil Safari den AudioContext nicht freigegeben hat. Bitte den Export erneut direkt über die ZERO-Schaltfläche beginnen.');
      const mixContext = spokenFrames?.mixer ?? audioCtx;
      const streamDestination = spokenFrames ? undefined : audioCtx.createMediaStreamDestination();
      const dest = streamDestination ?? mixContext.destination;
      const measureMixPeak = createMixPeakReader(renderSignal);
      let backgroundGain: GainNode | null = null;
      let backgroundPeak = 0;
      const voiceGains: Array<{ param: AudioParam; timing: VideoAudioTiming; level: number; peak: number; direction?: NarratorDirection; correction?: GainPoint[] }> = [];

      if (audioUrl) {
        const source = audioReview ? await audioReview.readMusic(renderSignal) : expectedMusicSource ? await readProductionAudio(audioUrl,renderSignal) : undefined;
        if (expectedMusicSource && !sameAudioByteIdentity(source?.identity,expectedMusicSource)) throw Error('Musikbytes stimmen nicht mit der gespeicherten Komposition überein.');
        const bgBuf = source ? await awaitWithAbort(audioCtx.decodeAudioData(source.bytes.buffer), renderSignal)
          : await decodeAudioFromUrl(audioCtx, audioUrl, renderSignal);
        backgroundPeak = measureMixPeak(bgBuf);
        const bgSource = mixContext.createBufferSource();
        bgSource.buffer = bgBuf;
        const timing = videoAudioTiming('music', bgBuf.duration, renderDuration);
        bgSource.loop = timing.loop;
        sourceTimings.set(bgSource, timing);
        const bgGain = mixContext.createGain();
        bgGain.gain.value = 0;
        backgroundGain = bgGain;
        bgSource.connect(bgGain).connect(dest);
        scheduledSources.push(bgSource);
        if (source && audioReview) audioReview.acceptMusic(source.identity);
        if (expectedMusicSource && source) verifiedMusicSource={...source.identity};
        hasAudioTrack = true;
      }

      if (hasVoiceovers) {
        const activeAudioCtx = audioCtx;
        let pinnedAudio: { url: string; bytes: Uint8Array<ArrayBuffer> } | undefined;
        const voiceDecoder = createProductionVoiceDecoder(async (url, activeSignal) => {
          if (!audioReview) return decodeAudioFromUrl(activeAudioCtx, url, activeSignal);
          if (!pinnedAudio || pinnedAudio.url !== url) throw new Error('Tonspur passt nicht zur geprüften Aufnahme.');
          activeSignal?.throwIfAborted();
          return await awaitWithAbort(activeAudioCtx.decodeAudioData(pinnedAudio.bytes.buffer), activeSignal);
        });
        for (let sceneIndex = 0; sceneIndex < renderScenes.length; sceneIndex++) {
          const sc = renderScenes[sceneIndex];
          const timing = framePlan[sceneIndex];
          if (sc.audioDataUrl) {
            const voiceUrl = sc.audioDataUrl;
            const spoken = sceneSpeechText(sc);
            const ensembleEligible = Boolean(!options.requireFullSceneClips && !sc.videoUrl && !sc.imageUrl && sc.speechTurns?.length && compileEnsemble(sc.videoPrompt,sc.characterIds,resolveNarrativeAction(sc.videoPrompt)));
            const singleCastActor=localCastActorId(sc,resolveNarrativeAction(sc.videoPrompt),options.requireFullSceneClips);
            const localCast=ensembleEligible||Boolean(singleCastActor);
            const spokenCaption = Boolean(spoken.trim()) && (sc.subtitleText?.trim() || spoken).replace(/\s+/gu, ' ') === spoken.replace(/\s+/gu, ' ');
            const castMetadata=sc.speechTurns?.length && sc.voiceover?.modelId===CAST_VOICE_MODEL &&
              sc.voiceover.castSignature===castSpeechSignature(sc.speechTurns) && sc.voiceover.sourceText===spoken
              ? sc.voiceover.castTimeline:undefined;
            const mixedActor = mixedActorRouteId(sc, Boolean(options.requireFullSceneClips && (options.requiredMixedActorSceneIds?.has(sc.id) ?? options.requiredMixedActorLipSync)));
            // Hash before decode; the canonical data URL also supplies the
            // native cast PCM path. No second fetch can substitute other bytes.
            let source: Awaited<ReturnType<NonNullable<typeof audioReview>['readVoice']>> | undefined;
            const decoded = await loadOptionalSceneMedia(async () => {
              source = audioReview ? await audioReview.readVoice(sc, renderSignal) : undefined;
              pinnedAudio = source ? { url: voiceUrl, bytes: source.bytes } : undefined;
              try {
                return await (mixedActor
                  ? decodeMixedActorSource(activeAudioCtx,sc,voiceDecoder.decode,renderSignal)
                  : castMetadata && (localCast||spokenCaption)
                  ? decodeCastPlayback(activeAudioCtx,castMetadata,sc.speechTurns,voiceUrl,voiceDecoder.decode,localCast,renderSignal)
                  : (async () => ({buffer:await voiceDecoder.decode(voiceUrl,renderSignal),timeline:undefined}))());
              } finally { pinnedAudio = undefined; }
            },
              renderSignal,
              () => mediaWarnings.push(`Sprecheraufnahme „${sc.title}“ konnte nicht dekodiert werden – diese Szene bleibt ohne Sprecher-Audio.`),
            );
            if (!decoded) {
              if (options.requireSceneVoiceovers || options.expectedSourceAudio) throw new Error(`Die Sprecheraufnahme für „${sc.title}“ konnte nicht geöffnet werden.`);
              continue;
            }
            throwIfAborted();
            const {buffer:voiceBuf}=decoded;
            let verifiedCast = decoded.timeline;
            // Recheck the role intervals against the actual renderer PCM. A
            // historic optional audio-only cut may keep its sound, but cannot
            // use unverified role metadata for lips or turn-level captions.
            if (sc.voiceover?.castTimeline !== undefined) {
              try { verifiedCast = await reviewVerifiedRoleMix(sc, voiceBuf, renderSignal); }
              catch (error) {
                renderSignal?.throwIfAborted();
                if (options.requireSceneVoiceovers || options.expectedSourceAudio || mixedActor) throw error;
                verifiedCast = undefined;
                mediaWarnings.push(`„${sc.title}“: Rollen-Audioprüfung fehlgeschlagen; keine automatische Rollenanimation oder Sprecher-Zeitzuordnung.`);
              }
            }
            const fit = fitDecodedVoiceTiming(voiceBuf, renderDuration, timing.startSec, timing.durationSec, Boolean(verifiedCast && !mixedActor));
            if (!hasUsableVoiceSignal(voiceBuf, fit)) {
              const warning = `Die Sprecheraufnahme für „${sc.title}“ enthält im Szenenfenster kein brauchbares Sprachsignal.`;
              if (options.requireSceneVoiceovers) throw new Error(warning);
              mediaWarnings.push(warning);
              continue;
            }
            assertCompleteVoiceTiming(fit, options.requireSceneVoiceovers === true, sc.title);
            if (mixedActor && fit.playbackRate !== 1) throw new Error('LTX Audio: Filmton und Figurenreferenz benötigen denselben natürlichen Sprechertakt.');
            const localAssets = localCast && options.spokenStoryboard && !sc.videoUrl && !sc.imageUrl &&
              !options.requireFullSceneClips && !options.requireSceneStills ? options.localRoleAssets : undefined;
            const originalMouth = localAssets && verifiedCast && sc.speechTurns
              ? await bindSpeechClock(verifiedCast,sc.speechTurns,localAssets,voiceBuf,renderSignal) : undefined;
            const { buffer: fittedBuffer, timing: voiceTiming, castClock, mouthClock } =
              fitVoiceAudioBuffer(audioCtx, voiceBuf, fit, renderSignal, verifiedCast, originalMouth);
            const quality = inspectVoiceBuffer(fittedBuffer);
            if (quality.nearFullScaleFraction > 0.005) mediaWarnings.push(`Sprecheraufnahme „${sc.title}“ enthält viele Spitzen nahe Vollaussteuerung. Bereits vorhandene Verzerrungen sind nicht automatisch reparierbar.`);
            const voiceSource = mixContext.createBufferSource();
            voiceSource.buffer = fittedBuffer;
            const vGain = mixContext.createGain();
            vGain.gain.value = 0;
            voiceSource.connect(vGain).connect(dest);
            const narratorOnly = sc.speechTurns?.length ? sc.speechTurns.every(turn => turn.speakerId === 'narrator')
              : Boolean(sc.narrationText?.trim()) && !sc.dialogueText?.trim();
            const narratorDirection = narratorOnly ? narratorDirectionForScene(options.narratorGenre, sc) : undefined;
            if (narratorRegisterReviews < 3 && wantsDarkNarratorRegister(narratorDirection)) {
              narratorRegisterReviews++;
              const warning = darkNarratorRegisterWarning(narratorDirection, measureNarratorRegister(fittedBuffer, voiceTiming, renderSignal));
              if (warning) mediaWarnings.push(`Sprecheraufnahme „${sc.title}“: ${warning}`);
            }
            const levelReview = reviewVoiceLevel(sc.soundCue, narratorOnly && !verifiedCast && !castClock && !sc.voiceover?.castTimeline && !sc.voiceover?.castSignature && sc.voiceover?.modelId !== CAST_VOICE_MODEL && (sc.speechTurns?.length ?? 0) <= 1 && fit.playbackRate === 1, narratorDirection, fittedBuffer, voiceTiming, { strict: options.requireFullSceneClips === true, reviewArc: true });
            if (levelReview.status === 'arc' && levelReview.warning) mediaWarnings.push(`Sprecheraufnahme „${sc.title}“: ${levelReview.warning}`);
            if (levelReview.status === 'budget' || levelReview.status === 'ineligible') mediaWarnings.push(`Tonregie „${sc.title}“: Sprachbearbeitung oder Dynamikprüfung nicht ausgeführt; Aufnahme oder lokales Analysebudget ungeeignet.`);
            voiceGains.push({ param: vGain.gain, timing: voiceTiming, level: narratorSceneGain(options.narratorGenre, sc) * quality.gain,
              peak: measureMixPeak(fittedBuffer, quality.peak),
              direction: narratorDirection, correction: levelReview.status === 'applied' ? levelReview.points : undefined });
            voiceSource.playbackRate.value = voiceTiming.playbackRate;
            voiceSource.loop = voiceTiming.loop;
            sourceTimings.set(voiceSource, voiceTiming);
            const speechWindow = voiceCaptionWindow(fittedBuffer, voiceTiming);
            voiceSubtitleWindows.set(sceneIndex, speechWindow);
            // Recover soundtrack dynamics only from proven quiet gaps in fitted PCM.
            if (backgroundGain || hasSceneSounds) voiceSpans.push(...speechDuckSpans(fittedBuffer, voiceTiming, speechWindow, renderSignal));
            // Do not infer a speaker from narration or a multi-character scene.
            // Read only decoded dialogue PCM, before recorder.start(), with no additional fetch.
            if (typeof fittedBuffer.getChannelData === 'function') {
              const actorDialogue = hasActorDialogue(sc) && sc.characterIds?.length === 1;
              const ensembleSpeaker = ensembleEligible && sc.speechTurns?ensembleSingleSpeaker(sc,castSpeechSignature(sc.speechTurns),spoken,CAST_VOICE_MODEL):undefined;
              // Use the immutable source clock for unchanged audio, otherwise the
              // request-local provenance of the exact selected WSOLA blocks.
              const castTimeline=Math.abs(voiceTiming.offsetSec-timing.startSec)<1e-6
                ? (fittedBuffer===voiceBuf?verifiedCast:castClock):undefined;
              // Exact turn-level captions are useful for archived real clips too.
              // Other neural routes retain the original decoder; only the explicitly required mixed actor route shares its source clock with the animation reference.
              if(castTimeline&&spokenCaption&&sc.speechTurns&&voiceTiming.truncatedSourceSec===0){
                const captions=castCaptionWindows(castTimeline,voiceTiming,sc.speechTurns,timing.frameCount,fps);
                if(captions)castCaptionsByScene.set(sceneIndex,captions);
              }
              if (actorDialogue || ensembleSpeaker || (localCast&&(castTimeline||sc.voiceover?.castTimeline!==undefined)) || spokenCaption) {
                const exactRolePath=Boolean(localCast&&castTimeline);
                const frames = speechMouthFrames(fittedBuffer, voiceTiming.durationSec, voiceTiming.playbackRate, fps, voiceTiming.sourceOffsetSec,!exactRolePath);
                const roleTrack=exactRolePath&&castTimeline
                  ? castActorTrack(castTimeline,voiceTiming,frames,fps,sc.characterIds??[],fittedBuffer,sc.speechTurns):undefined;
                const roleFrames=roleTrack?.frames;
                // Preserve the legacy caption/activity envelope and sole-speaker
                // fallback. The role track has its own same-turn smoothing.
                if(exactRolePath)smoothSpeechMouthFrames(frames,fps);
                const motionMode=localCastMotionMode(localCast,sc.voiceover?.castTimeline!==undefined,Boolean(castTimeline&&roleFrames));
                if (motionMode==='unverified') mediaWarnings.push(`„${sc.title}“: Rollenzeitdaten konnten nicht vollständig bestätigt werden. Ton bleibt erhalten; automatische Mundbewegungen werden nicht geschätzt.`);
                if (singleCastActor&&roleFrames) voiceMouthByScene.set(sceneIndex,roleFrames);
                else if (actorDialogue&&motionMode==='legacy') voiceMouthByScene.set(sceneIndex, frames);
                if (castTimeline&&roleFrames&&motionMode==='timed') {
                  if (options.spokenStoryboard && localCast && !sc.videoUrl && !sc.imageUrl &&
                      !options.requireFullSceneClips && !options.requireSceneStills &&
                      voiceTiming.playbackRate===1 && !voiceTiming.sourceOffsetSec) {
                    shotsByScene.set(sceneIndex,dialogueShots(castTimeline,sc.characterIds??[],voiceTiming.durationSec,verifiedCast));
                  }
                  const visemes=sc.speechTurns?.map(turn=>compileDialogueVisemes(turn.text));
                  const eligible = localAssets && sc.speechTurns?.map(turn => {
                    if (turn.speakerId === 'narrator' || !turn.audioAssetId) return false;
                    const take = resolveLinkedRoleTake(localAssets,turn);
                    return Boolean(take && take.modelId===LOCAL_ROLE_MODEL && matchesLocalRoleTake(take,turn));
                  });
                  const precise = fittedBuffer === voiceBuf ? originalMouth : mouthClock;
                  const cues = roleTrack && eligible ? speechCues(fittedBuffer,voiceTiming,fps,roleTrack,eligible,precise) : undefined;
                  ensembleMouthByScene.set(sceneIndex,{timeline:castTimeline,timing:voiceTiming,ids:sc.characterIds,frames:roleFrames,
                    cues,
                    harborCall:roleTrack && localAssets ? harborCallFrame(sc,roleTrack,fps) : undefined,
                    directions:sc.speechTurns?.map(turn=>turn.performance??actorDirectionForLine(sc,turn.text)),
                    visemes,articulation:roleTrack&&visemes?dialogueArticulation(visemes,roleFrames,roleTrack.labels,fps):undefined});
                }
                else if (ensembleSpeaker&&motionMode==='legacy') ensembleMouthByScene.set(sceneIndex,{speakerId:ensembleSpeaker,frames});
                if (spokenCaption) voiceActivityByScene.set(sceneIndex, frames);
              }
            }
            scheduledSources.push(voiceSource);
            if (source) audioReview!.acceptVoice(source.identity);
            if (voiceTiming.truncatedSourceSec > 0.05) {
              mediaWarnings.push(`Sprecheraufnahme „${sc.title}“ bleibt trotz begrenzter Beschleunigung zu lang: ${voiceTiming.truncatedSourceSec.toFixed(1)} Sekunden Originalaudio werden gekürzt.`);
            }
            hasAudioTrack = true;
          }
        }
        voiceDecoder.clear();
      }

      if (hasSceneSounds) {
        const dialogueDuck = sceneSoundDialogueEnvelope(renderDuration, voiceSpans);
        const soundBuffers = new Map<SceneSound, AudioBuffer>();
        const continuedAmbience = new Set<SceneSoundCue>();
        for (const [sceneIndex, cues] of soundCuesByScene.entries()) {
          throwIfAborted();
          const frame = framePlan[sceneIndex];
          if (frame.durationSec <= 0) continue;
          for (const cue of cues) {
            if (continuedAmbience.has(cue)) continue;
            const { kind, atSec, untilSec, pan } = cue;
            if (atSec !== undefined && atSec >= frame.durationSec) {
              mediaWarnings.push(`„${renderScenes[sceneIndex].title}“: Ein Geräusch bei ${atSec}s liegt außerhalb der Szene.`);
              continue;
            }
            const defaultStart = isSceneAmbience(kind) ? 0 : Math.min(0.2, frame.durationSec / 4);
            if (untilSec !== undefined && (!Number.isFinite(untilSec) || untilSec <= (atSec ?? defaultStart))) {
              mediaWarnings.push(`„${renderScenes[sceneIndex].title}“: Das Geräuschende liegt vor dem Beginn.`);
              continue;
            }
            let duration = frame.durationSec;
            let gainDivisor = cues.length;
            if (isSceneAmbience(kind) && untilSec === undefined) {
              let last = sceneIndex;
              while (last + 1 < soundCuesByScene.length) {
                const next = soundCuesByScene[last + 1].find(candidate => candidate.kind === kind &&
                  candidate.pan === pan && (candidate.atSec ?? 0) === 0 && candidate.untilSec === undefined);
                if (!next) break;
                last++;
                continuedAmbience.add(next);
                duration += framePlan[last].durationSec;
                gainDivisor = Math.max(gainDivisor, soundCuesByScene[last].length);
              }
            }
            let buffer = soundBuffers.get(kind);
            if (!buffer) {
              const pcm = renderSceneSoundBed(kind);
              buffer = audioCtx.createBuffer(1, pcm.length, SCENE_SOUND_SAMPLE_RATE);
              buffer.getChannelData(0).set(pcm);
              soundBuffers.set(kind, buffer);
            }
            const source = mixContext.createBufferSource();
            source.buffer = buffer;
            const gain = mixContext.createGain();
            gain.gain.value = 0;
            source.connect(gain);
            connectSceneSoundGain(mixContext, gain, dest, pan);
            const { timing, points } = planSceneSound(kind, buffer.duration, renderDuration, frame.startSec, duration, atSec, untilSec);
            source.loop = timing.loop;
            scheduledSources.push(source);
            sourceTimings.set(source, timing);
            voiceAutomation.push({
              param: gain.gain, peak: measureMixPeak(buffer),
              points: duckSceneSound(points, dialogueDuck).map(point => ({ ...point, gain: point.gain / gainDivisor })),
            });
            hasAudioTrack = true;
          }
        }
      }

      sourceAudioProvenance = audioReview?.finish();
      const mixGains = videoAudioGains(backgroundGain !== null, voiceGains.length > 0);
      if (backgroundGain) backgroundAutomation = { param: backgroundGain.gain, peak: backgroundPeak, points: musicGainEnvelope(renderDuration, voiceSpans) };
      for (const voiceGain of voiceGains) voiceAutomation.push({ param: voiceGain.param, peak: voiceGain.peak,
        points: applyVoiceLevelCorrection(shapeNarratorVoiceEnvelope(voiceGainEnvelope(voiceGain.timing, mixGains.voice * voiceGain.level), voiceGain.direction), voiceGain.correction) });
      if (hasAudioTrack) {
        // Keep the existing common clock and gain curves. Only reduce the final
        // mix when peak-weighted overlapping automation exceeds the reserve.
        const automation = backgroundAutomation ? [backgroundAutomation, ...voiceAutomation] : voiceAutomation;
        const headroom = masterAudioHeadroom(automation, renderSignal);
        if (headroom.gain < 1) {
          for (const track of automation) track.points = track.points.map(point => ({ ...point, gain: point.gain * headroom.gain }));
          mediaWarnings.push(`Tonmix: ${headroom.attenuationDb.toFixed(1)} dB gemeinsame Absenkung nach Spitzenpegel-Schätzung. Keine Messung des finalen AAC-True-Peaks.`);
        }
        audioDestination = streamDestination ?? null;
        streamDestination?.stream.getAudioTracks().forEach((t) => combinedTracks.push(t));
      } else {
        streamDestination?.stream.getAudioTracks().forEach((t) => { try { t.stop(); } catch { /* already stopped */ } });
        stopAudioKeepAlive();
        await audioCtx.close();
        audioCtx = null;
      }
    } catch (audioError) {
      scheduledSources.forEach((source) => {
        try { source.stop(); } catch { /* source may not have started */ }
        try { source.disconnect(); } catch { /* context may be closing */ }
      });
      scheduledSources.length = 0;
      sourceTimings.clear();
      removeLifecycleListeners();
      stopAudioKeepAlive();
      if (audioCtx) {
        await audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      canvasStream?.getTracks().forEach((track) => { try { track.stop(); } catch { /* already stopped */ } });
      releaseCanvas();
      throw audioError;
    }
  }

  if (!audioUrl && !hasVoiceovers && !hasSceneSounds) sourceAudioProvenance = audioReview?.finish();
  if (audioReview && !sourceAudioProvenance) mediaWarnings.push('Tonspur-Provenienz unvollständig; kein vollständiger Audio-Quellnachweis gespeichert.');
  const scheduleMix = (baseTime: number) => {
    if (backgroundAutomation) scheduleMusicGain(backgroundAutomation.param, baseTime, backgroundAutomation.points);
    for (const voiceGain of voiceAutomation) scheduleMusicGain(voiceGain.param, baseTime, voiceGain.points);
    for (const src of scheduledSources) {
      const timing = sourceTimings.get(src);
      if (!timing) throw new Error('Audio-Timeline fehlt.');
      startVideoAudioSource(src, baseTime, timing);
    }
  };

  let subtitleCues: SubtitleCue[][] = [];
  const prepareFramePainter = () => {
    subtitleCues = buildVideoSubtitleCues(renderScenes, framePlan, fps, voiceSubtitleWindows, voiceActivityByScene, castCaptionsByScene);
    // Compile visual plans before starting the capture/audio clocks.
    const cameraRhythmsByScene = options.requireFullSceneClips ? [] : renderScenes.map(scene => compileSceneCameraRhythm(scene));
    const visualEffectsByScene = options.requireFullSceneClips ? [] : renderScenes.map(scene => compileVisualEffects(scene.videoPrompt, scene.index));
    const localEditsByScene = options.requireFullSceneClips ? [] : renderScenes.map(scene => compileLocalEdit(scene.videoPrompt));
    const imageFocusTracksByScene = options.requireFullSceneClips ? [] : renderScenes.map(scene => compileSceneImageFocusTrack(scene));
    const edits = renderScenes.map((scene, sIdx) => {
      const sceneFrames = framePlan[sIdx].frameCount;
      const { transitionFrames: baselineTransition, introFadeFrames } = planSceneEdit(sIdx > 0 ? renderScenes[sIdx - 1] : undefined, scene, sceneFrames, fps);
      const transitionFrames = localRhythmFrames(scene.videoPrompt, baselineTransition, sceneFrames, fps, options.requireFullSceneClips, Boolean(renderScenes[sIdx - 1]?.videoUrl), Boolean(scene.videoUrl));
      return { transitionFrames, introFadeFrames };
    });
    return (sIdx: number, f: number, frameIndex: number) => {
      const scene = renderScenes[sIdx];
      const sceneFrames = framePlan[sIdx].frameCount;
      const { transitionFrames, introFadeFrames } = edits[sIdx];
      const img = loadedVideos[sIdx] ?? loadedImages[sIdx];
      const progress = f / Math.max(1, sceneFrames - 1);
      ctx.fillStyle = '#090B10';
      ctx.fillRect(0, 0, width, height);

      // Honor the same explicit cuts and style boundaries as clip continuity.
      // Compatible shots retain a short dissolve within the existing timeline.
      if (sIdx > 0 && f < transitionFrames) {
        const previousScene = renderScenes[sIdx - 1];
        const previousImage = loadedVideos[sIdx - 1] ?? loadedImages[sIdx - 1];
        const blend = sceneTransitionAlphas((f + 1) / transitionFrames, options.requireFullSceneClips ? '' : scene.videoPrompt);
        drawCoverFrame(
          sceneLayer,
          ctx,
          previousImage,
          width,
          height,
          1,
          previousScene.cameraMovement,
          previousScene.title,
          previousScene.subtitleText || sceneSpeechText(previousScene),
          blend.previous,
          previousScene.index,
          previousScene.location,
          previousScene.timeOfDay,
          previousScene.imagePrompt + ' ' + previousScene.videoPrompt,
          previousScene.durationSec,
          singleSceneCharacterKey(previousScene.characterIds),
          voiceMouthByScene.has(sIdx - 1) ? previousScene.videoPrompt + ' spricht' : previousScene.videoPrompt,
          0,
          visualEffectsByScene[sIdx - 1],
          localEditsByScene[sIdx - 1]?.focus,
          previousScene.characterIds,
          undefined,
          imageFocusTracksByScene[sIdx - 1],
          cameraRhythmsByScene[sIdx - 1]
        );
        const mask = localTransitionKind(localEditsByScene[sIdx], options.requireFullSceneClips, previousImage instanceof HTMLVideoElement, img instanceof HTMLVideoElement);
        drawLocalTransition(ctx, width, height, mask, blend.current, incomingAlpha => drawCoverFrame(
          sceneLayer,
          ctx,
          img,
          width,
          height,
          progress,
          scene.cameraMovement,
          scene.title,
          scene.subtitleText || sceneSpeechText(scene),
          incomingAlpha,
          scene.index,
          scene.location,
          scene.timeOfDay,
          scene.imagePrompt + ' ' + scene.videoPrompt,
          scene.durationSec,
          singleSceneCharacterKey(scene.characterIds),
          voiceMouthByScene.has(sIdx) ? scene.videoPrompt + ' spricht' : scene.videoPrompt,
          mouthAtFrame(voiceMouthByScene.get(sIdx), f),
          visualEffectsByScene[sIdx],
          localEditsByScene[sIdx]?.focus,
          scene.characterIds,
          ensembleVoiceAt(sIdx,f),
          imageFocusTracksByScene[sIdx],
          cameraRhythmsByScene[sIdx]
        ));
      } else {
        const fadeInAlpha = introFadeFrames > 0 && f < introFadeFrames ? (f + 1) / introFadeFrames : 1;
        drawCoverFrame(
          sceneLayer,
          ctx,
          img,
          width,
          height,
          progress,
          scene.cameraMovement,
          scene.title,
          scene.subtitleText || sceneSpeechText(scene),
          fadeInAlpha,
          scene.index,
          scene.location,
          scene.timeOfDay,
          scene.imagePrompt + ' ' + scene.videoPrompt,
          scene.durationSec,
          singleSceneCharacterKey(scene.characterIds),
          voiceMouthByScene.has(sIdx) ? scene.videoPrompt + ' spricht' : scene.videoPrompt,
          mouthAtFrame(voiceMouthByScene.get(sIdx), f),
          visualEffectsByScene[sIdx],
          localEditsByScene[sIdx]?.focus,
          scene.characterIds,
          ensembleVoiceAt(sIdx,f),
          imageFocusTracksByScene[sIdx],
          cameraRhythmsByScene[sIdx]
        );
      }

      if (burnSubtitles) drawCurrentSceneSubtitle(ctx, width, height, subtitleAtFrame(subtitleCues[sIdx], frameIndex));
    };
  };

  if (spokenFrames) {
    const watchdog = setTimeout(() => abortLifecycle(new Error('Zeitlimit des lokalen Storyboard-Exports erreicht.')),
      MAX_VIDEO_DURATION_SEC * 1000 + 120_000);
    try {
      throwIfAborted();
      if (!hasAudioTrack || !scheduledSources.length || voiceSubtitleWindows.size !== renderScenes.length) {
        throw Error('Die lokale Sprachspur ist unvollständig. Kein stummer Ersatzexport.');
      }
      const paintFrame = prepareFramePainter();
      onProgress?.(9, 'Mische Stimmen und Geräusche auf der Bildzeitachse');
      scheduleMix(0);
      stopAudioKeepAlive();
      const blob = await awaitWithAbort(spokenFrames.encode({
        plan: framePlan,
        progress: onProgress,
        paint: (index, frame) => paintFrame(index, frame, Math.round(framePlan[index].startSec * fps) + frame),
      }), renderSignal);
      throwIfAborted();
      return await finishFrameFilm(blob, subtitleCues);
    } finally {
      clearTimeout(watchdog);
      for (const source of scheduledSources) {
        try { source.disconnect(); } catch { /* offline mix already closed */ }
      }
      removeLifecycleListeners();
      stopAudioKeepAlive();
      if (audioCtx) await audioCtx.close().catch(() => {});
      releaseCanvas();
    }
  }

  let finalStream: MediaStream;
  try { finalStream = new MediaStream(combinedTracks); }
  catch (error) {
    combinedTracks.forEach((track) => { try { track.stop(); } catch { /* already stopped */ } });
    removeLifecycleListeners();
    stopAudioKeepAlive();
    if (audioCtx) await audioCtx.close().catch(() => {});
    releaseCanvas();
    throw error;
  }
  // Safari on iPhone generally prefers MP4/H.264; Chromium browsers commonly
  // prefer WebM. Probe support instead of assuming one container is available.
  const requireMp4 = isAppleMobileBrowser || options.requireMp4 === true;
  const preferredMimes = videoRecorderMimeCandidates(width, height, fps, hasAudioTrack, requireMp4);
  // Long iPhone exports use 720p, reduced bitrates and five-second chunks.
  // Safari's OPFS writer keeps encoded chunks off the JS heap when available; the bounded memory fallback is not risk-free.
  const recorderOptions: MediaRecorderOptions = createVideoRecordingBitrates(
    renderDuration, isAppleMobileBrowser, hasAudioTrack, MAX_VIDEO_EXPORT_BYTES,
  );
  let recorder: MediaRecorder;
  let mimeType: string;
  let convertOpusAudio = false;
  let convertWebmCpu = false;
  const probe = (candidate: string) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidate);
  const construct = (candidate?: string) => {
    const cpuCapture = requireMp4 && candidate?.startsWith('video/webm;');
    // Only the explicit CPU fallback reduces resolution. Recreate the capture
    // track before recording so fixed-size browser tracks cannot retain 1080p.
    if (cpuCapture && Math.min(width, height) > 720) {
      if (options.requestedResolution === '1080p' && !mediaWarnings.includes('Der CPU-MP4-Export verwendet 720p statt gewünschter 1080p.')) mediaWarnings.push('Der CPU-MP4-Export verwendet 720p statt gewünschter 1080p.');
      const nextWidth = aspectRatio === '9:16' ? 720 : 1280;
      const nextHeight = aspectRatio === '9:16' ? 1280 : 720;
      canvas.width = nextWidth;
      canvas.height = nextHeight;
      const nextCapture = canvas.captureStream(fps);
      let nextStream: MediaStream;
      try { nextStream = new MediaStream([...nextCapture.getVideoTracks(), ...finalStream.getAudioTracks()]); }
      catch (error) {
        nextCapture.getTracks().forEach(track => { try { track.stop(); } catch { /* already stopped */ } });
        throw error;
      }
      finalStream.getVideoTracks().forEach(track => { try { track.stop(); } catch { /* already stopped */ } });
      finalStream = nextStream;
      sceneLayer.release();
      width = nextWidth;
      height = nextHeight;
      sceneLayer = createSceneLayerRenderer(width, height);
    }
    const budget = cpuCapture
      ? createVideoRecordingBitrates(renderDuration, isAppleMobileBrowser, hasAudioTrack, CPU_MP4_MAX_INPUT_BYTES)
      : recorderOptions;
    return new MediaRecorder(finalStream, candidate ? { ...budget, mimeType: candidate } : budget);
  };
  try {
    const selected = await chooseProductionRecorder(preferredMimes, probe, construct, requireMp4,
      hasAudioTrack, typeof AudioDecoder === 'function',
      options.allowOwnServerCpuMp4 === true && renderDuration <= CPU_MP4_MAX_DURATION_SEC,
      () => cpuMp4Ready(renderSignal));
    throwIfAborted();
    convertWebmCpu = selected.conversion === 'webm-cpu';
    // Safari can change the disclosed codec at start/dataavailable even after
    // a native AAC hint. With the existing local decoder capability, defer
    // that decision to the completed MP4 bytes, not a preliminary MIME hint.
    convertOpusAudio = !convertWebmCpu && requireMp4 && hasAudioTrack &&
      (selected.conversion === 'opus-aac' || typeof AudioDecoder === 'function');
    recorder = selected.recorder;
    mimeType = selected.mimeType;
  } catch (error) {
    finalStream.getTracks().forEach((track) => { try { track.stop(); } catch { /* already stopped */ } });
    removeLifecycleListeners();
    stopAudioKeepAlive();
    if (audioCtx) await audioCtx.close().catch(() => {});
    releaseCanvas();
    throw error;
  }

  let chunkSink: Awaited<ReturnType<typeof createVideoChunkSink>>;
  try { chunkSink = await awaitWithAbort(createVideoChunkSink(mimeType || recorder.mimeType || '', renderSignal), renderSignal); }
  catch (error) {
    finalStream.getTracks().forEach((track) => { try { track.stop(); } catch { /* already stopped */ } });
    removeLifecycleListeners();
    stopAudioKeepAlive();
    if (audioCtx) await audioCtx.close().catch(() => {});
    releaseCanvas();
    throw error;
  }
  let recordedBytes = 0;
  let finalizedRecordedBytes = 0;
  let receivedChunks = 0;
  let writeQueue = Promise.resolve();
  let writeError: unknown = null;
  const releaseRecorderBuffers = () => {
    recordedBytes = 0;
    recorder.ondataavailable = null;
    recorder.onstart = null;
    recorder.onstop = null;
    recorder.onerror = null;
  };
  recorder.ondataavailable = (ev) => {
    if (!ev.data || ev.data.size <= 0 || stoppedSettled || stopEventReceived || writeError) return;
    const codecError = getRecordingMimeError(recorder.mimeType || '', requireMp4 && !convertWebmCpu, convertOpusAudio) ?? getRecordingMimeError(ev.data.type || '', requireMp4 && !convertWebmCpu, convertOpusAudio);
    if (codecError) { stopForLifecycleChange(new Error(codecError)); return; }
    if (recordedBytes + ev.data.size > (convertWebmCpu ? CPU_MP4_MAX_INPUT_BYTES : MAX_RECORDED_BYTES)) {
      if (convertWebmCpu) { stopForLifecycleChange(new Error('CPU-Konverter: WebM überschreitet 32 MiB. Bitte kürzere Folge verwenden.')); return; }
      failStopped(new Error('Der Export überschreitet das sichere 220-MiB-Speicherlimit dieses Browser-Renderers. Bitte kürzere Abschnitte exportieren.'));
      requestRecorderStop();
      return;
    }
    recordedBytes += ev.data.size;
    receivedChunks++;
    writeQueue = writeQueue.then(() => chunkSink.append(ev.data)).catch((error) => {
      writeError = error;
      failStopped(new Error('Der lokale Video-Zwischenspeicher konnte einen Recorder-Abschnitt nicht sichern. Prüfe den freien iPhone-Speicher und starte den Export erneut.'));
      requestRecorderStop();
    });
  };

  let stopTimeoutId: number | undefined;
  let stoppedSettled = false;
  let stopEventReceived = false;
  let stopRequested = false;
  let failStopped: (error: Error) => void = () => {};
  const stopped = new Promise<Blob>((resolve, reject) => {
    let settled = false;
    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      stoppedSettled = true;
      if (stopTimeoutId !== undefined) window.clearTimeout(stopTimeoutId);
      callback();
    };
    failStopped = (error) => settle(() => reject(error));
    recorder.onstop = () => {
      if (stopEventReceived) return;
      stopEventReceived = true;
      void (async () => {
        try {
          await writeQueue;
          if (stoppedSettled) {
            await chunkSink.abort();
            return;
          }
          if (writeError) throw writeError;
          if (!receivedChunks) throw new Error('Der Videoexport hat keine Videodaten erzeugt. Bitte erneut versuchen.');
          const recordedBlob = await chunkSink.finalize();
          if (!recordedBlob.size) throw new Error('Der lokale Video-Zwischenspeicher enthält keine Videodaten.');
          finalizedRecordedBytes = recordedBytes;
          if (recordedBlob.size !== finalizedRecordedBytes) throw new Error('Der finale Snapshot stimmt nicht mit der vom Recorder bestätigten Bytezahl überein.');
          settle(() => resolve(recordedBlob));
        } catch (error) {
          settle(() => reject(error instanceof Error ? error : new Error('Video-Zwischenspeicherung fehlgeschlagen.')));
          await chunkSink.abort();
        } finally {
          if (stopTimeoutId !== undefined) {
            window.clearTimeout(stopTimeoutId);
            stopTimeoutId = undefined;
          }
          releaseRecorderBuffers();
        }
      })();
    };
    recorder.onerror = (event) => {
      const error = (event as Event & { error?: Error }).error;
      failStopped(error ?? new Error('MediaRecorder ist während des Videoexports fehlgeschlagen.'));
      if (recorder.state === 'recording') requestRecorderStop();
      else releaseRecorderBuffers();
    };
  });
  void stopped.catch(() => undefined);
  const requestRecorderStop = () => {
    // Recorder.stop() and its timeout are single-shot. Abort, visibility,
    // watchdog and render-finally can race on iOS lifecycle transitions.
    if (stopRequested) return;
    stopRequested = true;
    if (recorder.state !== 'recording') {
      failStopped(new Error('MediaRecorder war vor dem kontrollierten Stop bereits inaktiv.'));
      releaseRecorderBuffers();
      return;
    }
    stopTimeoutId = window.setTimeout(() => {
      failStopped(new Error('MediaRecorder hat nach dem Stop-Aufruf kein stop-Event geliefert.'));
      releaseRecorderBuffers();
    }, 60_000);
    try { recorder.stop(); }
    catch (error) {
      failStopped(error instanceof Error ? error : new Error('MediaRecorder konnte nicht gestoppt werden.'));
      releaseRecorderBuffers();
    }
  };

  const stopForLifecycleChange = (reason: Error) => {
    if (lifecycleError) return;
    abortLifecycle(reason);
    if (!stoppedSettled) failStopped(reason);
    requestRecorderStop();
  };
  recorder.onstart = () => {
    if (stoppedSettled || stopRequested) return;
    const codecError = getRecordingMimeError(recorder.mimeType || '', requireMp4 && !convertWebmCpu, convertOpusAudio);
    if (codecError) stopForLifecycleChange(new Error(codecError));
  };
  stopRecorderForLifecycle = stopForLifecycleChange;
  if (renderSignal.aborted) stopForLifecycleChange(lifecycleError ?? abortError());

  // Watchdog beyond the 20-minute timeline limit; the timeline itself is validated above.
  const hardTimeoutId = window.setTimeout(() => {
    stopForLifecycleChange(new Error('Der Videoexport hat das 22-Minuten-Sicherheitszeitfenster überschritten und wurde abgebrochen.'));
  }, MAX_VIDEO_DURATION_SEC * 1000 + 120_000);

  // Timeline slots are distinct from painted and encoded frames.
  let frameIndex = 0;
  let paintedFrames = 0;
  let skippedFrames = 0;
  let renderError: unknown;
  let audioCarrier: ReturnType<typeof createContinuousAudioCarrier> | null = null;
  let playingSceneIndex = -1;
  const releaseImage = releaseSceneStill;
  const releaseVideo = (video: HTMLVideoElement) => {
    video.onerror = null;
    try { video.pause(); } catch { /* detached */ }
    try { video.removeAttribute('src'); video.load(); } catch { /* detached */ }
    videoDecodeSources.get(video)?.release();
    videoDecodeSources.delete(video);
  };
  type ScenePreload = {
    image: ReturnType<typeof createSceneMediaPreload<SceneStill>> | null;
    video: ReturnType<typeof createSceneMediaPreload<HTMLVideoElement>> | null;
  };
  const preloads = new Map<number, ScenePreload>();
  const finishSceneStill = createSceneStillFinisher(gradeImagePixels);
  const preloadScene = (index: number) => {
    if (index >= renderScenes.length || preloads.has(index)) return;
    const scene = renderScenes[index];
    const imageUrl = scene.imageUrl;
    const videoUrl = scene.videoUrl;
    preloads.set(index, {
      image: imageUrl ? createSceneMediaPreload(localSignal => loadFinishedSceneStill(
        scene, options.requireFullSceneClips === true, activeSignal => loadImage(imageUrl, activeSignal),
        finishSceneStill, localSignal, status => {
          if (status === 'budget' || status === 'unavailable') {
            mediaWarnings.push(`„${scene.title}“: Lokale technische Farbkorrektur nicht angewendet; Originalbild bleibt erhalten (${status === 'budget' ? 'Bildgröße/Exportbudget' : 'Canvas nicht verfügbar'}).`);
          }
        }), renderSignal, releaseImage) : null,
      video: videoUrl ? createSceneMediaPreload(localSignal => loadVideo(videoUrl, localSignal, reviewedClipBytes?.get(videoUrl)), renderSignal, releaseVideo) : null,
    });
  };

  try {
    // Prepare the first scene before starting the real-time audio/recorder clock.
    throwIfAborted();
    preloadScene(0);
    const first = preloads.get(0);
    if (first?.image || first?.video) {
      let initialTimeout: number | undefined;
      try {
        await Promise.race([
          Promise.all([first.image?.ready, first.video?.ready]),
          new Promise<void>(resolve => { initialTimeout = window.setTimeout(resolve, options.requireFullSceneClips && isImmutableProjectVideoArchive(renderScenes[0]?.videoUrl ?? '') ? 75_000 : 5000); }),
        ]);
      } finally {
        if (initialTimeout !== undefined) window.clearTimeout(initialTimeout);
      }
    }
    throwIfAborted();
    if (audioCtx && scheduledSources.length > 0) {
      if (audioCtx.state === 'suspended') {
        try {
          await awaitWithAbort(audioCtx.resume(), renderSignal);
        } catch (error) {
          if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw abortError();
          throw new Error('ZERO konnte die Audiospur nicht aktivieren. Bitte starte den Export erneut direkt über die Schaltfläche in Safari.');
        }
      }
      if (audioCtx.state !== 'running') {
        throw new Error('ZERO konnte die Audiospur nicht starten. Der Export wurde gestoppt, damit kein Video ohne den angeforderten Ton entsteht.');
      }
    }
    // Keep an existing audio destination active even between short voiceovers.
    // The muted carrier starts before the recorder and never creates an audio
    // track when every optional audio source was unavailable.
    throwIfAborted();
    if (audioCtx && audioDestination && hasAudioTrack) audioCarrier = createContinuousAudioCarrier(audioCtx, audioDestination);
    throwIfAborted();
    const paintFrame = prepareFramePainter();
    recorder.start(rawTotal >= 600 ? 5000 : 1000);
    throwIfAborted();
    const activeAudio = scheduledSources.length > 0 ? audioCtx ?? undefined : undefined;
    const { audioBaseTime, startMs, nowMs } = createVideoFrameClock(() => window.performance.now(), activeAudio);
    if (audioBaseTime !== undefined) {
      scheduleMix(audioBaseTime);
      stopAudioKeepAlive();
    }
    for (let sIdx = 0; sIdx < renderScenes.length; sIdx++) {
      throwIfAborted();
      const scene = renderScenes[sIdx];
      // Only the current/previous scene and one lookahead are retained.
      // At a scene boundary the recorder and audio must never wait for I/O.
      const preload = preloads.get(sIdx);
      const sceneImage = preload?.image?.take() ?? null;
      const sceneVideo = preload?.video?.take() ?? null;
      preloads.delete(sIdx);
      loadedImages[sIdx] = sceneImage;
      loadedVideos[sIdx] = sceneVideo;
      throwIfAborted();
      preloadScene(sIdx + 1);
      if (scene.imageUrl && !sceneImage) {
        if (options.requireSceneStills) throw new Error(`Montagebild „${scene.title}“ konnte nicht rechtzeitig dekodiert werden. Kein Storyboard-Ersatz.`);
        mediaWarnings.push(`Szenenbild „${scene.title}“ nicht rechtzeitig verfügbar – ZERO verwendet den lokalen Storyboard-Hintergrund.`);
      }
      if (options.requireFullSceneClips) {
        if (!sceneVideo) throw new Error(`Szenenclip „${scene.title}“ konnte nicht rechtzeitig dekodiert werden. Kein Storyboard-Ersatz.`);
        assertClipCoversScene(sceneVideo.duration, { ...scene, durationSec: Math.max(scene.durationSec, framePlan[sIdx].durationSec) });
        sceneVideo.loop = false;
      }
      if (scene.videoUrl && !sceneVideo) {
        mediaWarnings.push(`Szenenclip „${scene.title}“ nicht rechtzeitig verfügbar – ZERO verwendet Bild- oder Storyboard-Schnitt.`);
      }
      playingSceneIndex = sIdx;
      if (sceneVideo) {
        const onVideoFailure = () => {
          if (loadedVideos[sIdx] !== sceneVideo) return;
          loadedVideos[sIdx] = null;
          releaseVideo(sceneVideo);
          if (options.requireFullSceneClips) { stopForLifecycleChange(new Error(`Szenenclip „${scene.title}“ konnte nicht vollständig abgespielt werden.`)); return; }
          mediaWarnings.push(`Szenenclip „${scene.title}“ konnte nicht abgespielt werden – ZERO verwendet Bild- oder Storyboard-Schnitt.`);
        };
        sceneVideo.onerror = onVideoFailure;
        try {
          if (sceneVideo.currentTime !== 0) sceneVideo.currentTime = 0;
          // Safari may resolve play() late. Never block the frame/audio clock.
          void Promise.resolve(sceneVideo.play()).then(() => {
            if (playingSceneIndex !== sIdx || loadedVideos[sIdx] !== sceneVideo) {
              try { sceneVideo.pause(); } catch { /* detached */ }
            }
          }, onVideoFailure);
        } catch { onVideoFailure(); }
      }
      const sceneFrames = framePlan[sIdx].frameCount;
      const lastSceneFrame = frameIndex + sceneFrames - 1;

      for (let f = 0; f < sceneFrames; f++) {
        throwIfAborted();
        if (recorder.state !== 'recording') break;
        // The audio clock advances during a slow paint. Use the current timeline
        // slot for motion and subtitles instead of replaying expired frames.
        const selectedFrame = selectRealtimeFrame(startMs, frameIndex, lastSceneFrame, fps, nowMs());
        const skipped = selectedFrame - frameIndex;
        f += skipped;
        frameIndex = selectedFrame;
        skippedFrames += skipped;
        if (options.requireFullSceneClips && (!sceneVideo || loadedVideos[sIdx] !== sceneVideo || sceneVideo.readyState < 2 || (f / fps > 0.25 && sceneVideo.currentTime + 0.25 < f / fps))) {
          throw new Error(`Szenenclip „${scene.title}“ hat die Video-Timeline nicht eingehalten. Kein Ersatzexport.`);
        }
        paintFrame(sIdx, f, frameIndex);
        frameIndex++;
        paintedFrames++;
        if (frameIndex % 12 === 0 || f === sceneFrames - 1) {
          const pct = Math.min(98, Math.round(10 + (frameIndex / totalFrames) * 88));
          onProgress?.(pct, `Rendere Szene ${sIdx + 1}/ ${renderScenes.length}...`);
        }
        let remainingFrameMs = remainingFrameDelayMs(startMs, frameIndex, fps, nowMs());
        // Even when overdue, yield to canvas capture and browser media tasks.
        await waitForFrame(remainingFrameMs, renderSignal);
        if (activeAudio) {
          // A timer can wake before the next audio render quantum. Keep this
          // visual slot until that clock advances instead of painting ahead.
          while ((remainingFrameMs = remainingFrameDelayMs(startMs, frameIndex, fps, nowMs())) > 0.5) {
            await waitForFrame(Math.max(1, remainingFrameMs), renderSignal);
          }
        }
      }
      if (options.requireFullSceneClips && (!sceneVideo || loadedVideos[sIdx] !== sceneVideo || sceneVideo.currentTime + 0.25 < sceneFrames / fps)) throw new Error(`Szenenclip „${scene.title}“ wurde nicht bis zum geplanten Szenenende abgespielt.`);
      playingSceneIndex = -1;
      try { loadedVideos[sIdx]?.pause(); } catch { /* detached */ }
      // The previous scene is no longer needed after this scene's transition.
      // Release its decoder/source before moving further down the timeline.
      if (sIdx > 0) {
        const previousVideo = loadedVideos[sIdx - 1];
        if (previousVideo) {
          releaseVideo(previousVideo);
          loadedVideos[sIdx - 1] = null;
        }
        const previousImage = loadedImages[sIdx - 1];
        if (previousImage) {
          releaseImage(previousImage);
          loadedImages[sIdx - 1] = null;
        }
      }
    }
  } catch (error) {
    renderError = error;
  } finally {
    if (recorder.state === 'recording') requestRecorderStop();
    else if (!stoppedSettled && !stopRequested) {
      failStopped(new Error('MediaRecorder wurde vorzeitig beendet, bevor der Export abgeschlossen war.'));
      releaseRecorderBuffers();
    }
    playingSceneIndex = -1;
    for (const preload of preloads.values()) {
      preload.image?.dispose();
      preload.video?.dispose();
    }
    preloads.clear();
    loadedVideos.forEach((video) => { if (video) releaseVideo(video); });
    loadedImages.forEach((image) => { if (image) releaseImage(image); });
    loadedVideos.fill(null);
    loadedImages.fill(null);
    scheduledSources.forEach((source) => {
      try { source.stop(); } catch { /* already stopped */ }
      try { source.disconnect(); } catch { /* context may be closed */ }
    });
    scheduledSources.length = 0;
      sourceTimings.clear();
    audioCarrier?.dispose();
    stopAudioKeepAlive();
  }
  let blob: Blob;
  try {
    try { blob = await stopped; }
    catch (stopError) {
      await chunkSink.abort();
      if (stopTimeoutId !== undefined) {
        window.clearTimeout(stopTimeoutId);
        stopTimeoutId = undefined;
      }
      releaseRecorderBuffers();
      throw renderError ?? stopError;
    }
    throwIfAborted();
    if (renderError) throw renderError;
    if (frameIndex !== totalFrames || paintedFrames + skippedFrames !== totalFrames || paintedFrames === 0) {
      throw new Error(`Videoexport vorzeitig gestoppt: ${frameIndex} von ${totalFrames} Frames der Timeline erreicht. Bitte ZERO im Vordergrund geöffnet lassen und erneut versuchen.`);
    }
    if (skippedFrames > 0) {
      mediaWarnings.push(`Bildrate: ${skippedFrames} von ${totalFrames} geplanten Bildpositionen wegen Renderverzögerungen übersprungen; Audio- und Untertitelzeitachse beibehalten.`);
    }
    if (blob.size === 0) {
      throw new Error('Der Videoexport hat keine Videodaten erzeugt. Bitte erneut versuchen.');
    }
    if (blob.size > MAX_VIDEO_EXPORT_BYTES || blob.size !== finalizedRecordedBytes) {
      throw new Error('Die fertige Videodatei überschreitet das 220-MiB-Limit oder stimmt nicht mit der aufgezeichneten Bytezahl überein.');
    }
    // The byte-level container signature is authoritative. Some Safari/WebView
    // builds expose an empty negotiated MIME type for the default recorder.
    let actualMimeType = await detectRecordedContainer(blob, renderSignal);
    if (convertWebmCpu) {
      if (actualMimeType !== 'video/webm') throw new Error('Der CPU-Zwischenschnitt ist kein WebM.');
      onProgress?.(98, 'ZERO konvertiert den Zwischenschnitt auf dem eigenen CPU-Server in MP4...');
      blob = await convertRecordedWebmOnOwnServer(blob, renderDuration, hasAudioTrack, renderSignal);
      actualMimeType = await detectRecordedContainer(blob, renderSignal);
    }
    throwIfAborted();
    if (requireMp4 && actualMimeType !== 'video/mp4') {
      throw new Error('Safari hat keinen echten MP4-Container erzeugt. ZERO gibt diese Datei nicht als iPhone-MP4 aus; bitte iOS aktualisieren und erneut versuchen.');
    }
    let inspectedMp4Tracks: Mp4TrackPresence | undefined;
    if (convertOpusAudio) {
      if (actualMimeType !== 'video/mp4') throw new Error('Die Zwischenaufnahme ist kein MP4.');
      const resolved = await ensureRecordedMp4Aac(blob, renderSignal, async (source, signal) => {
        onProgress?.(98, 'ZERO wandelt die Sprecher-Tonspur lokal in AAC um...');
        const { exportMp4WithAac } = await import('./browserAacExport.ts');
        throwIfAborted();
        return exportMp4WithAac(source, signal);
      });
      throwIfAborted();
      blob = resolved.blob;
      inspectedMp4Tracks = resolved.tracks;
    }
    // Local montage only: streaming WebM may omit Duration. Confirm its
    // recorded packet clock before inserting metadata; never relax decoding.
    if (options.requireSceneStills && actualMimeType === 'video/webm') {
      blob = await finalizeMontageWebm(blob.slice(0, blob.size, actualMimeType), renderDuration, hasAudioTrack, renderSignal);
      throwIfAborted();
    }
    let actualAudioTrack = hasAudioTrack;
    let audioTrackMetadataVerified = false;
    let videoPresentationStartSec: number | undefined;
    let videoPresentationEndSec: number | undefined;
    const allowRecorderLeadIn = !convertWebmCpu;
    if (actualMimeType === 'video/mp4') {
      const tracks = inspectedMp4Tracks ?? await inspectMp4Tracks(blob, renderSignal);
      throwIfAborted();
      if (!tracks.hasVideoTrack || !tracks.hasVideoSamples) {
        throw new Error('Das erzeugte MP4 enthält keinen nachweisbaren Videotrack. ZERO gibt die Datei nicht als fertigen Export aus.');
      }
      if (hasAudioTrack && (!tracks.hasAudioTrack || !tracks.hasAudioSamples)) {
        throw new Error('Die Audiospur wurde angefordert, aber Safari hat keine Audio-Samples in das fertige MP4 gemuxt. Bitte Export erneut versuchen oder Audiospur prüfen.');
      }
      actualAudioTrack = tracks.hasAudioTrack;
      const timeline = await inspectMp4Timeline(blob, renderSignal, { allowRecorderLeadIn });
      throwIfAborted();
      assertMp4TimelineMatches(timeline, renderDuration, hasAudioTrack);
      videoPresentationStartSec = timeline.video.presentationStartSec;
      videoPresentationEndSec = timeline.video.presentationEndSec;
      audioTrackMetadataVerified = true;
    }

    // Container/codec structure is not a decoder test. Decode actual frames
    // through Safari's media element before handing a shareable URL to the UI.
    // A recorder may omit a MIME type. Keep the validated type on the Blob
    // itself so Safari's decoder and download fallback receive typed media.
    if (blob.type !== actualMimeType) blob = blob.slice(0, blob.size, actualMimeType);
    const decoded = await verifyBrowserVideoDecode(blob, renderDuration, renderSignal, {
      videoPresentationStartSec, videoPresentationEndSec,
    });
    try {
      throwIfAborted();
      if (decoded.width !== width || decoded.height !== height) {
        throw new Error(`Der Browser meldet ${decoded.width} × ${decoded.height} statt der geplanten ${width} × ${height} Pixel.`);
      }
      onProgress?.(100, 'Video im Browser decodiert und geprüft');
      throwIfAborted();
      return {
        videoUrl: decoded.videoUrl,
        mimeType: actualMimeType,
        blob,
        durationSec: renderDuration,
        sizeBytes: blob.size,
        hasAudioTrack: actualAudioTrack,
        audioTrackMetadataVerified,
        videoDecodeVerified: true,
        audioPlaybackVerified: false,
        browserAudioTrackDetected: decoded.audioTrackDetected,
        mediaWarnings,
        ...(options.requireFullSceneClips ? { fullSceneClipsUsed: true } : {}),
        ...(sourceClipProvenance ? { sourceClipProvenance } : {}),
        ...(sourceAudioProvenance ? { sourceAudioProvenance } : {}),
        ...(verifiedMusicSource && actualAudioTrack ? {verifiedMusicSource} : {}),
        subtitleSrt: videoSubtitlesToSrt(subtitleCues, fps),
        ...(actualMimeType === 'video/mp4' ? { mp4Recovery: { width, height, allowRecorderLeadIn, useVideoPresentationEnd: videoPresentationEndSec !== undefined } } : {}),
      };
    } catch (error) {
      URL.revokeObjectURL(decoded.videoUrl);
      throw error;
    }
  } finally {
    window.clearTimeout(hardTimeoutId);
    if (stopTimeoutId !== undefined) window.clearTimeout(stopTimeoutId);
    removeLifecycleListeners();
    releaseRecorderBuffers();
    finalStream.getTracks().forEach((track) => { try { track.stop(); } catch { /* already ended */ } });
    if (audioCtx) await audioCtx.close().catch(() => {});
    // Release the potentially large 720p/1080p backing store on success and
    // on every post-recording failure, including invalid container signatures.
    releaseCanvas();
  }
}
