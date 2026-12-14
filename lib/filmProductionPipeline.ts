import { resolveAuthoredSceneTimings } from './authoredScenePlan.ts';
import { productionExportAspect, productionExportResolution } from './productionSpecification.ts';
import { VIDEO_EXPORT_FPS, confirmPersistedVideoFramePlan, assertReportedVideoFrameDuration } from './videoFramePlan.ts';
import { assertPersistedSceneMedia, productionProjectIdentity, samePreparedScene, sameSceneVoice } from '../src/zero/compiler/persistedSceneContract.ts';
import { compileProductionGraph, resolveProductionVisuals, MAX_PRODUCTION_SECONDS } from './productionGraph.ts';
import { sceneSpeechIdentity, sceneSpeechText } from './sceneSpeech.ts';
import { MAX_VIDEO_EXPORT_BYTES } from './videoValidation.ts';
import { prepareVoiceSceneTiming } from './voiceScenePlanning.ts';
import { assignMatchingProjectMedia } from './productionMedia.ts';
import type { VoiceModelPreference } from './autoVoiceAssets.ts';
import type { CastTimeline } from './castTimeline.mjs';
import { prepareProductionVoiceovers } from './filmVoicePreparation.ts';
import { ltx23ClipDuration, MAX_LTX_SCENE_DURATION_SEC, type ClipPreparationCounts } from './fullSceneClips.ts';
import type { FilmScene, StudioProject } from '../src/types/zero.ts';
import type { VideoRenderResult } from './localVideoCompositor.ts';
import { readSourceAudioProvenance, type SourceAudioProvenance, type AudioByteIdentity } from './directorExportResume.mjs';
import { reviewDirectorScore, type DirectorScoreSource } from './directorScore.ts';
import { projectScorePlan, SCORE_MODEL } from '../src/zero/studio/directorScore.ts';
import { sameAudioByteIdentity } from './sourceAudioProvenance.ts';

export const FILM_PRODUCTION_MAX_DURATION_SEC = MAX_PRODUCTION_SECONDS;
export const FILM_PRODUCTION_DEFAULT_DURATION_SEC = 80;
export const FILM_PRODUCTION_MAX_WAN_CLIPS = 3;

export interface FilmProductionProgress {
  percent: number;
  label: string;
  stage: 'script' | 'images' | 'voiceover' | 'video' | 'saving' | 'rendering' | 'complete';
}

export interface FilmProductionPipelineServices {
  createDraft(signal?: AbortSignal): Promise<{
    project: StudioProject;
    imageGenerationWarnings?: string[];
    /** Resume preflight found archived or reserved clip work. Keep exact saved timing. */
    preserveClipTiming?: boolean;
    /** A verified completed source cut is being rebuilt without new media. */
    exactArchivedRecovery?: boolean;
    /** Verified historical source-audio manifest for a read-only rebuild. */
    exactSourceAudio?: SourceAudioProvenance;
    /** A corrupt completed storyboard may only reuse its confirmed score. */
    expectedScoreSource?: AudioByteIdentity;
  }>;
  voiceWorkKey?(scene: FilmScene): string | undefined;
  generateVoiceover?(scene: FilmScene, signal?: AbortSignal): Promise<{ audioDataUrl: string; modelUsed?: string; castTimeline?: CastTimeline }>;
  stopVoiceoversAfterError?(error: unknown): boolean;
  validateVoiceover?(url: string, signal?: AbortSignal): Promise<boolean>;
  requireVoiceover?: boolean;
  /** Explicit narrator choice must not reuse recordings of a different model. */
  preferredVoice?: VoiceModelPreference;
  resumeSavedProject?: boolean;
  /** Optional local measurement of existing audio before the revised timeline is saved. */
  measureVoiceDuration?(url: string, signal?: AbortSignal): Promise<number>;
  /** Returns a temporary browser object URL for a completed 5-second Wan MP4, or null when unavailable. */
  generateVideoClip?(scene: FilmScene, projectId: string, onProgress: (label: string) => void, signal?: AbortSignal): Promise<string | null>;
  /** Must confirm durable server persistence before a generated clip is used in the render. */
  saveVideoClip?(projectId: string, sceneId: string, blob: Blob, signal?: AbortSignal): Promise<{ serverPersisted: boolean }>;
  /** Strict mode: every scene must have its own archived full-duration generated clip. */
  prepareFullClips?(project: StudioProject, onProgress: (completed: number, total: number, counts?: ClipPreparationCounts) => void, signal?: AbortSignal): Promise<ReadonlyMap<string, string>>;
  /** Optional, read-only archive for a local cut of an existing episode. */
  loadArchivedClips?(project: StudioProject, signal?: AbortSignal): Promise<ReadonlyMap<string, string>>;
  /** Render a different soundtrack for an existing cut without writing project data. */
  preserveProject?: boolean;
  savePartialVoiceovers?(projectId: string, scenes: FilmScene[], signal?: AbortSignal): Promise<void>;
  saveVoiceCheckpoint?(projectId: string, scene: FilmScene, signal?: AbortSignal): Promise<boolean | void>;
  prepareScore?(project: StudioProject, signal?: AbortSignal): Promise<StudioProject>;
  saveProject(projectId: string, scenes: FilmScene[], signal?: AbortSignal): Promise<StudioProject>;
  /** Optional fresh archive/revision proof after a long render, before publication. */
  confirmRenderedProject?(project: StudioProject, clips: ReadonlyMap<string, string>, signal?: AbortSignal): Promise<void>;
  renderVideo(
    project: StudioProject,
    onProgress: (percent: number, label: string) => void,
    signal?: AbortSignal,
    requiredScore?: DirectorScoreSource,
  ): Promise<VideoRenderResult>;
}

export interface FilmProductionPipelineResult {
  project: StudioProject;
  video: VideoRenderResult;
  warnings: string[];
  imagesReady: number;
  voiceoversReady: number;
}

/**
 * Runs one complete, browser-driven episode production without changing the
 * database schema: create the director draft, add available free-tier voices,
 * persist the scene assets, then render the <=20-minute master locally.
 *
 * Provider selection and billing enforcement stay inside the existing API
 * endpoints. A failed free provider is reported; this coordinator never
 * invents a paid fallback.
 */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('ZERO-Produktion wurde abgebrochen.', 'AbortError');
}

export async function runAutonomousFilmProduction(
  services: FilmProductionPipelineServices,
  onProgress?: (progress: FilmProductionProgress) => void,
  signal?: AbortSignal,
): Promise<FilmProductionPipelineResult> {
  throwIfAborted(signal);
  onProgress?.({ percent: 3, label: 'ZERO erstellt Drehbuch und Szenenplan...', stage: 'script' });
  throwIfAborted(signal);
  const draft = await services.createDraft(signal);
  throwIfAborted(signal);
  const project = draft.project;
  if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
    throw new Error('ZERO hat keinen gültigen Szenenplan geliefert.');
  }

  // Compile the actual saved/drafted timeline before requesting missing voices
  // or clips. This does not grant provider access or establish archive validity.
  const productionMode = services.prepareFullClips ? 'full-clips' : services.loadArchivedClips ? 'archive-cut' : 'storyboard';
  compileProductionGraph(project.scenes, productionMode);
  const exactArchivedRecovery = draft.exactArchivedRecovery === true;
  if (exactArchivedRecovery && (!services.prepareFullClips || !services.confirmRenderedProject || !services.resumeSavedProject ||
      !project.ownerId || !['Schnittbereit','Exportiert'].includes(project.status))) {
    throw new Error('Gesicherter Schnitt kann nicht ohne bestaetigte Archiv- und Projektgrenzen wiederhergestellt werden.');
  }
  const exactSourceAudio = readSourceAudioProvenance(draft.exactSourceAudio, project.id);
  if (draft.exactSourceAudio !== undefined && (!exactArchivedRecovery || !exactSourceAudio)) {
    throw new Error('Gesicherte Tonspur-Provenienz passt nicht zum Archivauftrag. Kein automatischer Neuauftrag.');
  }
  const preserveProject = Boolean(services.preserveProject || exactArchivedRecovery);
  const expectedProjectIdentity = productionProjectIdentity(project);
  const expectedProjectId = project.id;
  const expectedOwnerId = project.ownerId;
  let requiredScore: DirectorScoreSource | undefined;
  if (project.directorInput?.localScore !== undefined) {
    projectScorePlan(project);
    if (services.prepareFullClips) throw Error('Lokale Filmmusik gehört nicht zum vollständigen KI-Clip-Modus.');
    // Alternate narration is a read-only render. Verify the archived score
    // before any further voice work, never invoke the score write service.
    if (preserveProject || draft.expectedScoreSource || project.assets.some(item=>item.type==='music'||item.modelId===SCORE_MODEL)) requiredScore = await reviewDirectorScore(project,signal);
  }
  if (draft.expectedScoreSource !== undefined && !sameAudioByteIdentity(requiredScore?.identity,draft.expectedScoreSource)) throw Error('Bestätigte Musikquelle wurde geändert. Kein automatischer Neuauftrag.');
  throwIfAborted(signal);

  const warnings = (draft.imageGenerationWarnings ?? []).filter(
    (warning): warning is string => typeof warning === 'string' && warning.trim().length > 0,
  );
  const assignedMedia = exactArchivedRecovery ? {scenes: project.scenes.map(scene => ({...scene}))}
    : assignMatchingProjectMedia(project.scenes, project.assets ?? [], services.preferredVoice);
  let imagesReady = assignedMedia.scenes.filter((scene) => Boolean(scene.imageUrl)).length;
  if (!services.prepareFullClips && !services.loadArchivedClips && imagesReady < project.scenes.length && warnings.length === 0) {
    warnings.push('Nicht alle Szenen besitzen ein KI-Bild. ZERO verwendet für fehlende Bilder den grafischen Storyboard-Schnitt.');
  }

  onProgress?.({
    percent: 25,
    label: `${imagesReady}/${project.scenes.length} Szenenbilder verfügbar`,
    stage: 'images',
  });

  const preparedVoice = await prepareProductionVoiceovers(project, assignedMedia.scenes, {
    generate: exactArchivedRecovery ? undefined : services.generateVoiceover,
    voiceWorkKey: services.voiceWorkKey,
    stopAfterError: services.stopVoiceoversAfterError,
    validate: services.validateVoiceover,
    saveCheckpoint: services.saveVoiceCheckpoint ? (id, scene, activeSignal) => services.saveVoiceCheckpoint!(id, scene, activeSignal) : undefined,
    savePartialVoiceovers: services.savePartialVoiceovers ? (id, scenes, activeSignal) => services.savePartialVoiceovers!(id, scenes, activeSignal) : undefined,
    requireVoiceover: services.requireVoiceover,
    preserveProject,
    signal,
    onGenerate: (scene, index, total) => onProgress?.({
      percent: 28 + Math.round(((index + 1) / total) * 32),
      label: `ZERO erzeugt Voiceover für Szene ${scene.index}/${total}...`,
      stage: 'voiceover',
    }),
  });
  const scenes: FilmScene[] = preparedVoice.scenes;
  if (exactArchivedRecovery && scenes.some((scene, index) => !samePreparedScene(project.scenes[index], scene))) {
    throw new Error('Gespeicherte Tonspur oder Szene ist nicht unveraendert verwendbar. Kein automatischer Neuauftrag.');
  }
  warnings.push(...preparedVoice.warnings);
  let voiceoversReady = preparedVoice.voiceoversReady;
  if (preparedVoice.work.reused) {
    onProgress?.({ percent: 60, label: `${preparedVoice.work.reused} gleichartige Erzähleraufnahmen ohne weitere Synthese zugeordnet.`, stage: 'voiceover' });
    throwIfAborted(signal);
  }

  let plannedScenes = scenes;
  const resumePreparedTimeline = services.resumeSavedProject && (project.status === 'Schnittbereit' || exactArchivedRecovery);
  const narrationChanged = scenes.some((scene, index) => !sameSceneVoice(scene, project.scenes[index]));
  const strict = Boolean(services.prepareFullClips);
  const authoredTiming = strict && project.directorInput?.idea ? resolveAuthoredSceneTimings(project.directorInput.idea, project.targetDurationSec, MAX_LTX_SCENE_DURATION_SEC) : undefined;
  const preserveClipTiming = strict && (exactArchivedRecovery || Boolean(authoredTiming) || services.resumeSavedProject && draft.preserveClipTiming === true);
  if (preserveClipTiming && narrationChanged) warnings.push(authoredTiming ? 'Ausdrueckliche Szenendauern bleiben erhalten. Sprecheraufnahmen muessen vollstaendig in diese Szenen passen.' : 'Begonnene KI-Clips: gespeicherte Schnittgrenzen bleiben erhalten. Neue Sprecheraufnahmen m\u00fcssen vollst\u00e4ndig in diese Szenen passen.');
  if (!preserveClipTiming && services.measureVoiceDuration && !services.loadArchivedClips && (!resumePreparedTimeline || narrationChanged) && scenes.some(scene => Boolean(scene.audioDataUrl))) {
    throwIfAborted(signal);
    onProgress?.({ percent: 60, label: 'ZERO stimmt Szenendauer und Sprecheraufnahmen ab...', stage: 'voiceover' });
    throwIfAborted(signal);
    const planned = await prepareVoiceSceneTiming(scenes, services.measureVoiceDuration, signal, strict ? MAX_LTX_SCENE_DURATION_SEC : undefined);
    throwIfAborted(signal);
    plannedScenes = planned.scenes;
    warnings.push(...planned.warnings);
  }
  compileProductionGraph(plannedScenes, productionMode);
  if (strict) plannedScenes.forEach(scene => ltx23ClipDuration(scene.durationSec));

  // Generate no more than three Wan shots per episode. Worker-side daily and
  // concurrency gates remain authoritative; this is an additional client cap.
  const renderScenes: FilmScene[] = plannedScenes.map((scene) => ({ ...scene }));
  const temporaryClipUrls: string[] = [];
  let renderedVideo: VideoRenderResult | null = null;
  let preserveRenderedVideo = false;
  try {
    if (services.generateVideoClip && !services.prepareFullClips && !services.loadArchivedClips) {
      const candidates = renderScenes.slice(0, FILM_PRODUCTION_MAX_WAN_CLIPS);
      let stopWanAfterFailure = false;
      for (let index = 0; index < candidates.length; index += 1) {
        throwIfAborted(signal);
        if (stopWanAfterFailure) break;
        const scene = candidates[index];
        onProgress?.({
          percent: 60 + Math.round(((index + 1) / candidates.length) * 8),
          label: `ZERO generiert KI-Videoclip ${index + 1}/${candidates.length}...`,
          stage: 'video',
        });
        try {
          throwIfAborted(signal);
          const videoUrl = await services.generateVideoClip(scene, project.id, (label) => {
            onProgress?.({ percent: 60 + Math.round(((index + 0.5) / candidates.length) * 8), label, stage: 'video' });
          }, signal);
          if (videoUrl?.startsWith('blob:')) temporaryClipUrls.push(videoUrl);
          throwIfAborted(signal);
          if (videoUrl) {
            if (!videoUrl.startsWith('blob:')) throw new Error('Der Worker-Clip muss als temporäre lokale Blob-URL bereitgestellt werden.');
            if (!services.saveVideoClip) throw new Error('ProjectMediaService ist nicht verfügbar; der KI-Clip wird nicht ohne dauerhafte Speicherung verwendet.');
            const clipResponse = await fetch(videoUrl, { signal });
            if (!clipResponse.ok) throw new Error('Der temporäre Wan-Clip konnte vor der Speicherung nicht gelesen werden.');
            const clipBlob = await clipResponse.blob();
            throwIfAborted(signal);
            const savedClip = await services.saveVideoClip(project.id, scene.id, clipBlob, signal);
            throwIfAborted(signal);
            if (savedClip.serverPersisted !== true) {
              throw new Error('Dauerhafte Serverspeicherung des Wan-Clips wurde nicht bestätigt; ZERO verwendet den Storyboard-Schnitt.');
            }
            renderScenes[index] = { ...scene, videoUrl };
          } else {
            warnings.push(`Szene ${scene.index}: kein KI-Videoclip verfügbar. ZERO verwendet den lokalen Storyboard-Schnitt.`);
          }
        } catch (error) {
          // Defer abort propagation until the cleanup finally below, so every
          // temporary clip URL already created is revoked before returning.
          throwIfAborted(signal);
          stopWanAfterFailure = true;
          const detail = error instanceof Error ? error.message : 'Unbekannter Wan-Worker-Fehler';
          warnings.push(`Szene ${scene.index}: KI-Videoclip nicht verfügbar – ${detail}. ZERO verwendet den lokalen Storyboard-Schnitt.`);
        }
      }
      if (renderScenes.length > FILM_PRODUCTION_MAX_WAN_CLIPS) {
        warnings.push(`Wan-Limit: maximal ${FILM_PRODUCTION_MAX_WAN_CLIPS} KI-Clips pro Episode; übrige Szenen werden lokal als Storyboard geschnitten.`);
      }
    }

    throwIfAborted(signal);
    onProgress?.({
      percent: 69,
      label: preserveProject ? 'ZERO bereitet die Tonspur für diesen Export vor …' : 'Sichere Szenen und verfügbare Sprachaufnahmen...',
      stage: 'saving',
    });
    throwIfAborted(signal);
    // Never persist browser blob: URLs: they are ephemeral and invalid after reload.
    const persistedScenes = renderScenes.map(({ videoUrl: _temporaryVideoUrl, ...scene }) => scene);
    // Capture the intended speech before handing scenes to persistence. A
    // returned audio URL alone does not establish that the selected recording
    // or its matching text survived the save operation.
    const expectedSpeech = persistedScenes.map(scene => ({
      text: sceneSpeechText(scene), identity: sceneSpeechIdentity(scene), subtitle: scene.subtitleText?.trim() || '', audio: scene.audioDataUrl,
    }));
    // A resumed cut with unchanged scene data already has a confirmed timeline.
    // Re-saving it creates another revision and can re-normalize its durations.
    const unchangedCut = resumePreparedTimeline && persistedScenes.length === project.scenes.length &&
      persistedScenes.every((scene, index) => samePreparedScene(project.scenes[index], scene));
    // Keep the intended cut independent of mutable service DTOs. Copy only
    // scene metadata and nested records; media strings remain shared values.
    const scenesForSave = () => persistedScenes.map(scene => ({
      ...scene, characterIds: [...scene.characterIds],
      speechTurns: scene.speechTurns?.map(turn => ({ ...turn })),
      // Cast clocks contain mutable nested sample spans. Copy the metadata,
      // not the potentially large immutable audio URL, across the save boundary.
      voiceover: scene.voiceover ? structuredClone(scene.voiceover) : undefined,
    }));
    let savedProject: StudioProject = preserveProject ? { ...project, scenes: persistedScenes }
      : unchangedCut ? project : await services.saveProject(expectedProjectId, scenesForSave(), signal);
    throwIfAborted(signal);
    if (!savedProject || savedProject.id !== expectedProjectId) {
      throw new Error('Die Serverspeicherung hat ein anderes Filmprojekt bestätigt. ZERO stoppt vor dem Export.');
    }
    if (expectedOwnerId !== undefined && savedProject.ownerId !== expectedOwnerId) {
      throw new Error('Die Serverspeicherung hat den Eigentümer des Filmprojekts verändert. ZERO stoppt vor dem Export.');
    }
    if (productionExportAspect(savedProject.productionSpecification) !== productionExportAspect(project.productionSpecification) ||
        productionExportResolution(savedProject.productionSpecification) !== productionExportResolution(project.productionSpecification)) {
      throw new Error('Das gespeicherte Ausgabeformat weicht vom geplanten Export ab. ZERO stoppt vor der Clip-Produktion.');
    }
    if (productionProjectIdentity(savedProject) !== expectedProjectIdentity) {
      throw new Error('Der gespeicherte Produktionsauftrag (Regie, Figuren, Modellwahl oder Freigaben) wurde verändert. ZERO stoppt vor der Clip-Produktion.');
    }
    if (!Array.isArray(savedProject.scenes) || savedProject.scenes.length !== persistedScenes.length) {
      throw new Error('Die Serverspeicherung hat nicht alle Filmszenen bestätigt. ZERO stoppt vor dem Export, damit kein unvollständiger Film entsteht.');
    }
    const savedSceneIds = savedProject.scenes.map((scene) => scene.id);
    const expectedSceneIds = persistedScenes.map((scene) => scene.id);
    if (savedSceneIds.some((id, index) => id !== expectedSceneIds[index] || savedProject.scenes[index].index !== persistedScenes[index].index)) {
      throw new Error('Die gespeicherte Szenenreihenfolge stimmt nicht mit dem Drehbuch überein. ZERO stoppt vor dem Export.');
    }
    const savedDuration = savedProject.scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
    const expectedDuration = persistedScenes.reduce((sum, scene) => sum + scene.durationSec, 0);
    if (savedDuration > FILM_PRODUCTION_MAX_DURATION_SEC) {
      throw new Error(`Gespeicherte Szenen überschreiten das 20-Minuten-Limit (${savedDuration}s).`);
    }
    if (!Number.isFinite(savedDuration) || Math.abs(savedDuration - expectedDuration) > 0.001) {
      throw new Error(`Die Serverspeicherung hat die Filmlänge verändert (${expectedDuration}s angefordert, ${savedDuration}s gespeichert). ZERO stoppt vor dem Export.`);
    }

    if (savedProject.scenes.some((scene, index) => !Number.isFinite(scene.durationSec) || scene.durationSec <= 0 ||
        Math.abs(scene.durationSec - persistedScenes[index].durationSec) > 0.001)) {
      throw new Error('Die Serverspeicherung hat einzelne Szenendauern verändert. ZERO stoppt vor dem Export, damit Sprecher und Bilder synchron bleiben.');
    }
    for (let index = 0; index < persistedScenes.length; index++) {
      const saved = savedProject.scenes[index];
      const expected = expectedSpeech[index];
      if (sceneSpeechText(saved) !== expected.text || (saved.subtitleText?.trim() || '') !== expected.subtitle) {
        throw new Error(`Sprechertext oder Untertitel in „${saved.title}“ wurden bei der Speicherung verändert. ZERO stoppt vor dem Export.`);
      }
      if (sceneSpeechIdentity(saved) !== expected.identity) {
        throw new Error(`Sprecherrolle, Stimmenzuordnung oder Aufnahmeverknüpfung in „${saved.title}“ wurde bei der Speicherung verändert. ZERO stoppt vor dem Export.`);
      }
      if (saved.audioDataUrl && saved.audioDataUrl !== expected.audio) {
        throw new Error(`Sprecheraufnahme in „${saved.title}“ wurde bei der Speicherung verändert. ZERO stoppt vor dem Export.`);
      }
      assertPersistedSceneMedia(persistedScenes[index], saved, strict);
      if (expected.audio && !saved.audioDataUrl) {
        warnings.push(`Szene ${persistedScenes[index].index}: Sprachaufnahme wurde nicht gespeichert – der Export verwendet die bestätigten Szenendaten.`);
      }
    }
    imagesReady = savedProject.scenes.filter(scene => Boolean(scene.imageUrl)).length;
    if (!services.prepareFullClips && persistedScenes.some((scene, index) => scene.imageUrl && !savedProject.scenes[index].imageUrl)) {
      warnings.push('Einige Szenenbilder wurden nicht gespeichert. ZERO verwendet für diese Szenen den lokalen Storyboard-Schnitt.');
    }
    voiceoversReady = savedProject.scenes.filter(scene => Boolean(scene.audioDataUrl)).length;
    if (services.requireVoiceover && savedProject.scenes.some((scene, index) => expectedSpeech[index].audio && !scene.audioDataUrl)) {
      throw new Error('Der Server hat die Sprecheraufnahmen nicht vollständig gespeichert.');
    }

    if (savedProject.directorInput?.localScore !== undefined) {
      onProgress?.({percent:69,label:'ZERO prüft die lokale Filmmusik im Projekt …',stage:'saving'});
      if (!requiredScore && !preserveProject) {
        if (!services.prepareScore || strict) throw Error('Gespeicherte Filmmusik kann nicht bestätigt werden.');
        const scored = await services.prepareScore(savedProject,signal);
        throwIfAborted(signal);
        if (scored.id !== savedProject.id || scored.ownerId !== expectedOwnerId || scored.version !== savedProject.version ||
            scored.targetDurationSec !== savedProject.targetDurationSec || scored.status !== savedProject.status ||
            productionProjectIdentity(scored) !== expectedProjectIdentity ||
            scored.scenes.length !== savedProject.scenes.length || scored.scenes.some((scene,i)=>!samePreparedScene(scene,savedProject.scenes[i]))) throw Error('Musik und gespeicherter Schnitt stimmen nicht überein.');
        savedProject = scored;
      }
      const confirmed = await reviewDirectorScore(savedProject,signal);
      if (requiredScore && (confirmed.url !== requiredScore.url || !sameAudioByteIdentity(confirmed.identity,requiredScore.identity))) throw Error('Gespeicherte Filmmusik wurde während des Exports verändert.');
      requiredScore = confirmed;
    }

    // Persistence is an external boundary: revalidate strict limits before any clip request.
    const confirmedGraph = compileProductionGraph(savedProject.scenes, productionMode);
    const confirmedFrameDuration = confirmPersistedVideoFramePlan(
      persistedScenes.map(scene => scene.durationSec), savedProject.scenes.map(scene => scene.durationSec),
    );
    if (strict) savedProject.scenes.forEach(scene => ltx23ClipDuration(scene.durationSec));

    let clipCounts: ClipPreparationCounts | undefined;
    const clipsBySceneId: ReadonlyMap<string, string | undefined> = services.prepareFullClips
      ? await services.prepareFullClips(savedProject, (completed, total, counts) => {
        clipCounts = counts;
        onProgress?.({
          percent: 70 + Math.round(10 * completed / Math.max(1, total)),
          label: `${completed}/${total} vollständige KI-Szenenclips archiviert` + (counts ? ` · ${counts.reused} wiederverwendet, ${counts.newlyArchived} neu archiviert` : ''), stage: 'video',
        });
      }, signal)
      : services.loadArchivedClips
        ? await services.loadArchivedClips(savedProject, signal)
        : new Map(renderScenes.map(scene => [scene.id, scene.videoUrl]));
    throwIfAborted(signal);
    const visualPlan = resolveProductionVisuals(confirmedGraph, savedProject.id, clipsBySceneId);
    const renderClipsBySceneId = visualPlan.clips;
    if (services.loadArchivedClips && !strict && visualPlan.localCount) {
      warnings.push(`${visualPlan.localCount} von ${savedProject.scenes.length} Szenen wurden für den lokalen Schnitt ohne Archivclip vorbereitet.`);
    }
    const renderStart = strict ? 80 : 70;
    onProgress?.({ percent: renderStart, label: 'ZERO schneidet den finalen Film …', stage: 'rendering' });
    const projectForRender: StudioProject = {
      ...savedProject,
      scenes: savedProject.scenes.map(({ videoUrl, ...scene }) => ({
        ...scene,
        videoUrl: renderClipsBySceneId.get(scene.id) ?? (services.loadArchivedClips ? undefined : videoUrl),
      })),
    };
    const reportRenderProgress = (percent: number, label: string) => {
      if (signal?.aborted) return;
      onProgress?.({
        percent: Math.min(98, renderStart + Math.round(Math.max(0, Math.min(100, percent)) * (98 - renderStart) / 100)),
        label,
        stage: 'rendering',
      });
    };
    const scoreForRender = () => requiredScore ? {url:requiredScore.url,identity:{...requiredScore.identity}} : undefined;
    let video: VideoRenderResult;
    try {
      throwIfAborted(signal);
      video = await services.renderVideo(projectForRender, reportRenderProgress, signal, scoreForRender());
    } catch (clipRenderError) {
      throwIfAborted(signal);
      if (strict || temporaryClipUrls.length === 0) throw clipRenderError;
      const detail = clipRenderError instanceof Error ? clipRenderError.message : 'KI-Clip konnte nicht dekodiert werden.';
      warnings.push(`KI-Clip-Wiedergabe fehlgeschlagen – ${detail}. ZERO rendert erneut mit lokalem Storyboard-Schnitt.`);
      onProgress?.({ percent: 70, label: 'KI-Clip nicht kompatibel – wechsle zum lokalen Storyboard-Schnitt...', stage: 'rendering' });
      const storyboardProject: StudioProject = {
        ...savedProject,
        scenes: savedProject.scenes.map(({ videoUrl: _temporaryVideoUrl, ...scene }) => scene),
      };
      throwIfAborted(signal);
      video = await services.renderVideo(storyboardProject, reportRenderProgress, signal, scoreForRender());
    }
    renderedVideo = video;
    if (exactSourceAudio && (JSON.stringify(readSourceAudioProvenance(video.sourceAudioProvenance, expectedProjectId)) !== JSON.stringify(exactSourceAudio) ||
        ((exactSourceAudio.voices.length > 0 || exactSourceAudio.music) && !video.hasAudioTrack))) {
      throw new Error('Wiederhergestellter Schnitt hat keinen passenden Tonspur-Nachweis. Kein Export freigegeben.');
    }
    if (strict && video.fullSceneClipsUsed !== true) throw new Error('Vollständige Clip-Wiedergabe wurde vom Renderer nicht bestätigt. Kein KI-Clip-Export freigegeben.');
    if (requiredScore && (!video.hasAudioTrack || !sameAudioByteIdentity(video.verifiedMusicSource,requiredScore.identity))) throw Error('Der MP4-Export hat die bestätigte Musikspur nicht nachgewiesen.');
    if (services.requireVoiceover && !video.hasAudioTrack) throw new Error('Der MP4-Export enthält keine Sprecher-Tonspur.');
    throwIfAborted(signal);
    if (video.videoDecodeVerified !== true || video.audioPlaybackVerified !== false ||
        video.mimeType.toLowerCase().split(';', 1)[0].trim() !== 'video/mp4' || video.audioTrackMetadataVerified !== true ||
        (video.hasAudioTrack && video.audioTrackMetadataVerified !== true) ||
        !(video.blob instanceof Blob) || video.blob.size <= 0 || video.blob.size > MAX_VIDEO_EXPORT_BYTES ||
        video.sizeBytes !== video.blob.size || !video.videoUrl.startsWith('blob:')) {
      throw new Error('Der Videoexport wurde nicht vollständig validiert (Blob, 220-MiB-Grenze oder Safari-Decoder-Nachweis fehlen) und wird nicht freigegeben.');
    }
    const blobMime = video.blob.type.split(';', 1)[0].trim().toLowerCase();
    if (blobMime && blobMime !== 'video/mp4' && blobMime !== 'application/octet-stream') {
      throw new Error('Der MP4-Export enthält einen widersprüchlichen Blob-MIME-Typ und wird nicht freigegeben.');
    }
    if (!Number.isFinite(video.durationSec) || video.durationSec <= 0 || video.durationSec > FILM_PRODUCTION_MAX_DURATION_SEC) {
      throw new Error('Der Videoexport hat das harte 20-Minuten-Limit verletzt und wird nicht als Ergebnis freigegeben.');
    }

    if (Math.abs(video.durationSec - expectedDuration) > 1 / VIDEO_EXPORT_FPS + 0.001) {
      throw new Error(`Die exportierte Filmlänge stimmt nicht mit der gespeicherten Timeline überein (${video.durationSec}s statt ${expectedDuration}s).`);
    }

    assertReportedVideoFrameDuration(confirmedFrameDuration, video.durationSec);
    if (services.confirmRenderedProject) {
      throwIfAborted(signal);
      await services.confirmRenderedProject(savedProject, new Map(renderClipsBySceneId), signal);
      throwIfAborted(signal);
    }

    onProgress?.({ percent: 100, label: 'Episode erfolgreich exportiert.' + (clipCounts ? ` ${clipCounts.reused} Clips wiederverwendet, ${clipCounts.newlyArchived} neu archiviert.` : ''), stage: 'complete' });
    // The final progress observer is external code and may synchronously
    // cancel/unmount production. Keep URL ownership until after this gate.
    throwIfAborted(signal);
    preserveRenderedVideo = true;
    return { project: preserveProject ? project : savedProject, video, warnings: [...warnings, ...(video.mediaWarnings ?? [])], imagesReady, voiceoversReady };
  } finally {
    // Clip blobs are only needed during rendering. The final export has its own URL.
    for (const url of temporaryClipUrls) {
      try { URL.revokeObjectURL(url); } catch { /* continue releasing remaining owned URLs */ }
    }
    // If cancellation or validation fails after the compositor has returned,
    // its newly-created final Blob URL must not leak outside the failed run.
    if (!preserveRenderedVideo && renderedVideo?.videoUrl.startsWith('blob:')) {
      URL.revokeObjectURL(renderedVideo.videoUrl);
    }
  }
}
