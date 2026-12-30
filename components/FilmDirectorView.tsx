import { readSceneCorrectionProject, sceneCorrectionConsent } from '../lib/projectRevision.ts';
import { assertDurableRoleTake,directorRoleSignature,roleDigest,type DirectorRoleScope,type DurableDirectorRole } from '../lib/directorRoleScope.ts';
import { requireClipByteIdentity, sameClipByteIdentity, ProjectVideoIntegrityError, ProjectVideoCorruptPayloadError, type ClipByteIdentity } from '../lib/projectVideoDecodeSource.ts';
import { captureContinuationFrame } from '../lib/sceneClipContinuity.ts';
import { prepareDirectorScore, reviewDirectorScore } from '../lib/directorScore.ts';
import { renderMusicToWavUrl } from '../lib/localAudioSynth.ts';
import { prepareLocalCast } from '../lib/localCastProduction.ts';
import { prepareDeferredDirectorImages } from '../lib/deferredDirectorImages.ts';
import { assertAuthoredFilmPlan } from '../lib/authoredScenePlan.ts';
import { DATA_FILM_EXAMPLE, isDataFilmIdea, parseDataFilmIdea } from '../lib/dataFilm.mjs';
import { recoverConfirmedMp4, exportCheckpointFor, videoExportCheckpoint, type ExportCheckpointSource, type ExportProjectIdentity } from '../lib/videoExportCheckpoint.ts';
import { confirmSourceAudio, sameAudioByteIdentity } from '../lib/sourceAudioProvenance.ts';
import { directorResumeIntent, recoverDirectorExport, sameDirectorExportProject, type SourceClipProvenance, type SourceAudioProvenance, type AudioByteIdentity } from '../lib/directorExportResume.mjs';
import { createLazyReadinessCheck } from '../src/zero/core/lazyReadiness.ts';
import { prepareDirectorClipIdentity, locateDirectorCutIdentity, resolveDirectorPendingCut, unreferencedDirectorCutInputs, directorPerformanceContext, assertDirectorArchiveMiss, type DirectorReferenceOrigin } from '../src/zero/memory/clipPromptIdentity.ts';
import { checkDirectorRenderPrerequisites, hasDataFrameEncoder, MAX_SPOKEN_FRAME_SECONDS } from '../src/zero/evolution/exportReadiness.ts';
import { createRoleJobJournal } from '../src/zero/memory/roleJobJournal.ts';
import { linkedRoleTakeMatches, matchesQwenRoleTake, resolveLinkedRoleTake } from '../src/zero/memory/roleTakeIdentity.ts';
import { assertDirectorSceneLipSyncPlan, assertRequiredDirectorRoleClocks, describeDirectorSpeechShot, reviewNewDirectorVideoContracts, type RequiredVideoContract } from '../src/zero/compiler/lipSyncPlan.ts';
import { useGoalHandoff, type GoalHandoff } from '../src/zero/workspace/useGoalHandoff.ts';
import { compileProductionGraph, previewSceneTextImpact } from '../lib/productionGraph.ts';
import { createVoiceCheckpoint, findVoiceReplacementSnapshot } from '../lib/voiceCheckpoint.ts';
import { sameSceneVoice } from '../src/zero/compiler/persistedSceneContract.ts';
import { restoreDirectorProjectForm, findDirectorSeries, directorPilotReference, type PilotReference } from '../lib/directorProjectForm.ts';
import { canRouteDevicePiperToWorker, chooseAutomaticFilmVoice, resolveCachedThorstenRuntime } from '../lib/intelligentModelRouter.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { safeDraftForm, type DirectorDraftInput } from '../src/zero/memory/directorDrafts.ts';
import { DialogueSample } from '../src/zero/workspace/DialogueSample.tsx';
import { AnimeBrief, craneDraft, FilmDirectionPanel, readDirection } from '../src/zero/workspace/FilmDirectionPanel.tsx';
import { CelAnimationPanel } from '../src/zero/workspace/CelAnimationPanel.tsx';
import { directorClipRequirement } from '../src/zero/compiler/cinematicShots.ts';
import { dialogueDraft, dialogueRole } from '../src/zero/workspace/dialogueDraft.ts';
import { DirectorDraftPanel } from '../src/zero/workspace/DirectorDraftPanel.tsx';
import { CompactMp4Panel } from '../src/zero/workspace/CompactMp4Panel.tsx';
import { DialogueCheckPanel } from '../src/zero/workspace/DialogueCheckPanel.tsx';
import { SeriesCastPanel } from '../src/zero/workspace/SeriesCastPanel.tsx';
import { availablePiperNames,dialogueNames,seriesRoles } from '../src/zero/memory/seriesRoles.ts';
import { SeriesPlanPanel } from '../src/zero/workspace/SeriesPlanPanel.tsx';
import { SERIES_TITLE_LIMIT } from '../src/zero/memory/seriesEpisode.ts';
import { localPreviewVersion, rememberFilmProject, restoreRememberedFilmProject, type StudioTask } from '../lib/studioSession.ts';
import { useEffect, useId, useImperativeHandle, useMemo, useReducer, useRef, useState, type Ref } from 'react';
import {
  Clapperboard,
  Film,
  Loader2,
  RefreshCw,
  Volume2,
} from 'lucide-react';
import { ApiRequestError, PiperUnavailableError, apiRequest, requestGeminiRoleVoice, requestPiperVoiceover } from '../lib/api.ts';
import { synthesizeLocalNarration } from '../lib/localNarration.ts';
import { createDevicePiperSession, synthesizeDevicePiper, hasVerifiedDevicePiperCache } from '../lib/devicePiper.ts';
import { suggestProjectMusic } from '../lib/productionMedia.ts';
import { audioFileDataUrl, renderFilmCast } from '../lib/filmCastAudio.ts';
import { checkQwenAvailability, generateQwenGermanTake, prepareQwenCast, qwenRoleLabel, QWEN_ROLE_MODEL, type QwenGermanVoice } from '../lib/zeroGpuVoice.ts';
import { prepareLocalVoiceFallbackScenes, type LocalVoiceSwitch } from '../lib/localVoiceFallback.ts';
import { GEMINI_CAST_TTS_MODEL, GEMINI_CAST_VOICES, isGeminiCastVoice, sceneSpeechText, spokenGermanText, spokenQwenText, type GeminiCastVoice } from '../lib/sceneSpeech.ts';
import { devicePiperPerformanceSpeed } from '../lib/voicePerformance.ts';
import { actorDirectionForLine, narratorDirectionForScene, narratorDirectionForLine, roleSynthesisDirection, type NarratorDirection } from '../lib/narratorDirection.ts';
import { shareOrDownloadVideo } from '../lib/videoExport.ts';
import { SubtitleDownloadButton } from './SubtitleDownloadButton.tsx';
import { ObjectUrlLease } from '../lib/objectUrlLease.ts';
import { releaseVideoPreview, retainVideoPreview } from '../lib/videoPreviewLease.ts';
import { mayReopenLocalVideo } from '../lib/browserVideoDecode.ts';
import { shouldReleaseVideoAfterHandoff, canStartVideoProduction, clearVideoProductionController, isVideoShareAbort, isVideoShareLeaseActive, subscribeVideoShareLease, VideoShareOperationGate } from '../lib/videoShareLifecycle.ts';
import { renderTimelineVideo, restoreTimelineVideo, decodeAudioFromUrl, inspectVideoVoiceDuration, type VideoRenderResult } from '../lib/localVideoCompositor.ts';
import { narratorWorkIdentity } from '../lib/filmVoicePreparation.ts';
import { FILM_PRODUCTION_DEFAULT_DURATION_SEC, FILM_PRODUCTION_MAX_DURATION_SEC, runAutonomousFilmProduction } from '../lib/filmProductionPipeline.ts';
import { projectService } from '../lib/services/projectService.ts';
import { prepareFullSceneClips, createSceneArchiveLookup, findCompleteArchivedClip, assertClipArchiveRevision, assertReviewedClipArchive, assertSourceClipArchive, prepareRecordedSourceClips, ltx23ClipDuration, ltxSceneCut, type ArchivedSceneClip, type FullClipScene } from '../lib/fullSceneClips.ts';
import { prepareDirectorPerformancePrompt, inspectGeneratedClip, inspectArchivedClipQuality, clipVisualReviewWarning } from '../lib/clipQuality.ts';
import { createProductionVoiceDecoder, directorAudioAllowed, reviewDirectorVoiceTimeline, reviewVerifiedRoleMix } from '../lib/directorVoiceTools.ts';
import { assertNoUnresolvedClipReservations, assertStartedClipTimeline, createDirectorClipJournal, withDirectorClipJobLock, repairPendingDirectorClip, restoreDurableDirectorClips } from '../lib/directorClipJobs.ts';
import { checkZeroGpuAvailability, generateZeroGpuVideo, resumeDirectorZeroGpuVideo } from '../lib/zeroGpuVideo.ts';
import { buildDirectorModelPrompt, assertDirectorMotionPlan, directorLipSyncIntent, newDirectorFilmLipSyncIntents, directorSceneLipSyncIntents, resolveDirectorAudioContract, routeDirectorClip } from '../lib/directorModelRouter.ts';
import { createDirectorClipToolSelector } from '../src/zero/intelligence/directorClipTool.ts';
import { createNewFilmQuotaProbe, planDirectorSceneVideoRoutes, preflightNewDirectorMedia, selectAutomaticCloudCast, prepareNewFilmVideoRoutes, type OptionalAudioRoute } from '../src/zero/intelligence/filmMediaRouter.ts';
import { checkEarlyZeroGpuQuota, observeZeroGpuQuota } from '../lib/zeroGpuReadiness.ts';
import { ZERO_GPU_QUOTA_REQUIREMENTS } from '../lib/zeroGpuQuotaPolicy.ts';
import { archiveGeminiRoleTake } from '../src/zero/memory/geminiRoleArchive.ts';
import { directorClipLayout, productionExportAspect, productionExportResolution, resolveProductionSpecification, assertSupportedProductionSpecification } from '../lib/productionSpecification.ts';
import { appendFilmProgress, emptyFilmProgress, matchingWorkspaceSeries, prepareLocalFilmExample, prepareWorkspaceFilmRun, prepareWorkspaceFilmResume, assertNewWorkspaceEpisode, assertWorkspaceFilmResumeUnchanged, reduceFilmProgress, type FilmProgressEvent, type WorkspaceFilmRun, type WorkspaceFilmRequest, type WorkspaceFilmStart } from '../src/zero/workspace/workspaceFilmRun.ts';
import { buildInfinityProductionPlan } from '../src/zero/compiler/infinityProductionPlan.ts';
import { sceneCharacterSeed } from '../lib/zeroGpuContracts.ts';
import { reviewDirectorReferenceForDispatch, canPlanDirectorSpeechReference, captureDirectorCastCutReference, prepareDirectorClipReference, prepareDirectorSpeechCutReference, wasUnreferencedEnsembleCut } from '../lib/directorClipReference.ts';
import { buildAudioDrivenSceneWav } from '../lib/audioDrivenScene.ts';
import { mixedActorRouteId, decodeMixedActorSource, reviewMixedActorAudio, buildMixedActorAudioWav } from '../lib/mixedActorAudio.ts';
import { sameCastTimeline, type CastTimeline } from '../lib/castTimeline.mjs';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from '../lib/videoFramePlan.ts';
import { importSceneClip } from '../lib/sceneClipImport.ts';
import type { CharacterProfile, ProjectAsset, StudioProject } from '../types/zero.ts';
import type { CharacterKnowledge, ContinuityEvent, ContinuitySeries, SemanticContinuityConflict, SeriesVoiceContinuity } from '../src/types/continuity.ts';

async function readVerifiedDirectorArchive(project: StudioProject, signal?: AbortSignal) {
  const expected = { id: project.id, ownerId: project.ownerId, version: project.version, updatedAt: project.updatedAt };
  const { assets, projectRevision } = await apiRequest<{ assets: ArchivedSceneClip[]; projectRevision?: unknown }>(`/api/projects/${encodeURIComponent(project.id)}/videos`, { signal });
  signal?.throwIfAborted();
  assertClipArchiveRevision(expected, project);
  assertClipArchiveRevision(expected, projectRevision);
  if (!Array.isArray(assets)) throw new Error('Das Clip-Archiv konnte nicht geprüft werden.');
  return assets;
}

async function restoreDirectorClipJobs(project: StudioProject, signal?: AbortSignal) {
  const {jobs,projectRevision} = await apiRequest<{jobs:unknown;projectRevision:unknown}>(`/api/projects/${encodeURIComponent(project.id)}/clip-jobs`, {signal,cache:'no-store'});
  signal?.throwIfAborted();
  assertClipArchiveRevision({id:project.id,ownerId:project.ownerId,version:project.version,updatedAt:project.updatedAt},projectRevision);
  restoreDurableDirectorClips(project.id,project.scenes,jobs);
}
async function confirmDirectorArchiveJob(project: StudioProject, sceneId: string, signature: string, signal?: AbortSignal) {
  const result = await apiRequest<{confirmed?:boolean}>(`/api/projects/${encodeURIComponent(project.id)}/scenes/${encodeURIComponent(sceneId)}/clip-job/archive`, {
    method:'POST',body:JSON.stringify({projectVersion:project.version,projectUpdatedAt:project.updatedAt,signature}),signal,cache:'no-store',
  });
  signal?.throwIfAborted();
  if(result.confirmed!==true)throw new Error('Dauerhafte Video-Auftragsbestätigung fehlt. Kein neuer KI-Auftrag.');
}

interface ContinuitySeriesDetail {
  series: ContinuitySeries;
  knowledge: CharacterKnowledge[];
  events: ContinuityEvent[];
  relationships: Array<{ id: string; fromCharacterId: string; toCharacterId: string; type: string; description: string }>;
  locations: Array<{ id: string; name: string; description: string }>;
  sceneVersions: Array<{ id: string; sceneId: string; version: number }>;
  conflicts: Array<{ knowledgeId: string; eventId: string; message: string }>;
  semanticConflicts: SemanticContinuityConflict[];
  storySupervisor: { episodeCount: number; sceneCount: number; episodes: Array<{ projectId: string; title: string; sceneCount: number }>; characterArcs: Array<{ characterId: string; name: string; role: string; episodeTitles: string[]; appearanceCount: number; localVoice?: SeriesVoiceContinuity; developmentSummary: string; knowledgeMilestones: Array<{ learnedAt: string; fact: string; factType: string }> }>; revealTimeline: Array<{ eventId: string; title: string; occurredAt: string; kind: string; characterId: string; canonicalValue: string }>; conflicts: SemanticContinuityConflict[]; dataWarnings: string[]; dramaturgyInsights: Array<{ id: string; category: 'emotion' | 'motivation' | 'contradiction'; characterName: string; episodeTitle: string; evidence: string; recommendation: string; confidence: 'heuristic' }> } | null;
}

function geminiVoiceStatusMessage(status: string) {
  switch (status) {
    case 'eligible': return 'Gemini Free ist für diese Produktion freigegeben. Neue Sprachzeilen werden an Google gesendet.';
    case 'unconfigured': return 'In diesem Studio ist kein Gemini-Schlüssel für die Sprachsynthese eingerichtet.';
    case 'guarded': return 'Gemini bleibt gesperrt, bis der kostenlose Tarif und die Kostenkontrolle freigegeben sind.';
    case 'untested-or-quota': return 'Das Gemini-Sprachmodell ist noch nicht freigegeben, nicht erfolgreich getestet oder sein kostenloses Kontingent ist erschöpft.';
    default: return 'Der Gemini-Stimmenstatus ist unbekannt.';
  }
}

function getLocalDateTimeInput(value: string | Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

type FilmQuotaModel = RequiredVideoContract | 'qwen3tts';
const filmModelLabels: Record<FilmQuotaModel, string> = {
  ltx23: 'LTX 2.3', ltx25audio: 'LTX 2.5 Audio', qwen3tts: 'Qwen3-TTS',
};
interface FilmQuotaReport {
  models: FilmQuotaModel[];
  remaining: number;
  observedAt: Date;
}
interface FilmQuotaCheck { checking: boolean; message: string; report?: FilmQuotaReport }
const idleQuotaCheck: FilmQuotaCheck = { checking: false, message: '' };

function FilmQuotaSummary({ report }: { report: FilmQuotaReport }) {
  const { models, remaining, observedAt } = report;
  const total = models.reduce((sum, model) => sum + ZERO_GPU_QUOTA_REQUIREMENTS[model], 0);
  const short = models.filter(model => remaining < ZERO_GPU_QUOTA_REQUIREMENTS[model]).map(model => filmModelLabels[model]);
  const seconds = (Math.floor(remaining * 100) / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 });
  return (
    <section aria-label="ZeroGPU-Kontingent" className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-slate-200">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="font-semibold text-white">Gemeinsames Gratisguthaben</h4>
        <time className="text-xs text-slate-400" dateTime={observedAt.toISOString()}>
          Stand {observedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr
        </time>
      </div>
      <p className="text-lg font-semibold tabular-nums text-white">{seconds} GPU-Sekunden</p>
      <p className="text-xs text-slate-300">Mindestguthaben vor einem Auftrag</p>
      <dl className="space-y-1">
        {models.map(model => (
          <div key={model} className="flex flex-wrap justify-between gap-x-3">
            <dt>{filmModelLabels[model]}</dt>
            <dd className="tabular-nums">{ZERO_GPU_QUOTA_REQUIREMENTS[model]} s</dd>
          </div>
        ))}
      </dl>
      {models.length > 1 && (
        <p className={remaining < total ? 'text-amber-200' : 'text-slate-200'}>
          Die Mindestwerte für je einen Auftrag ergeben zusammen {total} s.
          {short.length > 0
            ? ` Für ${new Intl.ListFormat('de-DE').format(short)} reicht das Guthaben aktuell nicht.`
            : remaining < total && ' Die Summe liegt über dem Rest. Spätere Schritte können pausieren.'}
        </p>
      )}
      <p className="text-xs leading-relaxed text-slate-300">Der tatsächliche Verbrauch kann abweichen. ZERO reserviert keine Zeit und prüft vor jedem Auftrag erneut.</p>
    </section>
  );
}

interface FilmDirectorViewProps {
  goalHandoff?: GoalHandoff;
  workspaceFilmStartRef?: Ref<WorkspaceFilmStart>;
  onWorkspaceReady?: (ready: boolean) => void;
  projects: StudioProject[];
  characters: CharacterProfile[];
  onProjectCreated: (p: StudioProject) => void;
  onCharactersCreated?: (profiles: CharacterProfile[]) => void;
  onProjectUpdated: (p: StudioProject) => void;
  onOpenVideoStudio: (projectId: string) => void;
  initialIdea?: string;
  openProjectRequest?: { projectId: string; keepCurrentEpisode?: boolean } | null;
  visible?: boolean;
  onTaskChange?: (task: StudioTask | null) => void;
}

export function FilmDirectorView({
  projects,
  characters,
  onProjectCreated,
  onCharactersCreated,
  onProjectUpdated,
  onOpenVideoStudio,
  initialIdea,
  openProjectRequest,
  visible = true,
  onTaskChange,
  goalHandoff,
  workspaceFilmStartRef,
  onWorkspaceReady,
}: FilmDirectorViewProps) {
  const [previewVersion] = useState(localPreviewVersion);
  const [privateVoice] = useState(() => Boolean(previewVersion && typeof document!=='undefined' &&
    document.querySelector('meta[name="zero-preview-voice"]')?.getAttribute('content')==='thorsten-cc0'));
  const [piperRole,setPiperRole] = useState('');
  const [exampleStarted, setExampleStarted] = useState(false);
  const [watchExample, setWatchExample] = useState(false);
  const revealExample = useRef(false);
  const examplePlayerRef = useRef<HTMLVideoElement | null>(null);
  const defaultIdea='Ein verlassener Berliner U-Bahn-Schacht sendet jede Nacht um 03:00 Uhr eine verschlüsselte Morse-Melodie.';
  const [idea, setIdea] = useStudioDraft<string>('film-idea',initialIdea ?? defaultIdea);
  const [genre, setGenre] = useStudioDraft<string>('film-genre', 'Neo-Noir Mystery Thriller');
  const fieldId = useId();
  const [targetDurationSec, saveDuration] = useStudioDraft<number>('film-duration', FILM_PRODUCTION_DEFAULT_DURATION_SEC, value => Number.isInteger(value) && value >= 20 && value <= FILM_PRODUCTION_MAX_DURATION_SEC);
  // An empty field or a first digit is a transient edit, never a saved duration.
  const [durationEdit, setDurationEdit] = useState<string | null>(null);
  function setTargetDurationSec(seconds: number) {
    setDurationEdit(null);
    saveDuration(seconds);
  }
  const [characterId, setCharacterId] = useStudioDraft<string>('film-character', characters[0]?.id ?? '');
  const [generateImages, setGenerateImages] = useStudioDraft<boolean>('film-images', !previewVersion, value => !previewVersion || !value);
  const [offlineOnly, setOfflineOnly] = useStudioDraft<boolean>('film-offline', true, value => !previewVersion || value);
  const [fullClipMode, setFullClipMode] = useStudioDraft<boolean>('film-full', !previewVersion, value => !previewVersion || !value);
  const [sendClipReferences, setSendClipReferences] = useState(false);
  const [sendAudioReferences, setSendAudioReferences] = useState(false);
  const [zeroGpuCheck, setZeroGpuCheck] = useState<FilmQuotaCheck>(idleQuotaCheck);
  const zeroGpuCheckRef = useRef<AbortController | null>(null);
  const [allowOwnServerCpuMp4, setAllowOwnServerCpuMp4] = useState(false);
  const [mixProjectMusic, setMixProjectMusic] = useStudioDraft<boolean>('film-music', !previewVersion);
  const [voiceMode, setVoiceMode] = useStudioDraft<NonNullable<StudioProject['directorVoice']>>('film-voice', previewVersion ? 'none' : 'device',
    value => (previewVersion ? ['local', 'none'] : ['device', 'piper', 'gemini', 'qwen', 'local', 'none']).includes(value));
  const [autoVoice, setAutoVoice] = useStudioDraft<boolean>('film-auto-voice', !previewVersion, value => !previewVersion || !value);
  const [piperStatus, setPiperStatus] = useState('');
  const [roleDialogue, setRoleDialogue] = useState(false);
  const [localCast, setLocalCast] = useState(false);
  // Fresh, non-persisted permission for automatic cloud narration AND roles.
  const [autoCloudCastConsent, setAutoCloudCastConsent] = useState(false);
  const [geminiVoiceStatus, setGeminiVoiceStatus] = useState('');
  const [savingGeminiVoice, setSavingGeminiVoice] = useState(false);
  const geminiPendingRoleTakes = useRef(new Map<string, string>());
  const [savingRoleTake, setSavingRoleTake] = useState(false);
  const savingRoleTakeRef = useRef(false);
  const manualTakeAbortRef = useRef<AbortController | null>(null);
  const speakerLabel = (id: string) => id === 'narrator' ? 'Erzähler' : characters.find(character => character.id === id)?.name ?? id;
  const generateVoice = voiceMode !== 'none';
  const requestNarration = async (text: string, direction?: NarratorDirection, signal?: AbortSignal) => {
    if (voiceMode === 'gemini') return { audioDataUrl: await requestGeminiRoleVoice(spokenGermanText(text), 'Charon', signal, direction),
      modelUsed: GEMINI_CAST_TTS_MODEL };
    if (voiceMode === 'qwen') return { audioDataUrl: await audioFileDataUrl(await generateQwenGermanTake(spokenQwenText(text), 'Ryan', signal), signal), modelUsed: QWEN_ROLE_MODEL };
    const generate = voiceMode === 'device' ? synthesizeDevicePiper : voiceMode === 'piper' ? requestPiperVoiceover : synthesizeLocalNarration;
    return generate(spokenGermanText(text), signal);
  };
  useEffect(() => {
    if (voiceMode !== 'piper') return;
    const controller = new AbortController();
    setPiperStatus('ZERO prüft den Piper-Worker …');
    const messages = {
      unconfigured: 'Der kostenlose Piper-Worker ist für dieses Studio noch nicht eingerichtet.',
      unreachable: 'Der Piper-Worker antwortet gerade nicht.',
      incompatible: 'Der Worker meldet nicht die von ZERO freigegebene Thorsten-CC0-Stimme.',
      'cache-unverified': 'Der Worker bestätigt keinen sicheren lokalen Modellcache. Keine Sprachproduktion gestartet.',
      'cache-unavailable': 'Die geprüften Thorsten-Modelldateien fehlen oder sind nicht verwendbar. Kein Download gestartet.',
      unloaded: 'Thorsten CC0 ist nicht geladen; der lokale Modellcache ist unbestätigt.',
      cached: 'Thorsten CC0 ist lokal geprüft und kann ohne Download geladen werden.',
      loaded: 'Der Worker meldet Thorsten CC0 als geladen.',
    };
    apiRequest<{ status: keyof typeof messages }>('/api/audio/tts/piper/status', { signal: controller.signal })
      .then(({ status }) => {
        if (!controller.signal.aborted) setPiperStatus(messages[status] ?? 'Piper-Status unbekannt.');
      })
      .catch(() => {
        if (!controller.signal.aborted) setPiperStatus('Piper-Status konnte nicht geprüft werden.');
      });
    return () => controller.abort();
  }, [voiceMode]);
  useEffect(() => {
    if (voiceMode !== 'gemini') return;
    const controller = new AbortController();
    setGeminiVoiceStatus('ZERO prüft die Freigabe für Gemini Free …');
    apiRequest<{ status: string }>('/api/audio/tts/status', { signal: controller.signal }).then(({ status }) => {
      if (!controller.signal.aborted) setGeminiVoiceStatus(geminiVoiceStatusMessage(status));
    }).catch(() => {
      if (!controller.signal.aborted) setGeminiVoiceStatus('Der Gemini-Status konnte nicht geprüft werden.');
    });
    return () => controller.abort();
  }, [voiceMode]);
  const [directing, setDirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function rememberedFormProject() {
    const id = restoreRememberedFilmProject(projects.map(p => p.id));
    // Keep the example's checkpoint for its own resume action, but never
    // restore it over a manual idea when the private tab opens again.
    if (previewVersion && id && projects.some(p => p.id === id && p.directorInput?.idea === DATA_FILM_EXAMPLE)) return '';
    return id;
  }
  const [pausedProduction, setPausedProduction] = useState<{ projectId: string; message: string } | null>(() => {
    const recovered = rememberedFormProject();
    return recovered ? { projectId: recovered, message: 'Gespeicherte Episode gefunden. Fortsetzen, um fehlende Medien zu erzeugen.' } : null;
  });
  const [{ progress: productionProgress, events: productionEvents }, dispatchFilmProgress] = useReducer(reduceFilmProgress, undefined, emptyFilmProgress);
  function setProductionProgress(update: FilmProgressEvent | ((previous: FilmProgressEvent) => FilmProgressEvent)) {
    dispatchFilmProgress({ type: 'report', update });
  }
  const [workspaceRun, setWorkspaceRun] = useState(false);
  const [workspaceProjectId, setWorkspaceProjectId] = useState('');
  const [productionWarnings, setProductionWarnings] = useState<string[]>([]);
  const [productionVideo, setProductionVideo] = useState<VideoRenderResult | null>(null);
  const [productionVideoProjectId, setProductionVideoProjectId] = useState('');
  const [historicalExportIdentity, setHistoricalExportIdentity] = useState<ExportProjectIdentity | null>(null);
  const videoShareGateRef = useRef(new VideoShareOperationGate<VideoRenderResult>());
  const [shareLeaseBusy, setVideoShareInProgress] = useState(false);
  const [compactBusy,setCompactBusy]=useState(false);
  const videoShareInProgress=shareLeaseBusy || compactBusy;
  const originalHandoff=shareLeaseBusy && !compactBusy;
  const [productionExportMessage, setProductionExportMessage] = useState('');
  const [downloadFallbackAvailable, setDownloadFallbackAvailable] = useState(false);
  const productionPreviewRef = useRef<HTMLVideoElement | null>(null);
  const [unavailablePreview, setUnavailablePreview] = useState('');
  const productionVideoUrlLeaseRef = useRef(new ObjectUrlLease());

  const productionAbortControllerRef = useRef<AbortController | null>(null);
  const productionMountedRef = useRef(false);
  const [continuitySeries, setContinuitySeries] = useState<ContinuitySeries[]>([]);
  const [pendingSeriesProjectId, setPendingSeriesProjectId] = useState('');
  const [openedProjectNotice, setOpenedProjectNotice] = useState('');
  const appliedOpenRequest = useRef<typeof openProjectRequest>(null);
  const restoredInitialCheckpoint = useRef(false);
  const [selectedSeriesId, setSelectedSeriesId] = useStudioDraft<string>('film-series', '');
  // Keep the optimistic plan version beside the editable text across a reload.
  // Never look up the latest version on the user's behalf. The server checks it.
  const [briefLink,setBriefLink]=useStudioDraft<string>('film-series-plan','');
  const link=/^([1-9]\d{0,15})\n([^\r\n]+)$/u.exec(briefLink);
  const plannedBrief=link && Number.isSafeInteger(Number(link[1]))
    ? {seriesId:link[2],revision:Number(link[1])} : undefined;
  const [continuityDetail, setContinuityDetail] = useState<ContinuitySeriesDetail | null>(null);
  const [continuityLoading, setContinuityLoading] = useState(false);
  const [dramaturgyAiLoading, setDramaturgyAiLoading] = useState(false);
  const [dramaturgyAiError, setDramaturgyAiError] = useState('');
  const [dramaturgyVersions, setDramaturgyVersions] = useState<Array<any>>([]);
  const [dramaturgyDecisions, setDramaturgyDecisions] = useState<Array<any>>([]);
  const [dramaturgyApplications, setDramaturgyApplications] = useState<Array<any>>([]);
  const [correctionDraft, setCorrectionDraft] = useState<{ version: number; findingId: string; projectId: string; sceneId: string; field: 'narrationText' | 'dialogueText' | 'subtitleText'; replacementText: string; confirmed: boolean; consentKey?: string } | null>(null);
  const [applyingCorrection, setApplyingCorrection] = useState(false);
  const [dramaturgyAiResult, setDramaturgyAiResult] = useState<{
    overallAssessment: string;
    characterAnalyses: Array<{ characterId: string; psychologicalProfile: string; coreMotivation: string; emotionalArc: string; relationshipDynamics: string[]; contradictions: string[] }>;
    findings: Array<{ id: string; category: string; severity: string; characterIds: string[]; episodeTitle: string; sceneTitle: string; evidence: string; interpretation: string; recommendation: string; confidence: string }>;
    storyRecommendations: string[];
    modelId: string;
    generatedAt: string;
  } | null>(null);
  const [newSeriesTitle, setNewSeriesTitle] = useState('');
  const [pilotFilm, setPilotFilm] = useState<PilotReference>();
  const [linkedEpisode, setLinkedEpisode] = useState<{seriesId:string; projectId:string}>();
  const [creatingSeries, setCreatingSeries] = useState(false);
  const seriesSubmission = useRef(false);
  const availablePilots = useMemo(() => {
    const linked = new Set(continuitySeries.flatMap(series => series.projectIds));
    const seen = new Set<string>();
    for (const project of projects) {
      if (seen.has(project.id)) linked.add(project.id);
      seen.add(project.id);
    }
    return projects.filter(project => !linked.has(project.id) && directorPilotReference(project));
  }, [projects, continuitySeries]);
  const pilotStale = pilotFilm && !availablePilots.some(project => project.id === pilotFilm.id &&
    project.version === pilotFilm.version && project.updatedAt === pilotFilm.updatedAt);
  const [seriesBibleDraft, setSeriesBibleDraft] = useState('');
  const [savingSeriesBible, setSavingSeriesBible] = useState(false);
  const [continuityNotice, setContinuityNotice] = useState('');
  const [knowledgeDraft, setKnowledgeDraft] = useState({ id: '', characterId: '', fact: '', learnedAt: getLocalDateTimeInput(), factType: 'fact' as 'fact' | 'identity' | 'secret', subjectCharacterId: '', canonicalValue: '', sourceEventId: '' });
  const [eventDraft, setEventDraft] = useState({ id: '', title: '', description: '', occurredAt: new Date().toISOString().slice(0, 16), kind: 'fact' as 'scene' | 'fact' | 'death' | 'identity_reveal' | 'secret_reveal', subjectCharacterId: '', canonicalValue: '', timeMode: 'present' as 'present' | 'flashback' | 'dream', characterIds: [] as string[] });
  const [savingContinuityItem, setSavingContinuityItem] = useState(false);

  useEffect(() => {
    productionMountedRef.current = true;
    videoShareGateRef.current.setMounted(true);
    return () => {
      productionMountedRef.current = false;
      videoShareGateRef.current.setMounted(false);
      productionAbortControllerRef.current?.abort();
      manualTakeAbortRef.current?.abort();
      zeroGpuCheckRef.current?.abort();
      zeroGpuCheckRef.current = null;
    };
  }, []);

  async function probeAutomaticGeminiStatus(signal?: AbortSignal) {
    const deadline = AbortSignal.timeout(8000);
    const { status } = await apiRequest<{ status: string }>('/api/audio/tts/status', {
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    return status;
  }

  async function checkQwenFreeRoute(signal?: AbortSignal) {
    await checkEarlyZeroGpuQuota('qwen3tts', signal);
    await checkQwenAvailability(signal);
  }

  function resetZeroGpuCheck() {
    zeroGpuCheckRef.current?.abort();
    zeroGpuCheckRef.current = null;
    setZeroGpuCheck(idleQuotaCheck);
  }

  async function handleZeroGpuCheck() {
    if (zeroGpuCheckRef.current) return;
    const controller = new AbortController();
    zeroGpuCheckRef.current = controller;
    setZeroGpuCheck({ checking: true, message: 'Prüfe ZeroGPU …' });
    let result: FilmQuotaCheck;
    try {
      const selectedCheckVoice = activePause ? activeProject?.directorVoice ?? voiceMode : voiceMode;
      const lipSyncIntents = activePause && activeProject
        ? directorSceneLipSyncIntents(activeProject.directorInput?.idea ?? idea, activeProject.scenes.length, activeProject.directorInput?.lipSyncScopeVersion)
        : newDirectorFilmLipSyncIntents(idea);
      const lipSyncRequired = lipSyncIntents.includes('required');
      const audioAllowed = directorAudioAllowed({ audioAnimationExcluded: lipSyncIntents.every(intent => intent === 'excluded'),
        sendClipReferences, sendAudioReferences, useVoice: selectedCheckVoice !== 'none' });
      if (lipSyncRequired && !audioAllowed) throw new Error('Lippenanimation benötigt freigegebene Bild- und Sprachreferenzen.');
      // These observations belong to one manual check. All models draw on
      // the same account. Only the most recent balance may be displayed.
      const models = new Set<FilmQuotaModel>();
      let latest: { remaining: number; observedAt: Date } | undefined;
      const checkRoute = async (model: FilmQuotaModel) => {
        if (models.has(model)) return;
        const remaining = await observeZeroGpuQuota(model, controller.signal);
        const observedAt = new Date();
        if (model === 'qwen3tts') await checkQwenAvailability(controller.signal);
        else await checkZeroGpuAvailability(model, controller.signal);
        controller.signal.throwIfAborted();
        models.add(model);
        latest = { remaining, observedAt };
      };
      const route = audioAllowed ? await resolveDirectorAudioContract(
        () => checkRoute('ltx25audio'), !lipSyncRequired, controller.signal,
      ) : 'separate-track';
      if (route === 'separate-track' || lipSyncIntents.includes('excluded')) await checkRoute('ltx23');
      if (!activePause && autoVoice && autoCloudCastConsent) {
        await selectAutomaticCloudCast({ gemini: probeAutomaticGeminiStatus, qwen: () => checkRoute('qwen3tts') }, controller.signal);
      } else {
        if (selectedCheckVoice === 'qwen' || (roleDialogue && selectedCheckVoice !== 'gemini' && selectedCheckVoice !== 'none' && !(activePause && activeProject?.directorLocalRoleFallback))) {
          await checkRoute('qwen3tts');
        }
        if (selectedCheckVoice === 'gemini') {
          const { status } = await apiRequest<{ status: string }>('/api/audio/tts/status', { signal: controller.signal });
          if (status !== 'eligible') throw new Error(geminiVoiceStatusMessage(status));
        }
      }
      if (!latest) throw new Error('Das ZeroGPU-Restkontingent ist unbekannt.');
      result = { checking: false, message: '', report: { models: [...models], ...latest } };
    } catch (error) {
      result = { checking: false, message: error instanceof Error ? error.message : 'ZeroGPU-Status konnte nicht geprüft werden.' };
    }
    if (zeroGpuCheckRef.current !== controller) return;
    zeroGpuCheckRef.current = null;
    setZeroGpuCheck(result);
  }

  // Keep the busy state truthful across Safari backgrounding and component
  // remounts. A pending native share is never timed out or unlocked; only the
  // original Promise settlement releases its single-flight lease.
  useEffect(() => {
    const syncShareLease = () => setVideoShareInProgress(isVideoShareLeaseActive());
    syncShareLease();
    return subscribeVideoShareLease(syncShareLease);
  }, []);

  useEffect(() => {
    const preview = productionPreviewRef.current;
    const url = productionVideo?.videoUrl;
    if (url?.startsWith('blob:')) retainVideoPreview(preview, productionVideoUrlLeaseRef.current, url);
    return () => {
      // Detach the captured media element before releasing its URL. This drops
      // Safari's decoder/media-source reference before the Blob lease is freed.
      releaseVideoPreview(preview, productionVideoUrlLeaseRef.current, url);
    };
  }, [productionVideo]);

  const [activeProjectId, setActiveProjectId] = useState(() => restoreRememberedFilmProject(projects.map(p => p.id)) || projects[0]?.id || '');
  const activeProjectIdRef = useRef(activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const recoveryProjectRef = useRef(activeProject);
  recoveryProjectRef.current = activeProject;
  const historicalExportCurrent = !historicalExportIdentity || sameDirectorExportProject(historicalExportIdentity, activeProject);
  const activePause = pausedProduction?.projectId === activeProject?.id ? pausedProduction : null;
  const savedPiper = activeProject?.directorInput?.localCast?.find(role=>role.voice==='thorsten');
  const savedPiperName = savedPiper && characters.find(c=>c.id===savedPiper.speakerId)?.name;
  const seriesCast = useMemo(()=>seriesRoles(privateVoice && localCast && selectedSeriesId
      ? (continuityDetail?.series.id===selectedSeriesId ? continuityDetail.series : continuitySeries.find(s=>s.id===selectedSeriesId))
      : undefined,projects,characters),
    [privateVoice,localCast,selectedSeriesId,continuityDetail?.series,continuitySeries,projects,characters]);
  const neuralNames = useMemo(()=>privateVoice && localCast ? availablePiperNames(dialogueNames(idea),seriesCast) : [],
    [privateVoice,localCast,idea,seriesCast]);
  useEffect(() => {
    resetZeroGpuCheck();
  }, [idea, fullClipMode, sendClipReferences, sendAudioReferences, voiceMode, autoVoice, autoCloudCastConsent,
    roleDialogue, localCast, activeProject?.id, activeProject?.version, activePause?.projectId, visible, directing]);
  useEffect(() => {
    const clearIfHidden = () => { if (document.hidden) resetZeroGpuCheck(); };
    document.addEventListener('visibilitychange', clearIfHidden);
    return () => document.removeEventListener('visibilitychange', clearIfHidden);
  }, []);
  useGoalHandoff(goalHandoff, setIdea, !directing && !productionAbortControllerRef.current && !openProjectRequest);
  useImperativeHandle(workspaceFilmStartRef, () => startWorkspaceFilm);
  useEffect(() => {
    onWorkspaceReady?.(true);
    return () => onWorkspaceReady?.(false);
  }, [onWorkspaceReady]);
  // New chat-to-film ideas still reach a mounted director; never change a running job.
  useEffect(() => { if (initialIdea && !openProjectRequest && !productionAbortControllerRef.current) { setBriefLink(''); setIdea(initialIdea); setOpenedProjectNotice(''); setPausedProduction(null); } }, [initialIdea, openProjectRequest]);
  useEffect(() => { if (!visible) productionPreviewRef.current?.pause(); }, [visible]);
  useEffect(() => {
    if (!onTaskChange) return;
    const controller = productionAbortControllerRef.current;
    const checkpoint = workspaceRun && workspaceProjectId === activeProject?.id && activeProject?.ownerId ? { projectId: workspaceProjectId, ownerId: activeProject.ownerId } : undefined;
    if (directing) onTaskChange({ state: 'running', ...productionProgress, history: productionEvents, checkpoint, projectId: workspaceRun ? workspaceProjectId || undefined : activeProject?.id, cancel: () => { if (controller && productionAbortControllerRef.current === controller) controller.abort(); } });
    else if (savingRoleTake || savingGeminiVoice) onTaskChange({ state: 'running', label: savingRoleTake ? 'Rollenaufnahme wird verarbeitet und zugeordnet' : 'Rollenstimme wird gespeichert', percent: 0 });
    else if (workspaceRun && error) onTaskChange({ state: 'interrupted', label: error, percent: productionProgress.percent, projectId: workspaceProjectId || undefined, checkpoint, history: appendFilmProgress(productionEvents, { percent: productionProgress.percent, label: error, stage: 'interrupted' }) });
    else if (activePause) onTaskChange({ state: 'interrupted', label: activePause.message, percent: productionProgress.percent, projectId: activePause.projectId, checkpoint, history: appendFilmProgress(productionEvents, { percent: productionProgress.percent, label: activePause.message, stage: 'interrupted' }) });
    else if (productionVideo && historicalExportCurrent) onTaskChange({ state: 'ready', label: 'MP4 in Film Director speichern / teilen', percent: 100, projectId: productionVideoProjectId, checkpoint, history: productionEvents });
    else onTaskChange(null);
  }, [onTaskChange, directing, savingRoleTake, savingGeminiVoice, productionProgress, productionEvents, workspaceRun, workspaceProjectId, error, activePause, productionVideo, productionVideoProjectId, historicalExportCurrent, activeProject?.id, activeProject?.ownerId]);
  const canResumeEpisode = activeProject && (activeProject.directorMode === 'ltx-full' ||
    (activeProject.directorMode === 'storyboard' && ['Konzept', 'In Produktion'].includes(activeProject.status)) || Boolean(activePause));
  videoShareGateRef.current.updateCurrent(historicalExportCurrent ? productionVideo : null, productionVideoProjectId, activeProject?.id ?? '');

  // A rendered episode can retain a large 20-minute Blob. Release it when the
  // user switches to another project instead of keeping the hidden export in
  // React state and consuming iPhone memory.
  useEffect(() => {
    if (productionVideo && (productionVideoProjectId !== activeProject?.id || !historicalExportCurrent)) {
      setProductionVideo(null);
      setHistoricalExportIdentity(null);
      setProductionVideoProjectId('');
      setProductionExportMessage('');
      setDownloadFallbackAvailable(false);
      if (!historicalExportCurrent) setProductionWarnings([]);
    }
  }, [activeProject?.id, productionVideo, productionVideoProjectId, historicalExportCurrent]);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ series: ContinuitySeries[] }>('/api/continuity/series').then((data) => { if (!cancelled) { setContinuitySeries(data.series.filter((series) => !series.archivedAt)); } }).catch((err) => { if (!cancelled) setContinuityNotice(err instanceof Error ? err.message : 'Serien konnten nicht geladen werden.'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!selectedSeriesId) { setDramaturgyVersions([]); setDramaturgyDecisions([]); setDramaturgyApplications([]); setDramaturgyApplications([]); setCorrectionDraft(null); return; }
    let cancelled = false;
    apiRequest<{ analyses: any[]; decisions: any[]; applications: any[] }>('/api/continuity/series/' + selectedSeriesId + '/dramaturgy-analyses')
      .then((data) => { if (!cancelled) { setDramaturgyVersions(data.analyses.sort((a,b) => b.version-a.version)); setDramaturgyDecisions(data.decisions); setDramaturgyApplications(data.applications ?? []); } })
      .catch(() => { if (!cancelled) { setDramaturgyVersions([]); setDramaturgyDecisions([]); } });
    return () => { cancelled = true; };
  }, [selectedSeriesId]);

  useEffect(() => {
    setContinuityDetail(null);
    if (!selectedSeriesId) { setContinuityLoading(false); setSeriesBibleDraft(''); return; }
    let cancelled = false;
    setContinuityLoading(true);
    apiRequest<ContinuitySeriesDetail>('/api/continuity/series/' + selectedSeriesId).then((detail) => {
      if (cancelled) return;
      setContinuityDetail(detail); setSeriesBibleDraft(detail.series.bible || ''); setContinuityNotice('');
    }).catch((err) => { if (!cancelled) setContinuityNotice(err instanceof Error ? err.message : 'Serienkontext konnte nicht geladen werden.'); }).finally(() => { if (!cancelled) setContinuityLoading(false); });
    return () => { cancelled = true; };
  }, [selectedSeriesId]);

  function handleActiveProjectSelection(nextProjectId: string) {
    if (productionAbortControllerRef.current || savingRoleTakeRef.current || savingGeminiVoice) {
      setOpenedProjectNotice('Ein Auftrag läuft noch. Die aktuelle Episode bleibt geöffnet, damit kein Fortschritt verloren geht.');
      return;
    }
    const project = projects.find(item => item.id === nextProjectId);
    if (!project) { setOpenedProjectNotice('Das gewählte Projekt ist nicht verfügbar. Kein anderes Projekt wurde geladen.'); return; }
    setWorkspaceRun(false);
    setWorkspaceProjectId('');
    dispatchFilmProgress({ type: 'reset' });
    setBriefLink('');
    const form = restoreDirectorProjectForm(project);
    activeProjectIdRef.current = project.id;
    setActiveProjectId(project.id);
    setIdea(form.idea);
    setGenre(form.genre);
    setTargetDurationSec(form.targetDurationSec);
    setCharacterId(form.characterId);
    setOfflineOnly(form.offlineOnly);
    setGenerateImages(form.generateImages);
    setFullClipMode(form.fullClipMode);
    setVoiceMode(form.voiceMode);
    setAutoVoice(form.autoVoice);
    setAutoCloudCastConsent(false);
    setLocalCast(Boolean(project.directorInput?.localCast));
    setPiperRole('');
    setRoleDialogue(form.roleDialogue && !project.directorInput?.localCast && !project.directorLocalRoleFallback);
    setMixProjectMusic(form.mixProjectMusic);
    // Permission to upload reference media must never leak to a different project.
    setSendClipReferences(false);
    setSendAudioReferences(false);
    setAllowOwnServerCpuMp4(false);
    resetZeroGpuCheck();
    setSelectedSeriesId(findDirectorSeries(project.id, continuitySeries));
    setPendingSeriesProjectId(project.id);
    const previousOptions = [form.previousClipReferences && 'Bildreferenzen', form.previousAudioReferences && 'Audio-/Lippenanimation', form.previousCpuMp4 && 'eigener CPU-MP4-Export'].filter(Boolean).join(', ');
    setOpenedProjectNotice((form.exactPrompt
      ? 'Gespeicherte Eingaben für „' + project.title + '“ geladen.'
      : '„' + project.title + '“ geladen. Der ursprüngliche Prompt und einzelne Optionen wurden in dieser älteren Version nicht gespeichert; die Projektprämisse und vorhandenen Einstellungen werden angezeigt.')
      + (previousOptions ? ' Zuvor gewählt: ' + previousOptions + '. Bitte erneut bestätigen.' : ' Externe Medienfreigaben bitte erneut bestätigen.'));
    setPausedProduction(project.directorMode && project.status !== 'Exportiert'
      ? { projectId: project.id, message: 'Gespeicherte Episode geöffnet. Fortsetzen verwendet vorhandene Medien.' }
      : null);
    setError(null);
  }

  // A new draft changes the series even when its selector did not move.
  // Pull the confirmed link without touching unsaved edits to the bible.
  useEffect(() => {
    if (!linkedEpisode) return;
    const {seriesId,projectId}=linkedEpisode;
    const controller=new AbortController();
    apiRequest<ContinuitySeriesDetail>('/api/continuity/series/'+seriesId, {signal:controller.signal})
      .then(detail=>{
        if (controller.signal.aborted) return;
        if (detail.series.id!==seriesId || !detail.series.projectIds.includes(projectId)) throw Error('Serie prüfen');
        setContinuitySeries(rows=>rows.map(row=>row.id===seriesId ? {...row,projectIds:detail.series.projectIds} : row));
        setContinuityDetail(current=>current?.series.id===seriesId ? {
          ...current,series:{...current.series,projectIds:detail.series.projectIds},storySupervisor:detail.storySupervisor,
        } : current);
      }).catch(()=>{
        if (!controller.signal.aborted) setContinuityNotice('Episode gespeichert. Bitte die Serienübersicht neu laden.');
      });
    return ()=>controller.abort();
  }, [linkedEpisode]);

  useEffect(() => {
    if (!pendingSeriesProjectId) return;
    let cancelled = false;
    apiRequest<{ series: ContinuitySeries[] }>('/api/continuity/series').then(({ series }) => {
      if (cancelled || activeProjectIdRef.current !== pendingSeriesProjectId) return;
      setContinuitySeries(series.filter(item => !item.archivedAt));
      setSelectedSeriesId(findDirectorSeries(pendingSeriesProjectId, series));
      setPendingSeriesProjectId('');
    }).catch(() => { if (!cancelled) { setContinuityNotice('Serienbindung konnte nicht erneut geprüft werden.'); setPendingSeriesProjectId(''); } });
    return () => { cancelled = true; };
  }, [pendingSeriesProjectId]);

  useEffect(() => {
    if (openProjectRequest && appliedOpenRequest.current !== openProjectRequest) {
      appliedOpenRequest.current = openProjectRequest;
      // A task shortcut can reopen an already-loaded pause without resetting its form.
      const keepCurrent = restoredInitialCheckpoint.current && openProjectRequest.keepCurrentEpisode &&
        activePause?.projectId === openProjectRequest.projectId;
      restoredInitialCheckpoint.current = true;
      if (!keepCurrent) handleActiveProjectSelection(openProjectRequest.projectId);
    } else if (!restoredInitialCheckpoint.current) {
      restoredInitialCheckpoint.current = true;
      if (!initialIdea) {
        const recovered = rememberedFormProject();
        if (recovered) handleActiveProjectSelection(recovered);
      }
    }
  }, [openProjectRequest, projects]);

  const [regenSceneId, setRegenSceneId] = useState<string | null>(null);
  const [regenInstruction, setRegenInstruction] = useState(
    'Erhöhe Spannung und emotionale Wirkung; überarbeite Erzähltext, Dialog und Untertitel.'
  );
  const [ttsSceneId, setTtsSceneId] = useState<string | null>(null);

  async function handleAiDramaturgyAnalysis() {
    if (!selectedSeriesId || dramaturgyAiLoading) return;
    setDramaturgyAiLoading(true); setDramaturgyAiError(''); setDramaturgyAiResult(null);
    try {
      const response = await apiRequest<{ analysis: NonNullable<typeof dramaturgyAiResult> extends infer T ? Omit<NonNullable<typeof dramaturgyAiResult>, 'modelId' | 'generatedAt'> : never; modelId: string; generatedAt: string; paidFallback: false }>(
        '/api/continuity/series/' + selectedSeriesId + '/analyze-dramaturgy',
        { method: 'POST', body: JSON.stringify({}) },
      );
      setDramaturgyAiResult({ ...response.analysis, modelId: response.modelId, generatedAt: response.generatedAt });
    } catch (err) { setDramaturgyAiError(err instanceof Error ? err.message : 'KI-Analyse konnte nicht ausgeführt werden.'); }
    finally { setDramaturgyAiLoading(false); }
  }

  async function handleDramaturgyDecision(version: number, findingId: string, approved: boolean) {
    if (!selectedSeriesId) return;
    try {
      const result = await apiRequest<{ decision: any }>(`/api/continuity/series/${selectedSeriesId}/dramaturgy-analyses/${version}/decisions`, {
        method: 'POST', body: JSON.stringify({ findingId, approved, note: approved ? 'Manuell durch Regie freigegeben' : 'Manuell durch Regie abgelehnt' }),
      });
      setDramaturgyDecisions((current) => [...current, result.decision]);
      if (approved) setCorrectionDraft({ version, findingId, projectId: continuityDetail?.series.projectIds[0] ?? '', sceneId: '', field: 'dialogueText', replacementText: '', confirmed: false });
      else setCorrectionDraft((current) => current?.version === version && current.findingId === findingId ? null : current);
      setContinuityNotice(approved ? 'Freigabe gespeichert. Wähle jetzt Szene und Textfeld und prüfe die Änderung.' : 'Korrekturvorschlag abgelehnt.');
    } catch (err) { setContinuityNotice(err instanceof Error ? err.message : 'Entscheidung konnte nicht gespeichert werden.'); }
  }

  function renderCorrectionImpact() {
    if (!correctionDraft) return null;
    const project = projects.find(item => item.id === correctionDraft.projectId);
    const scene = project?.scenes.find(item => item.id === correctionDraft.sceneId);
    if (!project || !scene || !correctionDraft.replacementText.trim()) return null;
    try {
      const nodes = previewSceneTextImpact(project.scenes, project.directorMode === 'ltx-full' ? 'full-clips' : 'storyboard',
        scene.id, correctionDraft.field, scene[correctionDraft.field] ?? '', correctionDraft.replacementText);
      const voices = nodes.filter(node => node.kind === 'voice').length;
      const visuals = nodes.filter(node => node.kind === 'visual').length;
      return <p className="text-xs text-slate-300">{nodes.length ? `Möglicherweise zu prüfen: ${voices} Sprachaufnahme(n), ${visuals} visuelle Szene(n)${nodes.some(node => node.kind === 'timing') ? ', Timing' : ''}${nodes.some(node => node.kind === 'mix') ? ', Tonmix' : ''} und Export. Archivsignaturen entscheiden über Wiederverwendung; keine automatische Neuerzeugung.` : 'Keine Textänderung erkannt.'}</p>;
    } catch {
      return <p className="text-xs text-amber-200">Auswirkungsanalyse für diesen Szenenplan nicht verfügbar. Keine Aussage über Wiederverwendung.</p>;
    }
  }

  async function handleApplyDramaturgyCorrection() {
    if (!selectedSeriesId || !correctionDraft || !correctionDraft.confirmed || applyingCorrection || correctionDraft.replacementText.trim().length > 12000) return;
    const project = projects.find((item) => item.id === correctionDraft.projectId);
    const scene = project?.scenes.find((item) => item.id === correctionDraft.sceneId);
    if (!project || !scene) { setContinuityNotice('Bitte ein gültiges Serienprojekt und eine Szene auswählen.'); return; }
    if (correctionDraft.consentKey !== sceneCorrectionConsent(project,scene.id,correctionDraft.field,scene[correctionDraft.field] ?? '',correctionDraft.replacementText)) { setCorrectionDraft(d => d ? {...d,confirmed:false} : d); setContinuityNotice('Projektstand geändert. Bitte Vorher/Nachher erneut bestätigen.'); return; }
    const latest = [...dramaturgyDecisions].reverse().find((item) => item.analysisVersionId === dramaturgyVersions.find((v) => v.version === correctionDraft.version)?.id && item.findingId === correctionDraft.findingId);
    if (!latest || latest.decision !== 'approved') { setContinuityNotice('Keine aktuell gültige Freigabe. Bitte Analysehistorie aktualisieren.'); return; }
    setApplyingCorrection(true);
    try {
      const result = await apiRequest<{ applied: boolean; application: any; sceneVersion: any; project?: StudioProject }>(`/api/continuity/series/${selectedSeriesId}/dramaturgy-analyses/${correctionDraft.version}/apply`, {
        method: 'POST',
        body: JSON.stringify({ decisionId: latest.id, findingId: correctionDraft.findingId, projectId: project.id, sceneId: scene.id, field: correctionDraft.field, expectedProjectVersion: project.version, expectedProjectUpdatedAt: project.updatedAt, expectedPreviousText: scene[correctionDraft.field] ?? '', replacementText: correctionDraft.replacementText, confirmed: correctionDraft.confirmed }),
      });
      const confirmedProject = readSceneCorrectionProject(result, project, scene.id, correctionDraft.field, correctionDraft.replacementText);
      if (!confirmedProject) throw new Error('Gespeicherte Korrektur konnte nicht bestätigt werden. Projekt neu laden; nicht erneut anwenden.');
      onProjectUpdated(confirmedProject);
      setDramaturgyApplications((current) => [...current, result.application]);
      setCorrectionDraft(null);
      setContinuityNotice('Korrektur angewendet. Der vorherige Szenenstand wurde versioniert gesichert.');
    } catch (err) { setContinuityNotice(err instanceof Error ? err.message : 'Korrektur konnte nicht angewendet werden.'); }
    finally { setApplyingCorrection(false); }
  }

  async function handleCreateSeries() {
    const title = newSeriesTitle.trim();
    if (!title || seriesSubmission.current || pilotStale || directing || pendingSeriesProjectId) return;
    const previousProject = activeProjectIdRef.current;
    seriesSubmission.current = true;
    setCreatingSeries(true);
    setContinuityNotice('');
    try {
      const request = pilotFilm ? { title, pilot: pilotFilm } : { title, logline: idea.trim(), genre, bible: '', projectIds: [] };
      const { series } = await apiRequest<{ series: ContinuitySeries }>('/api/continuity/series', { method: 'POST', body: JSON.stringify(request) });
      if (!series?.id || !Array.isArray(series.projectIds) || series.title !== title ||
          (pilotFilm && (series.projectIds.length !== 1 || series.projectIds[0] !== pilotFilm.id))) {
        throw new Error('Die neue Serie konnte nicht bestätigt werden. Bitte vor einem weiteren Versuch neu laden.');
      }
      setContinuitySeries(current => [series, ...current.filter(row => row.id !== series.id)]);
      setPilotFilm(undefined);
      setNewSeriesTitle('');
      if (previousProject === activeProjectIdRef.current && !productionAbortControllerRef.current) {
        setBriefLink('');
        setSelectedSeriesId(current => current === selectedSeriesId ? series.id : current);
      }
      setContinuityNotice(pilotFilm ? 'Serie mit Pilotfilm angelegt.' : 'Serie angelegt. Ergänze jetzt die Serienbibel.');
    } catch (err) { setContinuityNotice(err instanceof Error ? err.message : 'Serie konnte nicht angelegt werden.'); }
    finally { seriesSubmission.current = false; setCreatingSeries(false); }
  }

  async function handleSaveSeriesBible() {
    if (!continuityDetail || savingSeriesBible) return;
    setSavingSeriesBible(true);
    try {
      const updated = await apiRequest<{ series: ContinuitySeries }>('/api/continuity/series/' + continuityDetail.series.id, { method: 'PUT', body: JSON.stringify({ bible: seriesBibleDraft }) });
      setContinuityDetail((current) => current?.series.id===updated.series.id ? { ...current, series: updated.series } : current);
      setContinuitySeries((current) => current.map((series) => series.id === updated.series.id ? updated.series : series));
      setContinuityNotice('Serienbibel gespeichert.');
    } catch (err) { setContinuityNotice(err instanceof Error ? err.message : 'Serienbibel konnte nicht gespeichert werden.'); }
    finally { setSavingSeriesBible(false); }
  }

  function localDateValue(value: string) { const date = new Date(value); const offset = date.getTimezoneOffset(); return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16); }
  function isoDateValue(value: string) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString(); }
  async function handleSaveKnowledge() {
    if (!continuityDetail || savingContinuityItem || !knowledgeDraft.characterId || !knowledgeDraft.fact.trim()) return;
    setSavingContinuityItem(true);
    try {
      const payload = { characterId: knowledgeDraft.characterId, fact: knowledgeDraft.fact, learnedAt: isoDateValue(knowledgeDraft.learnedAt), factType: knowledgeDraft.factType, subjectCharacterId: knowledgeDraft.subjectCharacterId || undefined, canonicalValue: knowledgeDraft.canonicalValue || undefined, sourceEventId: knowledgeDraft.sourceEventId || undefined };
      await apiRequest<{ knowledge: CharacterKnowledge }>(knowledgeDraft.id ? '/api/continuity/knowledge/' + knowledgeDraft.id : '/api/continuity/series/' + continuityDetail.series.id + '/knowledge', { method: knowledgeDraft.id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      const refreshed = await apiRequest<ContinuitySeriesDetail>('/api/continuity/series/' + continuityDetail.series.id); setContinuityDetail(refreshed);
      setKnowledgeDraft({ id: '', characterId: '', fact: '', learnedAt: getLocalDateTimeInput(), factType: 'fact', subjectCharacterId: '', canonicalValue: '', sourceEventId: '' }); setContinuityNotice('Figurenwissen gespeichert.');
    } catch (err) { setContinuityNotice(err instanceof Error ? err.message : 'Figurenwissen konnte nicht gespeichert werden.'); } finally { setSavingContinuityItem(false); }
  }
  async function handleSaveEvent() {
    if (!continuityDetail || savingContinuityItem || !eventDraft.title.trim()) return;
    setSavingContinuityItem(true);
    try {
      const payload = { title: eventDraft.title, description: eventDraft.description, occurredAt: isoDateValue(eventDraft.occurredAt), kind: eventDraft.kind, subjectCharacterId: eventDraft.subjectCharacterId || undefined, canonicalValue: eventDraft.canonicalValue || undefined, timeMode: eventDraft.timeMode, characterIds: eventDraft.characterIds };
      await apiRequest<{ event: ContinuityEvent }>(eventDraft.id ? '/api/continuity/events/' + eventDraft.id : '/api/continuity/series/' + continuityDetail.series.id + '/events', { method: eventDraft.id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      const refreshed = await apiRequest<ContinuitySeriesDetail>('/api/continuity/series/' + continuityDetail.series.id); setContinuityDetail(refreshed);
      setEventDraft({ id: '', title: '', description: '', occurredAt: new Date().toISOString().slice(0,16), kind: 'fact', subjectCharacterId: '', canonicalValue: '', timeMode: 'present', characterIds: [] }); setContinuityNotice('Ereignis gespeichert.');
    } catch (err) { setContinuityNotice(err instanceof Error ? err.message : 'Ereignis konnte nicht gespeichert werden.'); } finally { setSavingContinuityItem(false); }
  }
  function editKnowledge(item: CharacterKnowledge) { setKnowledgeDraft({ id: item.id, characterId: item.characterId, fact: item.fact, learnedAt: localDateValue(item.learnedAt), factType: item.factType || 'fact', subjectCharacterId: item.subjectCharacterId || '', canonicalValue: item.canonicalValue || '', sourceEventId: item.sourceEventId || '' }); }
  function editEvent(item: ContinuityEvent) { setEventDraft({ id: item.id, title: item.title, description: item.description, occurredAt: localDateValue(item.occurredAt), kind: item.kind || 'fact', subjectCharacterId: item.subjectCharacterId || '', canonicalValue: item.canonicalValue || '', timeMode: item.timeMode || 'present', characterIds: item.characterIds || [] }); }

  async function recoverCompletedMp4(source: ExportCheckpointSource) {
    const project = activeProject;
    if (!project?.ownerId || productionAbortControllerRef.current || savingRoleTakeRef.current || savingGeminiVoice || isVideoShareLeaseActive()) return;
    const identity = {id: project.id, ownerId: project.ownerId, version: project.version, updatedAt: project.updatedAt};
    const controller = new AbortController();
    productionAbortControllerRef.current = controller;
    const current = () => productionMountedRef.current && productionAbortControllerRef.current === controller &&
      !controller.signal.aborted && recoveryProjectRef.current?.id === identity.id &&
      recoveryProjectRef.current.ownerId === identity.ownerId && recoveryProjectRef.current.version === identity.version &&
      recoveryProjectRef.current.updatedAt === identity.updatedAt;
    let recovered: VideoRenderResult | undefined;
    let published = false;
    setDirecting(true);
    setError(null);
    setWorkspaceRun(false);
    setWorkspaceProjectId('');
    dispatchFilmProgress({ type: 'reset' });
    setProductionProgress({ percent: 5, label: 'ZERO prüft die lokale MP4-Sicherung …', stage: 'preflight' });
    try {
      const restored = await recoverConfirmedMp4(identity, {
        read: (project, signal) => exportCheckpointFor(source).read(project, signal),
        restore: (stored, signal) => {
          setProductionProgress({ percent: 80, label: 'ZERO prüft MP4-Spuren und Browser-Decodierung …' });
          return restoreTimelineVideo(stored, signal);
        },
        confirm: signal => projectService.get(identity.id, signal),
        isCurrent: current,
        release: url => URL.revokeObjectURL(url),
      }, controller.signal);
      recovered = restored.video;
      if (!current()) return;
      const stored = restored;
      setHistoricalExportIdentity(identity);
      setProductionVideo(recovered);
      setProductionWarnings([...(stored.manifest.studioExport?.warnings ?? stored.manifest.directorResume?.warnings ?? ['Ältere oder alternative MP4-Sicherung: frühere Produktionswarnungen sind nicht vollständig gespeichert.']),
        ...(source === 'video-studio' ? ['Historischer manueller Video-Studio-Schnitt. Keine Bestätigung eines abgeschlossenen Director-Produktionsauftrags.'] : []),
        ...(stored.manifest.fullSceneClipsUsed ? [stored.manifest.sourceClipProvenance
          ? `Historische MP4 mit ${stored.manifest.sourceClipProvenance.clips.length} gespeicherten Quellclip-Prüfsummen; heutige Quellclips wurden nicht erneut geprüft.`
          : 'Historische MP4 ohne gespeicherte Quellclip-Prüfsummen.'] : []),
        ...(stored.manifest.sourceAudioProvenance ? ['Historische Sprach- und Musik-Prüfsummen vorhanden; heutige Audioquellen wurden nicht erneut geprüft.'] : []),
        ...(stored.manifest.verifiedMusicSource ? ['Historische Musik-Prüfsumme vorhanden; die heutige Musikquelle wurde nicht erneut geprüft.'] : [])]);
      setProductionVideoProjectId(project.id);
      setDownloadFallbackAvailable(false);
      if (source === 'director') setPausedProduction(previous => previous?.projectId === project.id ? null : previous);
      setProductionExportMessage('Lokale MP4-Sicherung erneut geprüft. Kein neuer KI-Auftrag oder Filmexport.');
      setProductionProgress({ percent: 100, label: 'Gespeicherte MP4 wiederhergestellt' });
      published = true;
    } catch (error) {
      if (current()) {
        setError(error instanceof Error ? error.message : 'Lokale MP4-Sicherung nicht verfügbar.');
        setProductionProgress({ percent: 0, label: 'Lokale MP4-Sicherung nicht wiederhergestellt' });
      }
    } finally {
      if (recovered && !published) URL.revokeObjectURL(recovered.videoUrl);
      if (productionAbortControllerRef.current === controller) {
        productionAbortControllerRef.current = null;
        if (productionMountedRef.current) setDirecting(false);
      }
    }
  }

  function startWorkspaceFilm(request: WorkspaceFilmRequest) {
    if (!productionMountedRef.current || directing || savingRoleTakeRef.current || savingGeminiVoice || !canStartVideoProduction(productionAbortControllerRef.current)) {
      throw new Error('Filmproduktion ist noch beschäftigt. Kein zweiter Auftrag gestartet.');
    }
    if (request.kind === 'resume') {
      const project = projects.find(item => item.id === request.projectId);
      if (!project) throw Error('Gespeicherte Episode ist nicht verfügbar. Kein Auftrag gestartet.');
      const plan = prepareWorkspaceFilmResume(project, true);
      // Do not restore saved consent into persistent form controls. The direct
      // click authorizes exactly this resume, and produceFilm owns the lock.
      activeProjectIdRef.current = project.id;
      setActiveProjectId(project.id);
      setOpenedProjectNotice('');
      void produceFilm(project.id, undefined, undefined, false, plan).catch(error => {
        if (productionMountedRef.current) setError(error instanceof Error ? error.message : 'Fortsetzen fehlgeschlagen.');
      });
      return;
    }
    const text = request.idea;
    const infinityPlan = buildInfinityProductionPlan(text, characters, true);
    const specification = resolveProductionSpecification(text, FILM_PRODUCTION_DEFAULT_DURATION_SEC);
    assertSupportedProductionSpecification(specification);
    const dataFilm = isDataFilmIdea(text) && infinityPlan.offlineOnly;
    const plan = prepareWorkspaceFilmRun(text, infinityPlan.durationSec, { dataFilm,
      dataNarration: dataFilm && Boolean(parseDataFilmIdea(text, specification.durationSec)?.shots.some(shot => shot.narration)),
      // This callback is reachable only from the explicitly disclosed Start CTA.
      allowPublicMedia: true, characters });
    assertNewWorkspaceEpisode(plan.idea, projects);
    // Keep the manual draft and media permissions separate from this run.
    setPausedProduction(null); setOpenedProjectNotice('');
    // No await or effect before produceFilm: it owns the existing Safari audio activation.
    void produceFilm(undefined, undefined, undefined, false, plan).catch(error => {
      if (productionMountedRef.current) setError(error instanceof Error ? error.message : 'Filmauftrag fehlgeschlagen.');
    });
  }

  const manualFilmInput = { idea, genre, targetDurationSec, characterId, offlineOnly, generateImages, fullClipMode,
    sendClipReferences, sendAudioReferences, allowOwnServerCpuMp4, mixProjectMusic, voiceMode, autoVoice,
    roleDialogue, localCast, autoCloudCastConsent, selectedSeriesId };
  const direction=useMemo(()=>durationEdit===null ? readDirection(idea,targetDurationSec) : {plan:undefined,issue:undefined},
    [idea,targetDurationSec,durationEdit]);
  function showIdea(write=false) {
    window.requestAnimationFrame(()=>{
      const box=document.getElementById(fieldId+'-idea') as HTMLTextAreaElement|null;
      if(write){
        box?.focus?.({preventScroll:true});
        if(box?.value===defaultIdea)box.select();
      }
      box?.scrollIntoView?.({block:'start'});
    });
  }
  function loadAnime(){
    if(activePause || !openManualDraft(craneDraft))return false;
    setOpenedProjectNotice('Anime-Entwurf geöffnet. Ändere die Handlung in der Filmidee und prüfe unten die Einstellungen.');
    showIdea();
    return true;
  }

  const manualDraft: DirectorDraftInput = {
    idea, genre, durationSec:targetDurationSec, characterId, seriesId:selectedSeriesId,
    narration: localCast ? piperRole ? 'choose' : 'local-cast' : !autoVoice && !roleDialogue && (voiceMode === 'local' || voiceMode === 'none')
      ? voiceMode : 'choose',
  };
  function loadDialogueSample() {
    if (!privateVoice || !openManualDraft(dialogueDraft))return false;
    setPiperRole(dialogueRole);
    setOpenedProjectNotice('Die letzte Schicht ist geladen. Du kannst den Text ändern. Jaro ist für Thorsten ausgewählt. Starte die Aufnahme mit „Film produzieren (MP4)“.');
    window.requestAnimationFrame(()=>document.getElementById(fieldId+'-idea')?.scrollIntoView?.({block:'center'}));
    return true;
  }
  function openManualDraft(draft:DirectorDraftInput):boolean {
    if (productionAbortControllerRef.current || savingRoleTakeRef.current || savingGeminiVoice || videoShareInProgress) return false;
    setBriefLink('');
    const form = safeDraftForm(draft,characters.map(c=>c.id),continuitySeries.map(s=>s.id));
    setIdea(form.idea);
    setGenre(form.genre);
    setTargetDurationSec(form.durationSec);
    setCharacterId(form.characterId);
    setPendingSeriesProjectId('');
    setSelectedSeriesId(form.seriesId);
    // Load only an editable brief. Never attach old provider consent, run another
    // project or change the persisted checkpoint of a paused production.
    setOfflineOnly(true);
    setFullClipMode(false);
    setGenerateImages(false);
    setSendAudioReferences(false);
    setSendClipReferences(false);
    setAllowOwnServerCpuMp4(false);
    setAutoVoice(false);
    setAutoCloudCastConsent(false);
    setRoleDialogue(false);
    setMixProjectMusic(false);
    setVoiceMode(form.voiceMode);
    setLocalCast(form.localCast);
    setPiperRole('');
    resetZeroGpuCheck();
    setPausedProduction(null);
    setWorkspaceRun(false);
    setWorkspaceProjectId('');
    dispatchFilmProgress({type:'reset'});
    setError(null);
    setOpenedProjectNotice('Entwurf geöffnet. Die Produktion startet erst auf deinen Wunsch.' +
      (form.missingReference ? ' Eine Figur oder Serie ist nicht verfügbar. Bitte wähle sie erneut aus.' : '') +
      (form.reselectVoice ? ' Bitte wähle die Stimme erneut aus.' : '') +
      (previewVersion ? '' : ' Externe Freigaben sind zurückgesetzt.'));
    return true;
  }

  async function tryLocalFilmExample() {
    if (!previewVersion || directing || savingRoleTakeRef.current || savingGeminiVoice ||
        !canStartVideoProduction(productionAbortControllerRef.current) || videoShareInProgress) return;
    setExampleStarted(true);
    setWatchExample(false);
    try {
      const { plan, projectId } = prepareLocalFilmExample(projects);
      if (projectId) {
        activeProjectIdRef.current = projectId;
        setActiveProjectId(projectId);
      }
      // Start before the first await so iOS retains the user's audio gesture.
      // Do not change the manually entered idea, series, draft or permissions.
      await produceFilm(projectId, undefined, undefined, false, plan);
    } catch (reason) {
      if (productionMountedRef.current) setError(reason instanceof Error ? reason.message : 'Testfilm konnte nicht gestartet werden.');
    }
  }

  async function handleCreateFilm(e: React.FormEvent) {
    e.preventDefault();
    if (durationEdit !== null) return;
    await produceFilm(activePause?.projectId);
  }

  async function produceFilm(resumeProjectId?: string, finishMode?: 'archive' | 'device', switchVoice?: LocalVoiceSwitch, autoThorstenSwitch = false, workspace?: WorkspaceFilmRun) {
    const input = workspace ?? manualFilmInput;
    let productionCharacters = characters;
    const productionSpeakerLabel = (id: string) => id === 'narrator' ? 'Erz\u00e4hler' : productionCharacters.find(character => character.id === id)?.name ?? id;
    const { idea, genre, targetDurationSec, characterId, offlineOnly, generateImages, fullClipMode,
      sendClipReferences, sendAudioReferences, allowOwnServerCpuMp4, mixProjectMusic, voiceMode, autoVoice, roleDialogue, autoCloudCastConsent } = input;
    let selectedSeriesId = input.selectedSeriesId;
    if (savingRoleTakeRef.current || savingGeminiVoice || (!resumeProjectId && !idea.trim()) || !canStartVideoProduction(productionAbortControllerRef.current)) return;
    const example = Boolean(previewVersion && workspace?.idea === DATA_FILM_EXAMPLE);
    if(!resumeProjectId && !finishMode && !fullClipMode && !isDataFilmIdea(idea)){
      try{
        const requirement=directorClipRequirement(idea,resolveProductionSpecification(idea,targetDurationSec));
        if(requirement){
          setError(requirement);
          if(!workspace)showIdea();
          return;
        }
      }catch(e){setError(e instanceof Error?e.message:'Filmidee prüfen.');return;}
    }
    revealExample.current = example;
    setExampleStarted(example);
    setWatchExample(false);
    if (previewVersion && (!offlineOnly || fullClipMode || generateImages || sendAudioReferences || sendClipReferences ||
        allowOwnServerCpuMp4 || autoVoice || autoCloudCastConsent || !['none', 'local'].includes(voiceMode))) {
      setError('Für diese Preview kannst du einen lokalen Film mit oder ohne synthetische Stimmen erstellen.');
      return;
    }
    setWorkspaceRun(Boolean(workspace));
    setWorkspaceProjectId(workspace && resumeProjectId ? resumeProjectId : '');
    dispatchFilmProgress({ type: 'reset' });
    setError(null);
    // Validate an explicit data film before voice model preflight or draft requests.
    let silentDataFilm = false;
    if (!resumeProjectId && isDataFilmIdea(idea)) {
      if (!offlineOnly || fullClipMode) {
        setError('ZERO Datenfilm benötigt lokalen Storyboard-Schnitt und ein lokal erstelltes Drehbuch. Keine externen Modelle gestartet.');
        return;
      }
      try { silentDataFilm = !parseDataFilmIdea(idea, targetDurationSec)?.shots.some(shot => shot.narration); }
      catch (error) { setError(error instanceof Error ? error.message : 'Ungültiger ZERO Datenfilm.'); return; }
    }
    const localFinish = finishMode !== undefined;
    const revoiceSavedCut = finishMode === 'device';
    const resumeProject = projects.find(project => project.id === resumeProjectId);
    if (resumeProject?.directorInput?.localScore !== undefined && !mixProjectMusic) {
      setError('Für die gespeicherte Filmmusik bitte das Einmischen erlauben.');
      return;
    }
    const workspaceResumeIdentity = workspace && resumeProject ? {
      id: resumeProject.id,
      ownerId: resumeProject.ownerId,
      directorLocalRoleFallback: resumeProject.directorLocalRoleFallback,
    } : undefined;
    if (resumeProject?.directorMode === 'ltx-full' && !localFinish &&
        ((resumeProject.directorInput?.sendClipReferences && !sendClipReferences) || (resumeProject.directorInput?.sendAudioReferences && !sendAudioReferences))) {
      setError('Für diese Episode wurden Bild-/Audioreferenzen verwendet. Bitte bestätige die ursprünglichen Medienfreigaben erneut, damit ZERO die archivierten Clips unverändert zuordnen kann.');
      return;
    }
    let selectedVoice: NonNullable<StudioProject['directorVoice']> = silentDataFilm ? 'none' : switchVoice ?? (revoiceSavedCut ? 'device' : resumeProject?.directorVoice ?? (autoVoice ? 'device' : voiceMode));
    const localRoleFallback = Boolean(switchVoice || revoiceSavedCut || resumeProject?.directorLocalRoleFallback);
    const useVoice = selectedVoice !== 'none';
    const localRoles = resumeProjectId ? Boolean(resumeProject?.directorInput?.localCast) : input.localCast === true;
    if (localRoles && (selectedVoice !== 'local' || localRoleFallback || (!resumeProjectId && (autoVoice || !offlineOnly || fullClipMode)) ||
        sendClipReferences || sendAudioReferences || allowOwnServerCpuMp4)) {
      setError('Lokale eSpeak-Rollen benötigen den Storyboard-Modus ohne externe Übermittlung.');
      return;
    }
    const savedMode = resumeProject?.directorMode;
    const strictClipRun = !localFinish && (savedMode ? savedMode === 'ltx-full' : fullClipMode);
    const reuseArchivedClips = Boolean(resumeProjectId) && !strictClipRun;
    // A normal resume may decode an existing MP4 even if new rendering is blocked.
    const mayRecoverCompleted = Boolean(resumeProjectId && !localFinish && !switchVoice && (strictClipRun || savedMode === 'storyboard'));
    // Only entirely local routes may preflight without a recorder. The
    // compositor checks the actual scenes and encoder before drawing.
    const dataFilmSource = !strictClipRun && !useVoice && !localFinish && !switchVoice && !sendAudioReferences &&
      !sendClipReferences && !allowOwnServerCpuMp4 && !autoCloudCastConsent &&
      (resumeProjectId ? resumeProject?.directorInput?.offlineOnly && !resumeProject.directorInput.generateImages :
        silentDataFilm && offlineOnly && !generateImages)
      ? (resumeProjectId ? resumeProject?.directorInput?.idea : idea) : undefined;
    const dataFrames = Boolean(dataFilmSource && isDataFilmIdea(dataFilmSource));
    const spokenStoryboard = selectedVoice === 'local' && !strictClipRun && !localFinish && !switchVoice &&
      !sendAudioReferences && !sendClipReferences && !allowOwnServerCpuMp4 && !autoCloudCastConsent &&
      !autoVoice && (resumeProjectId
        ? Boolean(savedMode === 'storyboard' && resumeProject?.directorInput?.offlineOnly &&
            !resumeProject.directorInput.generateImages && resumeProject.targetDurationSec <= MAX_SPOKEN_FRAME_SECONDS &&
            resumeProject.scenes.every(scene => !scene.imageUrl && !scene.videoUrl))
        : offlineOnly && !generateImages && targetDurationSec <= MAX_SPOKEN_FRAME_SECONDS);
    let renderPrerequisiteError: Error | undefined;
    try { renderPrerequisiteError = checkDirectorRenderPrerequisites(useVoice, mayRecoverCompleted, dataFrames, spokenStoryboard); }
    catch (error) { setError(error instanceof Error ? error.message : 'Lokaler Videoexport nicht verfügbar.'); return; }
    setDirecting(true);
    const abortController = new AbortController();
    productionAbortControllerRef.current = abortController;
    // Safari requires AudioContext.resume() to be invoked during a user gesture.
    // Start it synchronously in the submit handler, before the first awaited API call.
    let prewarmedAudioContext: AudioContext | null = null;
    let audioActivation: Promise<void> | undefined;
    let audioKeepAlive: OscillatorNode | null = null;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx && !renderPrerequisiteError) {
        prewarmedAudioContext = new AudioCtx();
        audioActivation = prewarmedAudioContext.resume();
        void audioActivation.catch(() => {});
        // Keep Safari's user-gesture-authorized AudioContext active while the
        // Director performs its network/TTS steps before the renderer starts.
        const silentGain = prewarmedAudioContext.createGain();
        silentGain.gain.value = 0;
        audioKeepAlive = prewarmedAudioContext.createOscillator();
        audioKeepAlive.connect(silentGain).connect(prewarmedAudioContext.destination);
        audioKeepAlive.start();
      }
    } catch {
      try { audioKeepAlive?.stop(); } catch { /* gesture keep-alive may not have started */ }
      try { audioKeepAlive?.disconnect(); } catch { /* context may already be closed */ }
      if (prewarmedAudioContext && prewarmedAudioContext.state !== 'closed') {
        await prewarmedAudioContext.close().catch(() => {});
      }
      prewarmedAudioContext = null;
      audioActivation = undefined;
      audioKeepAlive = null;
    }
    const isCurrentProduction = () => productionMountedRef.current && productionAbortControllerRef.current === abortController;
    if (!isCurrentProduction()) return;
    setError(null);
    setPausedProduction(null);
    const clearProductionPreview = () => {
      setProductionWarnings([]);
      setProductionExportMessage('');
      setDownloadFallbackAvailable(false);
      // The pending native share owns its immutable operation.video reference.
      // Clearing the visible preview releases only its media URL; the share gate
      // retains the original render/Blob until navigator.share settles.
      setProductionVideo(null);
      setHistoricalExportIdentity(null);
      setProductionVideoProjectId('');
    };
    if (!mayRecoverCompleted && !renderPrerequisiteError) clearProductionPreview();
    setProductionProgress({ percent: 1, label: resumeProjectId ? 'ZERO lädt die gespeicherte Episode …' : 'ZERO startet die autonome Episode …', stage: 'preflight' });
    let resumableProjectId: string | undefined = resumeProjectId;
    if (resumeProjectId) rememberFilmProject(resumeProjectId);
    let deviceVoice: ReturnType<typeof createDevicePiperSession> | undefined;
    let autoPiperStatus: unknown;
    let deviceCacheVerified = false;
    let usePiperAlternate = false;
    let balanceNewRoleMixes = strictClipRun && !resumeProjectId;
    // Keep an execution-local warning record, independent of async React state.
    // The hashed MP4 checkpoint must retain both pipeline and route warnings.
    const directorRunWarnings = new Set<string>();
    const verifiedNewVideoContracts = new Set<RequiredVideoContract>();
    const verifyNewQuota = createNewFilmQuotaProbe(checkEarlyZeroGpuQuota);
    const verifyNewQwen = createLazyReadinessCheck(checkQwenFreeRoute);
    const reviewNewVideo = (models: readonly RequiredVideoContract[], signal?: AbortSignal) =>
      reviewNewDirectorVideoContracts(models, async (model, active) => {
        await verifyNewQuota(model, active);
        const layout = !resumeProjectId && strictClipRun && resolveProductionSpecification(idea, targetDurationSec).aspectRatio === '16:9'
          ? 'wide-v1' : undefined;
        await checkZeroGpuAvailability(model, active, undefined, layout);
      }, verifiedNewVideoContracts, signal);
    let optionalAudioRoute: OptionalAudioRoute | undefined;
    let scoreSourceRecovery: {project:{id:string;ownerId?:string;version:number;updatedAt:string};proof:AudioByteIdentity}|undefined;
    let exactSourceRecovery: {project: {id:string;ownerId?:string;version:number;updatedAt:string}; proof: SourceClipProvenance; audioProof?: SourceAudioProvenance} | undefined;
    const recordProductionWarning = (message: string) => {
      if (!isCurrentProduction() || abortController.signal.aborted || directorRunWarnings.has(message)) return;
      directorRunWarnings.add(message);
      setProductionWarnings(current => current.includes(message) ? current : [...current, message]);
    };
    async function resolveThorsten(signal?: AbortSignal) {
      const result = await resolveCachedThorstenRuntime({
        worker: async activeSignal => (await apiRequest<{ status: string }>('/api/audio/tts/piper/status', {
          signal: activeSignal ? AbortSignal.any([activeSignal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
        })).status,
        device: activeSignal => Boolean(prewarmedAudioContext && typeof Worker !== 'undefined')
          ? hasVerifiedDevicePiperCache(activeSignal) : Promise.resolve(false),
      }, signal);
      autoPiperStatus = result.workerStatus;
      deviceCacheVerified = result.engine === 'device';
      if (!result.engine) throw new Error('ZERO AUTO: Weder der eigene Piper-Worker noch der Gerätecache sind ohne Download verifiziert. Fertige Medien bleiben erhalten.');
      return result.engine;
    }
    const resumeSettings = () => ({ strictClipRun, localFinish, switchVoice, voice: selectedVoice, localRoleFallback,
      mixProjectMusic, sendClipReferences, sendAudioReferences, allowOwnServerCpuMp4 });
    try {
      // A normal resume checks the already completed export before any
      // model readiness, role synthesis, clip lookup or new rendering.
      if (resumeProjectId && mayRecoverCompleted) {
        const signal = abortController.signal;
        const fresh = await projectService.get(resumeProjectId, signal);
        signal.throwIfAborted();
        if (workspaceResumeIdentity && workspace) assertWorkspaceFilmResumeUnchanged(fresh, workspaceResumeIdentity, workspace);
        const intent = directorResumeIntent(fresh,resumeSettings());
        if (intent) {
          const graph = compileProductionGraph(fresh.scenes, strictClipRun ? 'full-clips' : 'storyboard');
          const duration = createVideoFramePlan(fresh.scenes.map(scene=>scene.durationSec),VIDEO_EXPORT_FPS).reduce((sum,frame)=>sum+frame.frameCount,0)/VIDEO_EXPORT_FPS;
          if (graph.durationSec > 0) {
            setProductionProgress({ percent: 5, label: 'ZERO prüft die bereits fertiggestellte MP4 …', stage: 'preflight' });
            const restored = await recoverDirectorExport(fresh,intent,duration,useVoice,{
              read:(project,activeSignal)=>videoExportCheckpoint.readForResume(project,activeSignal),
              restore:restoreTimelineVideo,
              confirm:activeSignal=>projectService.get(resumeProjectId,activeSignal),
              confirmSourceClips:async (project,proof,activeSignal)=> {
                try { await assertSourceClipArchive(project,proof,await readVerifiedDirectorArchive(project,activeSignal),activeSignal); }
                catch (error) {
                  activeSignal?.throwIfAborted();
                  throw new Error('Quellclip-Archiv stimmt nicht mit der gespeicherten MP4 überein oder ist nicht prüfbar. Ist die historische MP4 intakt, kann sie separat wiederhergestellt werden. Kein automatischer Neuauftrag.', {cause:error});
                }
              },
              confirmSourceAudio: async (project, proof, activeSignal) => {
                await confirmSourceAudio(project.id, project.scenes, useVoice,
                  mixProjectMusic ? suggestProjectMusic(project.assets ?? [], '', false) : undefined, proof, activeSignal);
              },
              release:url=>URL.revokeObjectURL(url),
              confirmMusicSource: async (project,proof,activeSignal) => {
                const reviewed=await reviewDirectorScore(project,activeSignal);
                if (!sameAudioByteIdentity(reviewed.identity,proof)) throw Error('Gespeicherte Filmmusik wurde verändert. Kein automatischer Neuauftrag.');
              },
              onDecodeFailure:recovery=>{
                if (recovery) {
                  const {id,ownerId,version,updatedAt}=recovery.project;
                  if ('sourceClipProvenance' in recovery) exactSourceRecovery={project:{id,ownerId,version,updatedAt},proof:recovery.sourceClipProvenance,audioProof:recovery.sourceAudioProvenance};
                  else scoreSourceRecovery={project:{id,ownerId,version,updatedAt},proof:recovery.verifiedMusicSource};
                  for(const warning of recovery.warnings) recordProductionWarning(warning);
                }
                if (!renderPrerequisiteError) recordProductionWarning(scoreSourceRecovery
                  ? 'Lokale MP4 nicht erneut verifizierbar; ZERO verwendet ausschließlich die bestätigte Filmmusik erneut.'
                  : recovery ? 'Lokale MP4 nicht erneut verifizierbar; ZERO schneidet ausschließlich die bestätigten Originalclips und gespeicherten Stimmen erneut.'
                  : 'Lokale MP4 nicht erneut verifizierbar; ZERO setzt den normalen Archivschnitt fort.');
              },
            },signal);
            if(restored){
              if(!isCurrentProduction()||signal.aborted){URL.revokeObjectURL(restored.video.videoUrl);signal.throwIfAborted();return;}
              setDownloadFallbackAvailable(false);
              setHistoricalExportIdentity(null);
              setProductionVideo(restored.video);
              setProductionWarnings([...restored.warnings, ...(strictClipRun && !restored.sourceClipProvenance
                ? ['Ältere MP4 ohne gespeicherte Quellclip-Prüfsummen; nur die fertige Datei wurde erneut geprüft.'] : []), ...(strictClipRun && !restored.sourceAudioProvenance
                ? ['Ältere MP4 ohne gespeicherte Sprach- und Musik-Prüfsummen.'] : [])]);
              setProductionVideoProjectId(restored.project.id);
              setPausedProduction(null);
              setProductionExportMessage(strictClipRun
                ? restored.sourceClipProvenance
                  ? 'KI-MP4 erneut dekodiert; gespeicherte Quellclip-Prüfsummen stimmen mit der aktuellen Archivliste überein. Keine Neuerzeugung.'
                  : 'Vollständige KI-MP4 erneut geprüft und wiederhergestellt. Keine neue Sprach- oder Videoerzeugung.'
                : 'Storyboard-MP4 erneut geprüft und wiederhergestellt. Die vorhandene Datei wurde übernommen.');
              setProductionProgress({ percent: 100, label: 'Gespeicherte vollständige MP4 wiederhergestellt', stage: 'complete' });
              rememberFilmProject(restored.project.id);
              activeProjectIdRef.current=restored.project.id;
              setActiveProjectId(restored.project.id);
              onProjectUpdated(restored.project);
              return;
            }
          }
        }
      }
      // A recovery miss is never permission to bypass the original render gate.
      if (renderPrerequisiteError) throw new Error('Keine passende, vollständig bestätigte MP4 wiederhergestellt. ' + renderPrerequisiteError.message, { cause: renderPrerequisiteError });
      if (mayRecoverCompleted) {
        clearProductionPreview();
        if (directorRunWarnings.size) setProductionWarnings([...directorRunWarnings]);
      }
      if (autoThorstenSwitch) {
        setProductionProgress({ percent: 2, label: 'ZERO AUTO prüft die kostenlose Thorsten-Stimme …' });
        selectedVoice = await resolveThorsten(abortController.signal);
        switchVoice = selectedVoice;
      } else if (!resumeProjectId && !localFinish) {
        const allowCloudCast = autoVoice && useVoice && autoCloudCastConsent;
        if (!workspace) setAutoCloudCastConsent(false);
        setProductionProgress({ percent: 2, label: 'ZERO prüft die erforderlichen kostenlosen Produktionsschnittstellen …' });
        const requestedLipSync = strictClipRun ? newDirectorFilmLipSyncIntents(idea) : [directorLipSyncIntent(idea)];
        const automatic = await preflightNewDirectorMedia({
          strictClips: strictClipRun,
          requireAudioAnimation: requestedLipSync.includes('required'),
          audioAnimationPossible: directorAudioAllowed({
            audioAnimationExcluded: requestedLipSync.every(intent => intent === 'excluded'),
            sendClipReferences, sendAudioReferences, useVoice,
          }),
          automaticVoice: autoVoice && useVoice,
          allowCloudCast,
        }, {
          video: signal => reviewNewVideo(['ltx23'], signal),
          videoQuotaFloor: verifyNewQuota,
          thorsten: resolveThorsten,
          gemini: probeAutomaticGeminiStatus,
          qwen: verifyNewQwen,
        }, abortController.signal);
        // The existing draft request persists the selected concrete provider.
        if (automatic) selectedVoice = automatic;
        if (workspace) setProductionProgress({ percent: 2, label: 'Sprachroute gewählt: ' + ({ device:'Thorsten Gerätecache', piper:'Thorsten Piper', gemini:'Gemini Free', qwen:'Qwen ZeroGPU', local:'eSpeak lokal', none:'ohne Stimme' } as const)[selectedVoice] + ' · Verfügbarkeit geprüft, Synthese ausstehend', stage: 'preflight' });
      }
      deviceVoice = !exactSourceRecovery && selectedVoice === 'device' ? createDevicePiperSession((label, percent) => {
        if (isCurrentProduction()) setProductionProgress(current => ({ ...current, label: label + ' · ' + percent + '% geladen' }));
      }, true) : undefined;
      const voiceTimingContext = prewarmedAudioContext;
      const voiceDurations = new Map<string, number>();
      const measureVoiceDuration = voiceTimingContext ? async (url: string, signal?: AbortSignal) => {
        signal?.throwIfAborted();
        const inline = url.startsWith('data:');
        const cached = inline ? voiceDurations.get(url) : undefined;
        if (cached !== undefined) return cached;
        const duration = await inspectVideoVoiceDuration(voiceTimingContext, url, signal);
        signal?.throwIfAborted();
        if (inline) voiceDurations.set(url, duration);
        return duration;
      } : undefined;
      let draftVersion: number | undefined;
      let checkpointProject: StudioProject | undefined;
      async function persistProductionScenes(projectId: string, scenes: StudioProject['scenes'], status: 'In Produktion' | 'Schnittbereit', signal?: AbortSignal) {
        const { project } = await apiRequest<{ project: StudioProject }>(`/api/projects/${projectId}`, {
          method: 'PUT',
          body: JSON.stringify({ scenes, status, expectedVersion: draftVersion,
            snapshotNote: status === 'In Produktion' ? 'Fertige Sprecheraufnahmen vor Unterbrechung' : 'ZERO autonome Episode: Szenen und Sprecheraufnahmen' }),
          signal,
        });
        draftVersion = project.version;
        checkpointProject = project;
        if (isCurrentProduction() && !abortController.signal.aborted) {
          onProjectUpdated(project);
          activeProjectIdRef.current = project.id;
          setActiveProjectId(project.id);
        }
        return project;
      }
      // Per-run, bounded byte proofs only; no retained video blobs or extra archive downloads.
      const reviewedClipBytes = new Map<string, ClipByteIdentity>();
      const repairAttempted = new Set<string>();
      const captureReviewedFrame = async (url: string, duration: number, signal?: AbortSignal) => {
        const proof = requireClipByteIdentity(reviewedClipBytes.get(url));
        try { return await captureContinuationFrame(url, signal, undefined, undefined, duration, true, proof); }
        catch (error) {
          signal?.throwIfAborted();
          throw new ProjectVideoIntegrityError('Geprüfte Figurenreferenz nicht mehr lesbar. Keine automatische Neuerzeugung.', { cause: error });
        }
      };
      const findReviewedArchive = (projectId: string, scene: FullClipScene & { productionSignature: string }, assets: readonly ArchivedSceneClip[], signal?: AbortSignal,
        repair?: (url: string, proof: ClipByteIdentity, signal?: AbortSignal) => Promise<void>) =>
        findCompleteArchivedClip(projectId, scene, assets, signal, async (url, activeSignal, asset) => {
          const proof = requireClipByteIdentity(asset);
          if (assets.filter(row => row.id === asset?.id).length !== 1) throw new ProjectVideoIntegrityError();
          const previousProof = reviewedClipBytes.get(url);
          if (previousProof && !sameClipByteIdentity(previousProof, proof)) throw new ProjectVideoIntegrityError();
          const inspect = () => inspectArchivedClipQuality(url, scene.durationSec, activeSignal, undefined, undefined, proof);
          let quality: Awaited<ReturnType<typeof inspectArchivedClipQuality>>;
          try { quality = await inspect(); }
          catch (error) {
            activeSignal?.throwIfAborted();
            if (!(error instanceof ProjectVideoCorruptPayloadError) || !repair || repairAttempted.has(url)) throw error;
            repairAttempted.add(url);
            await repair(url, proof, activeSignal);
            activeSignal?.throwIfAborted();
            quality = await inspect();
          }
          activeSignal?.throwIfAborted();
          if (quality.duration + 1e-6 >= scene.durationSec && isCurrentProduction()) {
            const message = clipVisualReviewWarning(quality.motion);
            if (message) recordProductionWarning(`${scene.title} · ${message}`);
          }
          if (quality.duration + 1e-6 >= scene.durationSec) reviewedClipBytes.set(url, proof);
          return quality.duration;
        });
      let geminiReadiness: Promise<void> | undefined;
      function ensureGeminiReady(signal?: AbortSignal) {
        return geminiReadiness ??= apiRequest<{ status: string }>('/api/audio/tts/status', { signal }).then(({ status }) => {
          if (status !== 'eligible') throw new Error(geminiVoiceStatusMessage(status));
        });
      }
      async function verifySelectedVoice(signal?: AbortSignal) {
        signal?.throwIfAborted();
        if (!useVoice) return;
        if (selectedVoice === 'gemini') await ensureGeminiReady(signal);
        else if (selectedVoice === 'qwen') await (resumeProjectId ? checkQwenAvailability : verifyNewQwen)(signal);
        if (selectedVoice === 'piper') {
          const { status } = await apiRequest<{ status: string }>('/api/audio/tts/piper/status', { signal });
          if (status !== 'loaded' && status !== 'cached') throw new Error('Piper: freigegebener Thorsten-Worker oder geprüfter Modellcache nicht verfügbar. Kein Download gestartet.');
        }
        // The archive export's explicit Thorsten AUTO choice permits the same
        // voice on the own worker. Probe only if a missing take needs synthesis.
        if (revoiceSavedCut && selectedVoice === 'device' && !deviceCacheVerified && !usePiperAlternate) {
          usePiperAlternate = await resolveThorsten(signal) === 'piper';
          if (usePiperAlternate) recordProductionWarning('Thorsten AUTO: eigener cache-geprüfter Piper-Worker statt Gerätecache.');
        }
        if (((selectedVoice === 'device' && !usePiperAlternate) || selectedVoice === 'local') && (!voiceTimingContext || typeof Worker === 'undefined')) {
          throw new Error('Lokale Stimme: AudioContext oder Web Worker im Browser nicht verfügbar.');
        }
        if (selectedVoice === 'device' && !usePiperAlternate && !deviceCacheVerified) {
          deviceCacheVerified = await hasVerifiedDevicePiperCache(signal);
          if (!deviceCacheVerified) throw new Error('Lokaler Thorsten-Modellcache fehlt oder ist beschädigt. Kein Download gestartet.');
        }
        signal?.throwIfAborted();
      }
      const ensureNarrationReady = createLazyReadinessCheck(verifySelectedVoice);
      async function generateGeminiLine(text: string, voice: GeminiCastVoice, signal?: AbortSignal, direction?: NarratorDirection, speakerId = 'narrator') {
        const projectId = resumableProjectId;
        if (!projectId || !checkpointProject || !measureVoiceDuration) throw new Error('Gemini-Rollenaufnahme benötigt ein gespeichertes Projekt und Audioprüfung.');
        const spoken = spokenGermanText(text);
        return archiveGeminiRoleTake<StudioProject>({ projectId, speakerId, text, spoken, voice, direction }, {
          current: () => {
            if (!checkpointProject || checkpointProject.id !== projectId || checkpointProject.version !== draftVersion) throw new Error('Sprach-Checkpoint ist nicht aktuell. Episode neu öffnen.');
            return checkpointProject;
          },
          refresh: activeSignal => projectService.get(projectId, activeSignal),
          ready: ensureGeminiReady,
          synthesize: (activeSignal, requestKey) => requestGeminiRoleVoice(spoken, voice, activeSignal, direction, checkpointProject?.directorInput?.mediaAdmissionVersion === 1 ? requestKey : undefined),
          onDeferred: delay => {
            if (isCurrentProduction()) setProductionProgress(current => ({ ...current, stage: 'voiceover', label: `ZERO wartet auf das kostenlose Sprach-Minutenlimit (${Math.ceil(delay / 1000)} s). Gespeicherte Aufnahmen bleiben erhalten.` }));
          },
          validate: async (url, activeSignal) => (await measureVoiceDuration(url, activeSignal)) > 0,
          save: (asset, activeSignal) => apiRequest<{ asset: ProjectAsset; project: StudioProject }>(
            '/api/projects/' + encodeURIComponent(projectId) + '/assets',
            { method: 'POST', body: JSON.stringify(asset), signal: activeSignal }),
          accept: project => {
            checkpointProject = project;
            productionAssets = project.assets;
            draftVersion = project.version;
            if (isCurrentProduction() && !abortController.signal.aborted) onProjectUpdated(project);
          },
          pendingAudio: geminiPendingRoleTakes.current,
        }, !localFinish && !localRoleFallback, signal);
      }
      async function generateNarration(text: string, signal?: AbortSignal, direction?: NarratorDirection) {
        const spoken = spokenGermanText(text);
        if (selectedVoice === 'gemini') return { audioDataUrl: await generateGeminiLine(text, 'Charon', signal, direction), modelUsed: GEMINI_CAST_TTS_MODEL };
        if (selectedVoice === 'qwen') throw new Error('Die Qwen-Erzähleraufnahme muss zuerst im Rollenarchiv gespeichert werden. Episode fortsetzen.');
        // AUTO checks the actual spoken text before invoking either runtime.
        // Explicit and resumed voice selections retain their existing contract.
        const automaticRuntime = !resumeProjectId && !localFinish && autoVoice
          ? chooseAutomaticFilmVoice(autoPiperStatus, Boolean(deviceVoice && !usePiperAlternate), spoken)
          : undefined;
        if (automaticRuntime === null) throw new Error('ZERO AUTO: Keine kostenlose Thorsten-Stimme für diese Textlänge verfügbar. Keine automatische Kürzung.');
        await ensureNarrationReady(signal);
        signal?.throwIfAborted();
        if (automaticRuntime === 'piper' && deviceVoice && !usePiperAlternate) {
          return requestPiperVoiceover(spoken, signal);
        }
        if (deviceVoice && !usePiperAlternate) {
          try {
            return await deviceVoice.synthesize(spoken, signal, devicePiperPerformanceSpeed(direction));
          } catch (error) {
            signal?.throwIfAborted();
            if (!canRouteDevicePiperToWorker(error, autoPiperStatus)) throw error;
            usePiperAlternate = true;
            const message = 'Lokale Thorsten-Stimme vor der Inferenz ausgefallen. ZERO verwendet dieselbe freigegebene Stimme auf dem eigenen Piper-Worker.';
            recordProductionWarning(message);
          }
        }
        return (selectedVoice === 'piper' || usePiperAlternate ? requestPiperVoiceover : synthesizeLocalNarration)(spoken, signal);
      }
      let productionAssets: readonly ProjectAsset[] = [];
      let productionGenre = resumeProject?.genre ?? genre;
      // The roles checkbox explicitly authorizes transmitting missing character lines
      // to the anonymous free Qwen Space. The separate local-draft checkbox
      // only controls text/image planning. Local-finish mode never sends new lines.
      const qwenNarrator = selectedVoice === 'qwen';
      const autoQwenRoles = !localRoles && (roleDialogue || qwenNarrator) && useVoice && selectedVoice !== 'gemini' && !localFinish && !localRoleFallback;
      function projectLipSyncIntents(project: StudioProject) {
        return directorSceneLipSyncIntents(project.directorInput?.lipSyncScopeVersion !== undefined ? project.directorInput.idea : project.directorInput?.idea ?? (resumeProjectId ? undefined : idea),
          project.scenes.length, project.directorInput?.lipSyncScopeVersion);
      }
      function verifyLipSyncPrerequisites(project: StudioProject, phase: 'structure' | 'media') {
        if (phase === 'structure') assertDirectorMotionPlan(project.scenes, abortController.signal);
        assertDirectorSceneLipSyncPlan({
          phase, intents: projectLipSyncIntents(project),
          sendClipReferences, sendAudioReferences, useVoice,
          scenes: project.scenes.map(scene => ({ ...scene, hasVoiceAudio: Boolean(scene.audioDataUrl && voiceTimingContext) })),
        });
      }
      async function prepareDirectorRoles(project: StudioProject, signal?: AbortSignal): Promise<StudioProject> {
        signal?.throwIfAborted();
        compileProductionGraph(project.scenes, strictClipRun ? 'full-clips' : reuseArchivedClips ? 'archive-cut' : 'storyboard');
        if (Boolean(project.directorInput?.localCast) !== localRoles) throw Error('Rollenmodus hat sich geändert. Episode neu laden.');
        if (localRoles) {
          if (!measureVoiceDuration) throw Error('Lokale Rollenaufnahmen können nicht geprüft werden.');
          const prepared = await prepareLocalCast(project, {
            validate: async (url, s) => (await measureVoiceDuration(url,s)) > 0,
            recordPiper: privateVoice ? async (sceneId,turnIndex,expectedVersion,s) => {
              if (isCurrentProduction()) setProductionProgress(current=>({...current,stage:'voiceover',
                label:'Thorsten nimmt die gewählte Rolle im privaten Studio auf …'}));
              const saved = await apiRequest<{asset:ProjectAsset;project:StudioProject}>('/api/projects/'+encodeURIComponent(project.id)+'/assets',
                {method:'POST',body:JSON.stringify({type:'audio',studioVoice:{sceneId,turnIndex},expectedVersion}),signal:s});
              s?.throwIfAborted();
              if (saved.project.id!==project.id || saved.project.ownerId!==project.ownerId) throw Error('Fremdes Rollenarchiv.');
              if (isCurrentProduction()) onProjectUpdated(saved.project);
              return saved;
            } : undefined,
            synthesize: async (text, voice, turn, s) => {
              if (isCurrentProduction()) setProductionProgress(current => ({...current,stage:'voiceover',
                label:'Lokale eSpeak-Aufnahme für ' + productionSpeakerLabel(turn.speakerId)}));
              return (await synthesizeLocalNarration(text, s, {voice, direction: turn.performance})).audioDataUrl;
            },
            save: async (take,s) => {
              const saved = await apiRequest<{asset: ProjectAsset; project: StudioProject}>('/api/projects/' + encodeURIComponent(project.id) + '/assets',
                {method:'POST',body:JSON.stringify(take),signal:s});
              s?.throwIfAborted();
              if (saved.project.id !== project.id || saved.project.ownerId !== project.ownerId) throw Error('Fremdes Rollenarchiv.');
              if (isCurrentProduction()) onProjectUpdated(saved.project);
              return saved;
            },
          },signal);
          draftVersion = prepared.version;
          productionAssets = prepared.assets;
          if (JSON.stringify(project.scenes.map(s => s.speechTurns)) === JSON.stringify(prepared.scenes.map(s => s.speechTurns))) return prepared;
          return persistProductionScenes(project.id, prepared.scenes, 'In Produktion', signal);
        }
        if (!autoQwenRoles || !project.scenes.some(scene => scene.speechTurns?.some(turn => qwenNarrator || turn.speakerId !== 'narrator'))) return project;
        if (!voiceTimingContext) throw new Error('Der Browser konnte die Rollenaufnahmen nicht prüfen.');
        if (isCurrentProduction()) setProductionProgress(current => ({
          ...current, stage: 'voiceover', label: 'ZERO prüft gespeicherte Rollenaufnahmen und setzt nur fehlende Zeilen fort …',
        }));
        const roleStatus=await apiRequest<{jobs:unknown;projectRevision:unknown}>(`/api/projects/${encodeURIComponent(project.id)}/role-jobs`,{signal,cache:'no-store'});
        assertClipArchiveRevision({id:project.id,ownerId:project.ownerId,version:project.version,updatedAt:project.updatedAt},roleStatus.projectRevision);
        if(!Array.isArray(roleStatus.jobs)||roleStatus.jobs.length>220)throw new Error('Dauerhaftes Qwen-Journal ungültig.');
        const roleJobs=new Map<string,DurableDirectorRole>();
        for(const entry of roleStatus.jobs){if(!entry||!roleDigest(entry.signature)||roleJobs.has(entry.signature))throw new Error('Dauerhaftes Qwen-Journal mehrdeutig.');roleJobs.set(entry.signature,entry);}
        let roleProject=project;
        let activeRole:DirectorRoleScope|undefined;
        const prepared = await prepareQwenCast(project, speakerId => {
          if (speakerId === 'narrator') return 'Ryan';
          const character = productionCharacters.find(item => item.id === speakerId);
          // Map the existing persistent cast choice to one of the two supported free voices.
          return character?.voiceName === 'Kore' || character?.voiceName === 'Zephyr' ? 'Vivian' : 'Ryan';
        }, {
          restoreJournal:async(journal,turn,voice)=>{
            const signature=await directorRoleSignature({projectId:project.id,speakerId:turn.speakerId,text:turn.text,voice,performance:turn.performance});
            const saved=roleJobs.get(signature);if(saved)journal.restore(saved);
          },
          performanceForTurn: (scene, turn) => turn.speakerId === 'narrator'
            ? narratorDirectionForLine(project.genre, scene, turn.text)
            : actorDirectionForLine(scene, turn.text),
          validateArchivedTake: measureVoiceDuration ? async (url, activeSignal) => (await measureVoiceDuration(url,activeSignal)) > 0 : undefined,
          validateCompletedMix: resumeProjectId && !switchVoice && measureVoiceDuration
            ? async (scene, activeSignal) => {
              if (!scene.audioDataUrl) return false;
              if (scene.voiceover?.castTimeline !== undefined) {
                await reviewVerifiedRoleMix(scene, await decodeAudioFromUrl(voiceTimingContext, scene.audioDataUrl, activeSignal), activeSignal);
                return true;
              }
              return Boolean(await measureVoiceDuration(scene.audioDataUrl, activeSignal));
            } : undefined,
          synthesize: async (turn, voice, activeSignal, journal) => {
            if (isCurrentProduction()) setProductionProgress(current => ({
              ...current, stage: 'voiceover', label: `ZERO erzeugt die Rollenaufnahme für ${productionSpeakerLabel(turn.speakerId)} …`,
            }));
            activeRole={projectId:roleProject.id,projectVersion:roleProject.version,projectUpdatedAt:roleProject.updatedAt,speakerId:turn.speakerId,text:turn.text,voice,performance:turn.performance};
            const wav = await generateQwenGermanTake(spokenQwenText(turn.text), voice, activeSignal, fetch, journal, turn.performance,activeRole);
            const url = await audioFileDataUrl(wav, activeSignal);
            if (!(await measureVoiceDuration?.(url, activeSignal))) throw new Error('Qwen lieferte eine nicht hörbare Rollenaufnahme.');
            return url;
          },
          save: async (asset, activeSignal,journal) => {
            if(journal?.read()?.durable&&!activeRole)throw new Error('Dauerhafte Rollenidentität fehlt.');
            const saved = await apiRequest<{ asset: ProjectAsset; project: StudioProject }>(
              `/api/projects/${encodeURIComponent(project.id)}/assets`,
              { method: 'POST', body: JSON.stringify({...asset,...(journal?.read()?.durable&&{directorRole:activeRole})}), signal: activeSignal });
            roleProject=saved.project;activeRole=undefined;
            draftVersion = saved.project.version;
            productionAssets = saved.project.assets;
            if (isCurrentProduction() && !abortController.signal.aborted) onProjectUpdated(saved.project);
            return saved;
          },
        }, signal, 12, qwenNarrator, true);
        draftVersion = prepared.version;
        productionAssets = prepared.assets;
        if (JSON.stringify(project.scenes.map(s => s.speechTurns)) === JSON.stringify(prepared.scenes.map(s => s.speechTurns))) return prepared;
        const saved = await persistProductionScenes(project.id, prepared.scenes, 'In Produktion', signal);
        draftVersion = saved.version;
        productionAssets = saved.assets;
        return saved;
      }
      async function prepareSavedSceneImages(project: StudioProject, signal?: AbortSignal) {
        if (!strictClipRun || !project.directorInput?.deferredSceneImages || project.scenes.every(scene => Boolean(scene.imageUrl))) return project;
        if (!generateImages || !sendClipReferences || !project.directorInput.generateImages) throw new Error('Urspruengliche Bildfreigabe fehlt. Keine neuen Medien.');
        return prepareDeferredDirectorImages(project, {
          request: async (current, sceneId, activeSignal) => (await apiRequest<{ project: StudioProject }>(
            `/api/projects/${encodeURIComponent(current.id)}/scenes/${encodeURIComponent(sceneId)}/image`, {
              method: 'POST', body: JSON.stringify({ expectedVersion: current.version, allowOriginalMedia: true }), signal: activeSignal,
            })).project,
          refresh: (id, activeSignal) => projectService.get(id, activeSignal),
          accept: saved => { checkpointProject = saved; draftVersion = saved.version; productionAssets = saved.assets;
            if (isCurrentProduction()) onProjectUpdated(saved); },
          progress: (done, total, wait) => { if (isCurrentProduction()) setProductionProgress({ percent: 10 + Math.round(15 * done / total), stage: 'images',
            label: wait ? `ZERO wartet auf das Bild-Minutenlimit (${Math.ceil(wait / 1000)} s) · ${done}/${total} gespeichert` : `ZERO Szenenbilder · ${done}/${total} gespeichert` }); },
        }, signal);
      }
      const result = await runAutonomousFilmProduction({
        createDraft: async (signal) => {
          if (resumeProjectId) {
            let project = await projectService.get(resumeProjectId, signal);
            signal?.throwIfAborted();
            if (workspaceResumeIdentity && workspace) assertWorkspaceFilmResumeUnchanged(project, workspaceResumeIdentity, workspace);
            if (scoreSourceRecovery) {
              assertClipArchiveRevision(scoreSourceRecovery.project,project);
              const reviewed=await reviewDirectorScore(project,signal);
              if (!sameAudioByteIdentity(reviewed.identity,scoreSourceRecovery.proof)) throw Error('Bestätigte Musikquelle wurde geändert. Kein automatischer Neuauftrag.');
            }
            if (exactSourceRecovery) {
              assertClipArchiveRevision(exactSourceRecovery.project, project);
              await assertSourceClipArchive(project, exactSourceRecovery.proof, await readVerifiedDirectorArchive(project, signal), signal);
              productionGenre=project.genre;
              productionAssets=project.assets ?? [];
              checkpointProject=project;
              draftVersion=project.version;
              return {project, preserveClipTiming:true, exactArchivedRecovery:true, exactSourceAudio:exactSourceRecovery.audioProof};
            }
            if (strictClipRun && project.directorInput?.idea) assertAuthoredFilmPlan(project.directorInput.idea, project.scenes, project.targetDurationSec, 10);
            // Role synthesis occurs inside createDraft, before the outer film
            // pipeline compiles its graph. Validate that same plan here first.
            compileProductionGraph(project.scenes, strictClipRun ? 'full-clips' : reuseArchivedClips ? 'archive-cut' : 'storyboard');
            // Inspect the existing clip journal/archive before role synthesis.
            // Recheck the journal again at actual video preparation, as before.
            if (strictClipRun) await restoreDirectorClipJobs(project, signal);
            const preserveClipTiming = strictClipRun
              ? await assertNoUnresolvedClipReservations(project.id, project.scenes, await readVerifiedDirectorArchive(project, signal), signal)
              : false;
            const startedTimeline = preserveClipTiming ? project.scenes.map(({id,durationSec})=>({id,durationSec})) : undefined;
            // Legacy audio signatures for any started cut remain reproducible.
            balanceNewRoleMixes = strictClipRun && !preserveClipTiming && !switchVoice;
            productionGenre = project.genre;
            resumableProjectId = project.id;
            if (switchVoice) {
              await ensureNarrationReady(signal);
              const switched = await apiRequest<{ project: StudioProject }>(`/api/projects/${encodeURIComponent(project.id)}`, {
                method: 'PUT',
                body: JSON.stringify({ directorVoiceSwitch: switchVoice, expectedVersion: project.version,
                  snapshotNote: 'Expliziter lokaler Stimmenwechsel für fehlende Rollenaufnahmen' }),
                signal,
              });
              signal?.throwIfAborted();
              if (switched.project.id !== project.id || switched.project.directorVoice !== switchVoice ||
                  switched.project.directorLocalRoleFallback !== true) throw new Error('Der lokale Stimmenwechsel wurde nicht bestätigt.');
              project = switched.project;
              if (isCurrentProduction()) {
                onProjectUpdated(project);
                setAutoVoice(false);
                setVoiceMode(switchVoice);
              }
            } else if (!revoiceSavedCut && ((project.directorVoice !== undefined && project.directorVoice !== selectedVoice) ||
                Boolean(project.directorLocalRoleFallback) !== localRoleFallback)) {
              throw new Error('Die Sprecher-Einstellung wurde zwischenzeitlich geändert. Episode neu öffnen.');
            }
            if (strictClipRun) {
              if (project.scenes.length > 120 || project.scenes.reduce((sum, scene) => sum + scene.durationSec, 0) > 1200) {
                throw new Error('Vollständiger LTX-Clip-Modus: höchstens 120 Szenen und 1200 Sekunden.');
              }
              project.scenes.forEach(scene => ltx23ClipDuration(scene.durationSec));
            }
            if (startedTimeline) assertStartedClipTimeline(startedTimeline,project.scenes);
            draftVersion = project.version;
            productionAssets = project.assets ?? [];
            checkpointProject = project;
            if (strictClipRun) verifyLipSyncPrerequisites(project, 'structure');
            if (!preserveClipTiming && !localFinish) project = await prepareSavedSceneImages(project, signal);
            if (!revoiceSavedCut) {
              // Resolve existing recordings and assemble archived roles before
              // checking the narrator provider. Only a missing take needs readiness.
              const prepared = await prepareDirectorRoles(project, signal);
              if (startedTimeline) assertStartedClipTimeline(startedTimeline,prepared.scenes);
              checkpointProject = prepared;
              return { project: prepared, preserveClipTiming, expectedScoreSource:scoreSourceRecovery?.proof };
            }
            // Read-only export copy: retain finished casts and bind exact role
            // archives before filling missing speech with the authorized Thorsten.
            const scenes = prepareLocalVoiceFallbackScenes(project.scenes, project.assets ?? []);
            return { project: { ...project, scenes }, expectedScoreSource:scoreSourceRecovery?.proof };
          }
          await ensureNarrationReady(signal);
          if (autoQwenRoles && selectedVoice !== 'qwen') await verifyNewQwen(signal);
          if (workspace?.seriesTitle) {
            setProductionProgress({ percent: 3, label: 'ZERO prüft die Serienkontinuität: ' + workspace.seriesTitle, stage: 'script' });
            const { series } = await apiRequest<{ series: ContinuitySeries[] }>('/api/continuity/series', { signal });
            if (!Array.isArray(series)) throw new Error('Serienarchiv nicht bestätigt. Keine Episode erzeugt.');
            let matched = matchingWorkspaceSeries(workspace.seriesTitle, series);
            if (!matched) {
              const created = await apiRequest<{ series: ContinuitySeries }>('/api/continuity/series', { method: 'POST', body: JSON.stringify({ title: workspace.seriesTitle, logline: idea.trim(), genre, bible: '', projectIds: [] }), signal });
              signal?.throwIfAborted();
              matched = matchingWorkspaceSeries(workspace.seriesTitle, [created.series]);
              if (!matched?.id) throw new Error('Neue Serie wurde nicht bestätigt. Kein Filmauftrag gestartet.');
            }
            signal?.throwIfAborted();
            selectedSeriesId = matched.id;
            if (isCurrentProduction()) setContinuitySeries([...series.filter(item => !item.archivedAt && item.id !== matched!.id), matched]);
          }
          const draft = await apiRequest<{
            project: StudioProject;
            imageGenerationWarnings?: string[];
            addedCharacters?: CharacterProfile[];
          }>('/api/film/direct', {
            method: 'POST',
            body: JSON.stringify({
              idea: idea.trim(),
              genre,
              targetDurationSec: Math.min(FILM_PRODUCTION_MAX_DURATION_SEC, Math.max(20, targetDurationSec)),
              characterId,
              ...(workspace || localRoles || !characterId ? { automaticCharacter: true } : {}),
              ...(localRoles && { localCast: true }),
              ...(localRoles && !workspace && privateVoice && piperRole && {studioPiperRole:piperRole}),
              offlineOnly,
              fullClipMode,
              directorVoice: selectedVoice,
              rolePerformanceVersion: 1,
              roleDialogue: (localRoles || selectedVoice === 'gemini' || qwenNarrator) && useVoice,
              generateImages: !offlineOnly && generateImages,
              mixProjectMusic,
              sendClipReferences,
              sendAudioReferences,
              allowOwnServerCpuMp4,
              ...(selectedSeriesId ? { seriesId: selectedSeriesId } : {}),
              ...(!workspace && !resumeProjectId && plannedBrief && selectedSeriesId===plannedBrief.seriesId
                ? {planRevision:plannedBrief.revision} : {}),
            }),
            signal,
          });
          signal?.throwIfAborted();
          if (draft.addedCharacters?.length) {
            productionCharacters = [...characters.filter(character => !draft.addedCharacters!.some(item => item.id === character.id)), ...draft.addedCharacters];
            if (isCurrentProduction()) onCharactersCreated?.(draft.addedCharacters);
          }
          productionGenre = draft.project.genre;
          draftVersion = draft.project.version;
          resumableProjectId = draft.project.id;
          if (isCurrentProduction()) {
            if (!workspace && plannedBrief && selectedSeriesId===plannedBrief.seriesId) {
              setBriefLink(current=>current===briefLink?'':current);
            }
            rememberFilmProject(draft.project.id);
            if (workspace) setWorkspaceProjectId(draft.project.id);
            setProductionProgress({ percent: 10, label: `${draft.project.scenes.length} Szenen geplant · Episode gespeichert`, stage: 'script' });
            activeProjectIdRef.current = draft.project.id;
            onProjectCreated(draft.project);
            setActiveProjectId(draft.project.id);
            if (selectedSeriesId) setLinkedEpisode({seriesId:selectedSeriesId,projectId:draft.project.id});
          }
          productionAssets = draft.project.assets ?? [];
          checkpointProject = draft.project;
          if (strictClipRun && draft.project.directorInput?.idea) assertAuthoredFilmPlan(draft.project.directorInput.idea, draft.project.scenes, draft.project.targetDurationSec, 10);
          // Reject invalid frame/timeline plans before preparing any role takes.
          compileProductionGraph(draft.project.scenes, strictClipRun ? 'full-clips' : 'storyboard');
          if (strictClipRun) {
            const savedIdea = draft.project.directorInput?.idea ?? idea;
            const authoredIntents = newDirectorFilmLipSyncIntents(savedIdea);
            if (authoredIntents.some(intent => intent !== directorLipSyncIntent(savedIdea)) && draft.project.directorInput?.lipSyncScopeVersion !== 1) {
              throw new Error('Gespeicherte Episode bestätigt die szenenbezogene Lippenregie nicht. Keine neuen Medienaufträge.');
            }
            verifyLipSyncPrerequisites(draft.project, 'structure');
            // Reject unavailable mandatory adapters before deferred image work.
            // The second phase checks actual references before role synthesis.
            // Resumes keep their archive-first path unchanged.
            const planned = await prepareNewFilmVideoRoutes(draft.project, {
              plan: (project, phase) => planDirectorSceneVideoRoutes({ scenes: project.scenes, intents: projectLipSyncIntents(project),
                sendClipReferences, sendAudioReferences, useVoice,
                ...(phase === 'references' ? { hasReference: (scene: StudioProject['scenes'][number], required: boolean) => canPlanDirectorSpeechReference(project.scenes, scene, productionCharacters, required) } : { phase: 'structure' as const }),
              }),
              prepareImages: prepareSavedSceneImages,
              review: (models, activeSignal) => {
                if (isCurrentProduction()) setProductionProgress(current => ({ ...current, stage: 'preflight', label: 'ZERO prüft die erforderlichen Video-Modellverträge …' }));
                return reviewNewVideo(models, activeSignal);
              },
              optionalAudio: activeSignal => resolveDirectorAudioContract(() => reviewNewVideo(['ltx25audio'], activeSignal), true, activeSignal),
            }, signal);
            draft.project = planned.project;
            optionalAudioRoute = planned.optionalAudioRoute;
            if (isCurrentProduction()) setProductionProgress(current => ({ ...current, stage: 'preflight',
              label: 'Video-Schnittstellen und aktuelles Freikontingent geprüft · Eingabeprüfung und Erzeugung ausstehend' }));
          }
          if (localRoles || autoQwenRoles) {
            const prepared = await prepareDirectorRoles(draft.project, signal);
            checkpointProject = prepared;
            return { ...draft, project: prepared };
          }
          if (roleDialogue && selectedVoice !== 'gemini' && draft.project.scenes.some(scene => scene.speechTurns?.some(turn => turn.speakerId !== 'narrator' && !turn.audioAssetId))) {
            throw new Error('Das Rollen-Drehbuch ist gespeichert. Ordne den Figuren ihre Aufnahmen zu und setze die Episode fort.');
          }
          return draft;
        },
        generateVoiceover: useVoice ? (scene, signal) => {
          const direction = narratorDirectionForScene(productionGenre, scene);
          if (!scene.speechTurns?.length) return generateNarration(sceneSpeechText(scene), signal, scene.dialogueText?.trim() ? undefined : direction);
          if (!voiceTimingContext) throw new Error('Der Browser konnte den Rollenmix nicht aktivieren.');
          const roleDirection = (text: string, speakerId: string, authored?: NarratorDirection) => roleSynthesisDirection(
            checkpointProject?.directorInput?.rolePerformanceVersion, authored,
            speakerId === 'narrator' ? narratorDirectionForLine(productionGenre, scene, text) : actorDirectionForLine(scene, text));
          return renderFilmCast(scene.speechTurns, productionAssets, voiceTimingContext,
            (url, signal) => decodeAudioFromUrl(voiceTimingContext, url, signal),
            async (text, signal, speakerId, performance) => (await generateNarration(text, signal, roleDirection(text, speakerId, performance))).audioDataUrl, productionSpeakerLabel, signal,
            selectedVoice === 'gemini' ? (text, voice, activeSignal, speakerId, performance) =>
              generateGeminiLine(text, voice, activeSignal, roleDirection(text, speakerId, performance), speakerId) : undefined,
            localRoleFallback,
            selectedVoice !== 'gemini' && (scene.speechTurns.length > 1 || scene.speechTurns.some(turn => turn.speakerId !== 'narrator'))
              ? turn => turn.speakerId === 'narrator' ? narratorDirectionForLine(productionGenre, scene, turn.text) : actorDirectionForLine(scene, turn.text)
              : undefined, (balanceNewRoleMixes || localRoles) && selectedVoice !== 'gemini',
            (balanceNewRoleMixes || localRoles) && selectedVoice !== 'gemini',
            checkpointProject&&{projectId:checkpointProject.id,sceneId:scene.id});
        } : undefined,
        voiceWorkKey: useVoice ? scene => narratorWorkIdentity(selectedVoice, narratorDirectionForScene(productionGenre, scene), {
          automaticDevice: !resumeProjectId && !localFinish && autoVoice, alternate: usePiperAlternate, localRoleFallback,
        }) : undefined,
        requireVoiceover: useVoice,
        preserveProject: revoiceSavedCut,
        resumeSavedProject: Boolean(resumeProjectId),
        preferredVoice: useVoice && (!localRoleFallback || revoiceSavedCut) ? selectedVoice === 'local' ? 'local' : selectedVoice === 'gemini' ? 'gemini' : selectedVoice === 'qwen' ? 'qwen' : 'piper' : undefined,
        measureVoiceDuration: useVoice ? measureVoiceDuration : undefined,
        validateVoiceover: useVoice && measureVoiceDuration ? async (url, signal) => (await measureVoiceDuration(url, signal)) > 0 : undefined,
        stopVoiceoversAfterError: (error) => selectedVoice === 'gemini' || selectedVoice === 'qwen' || Boolean(deviceVoice) || error instanceof PiperUnavailableError || error instanceof TypeError || (error instanceof ApiRequestError && [401, 403, 404, 429, 502, 503, 504].includes(error.status)),
        prepareScore: async (project,signal) => {
          if (!mixProjectMusic) throw Error('Für die gespeicherte Filmmusik bitte das Einmischen erlauben.');
          const scored = await prepareDirectorScore(project,{
            render: async (plan,s) => {
              if (isCurrentProduction()) setProductionProgress({percent:69,stage:'saving',label:'Music Studio komponiert lokal · ' + plan.params.title});
              const rendered = await renderMusicToWavUrl(plan.params,plan.style);
              try { return await audioFileDataUrl(rendered.blob,s); }
              finally { URL.revokeObjectURL(rendered.url); }
            },
            save: (request,s) => apiRequest<{asset:ProjectAsset;project:StudioProject}>('/api/projects/' + encodeURIComponent(project.id) + '/assets',
              {method:'POST',body:JSON.stringify(request),signal:s}),
          },signal);
          signal?.throwIfAborted();
          if (isCurrentProduction() && scored !== project) onProjectUpdated(scored);
          return scored;
        },
        saveProject: (id, scenes, signal) => persistProductionScenes(id, scenes, 'Schnittbereit', signal),
        saveVoiceCheckpoint: async (id, scene, signal) => {
          const current = checkpointProject;
          if (!current || current.id !== id || current.status === 'Exportiert') return;
          const original = current.scenes.find(item => item.id === scene.id);
          const checkpoint = createVoiceCheckpoint(scene);
          if (!original || !checkpoint) return;
          if (sameSceneVoice(original, scene)) return true;
          // Only a server-owned, byte-identical historical take permits an
          // early replacement. Otherwise use the existing snapshot save path.
          const replaceFromSnapshotId = original.audioDataUrl ? findVoiceReplacementSnapshot(current, original) : undefined;
          if (original.audioDataUrl && !replaceFromSnapshotId) return;
          const expectedVersion = draftVersion;
          if (expectedVersion === undefined) throw new Error('Sprach-Checkpoint: Projektversion fehlt.');
          const saved = await apiRequest<{ projectId: string; sceneId: string; version: number }>(`/api/projects/${encodeURIComponent(id)}/voice-checkpoint`, {
            method: 'POST', body: JSON.stringify({ expectedVersion, checkpoint, ...(replaceFromSnapshotId && { replaceFromSnapshotId }) }), signal,
          });
          signal?.throwIfAborted();
          if (saved.projectId !== id || saved.sceneId !== scene.id || saved.version !== expectedVersion + 1) throw new Error('Sprach-Checkpoint wurde nicht bestätigt. Keine weiteren Aufnahmen erzeugt.');
          draftVersion = saved.version;
          checkpointProject = { ...current, version: saved.version, status: 'In Produktion', scenes: current.scenes.map(item => item.id === scene.id ? { ...item, audioDataUrl: scene.audioDataUrl, voiceover: scene.voiceover, status: 'Szenenbereit' } : item) };
          if (isCurrentProduction()) onProjectUpdated(checkpointProject);
          return true;
        },
        savePartialVoiceovers: async (id, scenes, signal) => {
          const saved = await persistProductionScenes(id, scenes, 'In Produktion', signal);
          if (saved.id !== id || scenes.some(scene => {
            if (!scene.audioDataUrl) return false;
            const persisted = saved.scenes.find(item => item.id === scene.id);
            return !persisted || !sameSceneVoice(scene, persisted);
          })) {
            throw new Error('Das Studio hat die Sprachaufnahmen nicht vollständig gespeichert.');
          }
        },
        loadArchivedClips: reuseArchivedClips ? async (project, signal) => {
          deviceVoice?.dispose();
          const assets = await readVerifiedDirectorArchive(project, signal);
          const clips = new Map<string, string>();
          for (const scene of project.scenes) {
            try {
              const url = await findCompleteArchivedClip(project.id, scene, assets, signal);
              if (url) clips.set(scene.id, url);
            } catch (error) {
              signal?.throwIfAborted();
              if (error instanceof Error && error.name === 'AbortError') throw error;
              if (isCurrentProduction()) {
                const detail = error instanceof Error ? error.message : 'Medienprüfung fehlgeschlagen.';
                recordProductionWarning(`„${scene.title}“: Archivclip im lokalen Schnitt ausgelassen. ${detail}`);
              }
            }
          }
          return clips;
        } : undefined,
        prepareFullClips: strictClipRun ? async (project, progress, signal) => {
          deviceVoice?.dispose();
          const assets = await readVerifiedDirectorArchive(project, signal);
          if (exactSourceRecovery) {
            assertClipArchiveRevision(exactSourceRecovery.project, project);
            const clips = await prepareRecordedSourceClips(project, exactSourceRecovery.proof, assets, async (scene,url,proof,activeSignal)=>{
              const quality = await inspectArchivedClipQuality(url,scene.durationSec,activeSignal,undefined,undefined,proof);
              const message = clipVisualReviewWarning(quality.motion);
              if (message) recordProductionWarning(`${scene.title} · ${message}`);
              reviewedClipBytes.set(url,proof);
              return quality.duration;
            }, (done,total)=>progress(done,total,{reused:done,newlyArchived:0}), signal);
            await assertReviewedClipArchive(project.id,clips,await readVerifiedDirectorArchive(project,signal),signal,reviewedClipBytes);
            return clips;
          }
          await restoreDirectorClipJobs(project, signal);
          await assertNoUnresolvedClipReservations(project.id, project.scenes, assets, signal);
          const framePlan = createVideoFramePlan(project.scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
          const cuts = new Map(project.scenes.map((scene, index) => [scene.id, ltxSceneCut(scene.durationSec, framePlan[index].durationSec)]));
          const cutFor = (scene: {id: string}) => {
            const cut = cuts.get(scene.id);
            if (!cut) throw new Error('KI-Szene fehlt im bestätigten Frameplan.');
            return cut;
          };
          const reviewScene = <T extends FullClipScene>(scene: T): T => ({ ...scene, durationSec: cutFor(scene).requiredDurationSec });
          // Revalidate all authored movement instructions after persistence.
          assertDirectorMotionPlan(project.scenes, signal);
          const intents = projectLipSyncIntents(project);
          const sceneIntents = new Map(project.scenes.map((scene, index) => [scene.id, intents[index]]));
          if (sceneIntents.size !== project.scenes.length) throw new Error('Szenenzuordnung der Lippenanimation nicht eindeutig.');
          const lipSyncIntent = (scene: {id: string}) => {
            if (!sceneIntents.has(scene.id)) throw new Error('Szenenregie der Lippenanimation fehlt.');
            return sceneIntents.get(scene.id);
          };
          const wantsLipSync = (scene: {id: string}) => lipSyncIntent(scene) === 'required';
          const allowSeparateTrack = (scene: {id: string}) => lipSyncIntent(scene) !== undefined && !wantsLipSync(scene);
          const voiceDecoder = voiceTimingContext
            ? createProductionVoiceDecoder((url, activeSignal) => decodeAudioFromUrl(voiceTimingContext, url, activeSignal))
            : undefined;
          const decodeSceneVoice = async (scene: StudioProject['scenes'][number], activeSignal?: AbortSignal) => {
            if (!voiceTimingContext || !voiceDecoder || !scene.audioDataUrl) throw new Error('Sprach-Timeline kann nicht geprüft werden.');
            return mixedActorRouteId(scene, wantsLipSync(scene))
              ? (await decodeMixedActorSource(voiceTimingContext, scene, voiceDecoder.decode, activeSignal)).buffer
              : voiceDecoder.decode(scene.audioDataUrl, activeSignal);
          };
          // Review the full voice timeline, including the selected audio-driven
          // adapter's deterministic input limits, before starting any clip work.
          let verifiedRoleClocks: ReadonlyMap<StudioProject['scenes'][number], CastTimeline> = new Map();
          if (useVoice) {
            if (!voiceDecoder) throw new Error('Sprach-Timeline kann nicht geprüft werden.');
            verifiedRoleClocks = await reviewDirectorVoiceTimeline(project.scenes, framePlan, (_url, activeSignal, scene) => decodeSceneVoice(scene, activeSignal),
              scene => directorAudioAllowed({ audioAnimationExcluded: lipSyncIntent(scene) === 'excluded', sendClipReferences, sendAudioReferences, useVoice }) && describeDirectorSpeechShot(scene, wantsLipSync(scene)).singleActorDialogue
                ? cutFor(scene).requestSec : undefined, signal,
              async (scene, decoded, frameDuration, clipDuration, activeSignal) => {
                if (mixedActorRouteId(scene, wantsLipSync(scene))) await reviewMixedActorAudio(scene, decoded, frameDuration, clipDuration, activeSignal);
              });
          }
          verifyLipSyncPrerequisites(project, 'media');
          if (project.directorInput?.lipSyncScopeVersion === 1) assertRequiredDirectorRoleClocks(project.scenes, intents, scene => verifiedRoleClocks.has(scene));
          type ClipReference = Partial<Awaited<ReturnType<typeof prepareDirectorClipReference>>>;
          async function prepareInput(scene: StudioProject['scenes'][number], durationSec: number, reference: ClipReference, signal?: AbortSignal, legacyAudioClock = false) {
              const { image, continuesShot, warning, referenceCharacterNames, referenceCharacterTraits } = reference;
              if (warning) recordProductionWarning(`${scene.title} · ${warning}`);
              const { prompt, warning: promptWarning } = buildDirectorModelPrompt(
                scene, Boolean(image), Boolean(continuesShot), referenceCharacterNames, referenceCharacterTraits,
              );
              const speechShot = describeDirectorSpeechShot(scene, wantsLipSync(scene));
              const hasCharacterDialogue = speechShot.hasCharacterDialogue;
              const mixedActor = mixedActorRouteId(scene, wantsLipSync(scene));
              const route = routeDirectorClip({
                scene, durationSec, sendClipReferences, sendAudioReferences, useVoice,
                audioAnimationExcluded: lipSyncIntent(scene) === 'excluded',
                singleActorDialogue: speechShot.singleActorDialogue,
                hasCharacterDialogue,
                hasImage: Boolean(image), hasVoiceAudio: Boolean(scene.audioDataUrl && voiceTimingContext),
                allowSeparateTrackWithoutImage: allowSeparateTrack(scene),
              });
              if (wantsLipSync(scene) && hasCharacterDialogue && route.model !== 'ltx25audio') {
                throw new Error(`„${scene.title}“: Angeforderte Lippenanimation benötigt eine einzeln sichtbare sprechende Figur sowie freigegebene Bild- und Audioreferenzen.`);
              }
              const speechWarning = useVoice && route.model !== 'ltx25audio' && !route.warning
                ? wantsLipSync(scene) && speechShot.offscreenOnly
                  ? 'Geplanter Off-Dialog: keine sichtbare Sprecherrolle zugeordnet. Vollständige Tonspur bleibt erhalten; tatsächliche Bildbesetzung ist unbestätigt.'
                  : hasCharacterDialogue ? 'Die Szene nutzt getrennte Sprach- und Videospuren. Lippensynchronisation ist nicht bestätigt.' : undefined
                : undefined;
              for (const detail of [promptWarning, route.warning, speechWarning]) if (detail && isCurrentProduction()) {
                const message = `${scene.title} · ${detail}`;
                recordProductionWarning(message);
              }
              const seed = sceneCharacterSeed(scene.characterIds ?? [], scene.id);
              if (route.model === 'ltx25audio') {
                if (!image || !scene.audioDataUrl || !voiceTimingContext || !voiceDecoder) throw new Error(`LTX Audio: Bildreferenz und vollständige Sprecheraufnahme für „${scene.title}“ erforderlich.`);
                const timing = framePlan[project.scenes.findIndex(item => item.id === scene.id)];
                if (!timing) throw new Error('LTX Audio: Szene fehlt in der Export-Timeline.');
                const decoded = await decodeSceneVoice(scene, signal);
                const currentClock = await reviewVerifiedRoleMix(scene, decoded, signal);
                if (!sameCastTimeline(currentClock, verifiedRoleClocks.get(scene), scene.speechTurns ?? [])) {
                  throw new Error('Rollenzeitdaten wurden seit der Produktionsvorprüfung verändert. Kein neuer KI-Auftrag.');
                }
                const audio = mixedActor
                  ? await buildMixedActorAudioWav(voiceTimingContext, scene, decoded, timing.durationSec, durationSec, signal)
                  : await buildAudioDrivenSceneWav(voiceTimingContext, decoded, timing.durationSec, durationSec, signal, Boolean(currentClock && !legacyAudioClock));
                if (mixedActor) recordProductionWarning(`${scene.title} · LTX erhält nur die zeitlich zugeordnete Stimme der sichtbaren Figur; Erzähler und andere Off-Stimmen bleiben in der vollständigen Filmtonspur. Tatsächliche Lippensynchronisation ist unbestätigt.`);
                return { model: route.model, prompt, image, audio, seed, durationSec, ...(reference.identityConflict && {identityConflict: true as const}), ...(reference.referenceSources && {referenceSources: reference.referenceSources}) };
              }
              return { model: route.model, prompt, image, audio: undefined, durationSec, seed, ...(reference.identityConflict && {identityConflict: true as const}), ...(reference.referenceSources && {referenceSources: reference.referenceSources}) };
          }
          type ClipInput = Awaited<ReturnType<typeof prepareInput>> & { referenceOrigin?: DirectorReferenceOrigin; clipLayout?: 'wide-v1' };
          const layout = directorClipLayout(project.productionSpecification);
          let prepared: { sceneId: string; signature: string; input: ClipInput; resumeOnly?: boolean } | undefined;
          const selectClipTool = createDirectorClipToolSelector(async signal => {
            signal?.throwIfAborted();
            // The selector still checks both exact archives first. Each actual
            // provider submission performs its own fresh runtime verification.
            return optionalAudioRoute ?? resolveDirectorAudioContract(
              async () => {
                await checkEarlyZeroGpuQuota('ltx25audio', signal);
                await checkZeroGpuAvailability('ltx25audio', signal, undefined, layout);
              }, true, signal,
            );
          });
          function identifyClip(scene: StudioProject['scenes'][number], base: ClipInput, signal?: AbortSignal) {
            const audioDriven = base.model === 'ltx25audio';
            const actor = audioDriven ? mixedActorRouteId(scene, wantsLipSync(scene)) : undefined;
            const { prompt, historicalPrompts } = prepareDirectorPerformancePrompt(base.prompt, audioDriven, scene, actor, verifiedRoleClocks.get(scene));
            const frame = framePlan[project.scenes.findIndex(item => item.id === scene.id)];
            if (!frame) throw new Error('Filmrolle fehlt im bestätigten Frameplan.');
            const context = directorPerformanceContext(scene, frame, productionCharacters, audioDriven,
              verifiedRoleClocks.get(scene), base.referenceOrigin);
            return prepareDirectorClipIdentity(layout ? { ...base, clipLayout: layout } : base, prompt, historicalPrompts, signal, context);
          }

          return prepareFullSceneClips(project.scenes, {
            withSceneLock: (scene, run, activeSignal) => withDirectorClipJobLock(createDirectorClipJournal(project.id, scene.id).key, run, activeSignal),
            findArchived: async (scene, signal, previous) => {
              prepared = undefined;
              await restoreDirectorClipJobs(project, signal);
              const journal = createDirectorClipJournal(project.id, scene.id);
              const pending = journal.read();
              if(pending?.surface==='video-studio')throw new Error('Diese Szene hat einen offenen Video-Studio-Auftrag. Bitte dort fortsetzen.');
              const prior = previous ?? new Map<string, string>();
              let savedSceneClip = assets.some(asset => asset.projectId === project.id && asset.sceneId === scene.id);
              const legacySignatures = new Set<string>();
              const legacyAudioInputs = new Set<Blob>();
              const legacyAudioSignatures = new Set<string>();
              let reportedLegacyAudio = false;
              const reportLegacyAudio = () => {
                if (reportedLegacyAudio) return;
                reportedLegacyAudio = true;
                recordProductionWarning(`${scene.title} · Historische, exakt signierte Audioreferenz mit früherem Sprechertakt wiederverwendet. Lippensynchronisation ist unbestätigt.`);
              };
              let reportedLegacy = false;
              const reportLegacy = () => {
                if (reportedLegacy) return;
                reportedLegacy = true;
                recordProductionWarning(`${scene.title} · Historischer KI-Clip oder Auftrag mit exakter Medien-/Prompt-Signatur, aber ohne neuen Rollen-/Schnittnachweis. Figurenkontinuität und Lippensynchronisation sind unbestätigt.`);
              };
              // A continuation reference is bound both to the extracted image
              // and to the exact already reviewed source archive, not its URL alone.
              const captureWithOrigin = (onOrigin: (origin: DirectorReferenceOrigin) => void) =>
                async (url: string, duration: number, activeSignal?: AbortSignal) => {
                  const slots = [...prior].filter(([, value]) => value === url);
                  if (slots.length !== 1) throw new ProjectVideoIntegrityError('Schnittreferenz nicht eindeutig. Keine automatische Neuerzeugung.');
                  const bytes = requireClipByteIdentity(reviewedClipBytes.get(url));
                  const image = await captureReviewedFrame(url, duration, activeSignal);
                  onOrigin({ sceneId: slots[0][0], archiveUrl: url, captureSec: duration, bytes });
                  return image;
                };
              // Only the two exact pending-input matches below enable repair.
              // Ordinary archive lookup cannot trigger retrieval of a GPU result.
              let pendingRepairApproved = false;
              const lookupArchive = createSceneArchiveLookup(assets, async () => {
                const records = await readVerifiedDirectorArchive(project, signal);
                savedSceneClip = records.some(asset => asset.projectId === project.id && asset.sceneId === scene.id);
                return records;
              },
                async (candidate, records) => {
                  const archive = await findReviewedArchive(project.id, { ...reviewScene(scene), productionSignature: candidate }, records, signal,
                  pendingRepairApproved && pending?.signature === candidate ? async (url, proof, activeSignal) => {
                    await repairPendingDirectorClip(pending, candidate, proof, {
                      confirm: async (job, expected, confirmSignal) => {
                        const current = journal.read();
                        if (!current || current.signature !== job.signature || current.model !== job.model || current.endpoint !== job.endpoint ||
                            current.eventId !== job.eventId || current.resultPath !== job.resultPath) throw new ProjectVideoIntegrityError();
                        const currentAssets = await readVerifiedDirectorArchive(project, confirmSignal);
                        await assertReviewedClipArchive(project.id, prior, currentAssets, confirmSignal, reviewedClipBytes);
                        await assertReviewedClipArchive(project.id, new Map([[scene.id, url]]), currentAssets, confirmSignal, new Map([[url, expected]]));
                      },
                      readResult: (job, readSignal) => resumeDirectorZeroGpuVideo(job, readSignal, fetch, undefined, job.serverBacked ? {projectId:project.id,sceneId:scene.id,projectVersion:project.version,projectUpdatedAt:project.updatedAt,signature:job.signature} : undefined),
                      repair: async (blob, expected, repairSignal) => {
                        await importSceneClip(project.id, scene.id, blob, repairSignal, fetch, candidate, 'ltx', expected);
                      },
                    }, activeSignal);
                  } : undefined);
                  if (archive && legacySignatures.has(candidate)) reportLegacy();
                  if (archive && legacyAudioSignatures.has(candidate)) reportLegacyAudio();
                  return archive;
                }, signal);
              const cut = cutFor(scene);
              const { requestSec: durationSec, legacyRequestSec } = cut;
              const mayRecoverUnreferencedCast = (pending?.model === 'ltx23' || (!pending && savedSceneClip)) &&
                sendClipReferences && (!wantsLipSync(scene) || !describeDirectorSpeechShot(scene, true).hasCharacterDialogue) &&
                wasUnreferencedEnsembleCut(project.scenes, scene, project.id, prior);
              // An ensemble cut may predate its portrait sheet or the new
              // frame coverage rule. Check both lengths for existing work.
              const unreferencedInputs = () => unreferencedDirectorCutInputs({
                model: 'ltx23' as const,
                prompt: buildDirectorModelPrompt(scene, false, false).prompt,
                seed: sceneCharacterSeed(scene.characterIds ?? [], scene.id),
              }, cut);
              const identify = async (candidate: ClipInput) => {
                const identity = await identifyClip(scene, candidate, signal);
                return { ...identity,
                  archiveSignatures: async () => {
                    const signatures = await identity.archiveSignatures();
                    for (const signature of signatures) {
                      if (signature !== identity.signature) legacySignatures.add(signature);
                      if (candidate.audio && legacyAudioInputs.has(candidate.audio)) legacyAudioSignatures.add(signature);
                    }
                    return signatures;
                  },
                  exactInput: async (signature: string) => {
                    const exact = await identity.exactInput(signature);
                    if (exact && candidate.audio && legacyAudioInputs.has(candidate.audio)) reportLegacyAudio();
                    if (exact && signature !== identity.signature) {
                      legacySignatures.add(signature);
                      reportLegacy();
                    }
                    return exact;
                  },
                };
              };
              const reportUnreferenced = (archived: boolean) => {
                const source = archived ? 'Bestehender KI-Clip' : 'Gespeicherter KI-Auftrag';
                recordProductionWarning(`${scene.title} · ${source} ohne Figurenporträt-Referenz. Gesichtskonsistenz ist nicht bestätigt.`);
              };
              const findUnreferencedArchive = async () => {
                const { current, historical } = unreferencedInputs();
                const { archive } = await locateDirectorCutIdentity<ClipInput>(
                  current, identify, lookupArchive, historical, signal,
                );
                if (archive) reportUnreferenced(true);
                return archive;
              };
              if (pending && mayRecoverUnreferencedCast) {
                const { current, historical } = unreferencedInputs();
                const input = await resolveDirectorPendingCut<ClipInput>(
                  pending.signature, current, identify, historical, signal,
                );
                if (input) {
                  pendingRepairApproved = true;
                  const archive = await lookupArchive([pending.signature]);
                  reportUnreferenced(Boolean(archive));
                  if (archive) {
                    await confirmDirectorArchiveJob(project, scene.id, pending.signature, signal);
                    journal.clear(pending.signature);
                    return archive;
                  }
                  prepared = { sceneId: scene.id, signature: pending.signature, input, resumeOnly: true };
                  return undefined;
                }
              }
              let reference: ClipReference = {};
              let referenceOrigin: DirectorReferenceOrigin | undefined;
              if (sendClipReferences) {
                try {
                  const capture = captureWithOrigin(origin => { referenceOrigin = origin; });
                  const directReference = await prepareDirectorClipReference(project.scenes, scene, project.id, prior, productionCharacters, signal, capture);
                  reference = wantsLipSync(scene) && describeDirectorSpeechShot(scene, true).singleActorDialogue
                    ? await prepareDirectorSpeechCutReference(directReference, project.scenes, scene, project.id, prior, signal, capture)
                    : directReference;
                } catch (error) {
                  signal?.throwIfAborted();
                  if (error instanceof ProjectVideoIntegrityError) throw error;
                  if (!pending && mayRecoverUnreferencedCast) {
                    const archive = await findUnreferencedArchive();
                    if (archive) return archive;
                  }
                  throw error;
                }
              }
              const base: ClipInput = { ...await prepareInput(scene, durationSec, reference, signal),
                ...((reference.continuesShot || reference.reviewedCastCut) && referenceOrigin && { referenceOrigin }) };
              let historicalBase: Promise<ClipInput> | undefined;
              const forModel = (input: ClipInput, model: import('../lib/directorClipScope.ts').DirectorClipModelId): ClipInput | undefined =>
                input.model === model ? input
                  : allowSeparateTrack(scene) && input.model === 'ltx25audio' && model === 'ltx23'
                    ? { ...input, model: 'ltx23', audio: undefined } : undefined;
              const historicalFor = async (model: import('../lib/directorClipScope.ts').DirectorClipModelId) => {
                if (legacyRequestSec === durationSec) return undefined;
                historicalBase ??= prepareInput(scene, legacyRequestSec, reference, signal).then(input => ({ ...input,
                  ...((reference.continuesShot || reference.reviewedCastCut) && referenceOrigin && { referenceOrigin }) }));
                return forModel(await historicalBase, model);
              };
              // Reconstruct old audio bytes only for an existing archive or
              // pending job. Never dispatch them on a fresh signature miss.
              const historicalAudioFor = async function* (model: import('../lib/directorClipScope.ts').DirectorClipModelId): AsyncGenerator<ClipInput> {
                if (model !== 'ltx25audio' || (!pending && !savedSceneClip) ||
                    !verifiedRoleClocks.has(scene) || mixedActorRouteId(scene, wantsLipSync(scene))) return;
                for (const historicalDuration of new Set([durationSec, legacyRequestSec])) {
                  signal?.throwIfAborted();
                  const candidate = await prepareInput(scene, historicalDuration, reference, signal, true);
                  if (candidate.model !== 'ltx25audio' || !candidate.audio) continue;
                  legacyAudioInputs.add(candidate.audio);
                  yield { ...candidate, ...((reference.continuesShot || reference.reviewedCastCut) && referenceOrigin && { referenceOrigin }) };
                }
              };
              let castCutImage: Promise<Blob | undefined> | undefined;
              let castCutOrigin: DirectorReferenceOrigin | undefined;
              const withCastCut = async (candidate: ClipInput | undefined): Promise<ClipInput | undefined> => {
                if (!sendClipReferences || !candidate || candidate.image || candidate.model !== 'ltx23') return undefined;
                castCutImage ??= captureDirectorCastCutReference(project.scenes, scene.id, project.id, prior, signal,
                  captureWithOrigin(origin => { castCutOrigin = origin; }));
                const image = await castCutImage;
                if (!image) return undefined;
                const { prompt, warning } = buildDirectorModelPrompt(scene, true, false);
                if (warning) recordProductionWarning(`${scene.title} · ${warning}`);
                return { ...candidate, image, prompt, ...(castCutOrigin && { referenceOrigin: castCutOrigin }) };
              };
              if (pending) {
                const expected = forModel(base, pending.model);
                if (!expected) throw new Error(`„${scene.title}“: Ein früherer Videoauftrag passt nicht zur aktuellen Modellwahl. Kein neuer Auftrag gestartet.`);
                let input = await resolveDirectorPendingCut(pending.signature, expected, identify, () => historicalFor(pending.model), signal, () => historicalAudioFor(pending.model));
                if (!input) {
                  const anchored = await withCastCut(expected);
                  if (anchored) input = await resolveDirectorPendingCut(pending.signature, anchored, identify,
                    async () => withCastCut(await historicalFor(pending.model)), signal);
                }
                if (!input) throw new Error(`„${scene.title}“: Die Eingaben wurden seit dem Videoauftrag geändert. Kein neuer Auftrag gestartet.`);
                pendingRepairApproved = true;
                const archive = await lookupArchive([pending.signature]);
                if (archive) {
                  await confirmDirectorArchiveJob(project, scene.id, pending.signature, signal);
                  journal.clear(pending.signature);
                  return archive;
                }
                prepared = { sceneId: scene.id, signature: pending.signature, input, resumeOnly: true };
                return undefined;
              }
              const { selected, downgraded } = await selectClipTool(base, allowSeparateTrack(scene), async candidate => {
                const located = await locateDirectorCutIdentity(candidate, identify, lookupArchive, () => historicalFor(candidate.model), signal, () => historicalAudioFor(candidate.model));
                if (!located.archive && candidate.model === 'ltx23' && candidate.image && mayRecoverUnreferencedCast) {
                  const previousArchive = await findUnreferencedArchive();
                  if (previousArchive) return { ...located, archive: previousArchive };
                }
                if (!located.archive) {
                  const anchored = await withCastCut(candidate);
                  if (anchored) return locateDirectorCutIdentity(anchored, identify, lookupArchive,
                    async () => withCastCut(await historicalFor(candidate.model)), signal);
                }
                return located;
              }, signal);
              if (downgraded) recordProductionWarning(`${scene.title} · LTX 2.3 mit separater Dialogspur. Lippensynchronisation ist unbestätigt.`);
              signal?.throwIfAborted();
              prepared = { sceneId: scene.id, signature: selected.signature, input: selected.input };
              return selected.archive;
            },
            generate: async (scene, _duration, previous, signal) => {
              if (prepared?.sceneId !== scene.id) throw new Error('Produktionssignatur der Szene fehlt.');
              const { input, signature, resumeOnly } = prepared;
              const journal = createDirectorClipJournal(project.id, scene.id);
              const existing = journal.read();
              const checkpoint = {
                begin: (endpoint: string) => journal.begin(signature, input.model, endpoint),
                accepted: (eventId: string) => journal.accepted(signature, eventId),
                result: (path: string) => journal.result(signature, path),
                rejected: () => journal.clear(signature),
              };
              if (existing && (existing.surface || existing.signature !== signature || existing.model !== input.model)) {
                throw new Error('Ein anderer Videoauftrag für diese Szene ist noch offen.');
              }
              // A different tab may already have archived the result.
              const currentAssets = await readVerifiedDirectorArchive(project, signal);
              await assertReviewedClipArchive(project.id, previous, currentAssets, signal, reviewedClipBytes);
              const archive = await findReviewedArchive(project.id, { ...reviewScene(scene), productionSignature: signature }, currentAssets, signal);
              if (archive) {
                if (existing) { await confirmDirectorArchiveJob(project, scene.id, signature, signal); journal.clear(signature); }
                return { archive };
              }
              if (resumeOnly && !existing) {
                throw new Error(`„${scene.title}“: Gespeicherter Videoauftrag nicht mehr vorhanden. Kein neuer Auftrag gestartet.`);
              }
              if (isCurrentProduction()) setProductionProgress(current => ({ ...current, stage: 'video', label: `${existing ? 'Fortsetzen' : 'Erzeugen'}: ${scene.title} · ${input.model}` }));
              if (existing) return resumeDirectorZeroGpuVideo(existing, signal, fetch, checkpoint, existing.serverBacked ? {projectId:project.id,sceneId:scene.id,projectVersion:project.version,projectUpdatedAt:project.updatedAt,signature} : undefined);
              if (!input.image && scene.characterIds?.length && isCurrentProduction()) {
                const reason = sendClipReferences ? 'Keine verwendbare Bildreferenz' : 'Keine Freigabe für Bildreferenzen';
                recordProductionWarning(`${scene.title} · ${reason}. Gesichter und Kleidung können zwischen Szenen wechseln.`);
              }
              assertDirectorArchiveMiss(project.id, scene.id, currentAssets);
              await reviewDirectorReferenceForDispatch({ ...input, allowFeatureless: !scene.characterIds?.length && input.model !== 'ltx25audio' }, signal);
              signal?.throwIfAborted();
              if (input.image) {
                // The native image review can outlive a project edit or another
                // tab's archive write. Reconfirm without any new model request.
                const freshAssets = await readVerifiedDirectorArchive(project, signal);
                await assertReviewedClipArchive(project.id, previous, freshAssets, signal, reviewedClipBytes);
                assertDirectorArchiveMiss(project.id, scene.id, freshAssets);
              }
              if (input.model === 'ltx25audio' && !verifiedRoleClocks.has(scene)) {
                if (wantsLipSync(scene)) throw new Error(`„${scene.title}“: Bestätigter Rollen-Sampletakt fehlt. Kein neuer Lippenanimationsauftrag gestartet.`);
                recordProductionWarning(`${scene.title} · Audiogesteuerte Animation ohne bestätigten historischen Rollen-Sampletakt. Lippensynchronisation ist unbestätigt.`);
              }
              return generateZeroGpuVideo(input.model === 'ltx25audio' ? { ...input, durationSec: undefined } : input, signal, fetch, checkpoint, {projectId:project.id,sceneId:scene.id,projectVersion:project.version,projectUpdatedAt:project.updatedAt,signature});
            },
            measure: async (blob, signal, scene, cutDurationSec) => {
              const quality = await inspectGeneratedClip(blob, signal, undefined, undefined, cutDurationSec);
              signal?.throwIfAborted();
              if (layout && quality.width <= quality.height && isCurrentProduction()) {
                recordProductionWarning(`${scene.title} · Trotz Querformatvorgabe lieferte das Modell ${quality.width} × ${quality.height} Pixel. Bitte den Bildausschnitt prüfen.`);
              }
              const message = clipVisualReviewWarning(quality);
              if (message && isCurrentProduction()) recordProductionWarning(`${scene.title} · ${message}`);
              return quality.duration;
            },
            archive: async (scene, blob, signal) => {
              if (prepared?.sceneId !== scene.id) throw new Error('Produktionssignatur für die Archivierung fehlt.');
              const { signature } = prepared;
              const asset = await importSceneClip(project.id, scene.id, blob, signal, fetch, signature);
              // An idempotent upload can confirm a take already stored by another tab.
              const archive = await findReviewedArchive(project.id, { ...reviewScene(scene), productionSignature: signature }, [asset], signal);
              signal?.throwIfAborted();
              if (!archive) throw new Error(`„${scene.title}“: Der gespeicherte Clip konnte nicht bestätigt werden.`);
              await confirmDirectorArchiveJob(project, scene.id, signature, signal);
              createDirectorClipJournal(project.id, scene.id).clear(signature);
              return archive;
            },
          }, progress, signal).then(async clips => {
            // Every previously reviewed slot must still exist before rendering.
            await assertReviewedClipArchive(project.id, clips, await readVerifiedDirectorArchive(project, signal), signal, reviewedClipBytes);
            signal?.throwIfAborted();
            return clips;
          }).finally(() => voiceDecoder?.clear());
        } : undefined,
        confirmRenderedProject: strictClipRun ? async (project, clips, signal) => {
          // Long exports may outlive another tab's project edits or clip deletion.
          await assertReviewedClipArchive(project.id, clips, await readVerifiedDirectorArchive(project, signal), signal, reviewedClipBytes);
        } : undefined,
        renderVideo: async (project, onRenderProgress, signal, requiredScore) => {
          if (requiredScore && !mixProjectMusic) throw Error('Für die gespeicherte Filmmusik bitte das Einmischen erlauben.');
          deviceVoice?.dispose();
          const renderIntents = strictClipRun ? projectLipSyncIntents(project) : [];
          return renderTimelineVideo({
          scenes: project.scenes,
          dataFilmSource: dataFrames ? dataFilmSource : undefined,
          spokenStoryboard,
          localRoleAssets: spokenStoryboard && project.directorInput?.localCast ? project.assets : undefined,
          narratorGenre: project.genre,
          aspectRatio: productionExportAspect(project.productionSpecification),
          requestedResolution: productionExportResolution(project.productionSpecification),
          burnSubtitles: true,
          audioUrl: requiredScore?.url ?? (mixProjectMusic ? suggestProjectMusic(project.assets ?? [], '', false) : undefined),
          expectedMusicSource: requiredScore?.identity,
          includeSceneVoiceovers: useVoice,
          requireSceneVoiceovers: useVoice,
          requireMp4: true,
          requireFullSceneClips: strictClipRun,
          reviewedClipBytes: strictClipRun ? reviewedClipBytes : undefined,
          reviewedClipProjectId: strictClipRun ? project.id : undefined,
          audioProvenanceProjectId: strictClipRun ? project.id : undefined,
          expectedSourceAudio: exactSourceRecovery?.audioProof,
          requiredMixedActorLipSync: strictClipRun && project.directorInput?.lipSyncScopeVersion === undefined && renderIntents.every(intent => intent === 'required'),
          requiredMixedActorSceneIds: strictClipRun && project.directorInput?.lipSyncScopeVersion === 1
            ? new Set(project.scenes.filter((_scene, index) => renderIntents[index] === 'required').map(scene => scene.id)) : undefined,
          preserveSceneTiming: reuseArchivedClips,
          allowOwnServerCpuMp4: !localFinish && allowOwnServerCpuMp4,
          audioContext: prewarmedAudioContext ?? undefined,
          audioContextReady: audioActivation,
          audioKeepAlive: audioKeepAlive ?? undefined,
          onProgress: onRenderProgress,
          signal,
          });
        },
      }, (progress) => {
        if (isCurrentProduction() && !abortController.signal.aborted) {
          setProductionProgress({
            percent: progress.stage === 'complete' ? 98 : progress.percent,
            stage: progress.stage === 'complete' ? 'saving' : progress.stage,
            label: progress.stage === 'complete' ? 'Film gerendert · ZERO prüft und sichert das Ergebnis …' : resumeProjectId && progress.stage === 'script' ? 'ZERO lädt die gespeicherte Episode …' : progress.label,
          });
        }
      }, abortController.signal);
      if (abortController.signal.aborted) {
        if (result.video.videoUrl.startsWith('blob:')) URL.revokeObjectURL(result.video.videoUrl);
        throw new DOMException('ZERO-Produktion wurde abgebrochen.', 'AbortError');
      }
      // Best-effort bounded private checkpoint. A storage failure must not
      // discard the already validated export or start a new media request.
      let checkpointSaved = false;
      try {
        if (isCurrentProduction() && !abortController.signal.aborted) {
          setProductionProgress({ percent: 99, label: 'ZERO sichert die geprüfte MP4 lokal …', stage: 'saving' });
          const intent=directorResumeIntent(result.project,resumeSettings());
          checkpointSaved = await videoExportCheckpoint.save(result.project, result.video, abortController.signal,
            intent?{intent,warnings:[...new Set([...directorRunWarnings,...result.warnings])]}:undefined);
        }
      } catch { /* the existing abort/ownership gate below handles cancellation */ }
      if (!isCurrentProduction() || abortController.signal.aborted) {
        if (result.video.videoUrl.startsWith('blob:')) URL.revokeObjectURL(result.video.videoUrl);
        abortController.signal.throwIfAborted();
        return;
      }
      if (isCurrentProduction() && !abortController.signal.aborted) {
        setProductionWarnings([...new Set([...directorRunWarnings,...result.warnings,...(!checkpointSaved ? ['Dieser Export wurde nicht im privaten Browserspeicher gesichert. Bitte die fertige Datei jetzt speichern oder teilen.'] : [])])]);
        setDownloadFallbackAvailable(false);
        setHistoricalExportIdentity(null);
        setProductionVideo(result.video);
        setProductionProgress({ percent: 100, label: checkpointSaved ? 'MP4 geprüft und lokal gesichert' : 'MP4 geprüft · nur aktuelle Vorschau', stage: 'complete' });
        setProductionExportMessage(checkpointSaved ? 'Letzte geprüfte MP4 im privaten Browserspeicher gesichert. Nach Neustart kann sie für dieselbe Projektversion erneut geprüft werden.' : '');
        // The project pointer remains independent of the private MP4 checkpoint.
        rememberFilmProject(result.project.id);
        setProductionVideoProjectId(result.project.id);
        activeProjectIdRef.current = result.project.id;
        setActiveProjectId(result.project.id);
      }
    } catch (err) {
      if (isCurrentProduction()) {
        if (resumableProjectId && err instanceof Error && err.name !== 'AbortError' && !abortController.signal.aborted) {
          setPausedProduction({ projectId: resumableProjectId, message: err.message });
          setProductionProgress(current => ({ ...current, label: 'Produktion pausiert · Episode gespeichert' }));
          return;
        }
        if (resumableProjectId && abortController.signal.aborted) {
          setPausedProduction({ projectId: resumableProjectId, message: 'Produktion unterbrochen. Gespeicherte Medien können wiederverwendet werden.' });
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          setError('Produktion wurde abgebrochen. Bereits gespeicherte Szenen bleiben erhalten; der unvollständige Videoexport wurde verworfen.');
        } else {
          setError(err instanceof Error ? err.message : 'Autonome Episode fehlgeschlagen');
        }
        setProductionProgress((current) => ({
          ...current,
          label: err instanceof Error ? err.message : 'Produktion wurde unterbrochen.',
        }));
      }
    } finally {
      deviceVoice?.dispose();
      try { audioKeepAlive?.stop(); } catch { /* already stopped */ }
      try { audioKeepAlive?.disconnect(); } catch { /* context closed */ }
      if (prewarmedAudioContext && prewarmedAudioContext.state !== 'closed') {
        await prewarmedAudioContext.close().catch(() => {});
      }
      const ownsProductionSlot = productionAbortControllerRef.current === abortController;
      productionAbortControllerRef.current = clearVideoProductionController(productionAbortControllerRef.current, abortController);
      if (ownsProductionSlot && productionMountedRef.current) setDirecting(false);
    }
  }

  async function handleRegenerateScene(sceneId: string, correction?: { conflictId: string; suggestion: string; projectId?: string }) {
    const targetProject = correction?.projectId ? projects.find((item) => item.id === correction.projectId) : activeProject;
    if (!targetProject || regenSceneId) return;
    setRegenSceneId(sceneId);
    setError(null);
    try {
      const data = await apiRequest<{ project: StudioProject; resolvedConflictId?: string }>('/api/film/regenerate-scene', {
        method: 'POST',
        body: JSON.stringify({
          projectId: targetProject.id,
          sceneId,
          instruction: correction?.suggestion || regenInstruction,
          ...(correction ? { targetConflictId: correction.conflictId } : {}),
        }),
      });
      onProjectUpdated(data.project);
      if (selectedSeriesId) { const detail = await apiRequest<ContinuitySeriesDetail>('/api/continuity/series/' + selectedSeriesId); setContinuityDetail(detail); }
      if (data.resolvedConflictId) setContinuityNotice('Konflikt behoben: Szene wurde gezielt neu generiert und als neue Version gespeichert.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Szenen-Update fehlgeschlagen');
    } finally {
      setRegenSceneId(null);
    }
  }

  async function saveGeminiRoleVoice(speakerId: string, voice: GeminiCastVoice) {
    const current = activeProject;
    if (!current || current.directorVoice !== 'gemini' || directing || savingRoleTakeRef.current) return;
    savingRoleTakeRef.current = true;
    setSavingGeminiVoice(true);
    setError(null);
    try {
      const scenes = current.scenes.map(scene => {
        if (!scene.speechTurns?.some(turn => turn.speakerId === speakerId && turn.geminiVoice !== voice)) return scene;
        return { ...scene, audioDataUrl: undefined, voiceover: undefined,
          speechTurns: scene.speechTurns.map(turn => turn.speakerId === speakerId ? { ...turn, geminiVoice: voice } : turn),
        };
      });
      const updated = await projectService.update(current.id, { scenes, status: 'In Produktion' }, current.version);
      onProjectUpdated(updated);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Die Rollenstimme konnte nicht gespeichert werden.');
    } finally {
      savingRoleTakeRef.current = false;
      setSavingGeminiVoice(false);
    }
  }

  async function saveRoleTake(sceneId: string, turnIndex: number, selected: string | File | { qwenVoice: QwenGermanVoice }) {
    const current = activeProject;
    const turn = current?.scenes.find(scene => scene.id === sceneId)?.speechTurns?.[turnIndex];
    if (!current || current.directorInput?.localCast || !turn || directing || savingRoleTakeRef.current) return;
    savingRoleTakeRef.current = true;
    setSavingRoleTake(true);
    const controller = new AbortController();
    manualTakeAbortRef.current = controller;
    const signal = controller.signal;
    const isCurrent = () => productionMountedRef.current && manualTakeAbortRef.current === controller && !signal.aborted;
    setError(null);
    try {
      let assetId = typeof selected === 'string' ? selected : '';
      let project = current;
      if (typeof selected !== 'string' && 'qwenVoice' in selected) {
        const voice = selected.qwenVoice;
        const manualScope={sceneId,turnIndex,previousAssetId:turn.audioAssetId??''};
        const journal = await createRoleJobJournal(current.id, turn.speakerId, turn.text, voice, undefined,manualScope,turn.performance);
        const saved = await withDirectorClipJobLock(journal.key, async () => {
          signal.throwIfAborted();
          const latest = await projectService.get(current.id, signal);
          signal.throwIfAborted();
          const latestTurn = latest.scenes.find(scene => scene.id === sceneId)?.speechTurns?.[turnIndex];
          if (!latestTurn || latestTurn.text !== turn.text || latestTurn.speakerId !== turn.speakerId ||
              latestTurn.audioAssetId !== turn.audioAssetId || latestTurn.performance !== turn.performance) {
            throw new Error('Rollen-Zeile wurde geändert. Episode neu öffnen.');
          }
          const scope:DirectorRoleScope={projectId:latest.id,projectVersion:latest.version,projectUpdatedAt:latest.updatedAt,speakerId:turn.speakerId,text:turn.text,voice,performance:turn.performance,manualScope};
          const roleStatus=await apiRequest<{jobs:unknown;projectRevision:unknown}>(`/api/projects/${encodeURIComponent(latest.id)}/role-jobs`,{signal,cache:'no-store'});
          assertClipArchiveRevision({id:latest.id,ownerId:latest.ownerId,version:latest.version,updatedAt:latest.updatedAt},roleStatus.projectRevision);
          if(!Array.isArray(roleStatus.jobs)||roleStatus.jobs.length>220)throw new Error('Dauerhaftes Qwen-Journal ungültig.');
          const signature=await directorRoleSignature(scope),matches=roleStatus.jobs.filter(entry=>entry?.signature===signature);
          if(matches.length>1)throw new Error('Dauerhaftes Qwen-Journal mehrdeutig.');
          if(matches.length===1)journal.restore(matches[0]);
          const pending=journal.read();
          if(pending?.durable&&!matches.length)throw new Error('Dauerhafter Qwen-Auftrag nicht mehr bestätigt. Keine Neuerzeugung.');
          if (pending?.archived) {
            const asset = latest.assets.find(asset => asset.id === pending.assetId && matchesQwenRoleTake(asset, turn, voice));
            if (!asset) throw new Error('Archivierte Rollenaufnahme nicht bestätigt. Kein neuer Auftrag gestartet.');
            await journal.verifyDataUrl(asset.url,signal);
            await assertDurableRoleTake(asset,turn,{projectId:latest.id,sceneId,turnIndex},signal);
            return { asset, project: latest };
          }
          if (latest.assets.length >= 200) throw new Error('Projekt-Assetlimit erreicht.');
          const label = qwenRoleLabel(turn.speakerId, voice, turn.performance);
          const audio = await generateQwenGermanTake(spokenQwenText(turn.text), voice, signal, fetch, journal, turn.performance,scope);
          const url = await audioFileDataUrl(audio, signal);
          await journal.verifyDataUrl(url,signal);
          signal.throwIfAborted();
          const saved = await apiRequest<{ asset: ProjectAsset; project: StudioProject }>(
            `/api/projects/${encodeURIComponent(current.id)}/assets`,
            { method: 'POST', signal, body: JSON.stringify({ type: 'audio', title: `${label} · ${turn.text.slice(0, 60)}`,
              url, modelId: QWEN_ROLE_MODEL, sourceText: turn.text, voiceLabel: label,...(journal.read()?.durable&&{directorRole:scope}) }) });
          const confirmed = saved.project.id === current.id && saved.project.assets.find(asset =>
            asset.id === saved.asset.id && asset.url === url && matchesQwenRoleTake(asset, turn, voice));
          if (!confirmed) throw new Error('Rollenaufnahme wurde nicht im Projekt bestätigt.');
          if(journal.read()?.durable&&confirmed.studioDelivery?.manualScope===undefined)throw new Error('Dauerhafter Rollenbeleg fehlt.');
          await assertDurableRoleTake(confirmed,turn,{projectId:latest.id,sceneId,turnIndex},signal);
          journal.archived(confirmed.id);
          return { asset: confirmed, project: saved.project };
        }, signal);
        if (!isCurrent()) return;
        assetId = saved.asset.id;
        project = saved.project;
        onProjectUpdated(project);
      } else if (typeof selected !== 'string') {
        if (!selected.size || selected.size > 2 * 1024 * 1024) throw new Error('Die Rollenaufnahme muss kleiner als 2 MiB sein.');
        const audioTypes: Record<string, string> = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', webm: 'audio/webm' };
        const type = audioTypes[selected.name.split('.').at(-1)?.toLowerCase() ?? ''] ?? selected.type;
        const audio = selected.slice(0, selected.size, type);
        const label = speakerLabel(turn.speakerId);
        const url = await audioFileDataUrl(audio, signal);
        signal.throwIfAborted();
        const { asset, project: updated } = await apiRequest<{ asset: ProjectAsset; project: StudioProject }>(
          `/api/projects/${encodeURIComponent(current.id)}/assets`,
          { method: 'POST', signal, body: JSON.stringify({ type: 'audio', title: `${label} · ${turn.text.slice(0, 60)}`,
            url, modelId: 'Rollenaufnahme importiert', sourceText: turn.text, voiceLabel: label.slice(0, 100) }) });
        if (!isCurrent()) return;
        if (updated.id !== current.id || !updated.assets.some(item => item.id === asset.id && item.url === url && item.type === 'audio')) throw new Error('Importierte Rollenaufnahme wurde nicht bestätigt.');
        assetId = asset.id;
        project = updated;
        onProjectUpdated(updated);
      }
      if (assetId && !project.assets.some(asset => linkedRoleTakeMatches(asset, { ...turn, audioAssetId: assetId }))) throw new Error('Die Rollenaufnahme ist nicht verfügbar oder passt nicht zur Rolle und Zeile.');
      const linkedAsset=project.assets.find(asset=>asset.id===assetId);
      if(linkedAsset)await assertDurableRoleTake(linkedAsset,turn,{projectId:project.id,sceneId,turnIndex},signal);
      const currentTurn = project.scenes.find(scene => scene.id === sceneId)?.speechTurns?.[turnIndex];
      if (!currentTurn || currentTurn.speakerId !== turn.speakerId || currentTurn.text !== turn.text || currentTurn.audioAssetId !== turn.audioAssetId || currentTurn.performance !== turn.performance) {
        throw new Error('Die Rollen-Zeile wurde zwischenzeitlich geändert. Bitte ordne die gespeicherte Aufnahme erneut zu.');
      }
      const scenes = project.scenes.map(scene => scene.id === sceneId ? {
        ...scene, audioDataUrl: undefined, voiceover: undefined,
        speechTurns: scene.speechTurns?.map((item, index) => index === turnIndex ? { ...item, audioAssetId: assetId || undefined } : item),
      } : scene);
      if (!isCurrent()) return;
      const updated = await projectService.update(current.id, { scenes, status: 'In Produktion',expectedUpdatedAt:project.updatedAt }, project.version);
      if (isCurrent()) onProjectUpdated(updated);
    } catch (error) {
      if (isCurrent()) setError(error instanceof Error ? error.message : 'Rollenaufnahme konnte nicht zugeordnet werden.');
    } finally {
      if (manualTakeAbortRef.current === controller) {
        manualTakeAbortRef.current = null;
        savingRoleTakeRef.current = false;
        if (productionMountedRef.current) setSavingRoleTake(false);
      }
    }
  }

  async function handleGenerateSceneVoice(sceneId: string, narrationText: string) {
    const scene = activeProject?.scenes.find(item => item.id === sceneId);
    if (!activeProject || !scene || !generateVoice || ttsSceneId || !narrationText.trim() || scene.speechTurns?.length) return;
    setTtsSceneId(sceneId);
    setError(null);
    try {
      const direction = scene.dialogueText?.trim() ? undefined : narratorDirectionForScene(activeProject.genre, scene);
      const tts = await requestNarration(narrationText, direction);
      const updatedScenes = activeProject.scenes.map((s) =>
        s.id === sceneId ? { ...s, audioDataUrl: tts.audioDataUrl,
          voiceover: { modelId: tts.modelUsed, sourceText: narrationText },
          status: 'Szenenbereit' as const } : s
      );
      const saved = await apiRequest<{ project: StudioProject }>(
        `/api/projects/${activeProject.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            scenes: updatedScenes,
            snapshotNote: `Sprachaufnahme für Szene generiert`,
            expectedVersion: activeProject.version,
          }),
        }
      );
      onProjectUpdated(saved.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sprachgenerierung fehlgeschlagen');
    } finally {
      setTtsSceneId(null);
    }
  }

  const totalSec = activeProject?.scenes.reduce((sum, s) => sum + s.durationSec, 0) ?? 0;
  const exampleProject = previewVersion ? projects.find(project => project.directorInput?.idea === DATA_FILM_EXAMPLE) : undefined;
  const exampleReady = Boolean(exampleProject && productionVideo && historicalExportCurrent &&
    productionVideoProjectId === activeProject?.id && activeProject?.directorInput?.idea === DATA_FILM_EXAMPLE);
  const landscapeVideo = productionVideo?.mp4Recovery &&
    productionVideo.mp4Recovery.width > productionVideo.mp4Recovery.height;
  const exampleProblem = exampleStarted && !directing && !exampleReady &&
    (error || (exampleProject && activePause?.projectId === exampleProject.id && activePause.message));
  useEffect(() => {
    if (watchExample && visible) examplePlayerRef.current?.scrollIntoView?.({ block: 'center' });
  }, [watchExample, visible]);
  useEffect(() => {
    if (!visible || !exampleReady || directing || !revealExample.current) return;
    const frame = window.requestAnimationFrame(() => {
      if (productionPreviewRef.current) {
        revealExample.current = false;
        productionPreviewRef.current.scrollIntoView?.({ block: 'center' });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [directing, exampleReady, visible]);

  return (
    <div className="flex min-w-0 flex-col gap-6 [color-scheme:dark]">
      <div>
        <h1 className="text-2xl font-semibold text-white">ZERO FILM DIRECTOR</h1>
        <p className="text-xs text-slate-400 mt-1">
          {previewVersion ? 'Entwickle deine Geschichte und plane die Einstellungen. Die technischen Testfilme findest du weiter unten.' :
            'Autonome Episode: Drehbuch, Szenen, deutscher Piper-Sprecher (falls verfügbar), Schnitt und Hochkant-Export · Standard 80 Sekunden · maximal 20 Minuten'}
        </p>
      </div>

      {previewVersion && <AnimeBrief busy={Boolean(directing || activePause || savingRoleTake || savingGeminiVoice || videoShareInProgress)}
        confirm={Boolean((idea.trim() && idea!==defaultIdea && idea!==craneDraft.idea) || selectedSeriesId || characterId || durationEdit!==null ||
          targetDurationSec!==80 || piperRole || localCast || (genre!=='Neo-Noir Mystery Thriller' && genre!==craneDraft.genre))}
        onLoad={loadAnime} onWrite={()=>showIdea(true)}/>}
      <CelAnimationPanel disabled={Boolean(directing||savingRoleTake||savingGeminiVoice||videoShareInProgress)}/>
      {previewVersion && <div className="order-last min-w-0 space-y-4">
        <h2 className="text-lg font-semibold text-slate-200">Technische Tests für Schnitt, Ton und Untertitel</h2>
        <p className="text-sm text-slate-400">Diese Beispiele prüfen die Ausgabe auf deinem Gerät. Sie zeigen keine fertige Anime-Produktion.</p>
        <DialogueSample canRecord={privateVoice} visible={visible}
        busy={directing || savingRoleTake || savingGeminiVoice || videoShareInProgress} paused={Boolean(activePause)}
        confirmReplacement={Boolean((idea.trim() && idea!==defaultIdea && idea!==dialogueDraft.idea) ||
          selectedSeriesId || durationEdit!==null || targetDurationSec!==80 || (piperRole && piperRole!==dialogueRole) ||
          (genre!=='Neo-Noir Mystery Thriller' && genre!==dialogueDraft.genre))}
        onLoad={loadDialogueSample}/>
        <section aria-label="Lokaler Testfilm" className="space-y-3 rounded-2xl border border-emerald-300/25 bg-emerald-400/5 p-4">
          <div className="flex items-center gap-2 text-emerald-200">
            <Clapperboard size={18} aria-hidden="true" />
            <h2 className="font-semibold">Stuttgart nach Berlin · 20 Sekunden</h2>
          </div>
          <p className="text-sm leading-relaxed text-slate-300">Der Browser animiert eine Route und ein Diagramm. Der Testfilm ist stumm und braucht keinen KI-Dienst.</p>
          {typeof MediaRecorder !== 'function' && !hasDataFrameEncoder() && !exampleReady && !exampleProblem &&
            <p className="text-sm text-amber-100">Hier fehlt die Aufnahmefunktion. Öffne den Link in Safari oder sieh dir das fertige Beispiel an.</p>}
          {exampleStarted && directing ? (
            <div role="status" className="space-y-2 text-sm text-emerald-100">
              <p>{productionProgress.label || 'Testfilm wird vorbereitet …'} · {productionProgress.percent}%</p>
              <progress aria-label="Testfilm" value={productionProgress.percent} max={100} className="block h-2 w-full accent-emerald-300" />
              <button type="button" className="min-h-[44px] text-sm underline" onClick={() => productionAbortControllerRef.current?.abort()}>Test anhalten</button>
            </div>
          ) : (
            <button type="button" disabled={directing || savingRoleTake || savingGeminiVoice || videoShareInProgress ||
                Boolean(activePause && activePause.projectId !== exampleProject?.id)}
              className="min-h-[48px] w-full rounded-xl bg-emerald-300 px-4 text-sm font-semibold text-slate-950 disabled:opacity-40"
              onClick={() => exampleReady ? productionPreviewRef.current?.scrollIntoView?.({ block: 'center' }) : void tryLocalFilmExample()}>
              {exampleReady ? 'Zum fertigen MP4' : exampleProject ? 'Testfilm fortsetzen' : 'Testfilm starten'}
            </button>
          )}
          {exampleProblem && <p role="alert" className="text-sm text-rose-200">
            {exampleProblem}
            {(/Safari|Decodier|Videoexport|H\.264|MediaError|Encoder|Zeitlimit/i.test(exampleProblem)) &&
              ' Versuche es in einem normalen Safari-Tab oder öffne das fertige Beispiel.'}
          </p>}
          {activePause && activePause.projectId !== exampleProject?.id && <p className="text-sm text-slate-300">Schließe zuerst die pausierte Episode ab. Das fertige Beispiel kannst du jederzeit ansehen.</p>}
          {!directing && !exampleReady && (
            <div className="border-t border-emerald-300/20 pt-1">
              <button type="button" className="w-full min-h-[44px] text-sm font-medium text-emerald-200"
                aria-expanded={watchExample} onClick={() => setWatchExample(value => !value)}>
                {watchExample ? 'Beispiel schließen' : 'Fertiges Beispiel ansehen'}
              </button>
              {watchExample && visible && <div className="space-y-2">
                <p className="text-xs text-slate-300">Bereits gerenderte MP4 zum Abspielen, auch ohne Aufnahmefunktion.</p>
                <video ref={examplePlayerRef} aria-label="Fertig gerenderter Beispielfilm" src="/studio/stuttgart-berlin.mp4"
                  poster="/studio/stuttgart-berlin.jpg" controls playsInline preload="metadata"
                  className="mx-auto aspect-[9/16] w-[25.3125svh] max-w-full rounded-xl bg-black" />
                <a className="flex min-h-[44px] items-center justify-center text-sm text-emerald-200 underline"
                  download="ZERO-Stuttgart-Berlin.mp4" href="/studio/stuttgart-berlin.mp4">Beispiel-MP4 speichern</a>
              </div>}
            </div>
          )}
        </section>
      </div>}
      <div className="grid min-w-0 grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Director Brief */}
        <form
          onSubmit={handleCreateFilm}
          className="lg:col-span-5 bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4 h-fit"
        >
          <div><h2 className="text-base font-semibold text-white">Film erstellen</h2><p className="mt-1 text-xs text-slate-400">Beschreibe Handlung, Stil und Dauer. Für eigene Einstellungen beginne jede Zeile mit „Szene 1“, „Szene 2“ und einem Doppelpunkt.</p></div>
          <DirectorDraftPanel current={manualDraft} invalidDuration={durationEdit !== null}
            disabled={directing || savingRoleTake || savingGeminiVoice || videoShareInProgress} onOpen={openManualDraft}/>
          {openedProjectNotice && <p role="status" className="rounded-lg border border-sky-400/20 p-2 text-xs text-sky-200">{openedProjectNotice}</p>}

          <div>
            <label className="text-xs text-slate-400 block mb-1.5" htmlFor={fieldId + '-idea'}>Filmidee / Prämisse</label>
            <textarea
              id={fieldId + '-idea'}
              rows={direction.plan?.shots.length?6:3}
              value={idea}
              onChange={(e) => { setIdea(e.target.value); if(error?.includes('kein Ersatzfilm'))setError(null); }}
              className="zero-field w-full scroll-mt-24 p-3 text-base"
            />
            {direction.plan&&<div className="mt-3"><FilmDirectionPanel key={direction.plan.text.slice(0,128)}
              plan={direction.plan} preview={Boolean(previewVersion)} local={!fullClipMode}/></div>}
            {direction.issue&&<p className="mt-2 text-xs text-amber-100">{direction.issue}</p>}
            {plannedBrief && plannedBrief.seriesId===selectedSeriesId && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sky-400/[0.07] px-3 py-2 text-xs text-sky-100">
                <div className="min-w-0 flex-1 basis-36">
                  <strong>Folgenplan · Version {plannedBrief.revision}</strong>
                  <p className="mt-1 text-slate-300">Beim Lösen bleibt dein Text erhalten.</p>
                </div>
                <button type="button" disabled={directing || creatingSeries || videoShareInProgress}
                  onClick={()=>{setBriefLink('');setSelectedSeriesId('');setPendingSeriesProjectId('');}}
                  className="min-h-[44px] rounded-lg border border-sky-300/30 px-3 font-semibold disabled:opacity-50">
                  Aus Serie lösen
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-x-3 gap-y-1.5">
            <div>
              <label className="text-xs text-slate-400 block mb-1" htmlFor={fieldId + '-genre'}>Genre</label>
              <input
                id={fieldId + '-genre'}
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="zero-field w-full px-3"
              />
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1" htmlFor={fieldId + '-seconds'}>Dauer (Sek.)</label>
              <input
                id={fieldId + '-seconds'}
                aria-describedby={fieldId + '-duration-hint'}
                aria-invalid={durationEdit !== null || undefined}
                type="number"
                inputMode="numeric"
                required
                min={20}
                max={FILM_PRODUCTION_MAX_DURATION_SEC}
                step={1}
                value={durationEdit ?? targetDurationSec}
                onChange={({ currentTarget: field }) => {
                  if (field.validity.valid) setTargetDurationSec(field.valueAsNumber);
                  else setDurationEdit(field.value);
                }}
                className="zero-field w-full px-3 font-mono"
              />
            </div>
            <p id={fieldId + '-duration-hint'} className={'col-span-2 text-xs ' + (durationEdit === null ? 'text-slate-400' : 'text-amber-200')}>
              {durationEdit === null ? '20 bis 1.200 Sekunden. Die Dauer in der Filmidee hat Vorrang.' :
                'Gib eine ganze Zahl von 20 bis 1.200 ein.'}
            </p>
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1" htmlFor={fieldId + '-character'}>Hauptfigur (Character Engine)</label>
            <select
              id={fieldId + '-character'}
              value={characterId}
              onChange={(e) => setCharacterId(e.target.value)}
              className="zero-field w-full px-3"
            >
              <option value="">Automatische Figur</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.role})
                </option>
              ))}
            </select>
          </div>

          <details className="rounded-xl border border-white/[0.08] bg-[#090B10] p-3">
            <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-medium text-slate-200">Serien &amp; Kontinuität {selectedSeriesId ? "· aktiv" : "· optional"}</summary>
            <div className="space-y-3">
            <label className="text-xs text-slate-300 block mb-1.5">Continuity Engine · Serienkontext</label>
            <select aria-label="Aktive Serie" disabled={creatingSeries} value={selectedSeriesId} onChange={(event) => { setPendingSeriesProjectId(''); setBriefLink(''); setSelectedSeriesId(event.target.value); }} className="w-full min-h-[42px] bg-[#11151E] border border-white/[0.1] rounded-lg px-3 text-xs text-white">
              <option value="">Ohne Serienbindung produzieren</option>
              {continuitySeries.map((series) => <option key={series.id} value={series.id}>{series.title}</option>)}
            </select>
            <div className="space-y-2 rounded-xl bg-white/[0.03] p-2">
              <input aria-label="Neue Serie anlegen" value={newSeriesTitle} maxLength={SERIES_TITLE_LIMIT} disabled={creatingSeries} onChange={(event) => setNewSeriesTitle(event.target.value)} placeholder="Neue Serie anlegen" className="w-full min-w-0 min-h-[44px] bg-[#11151E] border border-white/[0.1] rounded-lg px-3 text-xs text-white" />
              {(availablePilots.length > 0 || pilotFilm) && <label className="block text-xs text-slate-300">Pilotfilm für die neue Serie
                <select aria-label="Pilotfilm für die neue Serie" disabled={creatingSeries} className="mt-1 w-full min-w-0 min-h-[44px] rounded-lg border border-white/10 bg-[#11151E] px-2 text-xs text-white"
                  value={pilotStale ? '' : pilotFilm?.id ?? ''} onChange={event => {
                    const selected = availablePilots.find(project => project.id === event.target.value);
                    setPilotFilm(selected && directorPilotReference(selected));
                  }}>
                  <option value="">Ohne Pilotfilm</option>
                  {availablePilots.map(project => <option key={project.id} value={project.id}>{project.title} · V{project.version}</option>)}
                </select>
              </label>}
              {pilotStale ? <div role="alert" className="text-xs text-amber-200">Der gewählte Film hat sich geändert. Bitte erneut auswählen.
                <button type="button" className="block min-h-[44px] underline" onClick={()=>setPilotFilm(undefined)}>Auswahl aufheben</button>
              </div> : pilotFilm && <p className="text-xs text-slate-300">Der Film bleibt unverändert. ZERO übernimmt seine Besetzung in die Serienübersicht. Es startet keine Produktion.</p>}
              <button type="button" onClick={handleCreateSeries} disabled={!newSeriesTitle.trim() || creatingSeries || directing || Boolean(pendingSeriesProjectId || pilotStale)}
                className="w-full min-h-[44px] rounded-lg bg-white/[0.08] px-3 text-xs text-white disabled:opacity-40">{creatingSeries ? 'Wird angelegt…' : pilotFilm ? 'Serie mit Pilotfilm anlegen' : 'Anlegen'}</button>
            </div>
            {continuityLoading && <p className="text-[11px] text-slate-400">Lade Serienbibel und Kontinuität...</p>}
            {continuityDetail && continuityDetail.series.id===selectedSeriesId && <div className="space-y-2 border-t border-white/[0.08] pt-3">
              <SeriesPlanPanel key={selectedSeriesId} series={continuityDetail.series} projects={projects} preview={Boolean(previewVersion)}
                disabled={directing || savingRoleTake || savingGeminiVoice || videoShareInProgress || creatingSeries || savingSeriesBible || Boolean(pendingSeriesProjectId)}
                onSave={plan=>{
                  setContinuityDetail(current=>current?.series.id===selectedSeriesId?{...current,series:{...current.series,plan}}:current);
                  setContinuitySeries(rows=>rows.map(row=>row.id===selectedSeriesId?{...row,plan}:row));
                }}
                onProject={handleActiveProjectSelection}
                onOpen={(idea,revision)=>{
                  if(!continuitySeries.some(row=>row.id===selectedSeriesId))return false;
                  const cast=/^(?:Besetzung\s*:|Dialog\s*\[)/imu.test(idea);
                  if(!openManualDraft({idea,seriesId:selectedSeriesId,characterId:'',genre:continuityDetail.series.genre||genre,
                    durationSec:targetDurationSec,narration:cast?'local-cast':'local'}))return false;
                  setBriefLink(revision+'\n'+selectedSeriesId);
                  document.getElementById(fieldId+'-idea')?.scrollIntoView?.({block:'center'});
                  return true;
                }}/>
              <label className="text-[11px] text-slate-400 block">Serienbibel · wird ZERO DIRECTOR als Kanon übergeben</label>
              <textarea rows={4} value={seriesBibleDraft} onChange={(event) => setSeriesBibleDraft(event.target.value)} placeholder="Weltregeln, Tonalität, zentrale Geheimnisse, Staffel- und Figurenbögen..." className="w-full bg-[#11151E] border border-white/[0.1] rounded-lg p-3 text-xs text-white" />
              <button type="button" onClick={handleSaveSeriesBible} disabled={savingSeriesBible} className="min-h-[38px] px-3 rounded-lg bg-[#2563EB] text-xs text-white disabled:opacity-50">{savingSeriesBible ? "Speichert..." : "Serienbibel speichern"}</button>
              <div className="grid grid-cols-3 gap-2 text-center"><div className="rounded-lg bg-white/[0.04] p-2"><p className="text-sm font-semibold text-white">{continuityDetail.knowledge.length}</p><p className="text-[10px] text-slate-400">Wissenseinträge</p></div><div className="rounded-lg bg-white/[0.04] p-2"><p className="text-sm font-semibold text-white">{continuityDetail.events.length}</p><p className="text-[10px] text-slate-400">Ereignisse</p></div><div className="rounded-lg bg-white/[0.04] p-2"><p className="text-sm font-semibold text-white">{continuityDetail.relationships.length}</p><p className="text-[10px] text-slate-400">Beziehungen</p></div></div>
               {continuityDetail.storySupervisor && <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/[0.04] p-3 space-y-3">
                 <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-semibold text-cyan-200">ZERO STORY-SUPERVISOR · gesamte Serie</h3>
                   <span className="text-[11px] text-slate-300">{continuityDetail.storySupervisor.episodeCount === 1 ? '1 Episode' : `${continuityDetail.storySupervisor.episodeCount} Episoden`} · {continuityDetail.storySupervisor.sceneCount === 1 ? '1 Szene' : `${continuityDetail.storySupervisor.sceneCount} Szenen`}</span>
                 </div>
                 <div className="space-y-2"><p className="text-[11px] text-slate-300">Figurenentwicklungen</p>
                   {continuityDetail.storySupervisor.characterArcs.length === 0
                     ? <p className="text-[11px] text-slate-500">Noch keine Figurenauftritte erfasst.</p>
                     : continuityDetail.storySupervisor.characterArcs.map((arc) => (
                       <div key={arc.characterId} className="rounded-lg bg-black/20 p-2 space-y-1 break-words">
                         <div className="flex justify-between gap-2">
                           <span className="min-w-0 text-xs text-white">{arc.name}</span>
                           <span className="shrink-0 text-[11px] text-slate-300">{arc.appearanceCount === 1 ? '1 Szene' : `${arc.appearanceCount} Szenen`}</span>
                         </div>
                         <p className="text-[11px] text-slate-300">{arc.developmentSummary}</p>
                         {arc.localVoice && <p className={arc.localVoice.conflicting ? 'text-xs text-amber-200' : 'text-xs text-teal-200'}>
                           {arc.localVoice.conflicting
                             ? `Besetzung prüfen. Die lokale Stimme ${arc.localVoice.voices.join(' / ').toUpperCase()} wechselt oder ist mehrfach vergeben.`
                             : `Lokale Stimme ${arc.localVoice.voices[0].toUpperCase()} · ${arc.localVoice.episodeCount === 1 ? 'in einer Folge besetzt' : `in ${arc.localVoice.episodeCount} Folgen gleich besetzt`}`}
                         </p>}
                         {arc.episodeTitles.length > 0 && <p className="text-[11px] text-cyan-200/80">{arc.episodeTitles.join(' · ')}</p>}
                         {arc.knowledgeMilestones.slice(-2).map((milestone,index) => <p key={index} className="text-[11px] text-slate-400">{new Date(milestone.learnedAt).toLocaleDateString('de-DE')} · {milestone.fact}</p>)}
                       </div>
                     ))}
                 </div>
                 <div className="space-y-1"><p className="text-[11px] text-slate-300">Enthüllungszeitachse</p>{continuityDetail.storySupervisor.revealTimeline.length === 0 ? <p className="text-[10px] text-slate-500">Keine Identitäts- oder Geheimnisenthüllungen festgelegt.</p> : continuityDetail.storySupervisor.revealTimeline.map((reveal) => <p key={reveal.eventId} className="text-[10px] text-slate-400">{new Date(reveal.occurredAt).toLocaleString('de-DE')} · {reveal.kind === 'identity_reveal' ? 'Identität' : 'Geheimnis'}: {reveal.canonicalValue}</p>)}</div>
                 <div className="space-y-2 rounded-lg border border-violet-500/20 bg-violet-500/[0.04] p-3">
                   <div className="flex items-center justify-between gap-2"><p className="text-[11px] font-semibold text-violet-200">KI-DRAMATURGIE · episodenübergreifend</p><button type="button" onClick={handleAiDramaturgyAnalysis} disabled={dramaturgyAiLoading} className="min-h-[40px] rounded-lg bg-violet-500/20 px-3 text-[11px] font-semibold text-violet-100 disabled:opacity-50">{dramaturgyAiLoading ? 'Analysiere…' : 'Serie mit KI analysieren'}</button></div>
                   <p className="text-[10px] text-slate-400">Analysiert Psychologie, Motivation, Gefühlsbögen, Beziehungen, Subtext und widersprüchliche Handlungen. Nur bestätigte Free-Tier-Modelle; kein kostenpflichtiger Fallback.</p>
                   {dramaturgyAiError && <p role="alert" className="text-[11px] text-amber-300">{dramaturgyAiError}</p>}
                   {dramaturgyAiResult && <div className="space-y-3"><p className="text-xs text-white">{dramaturgyAiResult.overallAssessment}</p><p className="text-[10px] text-slate-500">Modell: {dramaturgyAiResult.modelId} · {new Date(dramaturgyAiResult.generatedAt).toLocaleString('de-DE')} · 0-€-Route</p>
                     {dramaturgyAiResult.characterAnalyses.map((arc) => <div key={arc.characterId} className="rounded-lg bg-black/20 p-2"><p className="text-[11px] font-semibold text-cyan-100">{characters.find((c) => c.id === arc.characterId)?.name || arc.characterId}</p><p className="text-[10px] text-slate-300">Psychologie: {arc.psychologicalProfile}</p><p className="text-[10px] text-slate-300">Motivation: {arc.coreMotivation}</p><p className="text-[10px] text-slate-300">Emotionaler Bogen: {arc.emotionalArc}</p>{arc.relationshipDynamics.map((item,i) => <p key={'r'+i} className="text-[10px] text-slate-400">Beziehung: {item}</p>)}{arc.contradictions.map((item,i) => <p key={'c'+i} className="text-[10px] text-amber-300">Spannung: {item}</p>)}</div>)}
                     {dramaturgyAiResult.findings.map((finding) => <div key={finding.id} className="rounded-lg border border-white/[0.06] bg-black/20 p-2"><p className="text-[10px] text-violet-200">{finding.category} · {finding.severity} · {finding.confidence}</p><p className="text-[11px] text-white">{finding.episodeTitle} / {finding.sceneTitle}</p><p className="text-[10px] text-slate-300">Beleg: {finding.evidence}</p><p className="text-[10px] text-slate-300">Subtext / Deutung: {finding.interpretation}</p><p className="text-[10px] text-cyan-100">Vorschlag: {finding.recommendation}</p></div>)}
                     {dramaturgyAiResult.storyRecommendations.map((item,i) => <p key={i} className="text-[10px] text-cyan-100">• {item}</p>)}
                   </div>}
                 </div>
                 {dramaturgyVersions.length > 0 && <div className="space-y-2 rounded-lg border border-white/[0.08] p-3">
                   <p className="text-[11px] font-semibold text-white">Unveränderliche Analysehistorie</p>
                   {dramaturgyVersions.map((version) => <div key={version.id} className="space-y-2 rounded-lg bg-black/20 p-2">
                     <div className="flex items-center justify-between gap-2"><p className="text-[11px] text-cyan-100">Version {version.version}</p><span className="text-[10px] text-slate-500">{new Date(version.createdAt).toLocaleString('de-DE')} · {version.modelId}</span></div>
                     {version.comparison && <><p className="text-[10px] text-slate-300">{version.comparison.summary}</p>
                       {version.comparison.changedCharacters.map((change:any) => { const prior = dramaturgyVersions.find((item:any) => item.version === version.comparison.previousVersion); const before = prior?.analysis.characterAnalyses.find((item:any) => item.characterId === change.characterId); const after = version.analysis.characterAnalyses.find((item:any) => item.characterId === change.characterId); const labels:any = {psychologicalProfile:'Psychologie',coreMotivation:'Motivation',emotionalArc:'Emotion',relationshipDynamics:'Beziehungen',contradictions:'Widersprüche'}; return <div key={change.characterId} className="rounded-md border border-white/[0.06] p-2"><p className="text-[10px] font-semibold text-cyan-100">{characters.find((c)=>c.id===change.characterId)?.name || change.characterId} · Vorher / Nachher</p>{change.changedFields.map((field:string)=><div key={field} className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2"><p className="text-[10px] text-slate-400">Vorher · {labels[field] || field}: {Array.isArray(before?.[field]) ? before[field].join(' · ') : before?.[field] || '—'}</p><p className="text-[10px] text-emerald-200">Nachher · {labels[field] || field}: {Array.isArray(after?.[field]) ? after[field].join(' · ') : after?.[field] || '—'}</p></div>)}</div>; })}
                       {version.comparison.newContradictions.map((item:string,i:number)=><p key={'new'+i} className="text-[10px] text-amber-300">Neuer Widerspruch: {item}</p>)}
                       {version.comparison.resolvedContradictions.map((item:string,i:number)=><p key={'resolved'+i} className="text-[10px] text-emerald-300">Nicht mehr gemeldet: {item}</p>)}
                       {version.comparison.newSubtext.map((item:string,i:number)=><p key={'subtext'+i} className="text-[10px] text-violet-200">Neuer Subtext: {item}</p>)}
                       {version.comparison.resolvedSubtext.map((item:string,i:number)=><p key={'subtext-resolved'+i} className="text-[10px] text-slate-400">Subtext nicht mehr gemeldet: {item}</p>)}
                     </>}
                     {version.analysis.findings.map((finding:any) => { const latest = [...dramaturgyDecisions].filter((d:any)=>d.analysisVersionId===version.id&&d.findingId===finding.id).sort((a:any,b:any)=>b.createdAt.localeCompare(a.createdAt))[0]; return <div key={finding.id} className="rounded-md border border-white/[0.06] p-2"><p className="text-[10px] text-slate-300">{finding.episodeTitle} / {finding.sceneTitle} · {finding.category}</p><p className="text-[10px] text-white">{finding.recommendation}</p><p className="text-[10px] text-slate-500">Status: {latest?.decision === 'approved' ? 'Freigegeben' : latest?.decision === 'rejected' ? 'Abgelehnt' : 'Offen'}</p>{!latest && <div className="flex gap-2 pt-1"><button type="button" onClick={()=>handleDramaturgyDecision(version.version,finding.id,true)} className="min-h-[34px] rounded-md bg-emerald-500/15 px-2 text-[10px] text-emerald-200">Freigeben</button><button type="button" onClick={()=>handleDramaturgyDecision(version.version,finding.id,false)} className="min-h-[34px] rounded-md bg-rose-500/15 px-2 text-[10px] text-rose-200">Ablehnen</button></div>}{latest?.decision === 'rejected' && <button type="button" onClick={()=>handleDramaturgyDecision(version.version,finding.id,true)} className="mt-2 min-h-[36px] rounded-md border border-emerald-400/30 px-3 text-[10px] text-emerald-200">Erneut ausdrücklich freigeben</button>}{latest?.decision === 'approved' && !dramaturgyApplications.some((a:any)=>a.decisionId===latest.id) && <button type="button" onClick={()=>setCorrectionDraft({version:version.version,findingId:finding.id,projectId:continuityDetail.series.projectIds[0] ?? '',sceneId:'',field:'dialogueText',replacementText:'',confirmed:false})} className="mt-2 min-h-[36px] rounded-md border border-cyan-400/30 px-3 text-[10px] text-cyan-100">Manuelle Korrektur vorbereiten</button>}{dramaturgyApplications.some((a:any)=>a.decisionId===latest?.id) && <p className="text-[10px] text-emerald-300">Korrektur bereits angewendet · Snapshot gesichert</p>}</div>; })}
                   </div>)}
                   <p className="text-[10px] text-slate-500">Eine Freigabe allein verändert keine Szene. Die Anwendung verlangt eine konkrete manuelle Textfassung und sichert vorher den bisherigen Szenenstand.</p>
                 </div>}
                 {correctionDraft && <div className="space-y-3 rounded-lg border border-cyan-400/30 bg-cyan-950/10 p-3">
                   <div><p className="text-xs font-semibold text-cyan-100">Manuelle Korrektur · Version {correctionDraft.version}</p><p className="text-[10px] text-slate-400">Freigabe liegt vor. Die Änderung wird erst nach Vorschau und deiner ausdrücklichen Bestätigung angewendet.</p></div>
                   <label className="block space-y-1"><span className="text-[10px] text-slate-300">Serienprojekt</span><select value={correctionDraft.projectId} onChange={(e)=>setCorrectionDraft((d)=>d?{...d,projectId:e.target.value,sceneId:'',confirmed:false}:d)} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="">Projekt auswählen</option>{projects.filter((p)=>continuityDetail.series.projectIds.includes(p.id)).map((p)=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
                   <label className="block space-y-1"><span className="text-[10px] text-slate-300">Szene</span><select value={correctionDraft.sceneId} onChange={(e)=>setCorrectionDraft((d)=>d?{...d,sceneId:e.target.value,confirmed:false}:d)} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="">Szene auswählen</option>{(projects.find((p)=>p.id===correctionDraft.projectId)?.scenes ?? []).map((scene)=><option key={scene.id} value={scene.id}>{scene.index+1}. {scene.title}</option>)}</select></label>
                   <label className="block space-y-1"><span className="text-[10px] text-slate-300">Textfeld</span><select value={correctionDraft.field} onChange={(e)=>setCorrectionDraft((d)=>d?{...d,field:e.target.value as typeof d.field,confirmed:false}:d)} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="narrationText">Erzähltext</option><option value="dialogueText">Dialog</option><option value="subtitleText">Untertitel</option></select></label>
                   {(() => { const project=projects.find((p)=>p.id===correctionDraft.projectId); const scene=project?.scenes.find((item)=>item.id===correctionDraft.sceneId); const previous=scene?.[correctionDraft.field] ?? ''; const key=project&&scene?sceneCorrectionConsent(project,scene.id,correctionDraft.field,previous,correctionDraft.replacementText):undefined; const confirmed=Boolean(key&&correctionDraft.confirmed&&correctionDraft.consentKey===key); return <><div className="space-y-1"><p className="text-[10px] text-slate-300">Vorher</p><div className="whitespace-pre-wrap rounded-lg bg-black/30 p-3 text-[11px] text-slate-400">{previous || '— leer —'}</div></div><label className="block space-y-1"><span className="text-[10px] text-slate-300">Nachher · Textfassung selbst festlegen</span><textarea rows={5} maxLength={12000} value={correctionDraft.replacementText} onChange={(e)=>setCorrectionDraft((d)=>d?{...d,replacementText:e.target.value,confirmed:false}:d)} placeholder="Deine überarbeitete Textfassung …" className="w-full min-h-[120px] rounded-lg bg-[#11151E] border border-white/[0.1] p-3 text-xs text-white" /></label><div className="space-y-1"><p className="text-[10px] text-slate-300">Vorschau Nachher</p><div className="whitespace-pre-wrap rounded-lg border border-emerald-400/20 bg-emerald-950/10 p-3 text-[11px] text-emerald-100">{correctionDraft.replacementText.trim() || 'Noch keine neue Textfassung'}</div></div>{renderCorrectionImpact()}<label className="flex items-start gap-2 text-[10px] text-slate-300"><input type="checkbox" checked={confirmed} disabled={!key} onChange={(e)=>setCorrectionDraft((d)=>d?{...d,confirmed:e.target.checked,consentKey:e.target.checked?key:undefined}:d)} className="mt-0.5" />Ich habe Vorher/Nachher geprüft und bestätige ausdrücklich, dass diese Textfassung die ausgewählte Szene ersetzen darf.</label><button type="button" disabled={applyingCorrection||!confirmed||!correctionDraft.replacementText.trim()||!scene||correctionDraft.replacementText.trim()===previous} onClick={handleApplyDramaturgyCorrection} className="w-full min-h-[44px] rounded-lg bg-cyan-500/20 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-40">{applyingCorrection?'Wird angewendet …':'Bestätigen und Korrektur anwenden'}</button></>; })()}
                   <button type="button" onClick={()=>setCorrectionDraft(null)} className="min-h-[36px] rounded-md px-3 text-[10px] text-slate-400">Abbrechen</button>
                 </div>}
                 {continuityDetail.storySupervisor.dramaturgyInsights.length > 0 && <div className="space-y-2"><p className="text-[11px] text-slate-300">Dramaturgische Signale · regelbasiert, keine KI-Gewissheit</p>{continuityDetail.storySupervisor.dramaturgyInsights.slice(0, 12).map((insight) => <div key={insight.id} className="rounded-lg bg-black/20 p-2"><p className="text-[10px] text-cyan-200">{insight.category === 'emotion' ? 'Emotion' : insight.category === 'motivation' ? 'Motivation' : 'Möglicher Widerspruch'} · {insight.characterName} · {insight.episodeTitle}</p><p className="text-[10px] text-slate-300">{insight.evidence}</p><p className="text-[10px] text-slate-500">Prüfvorschlag: {insight.recommendation}</p></div>)}</div>}
                 {continuityDetail.storySupervisor.dataWarnings.length > 0 && <details className="text-xs text-amber-200">
                   <summary className="cursor-pointer py-2">Hinweise zur Serie ({continuityDetail.storySupervisor.dataWarnings.length})</summary>
                   <ul className="list-disc space-y-1 pl-4 break-words">{continuityDetail.storySupervisor.dataWarnings.map((warning,index) => <li key={index}>{warning}</li>)}</ul>
                 </details>}
               </div>}
              {continuityDetail.conflicts.length > 0 && <p className="text-[11px] text-rose-300">{continuityDetail.conflicts.length} Kontinuitätskonflikt(e) – Produktion wird bis zur Klärung gestoppt.</p>}
              <div className="border-t border-white/[0.08] pt-3 space-y-3">
                <h3 className="text-xs font-semibold text-white">Figurenwissen bearbeiten</h3>
                <select value={knowledgeDraft.characterId} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, characterId: e.target.value }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="">Wissende Figur wählen</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                <textarea rows={2} value={knowledgeDraft.fact} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, fact: e.target.value }))} placeholder="Was weiß diese Figur?" className="w-full min-h-[72px] rounded-lg bg-[#11151E] border border-white/[0.1] p-3 text-xs text-white" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><select value={knowledgeDraft.factType} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, factType: e.target.value as typeof d.factType }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="fact">Allgemeines Wissen</option><option value="identity">Identitätswissen</option><option value="secret">Geheimniswissen</option></select><input type="datetime-local" value={knowledgeDraft.learnedAt} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, learnedAt: e.target.value }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white" /></div>
                {knowledgeDraft.factType !== 'fact' && <><select value={knowledgeDraft.subjectCharacterId} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, subjectCharacterId: e.target.value }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="">Betroffene Figur wählen</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><input value={knowledgeDraft.canonicalValue} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, canonicalValue: e.target.value }))} placeholder="Kanonische Identität / Geheimnis" className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white" /></>}
                <select value={knowledgeDraft.sourceEventId} onChange={(e) => setKnowledgeDraft((d) => ({ ...d, sourceEventId: e.target.value }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="">Kein Quellereignis</option>{continuityDetail.events.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}</select>
                <button type="button" onClick={handleSaveKnowledge} disabled={savingContinuityItem || !knowledgeDraft.characterId || !knowledgeDraft.fact.trim()} className="w-full min-h-[44px] rounded-lg bg-[#2563EB] text-xs font-medium text-white disabled:opacity-40">{savingContinuityItem ? 'Speichert...' : knowledgeDraft.id ? 'Wissenseintrag aktualisieren' : 'Wissenseintrag hinzufügen'}</button>
                <div className="space-y-2">{continuityDetail.knowledge.map((fact) => <div key={fact.id} className="flex items-start justify-between gap-2 rounded-lg bg-white/[0.04] p-2"><div className="min-w-0"><p className="text-xs text-white">{characters.find((c) => c.id === fact.characterId)?.name || 'Figur'} · {fact.fact}</p><p className="text-[10px] text-slate-500">{fact.factType || 'Fakt'} · ab {new Date(fact.learnedAt).toLocaleString('de-DE')}</p></div><button type="button" onClick={() => editKnowledge(fact)} className="shrink-0 min-h-[40px] px-3 rounded-lg bg-white/[0.08] text-xs text-white">Bearbeiten</button></div>)}</div>
              </div>
              <div className="border-t border-white/[0.08] pt-3 space-y-3">
                <h3 className="text-xs font-semibold text-white">Ereigniszeitachse bearbeiten</h3>
                <input value={eventDraft.title} onChange={(e) => setEventDraft((d) => ({ ...d, title: e.target.value }))} placeholder="Ereignistitel" className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white" />
                <textarea rows={2} value={eventDraft.description} onChange={(e) => setEventDraft((d) => ({ ...d, description: e.target.value }))} placeholder="Was geschieht?" className="w-full min-h-[72px] rounded-lg bg-[#11151E] border border-white/[0.1] p-3 text-xs text-white" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><select value={eventDraft.kind} onChange={(e) => setEventDraft((d) => ({ ...d, kind: e.target.value as typeof d.kind }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="fact">Fakt / Ereignis</option><option value="death">Tod einer Figur</option><option value="identity_reveal">Identität enthüllt</option><option value="secret_reveal">Geheimnis enthüllt</option><option value="scene">Szenenereignis</option></select><input type="datetime-local" value={eventDraft.occurredAt} onChange={(e) => setEventDraft((d) => ({ ...d, occurredAt: e.target.value }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white" /></div>
                {eventDraft.kind !== 'fact' && eventDraft.kind !== 'scene' && <><select value={eventDraft.subjectCharacterId} onChange={(e) => setEventDraft((d) => ({ ...d, subjectCharacterId: e.target.value }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="">Betroffene Figur wählen</option>{characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{(eventDraft.kind === 'identity_reveal' || eventDraft.kind === 'secret_reveal') && <input value={eventDraft.canonicalValue} onChange={(e) => setEventDraft((d) => ({ ...d, canonicalValue: e.target.value }))} placeholder="Wahre Identität / Geheimnis" className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white" />}</>}
                <label className="block text-[11px] text-slate-400">Figuren in diesem Ereignis</label><div className="flex flex-wrap gap-2">{characters.map((c) => <label key={c.id} className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-white/[0.04] px-3 text-xs text-slate-300"><input type="checkbox" checked={eventDraft.characterIds.includes(c.id)} onChange={(e) => setEventDraft((d) => ({ ...d, characterIds: e.target.checked ? [...d.characterIds, c.id] : d.characterIds.filter((id) => id !== c.id) }))} />{c.name}</label>)}</div>
                <select value={eventDraft.timeMode} onChange={(e) => setEventDraft((d) => ({ ...d, timeMode: e.target.value as typeof d.timeMode }))} className="w-full min-h-[44px] rounded-lg bg-[#11151E] border border-white/[0.1] px-3 text-xs text-white"><option value="present">Gegenwart</option><option value="flashback">Rückblende</option><option value="dream">Traum / Vision</option></select>
                <button type="button" onClick={handleSaveEvent} disabled={savingContinuityItem || !eventDraft.title.trim()} className="w-full min-h-[44px] rounded-lg bg-[#2563EB] text-xs font-medium text-white disabled:opacity-40">{savingContinuityItem ? 'Speichert...' : eventDraft.id ? 'Ereignis aktualisieren' : 'Ereignis hinzufügen'}</button>
                <div className="space-y-2">{continuityDetail.events.slice().sort((a,b) => a.occurredAt.localeCompare(b.occurredAt)).map((event) => <div key={event.id} className="flex items-start justify-between gap-2 rounded-lg bg-white/[0.04] p-2"><div className="min-w-0"><p className="text-xs text-white">{event.title}</p><p className="text-[10px] text-slate-500">{new Date(event.occurredAt).toLocaleString('de-DE')} · {event.kind || 'Fakt'}</p></div><button type="button" onClick={() => editEvent(event)} className="shrink-0 min-h-[40px] px-3 rounded-lg bg-white/[0.08] text-xs text-white">Bearbeiten</button></div>)}</div>
              </div>
              {continuityDetail.semanticConflicts.length > 0 && <div className="border-t border-rose-500/20 pt-3 space-y-2"><h3 className="text-xs font-semibold text-rose-300">Story-Supervisor · {continuityDetail.semanticConflicts.length} Konflikt(e)</h3>{continuityDetail.semanticConflicts.map((conflict) => <div key={conflict.id} className="rounded-lg border border-rose-500/20 bg-rose-500/[0.05] p-3 space-y-2"><p className="text-xs text-white">{conflict.message}</p><p className="text-[11px] text-slate-400">Vorschlag: {conflict.suggestion}</p>{conflict.sceneId && <button type="button" onClick={() => handleRegenerateScene(conflict.sceneId!, { conflictId: conflict.id, suggestion: conflict.suggestion, projectId: conflict.projectId })} disabled={Boolean(regenSceneId)} className="w-full min-h-[44px] rounded-lg bg-[#2563EB] text-xs text-white disabled:opacity-40">{regenSceneId === conflict.sceneId ? 'Korrigiert Szene...' : 'Diese Szene gezielt korrigieren'}</button>}</div>)}</div>}
            </div>}
            {continuityNotice && <p className="text-[11px] text-slate-400">{continuityNotice}</p>}
            </div>
          </details>

          {previewVersion ? <p className="text-sm text-sky-200">Lokales Storyboard mit Schnitt auf deinem Gerät. Externe Modelle und Serverexport sind hier deaktiviert.</p> : <>
          <label className="block space-y-1 text-xs text-slate-300">
            <span>Produktionsmodus</span>
            <select value={fullClipMode ? 'full' : 'storyboard'} disabled={directing || localCast} onChange={event => {
              setFullClipMode(event.target.value === 'full');
            }} className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-white">
              <option value="storyboard">Lokaler Bild-/Storyboard-Film (keine echte KI-Videogenerierung)</option>
              <option value="full">ZERO AUTO · echte KI-Szenenclips (LTX, öffentlich, experimentell)</option>
            </select>
          </label>
          {(fullClipMode || activeProject?.directorMode === 'ltx-full') && (
            <div className="space-y-1">
              <p className="text-[11px] text-slate-400">LTX erhält den Szenenprompt im öffentlichen Hugging-Face-Space. Maximal 10 Sekunden pro Szene und 1200 Sekunden pro Film. Das kostenlose Kontingent ist begrenzt.</p>
              <label className="flex min-h-[44px] items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={sendClipReferences} disabled={directing} onChange={event => { setSendClipReferences(event.target.checked); if (!event.target.checked) setSendAudioReferences(false); }} />
                Schnittbilder und Figurenreferenzen für diese Produktion an den öffentlichen LTX-Space übermitteln, damit wiederkehrende Figuren visuell verankert werden können
              </label>
              <label className="flex min-h-[44px] items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={sendClipReferences && sendAudioReferences} disabled={directing || !sendClipReferences} onChange={event => setSendAudioReferences(event.target.checked)} />
                Einzelne eindeutig sprechende Figuren mit vollständiger WAV über LTX 2.5 Audio animieren (öffentlicher ZeroGPU-Space; Einzelszene technisch erprobt). Nur bei optionaler Lippenanimation darf ZERO bei fehlender Modellfreigabe oder nicht verfügbarer Schnittstelle einen separat geprüften LTX-Clip mit eigener Dialogspur verwenden.
              </label>
              <p className="text-[11px] text-slate-400">Erzähler- und gemischte Rollenaufnahmen werden nicht als Lippenbewegung einer Figur ausgegeben. Archivclips bleiben erhalten. Keine privaten Audio-/Bilddaten übermitteln; tatsächliche Lippensynchronisation ist nicht bestätigt.</p>
              <button type="button" onClick={handleZeroGpuCheck} disabled={directing || zeroGpuCheck.checking} className="min-h-[44px] rounded-lg border border-white/10 px-3 text-xs text-white disabled:opacity-40">ZeroGPU-Verfügbarkeit prüfen</button>
              <div role="status" aria-atomic="true" className="text-sm text-slate-300">
                {zeroGpuCheck.report ? <FilmQuotaSummary report={zeroGpuCheck.report} /> : zeroGpuCheck.message}
              </div>
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[40px] cursor-pointer">
            <input type="checkbox" checked={offlineOnly} disabled={directing || localCast} onChange={(event) => setOfflineOnly(event.target.checked)} />
            Drehbuch lokal erstellen (ohne externe Text- und Bild-KI)
          </label>
          </>}
          <div className="space-y-2 rounded-xl border border-emerald-400/20 p-3">
            <p className="text-xs text-slate-300">ZERO Datenfilm: echte Kartenrouten und Diagramme aus deinen Koordinaten und Zahlen. Lokal animiert, ohne Text-, Bild- oder Video-KI. Optional je Grafik eine Erzählerzeile; die vorhandene Stimmauswahl gilt.</p>
            <button type="button" disabled={directing || Boolean(activePause)} onClick={() => {
              if (plannedBrief?.seriesId===selectedSeriesId) setSelectedSeriesId('');
              setBriefLink('');
              setIdea(DATA_FILM_EXAMPLE);
              setTargetDurationSec(20);
              setFullClipMode(false); setOfflineOnly(true); setGenerateImages(false);
              setSendClipReferences(false); setSendAudioReferences(false);
              setAutoVoice(false); setAutoCloudCastConsent(false); setVoiceMode('none'); setRoleDialogue(false); setLocalCast(false);setPiperRole('');
            }} className="w-full min-h-[44px] rounded-lg border border-emerald-400/40 px-3 text-xs text-emerald-200 disabled:opacity-40">Datenfilm-Beispiel laden (ersetzt Eingabe, ohne Stimme)</button>
            <p className="text-[11px] text-slate-400">Kartenroute: Ort@Breite,Länge | Ort@Breite,Länge. Balkendiagramm: Name=Zahl | Name=Zahl. Dezimalpunkt; 2–8 Werte pro Grafik. Optional Format: 16:9 oder Auflösung: 1080p vor den Grafiken. Keine Navigationsberechnung oder automatischen Fakten.</p>
          </div>
          {!previewVersion && <>
          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[40px] cursor-pointer">
            <input
              type="checkbox"
              checked={!offlineOnly && generateImages}
              disabled={offlineOnly || directing}
              onChange={(event) => setGenerateImages(event.target.checked)}
              className="rounded bg-[#090B10] border-white/20"
            />
            Szenenbilder automatisch mit FLUX erzeugen (nur bei bestätigtem Cloudflare Workers Free-Plan und erfolgreichem Modelltest)
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[40px] cursor-pointer">
            <input type="checkbox" checked={allowOwnServerCpuMp4} disabled={directing || localCast} onChange={(event) => setAllowOwnServerCpuMp4(event.target.checked)} />
            Wenn natives H.264/AAC nicht bereitsteht: 720p-Ersatzexport über eigenen ZERO-CPU-Server erlauben (temporärer Filmtransfer, max. 120 s / 32 MiB, nur wenn freigegeben)
          </label>
          </>}
          <label className="block space-y-1 text-xs text-slate-300">
            <span>Sprecherstimme</span>
            <select value={localCast ? 'local-cast' : autoVoice ? 'auto' : voiceMode} disabled={directing}
              onChange={(event) => {
                const roles = event.target.value === 'local-cast';
                setLocalCast(roles);
                setPiperRole('');
                if (roles) {
                  setRoleDialogue(false); setOfflineOnly(true); setGenerateImages(false); setFullClipMode(false);
                  setSendClipReferences(false); setSendAudioReferences(false); setAllowOwnServerCpuMp4(false);
                }
                setAutoVoice(event.target.value === 'auto'); setAutoCloudCastConsent(false); setVoiceMode(roles ? 'local' : event.target.value === 'piper' ? 'piper' : event.target.value === 'gemini' ? 'gemini' : event.target.value === 'qwen' ? 'qwen' : event.target.value === 'none' ? 'none' : event.target.value === 'local' ? 'local' : 'device'); }}
              className="zero-field w-full px-3">
              {!previewVersion && <>
              <option value="auto">ZERO AUTO · kostenlose Sprecherwahl</option>
              <option value="device">Deutsch · Thorsten CC0 (auf diesem Gerät)</option>
              <option value="gemini">Deutsch · Gemini Free für Erzähler und Figuren</option>
              <option value="qwen">Deutsch · Qwen ZeroGPU für Erzähler und Figuren (online)</option>
              </>}
              <option value="local-cast">{privateVoice ? 'Deutsch · Rollenstimmen' : 'Deutsch · eSpeak-Rollen lokal (synthetisch)'}</option>
              <option value="local">Deutsch · offline (synthetische eSpeak-Stimme)</option>
              {!previewVersion && <option value="piper">Deutsch · Thorsten CC0 (Piper-Worker erforderlich)</option>}
              <option value="none">Ohne Sprecherstimme</option>
            </select>
          </label>
          {savedPiper ? <p className="text-xs leading-relaxed text-emerald-200">
            {savedPiperName ? 'Für '+savedPiperName : 'Für eine Figur'} ist im geöffneten Projekt Thorsten gespeichert.
            Beim Fortsetzen bleibt diese Zuordnung erhalten. Die Auswahl gilt für eine neue Episode.
          </p> : canResumeEpisode && activeProject?.directorVoice && (
            <p className="text-xs text-slate-400">Beim Fortsetzen bleibt die ursprünglich gewählte Sprecher-Einstellung erhalten.</p>
          )}
          {localCast && privateVoice && selectedSeriesId && <SeriesCastPanel key={selectedSeriesId}
            cast={seriesCast} available={neuralNames} selected={piperRole} onConfirm={setPiperRole}
            disabled={!visible || directing || savingRoleTake || savingGeminiVoice || videoShareInProgress}/>}
          {localCast && privateVoice && <label className="block space-y-2 text-sm text-slate-200">
            <span>Neuronale Stimme für eine Figur{savedPiper?' in der neuen Episode':''}</span>
            <select className="zero-field w-full px-3" value={piperRole} disabled={directing}
              onChange={event=>setPiperRole(event.target.value)}>
              <option value="">Nur eSpeak im Browser</option>
              {piperRole && !neuralNames.includes(piperRole) && <option value={piperRole} disabled>Bitte neu wählen · {piperRole}</option>}
              {neuralNames.map(name=><option key={name} value={name}>Thorsten · {name}</option>)}
            </select>
            {piperRole && !neuralNames.includes(piperRole) && <span className="block text-xs text-amber-100">Die Rolle passt nicht mehr zum Dialog oder zur Serienbesetzung. Bitte prüfe die Auswahl für die neue Folge.</span>}
            <span className="block text-xs leading-relaxed text-slate-300">{piperRole
              ? 'Die private Vorschau spricht diese Rolle mit Piper auf der eigenen CPU. Die anderen Stimmen entstehen im Browser. Keine Übertragung an externe KI-Dienste. Bei einem neuen Entwurf die Stimme erneut auswählen.'
              : 'Schreibe Dialogzeilen mit Namen, um eine Rolle auszuwählen. Du kannst einer neuen Figur die deutsche Stimme Thorsten geben.'}</span>
            <span className="block text-xs leading-relaxed text-slate-300">
              Spielanweisung direkt vor dem Satz, etwa „Dialog [Jaro]: (leise) Bleib bei mir.“ Möglich sind leise, traurig, dringend, freudig, aufbauend und nachlassend. Die Klammer wird nicht mitgesprochen.
            </span>
          </label>}
          {localCast ? <p className="text-xs text-emerald-200">
            Schreibe pro Szene getrennte Zeilen wie „Besetzung: [Mira, Jan]“,
            „Erzähler: Es regnet.“, „Dialog [Mira]: Komm mit!“ und „Dialog [Jan]: Wohin?“.
            Das Projekt speichert die Stimmen. Neue Namen legen Filmfiguren an.
          </p> : !previewVersion && <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[44px]">
            <input type="checkbox" checked={roleDialogue || voiceMode === 'gemini' || voiceMode === 'qwen'} disabled={directing || voiceMode === 'none' || voiceMode === 'gemini' || voiceMode === 'qwen'}
              onChange={event => setRoleDialogue(event.target.checked)} />
            Erzähler und Figuren getrennt besetzen – fehlende Figurentexte an den öffentlichen kostenlosen Qwen ZeroGPU-Space senden (auch bei lokalem Drehbuch)
          </label>}
          {voiceMode === 'qwen' && <p className="text-xs text-slate-400">Öffentlicher kostenloser ZeroGPU-Space: Sprechertexte werden übermittelt. Erzähler Ryan; Figuren Ryan oder Vivian. Fertige Aufnahmen werden archiviert. Kein lokaler Modell-Download; bei erschöpftem Kontingent Episode fortsetzen.</p>}
          {voiceMode === 'gemini' && <p role="status" className="text-xs text-slate-400">{geminiVoiceStatus}</p>}
          {autoVoice && (
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[44px]">
                <input type="checkbox" checked={autoCloudCastConsent} disabled={directing}
                  onChange={event => setAutoCloudCastConsent(event.target.checked)} />
                Für eine neue Episode alle Sprechertexte (auch Erzähler) zur automatischen Mehrstimmenwahl an Gemini Free oder den öffentlichen Qwen ZeroGPU-Space übermitteln.
              </label>
              <p className="text-xs text-slate-400">Vor der ersten Synthese prüft ZERO Gemini Free und alternativ Qwen mit aktuellem ZeroGPU-Freikontingent. Bei fehlender Eignung bleibt die Mehrstimmenproduktion pausiert. Ohne zusätzliche Freigabe nutzt AUTO den geprüften Thorsten-Cache. Die separate Figurentext-Freigabe gilt weiterhin.</p>
            </div>
          )}
          {!autoVoice && voiceMode === 'device' && <p className="text-xs text-slate-400">Die Filmproduktion nutzt ausschließlich den geprüften Gerätecache; sie startet keine Modell-Downloads. Separate manuelle Sprachproben können eine Modellinstallation erfordern.</p>}
          {voiceMode === 'piper' && <p role="status" className="text-xs text-slate-400">{piperStatus}</p>}
          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[40px] cursor-pointer">
            <input type="checkbox" checked={mixProjectMusic} disabled={directing} onChange={(event) => setMixProjectMusic(event.target.checked)} />
            Hintergrundmusik einmischen, wenn genau ein Musikstück im Projekt liegt
          </label>

          {offlineOnly && !fullClipMode && mixProjectMusic && <p className="text-xs text-slate-400">
            Mit einer eigenen Zeile „Filmmusik: Auto“ komponiert das Music Studio eine lokale Instrumentalspur.
            Alternativ „Filmmusik: Ruhig 72 BPM“. Bis 40 Sekunden, bei längeren Filmen als Schleife mit leiserer Musik unter Sprache.
          </p>}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          {activePause && (
            <p role="status" className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              {activePause.message} {previewVersion ? 'Du kannst mit dem gespeicherten Testprojekt fortfahren.' : 'Beim Fortsetzen verwendet ZERO die vollständigen archivierten Clips wieder.'}
            </p>
          )}
          {activePause ? (
            <div className="space-y-2">
              <button type="button" disabled={directing} onClick={() => void produceFilm(activePause.projectId)}
                className="w-full min-h-[46px] rounded-xl bg-[#2563EB] px-4 text-sm font-medium text-white disabled:opacity-50">
                „{activeProject?.title}“ fortsetzen
              </button>
              <button type="button" disabled={directing || savingRoleTake || !idea.trim()} onClick={() => void produceFilm()}
                className="w-full min-h-[44px] rounded-xl border border-white/10 px-4 text-sm text-slate-300 disabled:opacity-50">
                Neue Episode starten
              </button>
            </div>
          ) : !fullClipMode && direction.plan?.needsClips ? (
            <button type="button" className="min-h-12 w-full rounded-xl border border-[#ffc2a6]/40 px-4 text-sm text-[#ffc2a6]" onClick={()=>showIdea()}>
              {previewVersion?direction.plan.spec.styles.includes('anime')?'Zur Anime-Regie':'Zum Regieplan':'Regie prüfen · KI-Szenen erforderlich'}
            </button>
          ) : (
            <button
              type="submit"
              disabled={directing || !idea.trim()}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              {directing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clapperboard className="w-4 h-4" />}
              {directing ? 'ZERO produziert die Episode...' : 'Film produzieren (MP4)'}
            </button>
          )}
          {activeProject?.ownerId && !productionVideo && (
            <>
              <button type="button" disabled={directing || videoShareInProgress} onClick={() => void recoverCompletedMp4('director')}
                className="w-full min-h-[44px] rounded-xl border border-emerald-400/40 px-4 text-sm text-emerald-200 disabled:opacity-50">
                Letzte Director-MP4 wiederherstellen (ohne neue Produktion)
              </button>
              <button type="button" disabled={directing || videoShareInProgress} onClick={() => void recoverCompletedMp4('video-studio')}
                className="w-full min-h-[44px] rounded-xl border border-white/[0.12] px-4 text-sm text-slate-200 disabled:opacity-50">
                Video-Studio-MP4 öffnen (historischer Schnitt)
              </button>
            </>
          )}
          {canResumeEpisode && !activePause && (
            <button type="button" disabled={directing} onClick={() => void produceFilm(activeProject.id)}
              className="w-full min-h-[44px] rounded-xl border border-blue-400/40 px-4 text-sm text-blue-200 disabled:opacity-50">
              „{activeProject.title}“ fortsetzen
            </button>
          )}
          {canResumeEpisode && activeProject && activeProject.status !== 'Exportiert' &&
            (activeProject.directorLocalRoleFallback || activeProject.directorVoice === 'gemini' || activeProject.directorVoice === 'qwen' || activeProject.directorVoice === 'piper' || activeProject.directorVoice === 'device') && (
            <div className="space-y-2 rounded-xl border border-amber-400/20 p-3">
              <p className="text-xs text-slate-300">Sprachdienst nicht verfügbar? Setze dieselbe Episode mit einer Ersatzstimme für fehlende Rollen fort. Fertige Aufnahmen bleiben erhalten. Fehlende Figuren erhalten dieselbe Stimme; keine neuen Qwen-/Gemini-Sprachaufträge. Thorsten AUTO darf fehlende Sprechertexte an den eigenen ZERO-Piper-Worker senden oder den geprüften Gerätecache nutzen. Keine Modell-Downloads.</p>
              <button type="button" disabled={directing} onClick={() => void produceFilm(activeProject.id, undefined, 'device', true)}
                className="w-full min-h-[44px] rounded-lg border border-emerald-400/40 text-xs text-emerald-200 disabled:opacity-40">Episode mit Thorsten AUTO fortsetzen (eigener Worker oder Gerätecache)</button>
              <button type="button" disabled={directing} onClick={() => void produceFilm(activeProject.id, undefined, 'device')}
                className="w-full min-h-[44px] rounded-lg border border-blue-400/40 text-xs text-blue-200 disabled:opacity-40">Episode mit lokalem Thorsten fortsetzen (geprüfter Modellcache erforderlich)</button>
              <button type="button" disabled={directing} onClick={() => void produceFilm(activeProject.id, undefined, 'local')}
                className="w-full min-h-[44px] rounded-lg border border-white/10 text-xs text-slate-300 disabled:opacity-40">Episode mit einfacher lokaler eSpeak-Stimme fortsetzen</button>
            </div>
          )}
          {activeProject?.directorLocalRoleFallback && <p className="text-xs text-amber-200">Lokale Ersatzstimme für fehlende Rollen aktiv. Vorhandene Aufnahmen bleiben erhalten.</p>}
          {activeProject && !previewVersion && (
            <button type="button" disabled={directing} onClick={() => void produceFilm(activeProject.id, 'archive')}
              className="w-full min-h-[44px] rounded-xl border border-white/10 px-4 text-sm text-slate-300 disabled:opacity-50">
              „{activeProject.title}“ mit Archiv und lokalen Animationen exportieren
            </button>
          )}
          {activeProject && !previewVersion && !activeProject.directorInput?.localCast && (
            <button type="button" disabled={directing} onClick={() => void produceFilm(activeProject.id, 'device')}
              className="w-full min-h-[44px] rounded-xl border border-blue-400/40 px-4 text-sm text-blue-200 disabled:opacity-50">
              „{activeProject.title}“ mit Thorsten AUTO exportieren (eigener Worker oder Gerätecache)
            </button>
          )}
          {(directing || productionProgress.percent > 0) && (
            <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#090B10] p-3">
              <div className="flex items-center justify-between gap-3 text-xs text-slate-300">
                <span>{productionProgress.label || 'ZERO wartet...'}</span>
                <span className="font-mono">{productionProgress.percent}%</span>
              </div>
              <div role="progressbar" aria-label="Produktionsfortschritt" aria-valuemin={0} aria-valuemax={100} aria-valuenow={productionProgress.percent} className="h-2 overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-[#2563EB] transition-all"
                  style={{ width: `${productionProgress.percent}%` }}
                />
              </div>
              {directing && (
                <button
                  type="button"
                  onClick={() => {
                    productionAbortControllerRef.current?.abort();
                    setProductionProgress((current) => ({ ...current, label: 'Abbruch wird ausgeführt – ZERO gibt Recorder, Audio und Bildspeicher frei...' }));
                  }}
                  className="min-h-[40px] w-full rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 text-xs font-medium text-rose-200"
                >
                  Produktion abbrechen
                </button>
              )}
            </div>
          )}
          {productionWarnings.length > 0 && (
            <div className="space-y-1 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs text-amber-100">
              <p className="font-semibold">Produktionshinweise</p>
              {productionWarnings.map((warning, index) => <p key={index}>• {warning}</p>)}
            </div>
          )}
        </form>

        {/* Active Production Breakdown */}
        <div className="min-w-0 lg:col-span-7 space-y-4">
          {productionVideo && historicalExportCurrent && productionVideoProjectId === activeProject?.id && (
            <div className="space-y-3 rounded-2xl border border-emerald-400/20 bg-[#11151E] p-4">
              <div>
                <h2 className="text-sm font-semibold text-white">{exampleReady ? 'Dein Testfilm ist fertig' : productionVideo.fullSceneClipsUsed ? 'ZERO – Export mit vollständiger Szenenclip-Abdeckung' : 'ZERO – Bild-/Storyboard-Export bereit'}</h2>
                {productionVideo.fullSceneClipsUsed && <p className="text-xs text-slate-400">Clip-Wiedergabe geprüft; Bewegungsqualität und Lippensynchronisation nicht abgenommen.</p>}
                {exampleReady && !productionVideo.hasAudioTrack ?
                  <p className="mt-1 text-xs text-slate-300">{productionVideo.durationSec} Sekunden · MP4 · ohne Ton · {Math.ceil(productionVideo.sizeBytes / 1024)} KiB</p> :
                  <p className="mt-1 text-xs text-slate-400">
                  {productionVideo.durationSec}s · {productionVideo.mimeType} · {productionVideo.sizeBytes.toLocaleString('de-DE')} Bytes · {productionVideo.videoDecodeVerified ? 'Video-Frames im Browser decodiert' : 'Video-Decodierung nicht bestätigt'} · {productionVideo.audioTrackMetadataVerified ? (productionVideo.hasAudioTrack ? 'AAC-Spur strukturell geprüft, nicht hörgetestet' : 'keine AAC-Spur') : (productionVideo.hasAudioTrack ? 'Audiospur angefordert, Mux nicht strukturell bestätigt' : 'keine Audiospur angefordert')} · Audioausgabe nicht hörgeprüft
                  </p>}
              </div>
              <video
                key={productionVideo.videoUrl}
                ref={productionPreviewRef}
                preload="metadata"
                src={productionVideo.videoUrl}
                poster={exampleReady ? '/studio/stuttgart-berlin.jpg' : undefined}
                onLoadedData={event => {
                  if (event.currentTarget === productionPreviewRef.current) setUnavailablePreview('');
                }}
                onError={event => {
                  const player = event.currentTarget;
                  if (player !== productionPreviewRef.current || player.getAttribute('src') !== productionVideo.videoUrl) return;
                  if (!player.dataset.reopened && mayReopenLocalVideo(player, productionVideo.videoUrl)) {
                    player.dataset.reopened = '1';
                    player.load();
                    return;
                  }
                  setUnavailablePreview(productionVideo.videoUrl);
                }}
                controls
                playsInline
                className={landscapeVideo ? 'mx-auto aspect-video w-full max-w-[920px] rounded-xl bg-black' :
                  exampleReady ? 'mx-auto aspect-[9/16] w-[min(28.125svh,292.5px)] max-w-full rounded-xl bg-black' :
                  'mx-auto aspect-[9/16] max-h-[520px] w-auto max-w-full rounded-xl bg-black'}
              />
              {unavailablePreview === productionVideo.videoUrl && (
                <div role="status" className="space-y-1 rounded-xl border border-amber-400/20 p-3 text-sm text-amber-100">
                  <p>Der Browser konnte die Vorschau nicht laden. Die geprüfte Datei kannst du weiterhin speichern.</p>
                  <button type="button" className="min-h-[44px] underline" onClick={() => {
                    const player = productionPreviewRef.current;
                    if (player && player.getAttribute('src') === productionVideo.videoUrl) player.load();
                  }}>Vorschau erneut laden</button>
                </div>
              )}
              {productionVideo.subtitleSrt && (
                <SubtitleDownloadButton key={'subtitles-'+productionVideo.videoUrl} srt={productionVideo.subtitleSrt} projectTitle={activeProject?.title || 'ZERO Film'} />
              )}
              <button
                type="button"
                disabled={videoShareInProgress}
                onClick={async () => {
                  const video = productionVideo;
                  const projectId = productionVideoProjectId;
                  if (!video) return;
                  const operation = videoShareGateRef.current.begin(video, projectId, activeProject?.id ?? '');
                  if (!operation) return;
                  setVideoShareInProgress(true);
                  try {
                    // renderTimelineVideo must hand over its original Blob. Do
                    // not fetch the preview URL into a second full-size Blob.
                    if (!video.videoDecodeVerified || video.audioPlaybackVerified !== false || !video.blob || video.blob.size !== video.sizeBytes || video.blob.size > 220 * 1024 * 1024) throw new Error('Der geprüfte MP4-Blob fehlt oder hat keinen gültigen Safari-Decoder-/220-MiB-Nachweis. Bitte erstelle den Videoexport erneut.');
                    const action = await shareOrDownloadVideo({
                      blob: video.blob,
                      mimeType: video.mimeType,
                      fileName: activeProject?.title || 'zero-episode',
                      containerVerified: true,
                      videoDecodeVerified: video.videoDecodeVerified,
                    });
                    if (videoShareGateRef.current.isCurrent(operation)) {
                      if (action === 'share-unavailable') {
                        setDownloadFallbackAvailable(true);
                        setProductionExportMessage('Safari konnte die Datei nicht über das Teilen-Menü übergeben. Du kannst den Download in einem zweiten Schritt ausdrücklich versuchen.');
                        return;
                      }
                      const release = shouldReleaseVideoAfterHandoff(action);
                      setDownloadFallbackAvailable(!release);
                      setProductionExportMessage(action === 'shared'
                        ? 'MP4 an das Teilen-Menü übergeben. Die temporäre Vorschau wurde freigegeben.'
                        : action === 'opened'
                          ? 'Safari wurde gebeten, das MP4 in einem neuen Tab zu öffnen. Die Vorschau bleibt für einen erneuten Versuch erhalten.'
                          : 'Safari wurde zum Download aufgefordert. Der Abschluss ist unbestätigt; die geprüfte MP4 bleibt für einen erneuten Versuch erhalten.');
                      // A dispatched anchor click is not a confirmed handoff.
                      // Release only the exact export passed to native share.
                      if (release) {
                        setProductionVideo(null);
                        setProductionVideoProjectId((current) => current === projectId ? '' : current);
                      }
                    }
                  } catch (exportError) {
                    if (isVideoShareAbort(exportError)) {
                      if (videoShareGateRef.current.isCurrent(operation)) {
                        setProductionExportMessage('Teilen wurde abgebrochen. Die Vorschau bleibt erhalten; du kannst den Vorgang erneut starten.');
                      }
                      return;
                    }
                    if (videoShareGateRef.current.isCurrent(operation) && video.blob) {
                      setDownloadFallbackAvailable(true);
                      setProductionExportMessage('Die Übergabe ist fehlgeschlagen. Die Vorschau bleibt erhalten; du kannst den Safari-Download ausdrücklich erneut versuchen.');
                      setError(exportError instanceof Error ? exportError.message : 'Video konnte nicht geteilt oder heruntergeladen werden.');
                    }
                  } finally {
                    const releasedOperation = videoShareGateRef.current.finish(operation);
                    // A stale completion must not clear a newer operation's busy state.
                    if (releasedOperation && videoShareGateRef.current.isMounted) setVideoShareInProgress(false);
                  }
                }}
                className="w-full min-h-[48px] rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {originalHandoff ? 'Video wird übergeben…' : 'MP4 speichern / teilen'}
              </button>
              <CompactMp4Panel key={'compact-'+productionVideo.videoUrl} video={productionVideo} projectId={productionVideoProjectId}
                title={activeProject?.title??''} gate={videoShareGateRef.current} disabled={videoShareInProgress}
                onBusy={setCompactBusy} onStart={()=>productionPreviewRef.current?.pause()}/>
              {previewVersion && activeProject && <DialogueCheckPanel
                key={'check-'+productionVideo.videoUrl+'-'+activeProject.id+'-'+activeProject.version}
                video={productionVideo} project={activeProject} characters={characters} gate={videoShareGateRef.current}
                onReview={seconds=>{
                  const player=productionPreviewRef.current;
                  if(!player || player.getAttribute('src')!==productionVideo.videoUrl ||
                      !historicalExportCurrent || isVideoShareLeaseActive() || directing ||
                      !Number.isFinite(seconds) || seconds<0 || seconds>=productionVideo.durationSec)return;
                  player.scrollIntoView({block:'center'});
                  const manual=()=>{
                    if(player===productionPreviewRef.current && player.getAttribute('src')===productionVideo.videoUrl)
                      setError('Bitte tippe in der Vorschau auf Wiedergabe.');
                  };
                  try{player.currentTime=seconds;void player.play().catch(manual);}catch{manual();}
                }}
                disabled={videoShareInProgress || directing} onBusy={setCompactBusy} onStart={()=>productionPreviewRef.current?.pause()}/>}
              {downloadFallbackAvailable && productionVideo && productionVideoProjectId === activeProject?.id && (
                <div className="space-y-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3">
                  <p role="status" className="text-xs text-amber-100">{productionExportMessage}</p>
                  <button
                    type="button"
                    disabled={videoShareInProgress}
                    onClick={async () => {
                      const video = productionVideo;
                      const projectId = productionVideoProjectId;
                      if (!video?.blob) return;
                      const operation = videoShareGateRef.current.begin(video, projectId, activeProject?.id ?? '');
                      if (!operation) return;
                      setVideoShareInProgress(true);
                      try {
                        const action = await shareOrDownloadVideo({
                          blob: video.blob,
                          mimeType: video.mimeType,
                          fileName: activeProject?.title || 'zero-episode',
                          containerVerified: true,
                          videoDecodeVerified: video.videoDecodeVerified,
                          skipNativeShare: true,
                        });
                        if (videoShareGateRef.current.isCurrent(operation)) {
                          setDownloadFallbackAvailable(true);
                          setProductionExportMessage(action === 'opened'
                            ? 'Safari wurde gebeten, das MP4 in einem neuen Tab zu öffnen. Die Vorschau bleibt erhalten.'
                            : 'Safari wurde zum Download aufgefordert. Der Abschluss ist unbestätigt; die geprüfte MP4 bleibt erhalten.');
                        }
                      } catch (exportError) {
                        if (isVideoShareAbort(exportError)) {
                          if (videoShareGateRef.current.isCurrent(operation)) {
                            setProductionExportMessage('Download-Versuch abgebrochen. Die Vorschau bleibt erhalten; du kannst es erneut versuchen.');
                          }
                          return;
                        }
                        if (videoShareGateRef.current.isCurrent(operation)) {
                          setDownloadFallbackAvailable(true);
                          setProductionExportMessage('Der Safari-Download konnte nicht ausgelöst werden. Die Vorschau bleibt erhalten; du kannst es erneut versuchen.');
                          setError(exportError instanceof Error ? exportError.message : 'Safari-Download konnte nicht ausgelöst werden.');
                        }
                      } finally {
                        const releasedOperation = videoShareGateRef.current.finish(operation);
                        // A stale completion must not clear a newer operation's busy state.
                        if (releasedOperation && videoShareGateRef.current.isMounted) setVideoShareInProgress(false);
                      }
                    }}
                    className="min-h-[40px] rounded-lg border border-amber-300/30 px-3 text-xs font-semibold text-amber-50 disabled:opacity-50"
                  >
                    {originalHandoff ? 'Download wird vorbereitet…' : 'Download über Safari versuchen'}
                  </button>
                  <button type="button" disabled={videoShareInProgress} onClick={() => {
                    setProductionVideo(null);
                    setProductionVideoProjectId('');
                    setDownloadFallbackAvailable(false);
                    setProductionExportMessage('Vorschau auf deinen Wunsch freigegeben. Der Speichererfolg wurde nicht automatisch überprüft.');
                  }} className="min-h-[40px] rounded-lg border border-white/10 px-3 text-xs text-slate-300 disabled:opacity-40">Vorschau freigeben</button>
                </div>
              )}
            </div>
          )}
          {productionExportMessage && !downloadFallbackAvailable && (
            <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-xs text-emerald-200">{productionExportMessage}</p>
          )}
          {activeProject && (
            <>
              <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 max-w-full">
                    <select
                      aria-label="Aktives Filmprojekt"
                      value={activeProject.id}
                      onChange={(e) => handleActiveProjectSelection(e.target.value)}
                      className="zero-field max-w-full px-3 mb-2"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                    <h2 className="text-lg font-semibold text-white [overflow-wrap:anywhere]">{activeProject.title}</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {activeProject.genre} · {activeProject.scenes.length} Szenen ·{' '}
                      <span className="font-mono text-emerald-400">{totalSec}s / 1200s</span>
                    </p>
                  </div>

                  <button
                    onClick={() => onOpenVideoStudio(activeProject.id)}
                    className="min-h-[42px] px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <Film className="w-4 h-4" />
                    Im Video Studio schneiden
                  </button>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{activeProject.story}</p>

                <div className="pt-2 border-t border-white/[0.06]">
                  <label className="text-[11px] text-slate-400 block mb-1">
                    Regie-Anweisung für Einzel-Szenen-Neugenerierung:
                  </label>
                  <input
                    type="text"
                    value={regenInstruction}
                    onChange={(e) => setRegenInstruction(e.target.value)}
                    className="w-full min-h-[38px] bg-[#090B10] border border-white/[0.1] rounded-lg px-3 text-xs text-white"
                  />
                </div>
              </div>

              <div className="space-y-3">
                {activeProject.scenes.map((sc) => (
                  <div
                    key={sc.id}
                    className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row gap-4">
                      <div className="w-full sm:w-44 aspect-video rounded-xl overflow-hidden bg-[#090B10] border border-white/[0.07] shrink-0">
                        {sc.imageUrl ? (
                          <img
                            src={sc.imageUrl}
                            alt={sc.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                            Entwurf ohne Bild
                          </div>
                        )}
                      </div>

                      <div className="flex-1 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs text-slate-400">
                              Szene {sc.index} · {sc.location} · {sc.cameraMovement}
                            </p>
                            <h3 className="text-sm font-semibold text-white">{sc.title}</h3>
                          </div>
                          <span className="text-xs font-mono text-slate-300">{sc.durationSec}s</span>
                        </div>

                        <p className="text-xs text-slate-200 leading-relaxed">
                          <span className="text-slate-500">Sprecher: </span>
                          {sc.narrationText}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Sound: {sc.soundCue}
                        </p>

                        {sc.speechTurns?.map((turn, index) => (
                          <div key={index} className="my-2 space-y-1">
                            <p className="text-xs text-slate-200"><strong>{speakerLabel(turn.speakerId)}</strong> {turn.text}</p>
                            {activeProject.directorInput?.localCast ? (
                              <div className="space-y-1">
                                <p className="text-xs text-slate-400">
                                  {activeProject.directorInput.localCast.some(role=>role.speakerId===turn.speakerId && role.voice==='thorsten')
                                    ? 'Thorsten · Piper CC0' : 'eSpeak · '+activeProject.directorInput.localCast.find(role=>role.speakerId===turn.speakerId)?.voice}
                                  {turn.audioAssetId ? ' · im Projekt gespeichert' : ' · beim Fortsetzen prüfen'}
                                </p>
                                {turn.audioAssetId && resolveLinkedRoleTake(activeProject.assets,turn) &&
                                  <audio aria-label={'Lokale Aufnahme für ' + speakerLabel(turn.speakerId)} controls preload="none"
                                    className="w-full h-9" src={resolveLinkedRoleTake(activeProject.assets,turn)?.url} />}
                              </div>
                            ) : <>
                            {activeProject.directorVoice === 'gemini' && !turn.audioAssetId && (
                              <select aria-label={`Gemini-Stimme für ${speakerLabel(turn.speakerId)}`} value={turn.geminiVoice ?? ''}
                                disabled={savingRoleTake || savingGeminiVoice || directing}
                                onChange={event => {
                                  if (isGeminiCastVoice(event.target.value)) void saveGeminiRoleVoice(turn.speakerId, event.target.value);
                                }}
                                className="w-full min-h-[44px] rounded-lg bg-[#11151E] px-2 text-xs text-white">
                                <option value="" disabled>Gemini-Stimme wählen</option>
                                {GEMINI_CAST_VOICES.map(voice => <option key={voice} value={voice}>{voice}</option>)}
                              </select>
                            )}
                            <select aria-label={`Aufnahme für ${speakerLabel(turn.speakerId)}`} value={turn.audioAssetId ?? ''}
                              disabled={savingRoleTake || directing} onChange={event => void saveRoleTake(sc.id, index, event.target.value)}
                              className="w-full min-h-[44px] rounded-lg bg-[#11151E] px-2 text-xs text-white">
                              <option value="">{turn.geminiVoice ? 'Gemini-Stimme verwenden' : turn.speakerId === 'narrator' ? 'Erzähler automatisch vertonen' : 'Rollenaufnahme auswählen'}</option>
                              {(activeProject.assets ?? []).filter(asset => asset.type === 'audio' && (asset.id === turn.audioAssetId || ((asset.studioDelivery?.manualScope===undefined||(asset.studioDelivery.projectId===activeProject.id&&asset.studioDelivery.manualScope?.sceneId===sc.id&&asset.studioDelivery.manualScope?.turnIndex===index))&&linkedRoleTakeMatches(asset, { ...turn, audioAssetId: asset.id })))).map(asset => (
                                <option key={asset.id} value={asset.id} disabled={!linkedRoleTakeMatches(asset, { ...turn, audioAssetId: asset.id })}>{asset.title}{!linkedRoleTakeMatches(asset, { ...turn, audioAssetId: asset.id }) ? ' · passt nicht mehr' : ''}</option>
                              ))}
                            </select>
                            <details>
                              <summary className="min-h-[34px] py-2 text-xs text-blue-200">Rollenzeile kostenlos mit Qwen erzeugen</summary>
                              <p className="text-xs text-slate-400">Der Text dieser Zeile geht an den öffentlichen Hugging-Face-Space. Das kostenlose Kontingent ist begrenzt. Eine gespeicherte Rollenstimme bleibt verbindlich. Ein unterbrochener bestätigter Auftrag wird beim erneuten Antippen derselben Stimme fortgesetzt; der bisherige Take bleibt erhalten.</p>
                              <div className="flex flex-wrap gap-2">
                                {(['Vivian', 'Ryan'] as const).map(voice => (
                                  <button key={voice} type="button" disabled={savingRoleTake || savingGeminiVoice || directing}
                                    className="min-h-[44px] rounded-lg border border-white/10 px-3 text-xs text-white disabled:opacity-40"
                                    onClick={() => void saveRoleTake(sc.id, index, { qwenVoice: voice })}>{voice}</button>
                                ))}
                              </div>
                            </details>
                            <label className="block text-xs text-blue-200">Aufnahme hinzufügen
                              <input aria-label={`Datei für ${speakerLabel(turn.speakerId)}`} type="file" accept=".wav,.mp3,.m4a,.ogg,.webm,audio/wav,audio/mpeg,audio/mp4,audio/ogg,audio/webm"
                                disabled={savingRoleTake || directing} className="block w-full text-xs text-slate-300"
                                onChange={event => {
                                  const file = event.target.files?.[0];
                                  event.target.value = '';
                                  if (file) void saveRoleTake(sc.id, index, file);
                                }} />
                            </label>
                            </>}
                          </div>
                        ))}

                        {sc.audioDataUrl && (
                          <audio src={sc.audioDataUrl} controls className="w-full h-8 mt-1" />
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-white/[0.06]">
                      <button
                        onClick={() => handleRegenerateScene(sc.id)}
                        disabled={regenSceneId === sc.id || Boolean(sc.speechTurns?.length)}
                        className="min-h-[38px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-white inline-flex items-center gap-1.5"
                      >
                        {regenSceneId === sc.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Szene neu generieren
                      </button>

                      <button
                        onClick={() => handleGenerateSceneVoice(sc.id, sceneSpeechText(sc))}
                        disabled={!generateVoice || ttsSceneId === sc.id || Boolean(sc.speechTurns?.length)}
                        className="min-h-[38px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-white inline-flex items-center gap-1.5"
                      >
                        {ttsSceneId === sc.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        Sprecheraufnahme erzeugen
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
