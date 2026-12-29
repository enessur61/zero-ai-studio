import { BodyKeyframeEditor } from './BodyKeyframeEditor.tsx';
import { canAuthorBodyKeys, compileAuthoredBodyPrompt, type BodyKeyframeDraft } from '../lib/authoredBodyKeyframes.ts';
import { acquireProjectVideoDecodeSource, ProjectVideoReadError, type ProjectVideoDecodeSource } from '../lib/projectVideoDecodeSource.ts';
import { compileEnsemble } from '../lib/ensembleStage.mjs';
import { MAX_BVH_BYTES, bvhToDenseBodyCue, canAttachBvh, attachBvhCue } from '../lib/bvhMotionImport.mjs';
import { appendImportedMotionTiming } from '../lib/motionPlayback.mjs';
import { selectLocalCharacterMotion, canSelectLocalCharacterMotion, applyLocalCharacterMotion, assertMotionArchiveClear, prepareLocalMotionBatch, applyLocalMotionBatch } from '../lib/localCharacterMotion.mjs';
import { resolveNarrativeAction } from '../lib/narrativeActionMotion.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { useEffect, useRef, useState } from 'react';
import { watchProjectVideoRecovery, type ProjectVideoRecoveryState } from '../lib/projectVideoRecovery.ts';
import { clearProjectVideoPlaybackSnapshot, findProjectVideoPlaybackAsset, readProjectVideoPlaybackSnapshot, saveProjectVideoPlaybackSnapshot, persistProjectVideoPlaybackOnUnmount, type ProjectVideoPlaybackSnapshot, type ProjectVideoSnapshotStorage } from '../lib/projectVideoPlayback.ts';
import { AlertTriangle, Download, Film, Loader2, Music, Play, Share2, Trash2 } from 'lucide-react';
import { renderTimelineVideo, restoreTimelineVideo, measureVideoVoiceDuration, type VideoRenderResult } from '../lib/localVideoCompositor.ts';
import { prepareEditorProduction, suggestProjectMusic, summarizeProductionMedia } from '../lib/productionMedia.ts';
import { TimelineSaveQueue, samePersistedTimeline } from '../lib/timelineSaveQueue.ts';
import { drawProceduralScene } from '../lib/proceduralMotion.ts';
import { MAX_VIDEO_DURATION_SEC } from '../server/filmLimits.ts';
import type { FilmScene, StudioProject } from '../types/zero.ts';
import { deleteSceneVideoClip, loadSceneVideoClip, saveSceneVideoClip, hasLocalSceneVideoRecord } from '../lib/sceneVideoStore.ts';
import { importSceneClip } from '../lib/sceneClipImport.ts';
import { inspectVideoFrames } from '../lib/clipQuality.ts';
import { reviewStudioClip, captureStudioCutReference } from '../lib/videoStudioClipReview.mjs';
import { executeStudioSceneVideo, prepareStudioSceneClipHandoff, readEditorCutProtection } from '../lib/studioVideoJob.ts';
import { requireClipByteIdentity } from '../lib/projectVideoDecodeSource.ts';
import type { ImportedSceneClip } from '../lib/sceneClipImport.ts';
import { captureContinuationFrame, precedingClipForContinuity } from '../lib/sceneClipContinuity.ts';
import { generateMissingSceneClips, sceneCharacterSeed, type ZeroGpuModel } from '../lib/zeroGpuContracts.ts';
import { apiRequest } from '../lib/api.ts';
import { projectService } from '../lib/services/projectService.ts';
import { VideoObjectUrlRegistry } from '../lib/videoObjectUrlRegistry.ts';
import { describeBorrowedAudioSource, soundtrackForProject, resolveProjectAudioSelection, type ProjectSoundtrack } from '../lib/videoStudioAudioSource.ts';
import { confirmVideoStudioArchiveDeletion, isCurrentVideoStudioProjectOperation, isCurrentVideoStudioExportOperation, prepareVideoStudioExportCut, videoStudioExportProjectKey } from '../lib/videoStudioProjectLifecycle.ts';
import { isValidWanJobId, matchWanJobScene, planWanJobRecovery, WAN_JOB_STATUSES, type WanJobListItem } from '../server/wanJobList.ts';
import { shareOrDownloadVideo } from '../lib/videoExport.ts';
import { recoverConfirmedMp4, exportCheckpointFor, persistConfirmedStudioMp4, videoStudioExportCheckpoint, StudioExportProjectChangedError, type ExportCheckpointSource, type ExportProjectIdentity } from '../lib/videoExportCheckpoint.ts';
import { assertReportedVideoFrameDuration } from '../lib/videoFramePlan.ts';
import { SubtitleDownloadButton } from './SubtitleDownloadButton.tsx';
import { ProjectMontageEditor } from './ProjectMontageEditor.tsx';
import { VideoShareOperationGate, isVideoShareAbort } from '../lib/videoShareLifecycle.ts';

function ProceduralSceneThumbnail({ scene }: { scene: FilmScene }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = 480;
    const height = 270;
    canvas.width = width;
    canvas.height = height;
    drawProceduralScene({
      ctx: context,
      width,
      height,
      progress: 0.22,
      title: scene.title,
      location: scene.location,
      timeOfDay: scene.timeOfDay,
      sceneContext: [scene.subtitleText, scene.narrationText, scene.imagePrompt, scene.videoPrompt].filter(Boolean).join(' '),
      sceneIndex: scene.index,
      actionContext: scene.videoPrompt,
      characterKey: scene.characterIds?.length === 1 ? scene.characterIds[0] : undefined,
      characterIds: scene.characterIds,
      durationSec: scene.durationSec,
    });
  }, [scene.title, scene.location, scene.timeOfDay, scene.subtitleText, scene.narrationText, scene.imagePrompt, scene.videoPrompt, scene.index, scene.characterIds, scene.durationSec]);

  return (
    <div className="relative w-full h-full">
      <canvas ref={canvasRef} aria-label={`Offline-Motion-Vorschau: ${scene.title}`} className="w-full h-full object-cover" />
      <span className="absolute bottom-1.5 left-1.5 rounded bg-black/65 px-1.5 py-1 text-[8px] font-semibold tracking-wide text-white/85">OFFLINE MOTION</span>
    </div>
  );
}

type WanJobHistoryItem = WanJobListItem;

interface ProjectVideoHistoryItem {
  id: string;
  projectId: string;
  sceneId: string;
  jobId: string | null;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

function getPlaybackSnapshotStorage(): ProjectVideoSnapshotStorage | null {
  try { return typeof window === 'undefined' ? null : window.sessionStorage; }
  catch { return null; }
}

interface VideoStudioViewProps {
  projects: StudioProject[];
  activeProjectId?: string;
  montageOpenRequest?: { projectId: string };
  soundtrack?: ProjectSoundtrack | null;
  onProjectUpdated?: (project: StudioProject) => void;
  /** Internal dependency seam for deterministic React DOM lifecycle integration tests. */
  exportDependencies?: {
    render: typeof renderTimelineVideo;
    share: typeof shareOrDownloadVideo;
  };
}

export function VideoStudioView({ projects, activeProjectId, montageOpenRequest, soundtrack, onProjectUpdated, exportDependencies }: VideoStudioViewProps) {
  const playbackStorage = getPlaybackSnapshotStorage();
  const initialPlaybackSnapshotRef = useRef<ProjectVideoPlaybackSnapshot | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState(() => {
    const snapshot = playbackStorage ? readProjectVideoPlaybackSnapshot(playbackStorage) : null;
    initialPlaybackSnapshotRef.current = snapshot;
    return (activeProjectId && projects.some((p) => p.id === activeProjectId) ? activeProjectId : undefined) || snapshot?.projectId || projects[0]?.id || '';
  });
  const currentProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0];
  useEffect(() => {
    if (montageOpenRequest) setSelectedProjectId(montageOpenRequest.projectId);
  }, [montageOpenRequest]);
  const activeProjectRef = useRef(currentProject);
  activeProjectRef.current = currentProject;
  const activeAssetsRef = useRef(currentProject?.assets);
  activeAssetsRef.current = currentProject?.assets;
  // Async callbacks read the current selection even before effect cleanup runs.
  const activeProjectIdRef = useRef(currentProject?.id ?? '');
  const activeProjectGenerationRef = useRef(0);
  if (activeProjectIdRef.current !== (currentProject?.id ?? '')) {
    activeProjectIdRef.current = currentProject?.id ?? '';
    activeProjectGenerationRef.current += 1;
  }
  const wanClipProjectIdRef = useRef<string | null>(null);

  const [scenes, setScenes] = useState<FilmScene[]>(currentProject?.scenes ?? []);
  const [scenesOwnerProjectId, setScenesOwnerProjectId] = useState(currentProject?.id ?? '');
  const timelineQueueRef = useRef<TimelineSaveQueue<FilmScene, StudioProject> | null>(null);
  if (!timelineQueueRef.current) timelineQueueRef.current = new TimelineSaveQueue<FilmScene, StudioProject>();
  const timelineQueue = timelineQueueRef.current;
  const [saveAttempt, setSaveAttempt] = useState(0);
  const [, refreshSaveState] = useState(0);
  const [timelineSaveError, setTimelineSaveError] = useState<string | null>(null);
  const objectUrlRegistryRef = useRef<VideoObjectUrlRegistry | null>(null);
  if (!objectUrlRegistryRef.current) objectUrlRegistryRef.current = new VideoObjectUrlRegistry();
  const objectUrlRegistry = objectUrlRegistryRef.current;
  const [aspectRatio, setAspectRatio] = useStudioDraft<'16:9' | '9:16'>('video-format', '9:16', value => value === '9:16' || value === '16:9');
  const [burnSubtitles, setBurnSubtitles] = useStudioDraft<boolean>('video-subtitles', true);
  const [allowOwnServerCpuMp4, setAllowOwnServerCpuMp4] = useState(false);
  const [includeVoiceovers, setIncludeVoiceovers] = useStudioDraft<boolean>('video-voiceovers', true);
  const [audioSelections, setAudioSelections] = useState<ReadonlyMap<string, string>>(() => new Map());
  const projectSoundtrack = soundtrackForProject(currentProject?.id, soundtrack);
  const selectedAudioUrl = resolveProjectAudioSelection(currentProject?.id, soundtrack, audioSelections, currentProject?.assets ?? []);
  function setSelectedAudioUrl(url: string) {
    const projectId = currentProject?.id;
    if (!projectId) return;
    setAudioSelections(previous => new Map(previous).set(projectId, url));
  }
  const [rendering, setRendering] = useState(false);
  const [recoveringExport, setRecoveringExport] = useState(false);
  const [savingExport, setSavingExport] = useState(false);
  const [exportCheckpointSaved, setExportCheckpointSaved] = useState(false);
  const [montageRendering, setMontageRendering] = useState(false);
  const montageRendererOwner = useRef<object | null>(null);
  const [planningVoice, setPlanningVoice] = useState(false);
  const [importingClip, setImportingClip] = useState(false);
  const [zeroGpuModel, setZeroGpuModel] = useState<ZeroGpuModel>('ltx23');
  const [continueSceneClips, setContinueSceneClips] = useState(true);
  const [clipNotice, setClipNotice] = useState('');
  const [voicePlanNotice, setVoicePlanNotice] = useState<string[]>([]);
  const [shareRetryMode, setShareRetryMode] = useState(false);
  const [exportHandoffMessage, setExportHandoffMessage] = useState('');
  const exportControllerRef = useRef<AbortController | null>(null);
  const exportResultUrlRef = useRef<string | null>(null);
  const resultProjectIdRef = useRef('');
  const exportMountedRef = useRef(false);
  const shareGateRef = useRef<VideoShareOperationGate<VideoRenderResult> | null>(null);
  if (!shareGateRef.current) shareGateRef.current = new VideoShareOperationGate<VideoRenderResult>();
  const shareGate = shareGateRef.current;
  const [progress, setProgress] = useState({ pct: 0, label: '' });
  const [result, setResult] = useState<VideoRenderResult | null>(null);
  const [resultIsRecovered, setResultIsRecovered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wanBusy, setWanBusy] = useState(false);
  const [wanProgress, setWanProgress] = useState('');
  const [wanClipUrl, setWanClipUrl] = useState<string | null>(null);
  const wanClipUrlRef = useRef<string | null>(null);
  const archivedVideoRef = useRef<HTMLVideoElement | null>(null);
  const localArchivePreviewRef = useRef<string | null>(null);
  const restoreControllerRef = useRef<AbortController | null>(null);
  const shouldResumeArchivedVideoRef = useRef(false);
  const recoveringArchivedVideoRef = useRef(false);
  const sessionExpiredDuringPlaybackRef = useRef(false);
  const [playbackResumeBlocked, setPlaybackResumeBlocked] = useState(false);
  const playbackSnapshotRef = useRef<ProjectVideoPlaybackSnapshot | null>(initialPlaybackSnapshotRef.current);
  const pendingPlaybackRestoreRef = useRef<ProjectVideoPlaybackSnapshot | null>(initialPlaybackSnapshotRef.current);
  const archivedPlaybackPositionRef = useRef(initialPlaybackSnapshotRef.current?.currentTime ?? 0);
  const restorePositionOnMetadataRef = useRef<number | null>(initialPlaybackSnapshotRef.current?.currentTime ?? null);
  const [videoRecoveryStatus, setVideoRecoveryStatus] = useState<ProjectVideoRecoveryState>('ready');
  const [wanClipScene, setWanClipScene] = useState('');
  const [videoHistory, setVideoHistory] = useState<ProjectVideoHistoryItem[]>([]);
  const [videoHistoryLoaded, setVideoHistoryLoaded] = useState(false);
  const [videoHistoryLimit, setVideoHistoryLimit] = useState(120);
  const [wanJobHistory, setWanJobHistory] = useState<WanJobHistoryItem[]>([]);
  const [cancellingWanJobId, setCancellingWanJobId] = useState<string | null>(null);
  const [videoHistoryError, setVideoHistoryError] = useState('');
  const [deletingClipId, setDeletingClipId] = useState<string | null>(null);

  function replaceWanClipPreview(nextUrl: string | null, projectId?: string, sceneId?: string, kind: 'restored' | 'generated' = 'generated') {
    const previous = wanClipUrlRef.current;
    if (kind !== 'restored') restoreControllerRef.current?.abort();
    if (kind !== 'restored' || nextUrl !== localArchivePreviewRef.current) localArchivePreviewRef.current = null;
    if (nextUrl?.startsWith('blob:') && projectId) {
      if (projectId !== '__preview__' && activeProjectIdRef.current !== projectId) {
        if (sceneId) objectUrlRegistry.releaseSceneReference(nextUrl, projectId, sceneId);
        else objectUrlRegistry.releaseTemporary(nextUrl);
        return false;
      }
      objectUrlRegistry.register(nextUrl, { projectId, sceneId, kind });
      objectUrlRegistry.retainPreview(nextUrl, 'wan-clip-preview', projectId, kind);
      wanClipProjectIdRef.current = projectId;
    } else {
      // Server-backed archived previews are borrowed (not revoked), but still
      // belong to the selected project and must disappear on project switch.
      wanClipProjectIdRef.current = nextUrl ? (projectId ?? null) : null;
    }
    wanClipUrlRef.current = nextUrl;
    setWanClipUrl(nextUrl);
    if (previous && previous !== nextUrl && previous.startsWith('blob:')) {
      objectUrlRegistry.releasePreview(previous, 'wan-clip-preview');
    }
    return true;
  }

  const persistArchivedPlayback = (preferLastKnownPosition = false) => {
    const video = archivedVideoRef.current;
    const snapshot = playbackSnapshotRef.current;
    if (!video || !snapshot || !playbackStorage) return;
    const currentTime = preferLastKnownPosition
      ? archivedPlaybackPositionRef.current
      : Number.isFinite(video.currentTime) ? video.currentTime : archivedPlaybackPositionRef.current;
    archivedPlaybackPositionRef.current = Math.max(0, currentTime);
    saveProjectVideoPlaybackSnapshot(playbackStorage, {
      projectId: snapshot.projectId,
      assetId: snapshot.assetId,
      sceneId: snapshot.sceneId,
      currentTime: archivedPlaybackPositionRef.current,
      shouldPlay: shouldResumeArchivedVideoRef.current,
    });
  };

  const handleArchivedVideoMetadata = () => {
    const video = archivedVideoRef.current;
    const position = restorePositionOnMetadataRef.current;
    if (!video || position === null) return;
    const safePosition = Number.isFinite(video.duration) && video.duration > 0
      ? Math.min(position, Math.max(0, video.duration - 0.05))
      : position;
    video.currentTime = safePosition;
    archivedPlaybackPositionRef.current = safePosition;
    restorePositionOnMetadataRef.current = null;
    if (shouldResumeArchivedVideoRef.current && !video.ended) {
      recoveringArchivedVideoRef.current = true;
      setPlaybackResumeBlocked(false);
      void video.play().catch(() => {
        setPlaybackResumeBlocked(true);
        setWanProgress('Safari hat die automatische Wiedergabe blockiert. Tippe im Videoplayer auf Play, um an der gespeicherten Stelle fortzufahren.');
      }).finally(() => { recoveringArchivedVideoRef.current = false; });
    } else {
      recoveringArchivedVideoRef.current = false;
    }
  };

  // Save the last known position before Safari suspends the media element or an
  // authentication gate unmounts this view. The marker contains no credentials.
  useEffect(() => {
    const localArchive = !!wanClipUrl && wanClipUrl === localArchivePreviewRef.current;
    if (!wanClipUrl || (!localArchive && !wanClipUrl.startsWith('/api/projects/'))) {
      setVideoRecoveryStatus('ready');
      return;
    }
    const video = archivedVideoRef.current;
    const snapshot = playbackSnapshotRef.current;
    const savePosition = (preferLastKnownPosition = false) => {
      if (playbackSnapshotRef.current === snapshot) persistArchivedPlayback(preferLastKnownPosition);
    };
    const onPlay = () => {
      if (playbackSnapshotRef.current !== snapshot) return;
      sessionExpiredDuringPlaybackRef.current = false;
      setPlaybackResumeBlocked(false);
      shouldResumeArchivedVideoRef.current = true;
      savePosition();
    };
    const onPause = () => {
      if (playbackSnapshotRef.current !== snapshot) return;
      if (!sessionExpiredDuringPlaybackRef.current && !recoveringArchivedVideoRef.current && document.visibilityState !== 'hidden') {
        shouldResumeArchivedVideoRef.current = false;
      }
      savePosition(document.visibilityState === 'hidden' || sessionExpiredDuringPlaybackRef.current);
    };
    const onTimeUpdate = () => savePosition();
    const onSeeking = () => savePosition();
    video?.addEventListener('play', onPlay);
    video?.addEventListener('pause', onPause);
    video?.addEventListener('timeupdate', onTimeUpdate);
    video?.addEventListener('seeking', onSeeking);
    const onPageHide = () => savePosition(true);
    window.addEventListener('pagehide', onPageHide);
    const stopRecovery = watchProjectVideoRecovery({
      url: wanClipUrl,
      localSource: localArchive,
      mediaTarget: video ?? undefined,
      getMediaErrorCode: () => video?.error?.code ?? null,
      onState: (state) => {
        if (playbackSnapshotRef.current !== snapshot) return;
        setVideoRecoveryStatus(state);
        if (state === 'session-expired') {
          sessionExpiredDuringPlaybackRef.current = true;
          savePosition(true);
          window.dispatchEvent(new Event('zero:session-expired'));
        }
      },
      onMediaFailure: (failure) => {
        if (playbackSnapshotRef.current !== snapshot) return;
        savePosition(true);
        if (failure === 'decode') setWanProgress('Safari konnte den Videostream nicht decodieren. ZERO startet keine endlosen Netzwerk-Wiederholungen.');
        if (failure === 'unsupported') setWanProgress('Dieses Videoformat wird von diesem Safari-Decoder nicht unterstützt.');
      },
      onResume: () => {
        if (!video || playbackSnapshotRef.current !== snapshot) return;
        // A verified local file needs no reload after focus/network recovery.
        // Even a server-backed video should not reset while it is healthy.
        if (localArchive || (!video.error && video.readyState >= 2)) {
          if (!video.error && shouldResumeArchivedVideoRef.current && video.paused && !video.ended) {
            void video.play().catch(() => setPlaybackResumeBlocked(true));
          }
          return;
        }
        const position = archivedPlaybackPositionRef.current;
        restorePositionOnMetadataRef.current = position;
        recoveringArchivedVideoRef.current = true;
        video.load();
      },
    });
    return () => {
      // Auth-gate unmount may follow Safari resetting currentTime. Keep the
      // last known position on that path instead of persisting the media reset.
      if (playbackStorage && playbackSnapshotRef.current === snapshot) {
        persistProjectVideoPlaybackOnUnmount(playbackStorage, playbackSnapshotRef.current,
          video?.currentTime ?? Number.NaN, archivedPlaybackPositionRef.current,
          sessionExpiredDuringPlaybackRef.current, shouldResumeArchivedVideoRef.current);
      } else savePosition(sessionExpiredDuringPlaybackRef.current);
      stopRecovery();
      video?.removeEventListener('play', onPlay);
      video?.removeEventListener('pause', onPause);
      video?.removeEventListener('timeupdate', onTimeUpdate);
      video?.removeEventListener('seeking', onSeeking);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [wanClipUrl]);


  function ownsProjectOperation(projectId: string, generation: number) {
    return isCurrentVideoStudioProjectOperation(projectId, activeProjectIdRef.current, generation,
      activeProjectGenerationRef.current, exportMountedRef.current);
  }

  async function refreshVideoHistory(projectId: string, generation = activeProjectGenerationRef.current) {
    if (!ownsProjectOperation(projectId, generation)) return;
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/videos`, {
      credentials: 'same-origin', cache: 'no-store',
    });
    if (!response.ok) throw new Error('ZERO Clip-Historie konnte nicht geladen werden.');
    const payload = await response.json() as { assets?: ProjectVideoHistoryItem[]; maxProjectClips?: number };
    if (!Array.isArray(payload.assets) || payload.assets.some(asset => !asset || asset.projectId !== projectId)) {
      throw new Error('Clip-Historie konnte nicht eindeutig dem Projekt zugeordnet werden.');
    }
    if (!ownsProjectOperation(projectId, generation)) return;
    setVideoHistory(payload.assets);
    if (Number.isSafeInteger(payload.maxProjectClips) && payload.maxProjectClips! > 0) setVideoHistoryLimit(payload.maxProjectClips!);
    setVideoHistoryError('');
    setVideoHistoryLoaded(true);
    return payload.assets;
  }

  async function readWanJobHistory(projectId: string): Promise<WanJobHistoryItem[]> {
    const response = await fetch(`/api/video/engine/jobs?projectId=${encodeURIComponent(projectId)}`, {
      credentials: 'include', cache: 'no-store',
    });
    if (!response.ok) throw new Error('Wan-Auftragshistorie konnte nicht geladen werden.');
    const payload = await response.json() as { jobs?: WanJobHistoryItem[] };
    if (!Array.isArray(payload.jobs) || payload.jobs.some(job => !job || job.projectId !== projectId ||
      !isValidWanJobId(job.id) || !WAN_JOB_STATUSES.includes(job.status))) {
      throw new Error('Wan-Auftragshistorie konnte nicht eindeutig dem Projekt zugeordnet werden.');
    }
    return payload.jobs;
  }

  async function cancelWanJob(job: WanJobHistoryItem) {
    const projectId = currentProject?.id;
    const generation = activeProjectGenerationRef.current;
    if (!projectId || job.projectId !== projectId || !isValidWanJobId(job.id) || cancellingWanJobId || !ownsProjectOperation(projectId, generation)) return;
    setCancellingWanJobId(job.id);
    try {
      const response = await fetch(`/api/video/engine/jobs/${encodeURIComponent(job.id)}/cancel`, {
        method: 'POST', credentials: 'include', cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({}));
      if (!ownsProjectOperation(projectId, generation)) return;
      if (!response.ok || payload.job?.id !== job.id) throw new Error(payload.error || 'Wan-Abbruch konnte nicht bestätigt werden.');
      const jobs = await readWanJobHistory(projectId);
      if (!ownsProjectOperation(projectId, generation)) return;
      setWanJobHistory(jobs);
      setWanProgress(payload.job?.cancelRequested
        ? 'Abbruch angefordert. Der Worker beendet den Auftrag kontrolliert.'
        : payload.job?.cancelled ? 'Wan-Auftrag wurde abgebrochen.' : 'Wan-Auftragsstatus wurde aktualisiert.');
    } catch (error) {
      if (ownsProjectOperation(projectId, generation)) setVideoHistoryError(error instanceof Error ? error.message : 'Wan-Abbruch fehlgeschlagen.');
    } finally {
      setCancellingWanJobId(previous => previous === job.id ? null : previous);
    }
  }

  async function restoreArchivedVideo(asset: ProjectVideoHistoryItem) {
    const projectId = currentProject?.id;
    const generation = activeProjectGenerationRef.current;
    if (!projectId || asset.projectId !== projectId || !ownsProjectOperation(projectId, generation)) return;
    restoreControllerRef.current?.abort();
    const controller = new AbortController();
    restoreControllerRef.current = controller;
    const clipUrl = `/api/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(asset.id)}`;
    const previousSnapshot = playbackSnapshotRef.current;
    const pending = pendingPlaybackRestoreRef.current ?? (previousSnapshot ? {
      ...previousSnapshot, currentTime: archivedPlaybackPositionRef.current,
      shouldPlay: shouldResumeArchivedVideoRef.current,
    } : null);
    let source: ProjectVideoDecodeSource | undefined;
    let previewOwnsSource = false;
    setVideoHistoryError('');
    setWanProgress('Gespeicherter Clip wird geladen ...');
    try {
      source = await acquireProjectVideoDecodeSource(clipUrl, controller.signal);
      if (controller.signal.aborted || !ownsProjectOperation(projectId, generation)) {
        return;
      }
      sessionExpiredDuringPlaybackRef.current = false;
      setPlaybackResumeBlocked(false);
      setVideoRecoveryStatus('ready');
      if (pending?.projectId === projectId && pending.assetId === asset.id) {
        archivedPlaybackPositionRef.current = pending.currentTime;
        shouldResumeArchivedVideoRef.current = pending.shouldPlay;
        restorePositionOnMetadataRef.current = pending.currentTime;
      } else {
        archivedPlaybackPositionRef.current = 0;
        shouldResumeArchivedVideoRef.current = false;
        restorePositionOnMetadataRef.current = null;
      }
      const snapshot: ProjectVideoPlaybackSnapshot = {
        projectId, assetId: asset.id, sceneId: asset.sceneId,
        currentTime: archivedPlaybackPositionRef.current,
        shouldPlay: shouldResumeArchivedVideoRef.current, savedAt: Date.now(),
      };
      playbackSnapshotRef.current = snapshot;
      try { if (playbackStorage) saveProjectVideoPlaybackSnapshot(playbackStorage, snapshot); } catch { /* playback remains available with a volatile marker */ }
      // The registry owns only the active preview Blob. Timeline references
      // remain durable archive URLs, never ephemeral browser URLs.
      if (source.url.startsWith('blob:')) {
        objectUrlRegistry.register(source.url, { projectId, kind: 'restored' });
        localArchivePreviewRef.current = source.url;
      }
      if (!replaceWanClipPreview(source.url, projectId, undefined, 'restored')) return;
      previewOwnsSource = true;
      const scene = currentProject.scenes.find((item) => item.id === asset.sceneId);
      setWanClipScene(scene?.title ?? 'Gespeicherter Clip');
      pendingPlaybackRestoreRef.current = null;
      setScenes(previous => ownsProjectOperation(projectId, generation) ? previous.map(item =>
        item.id === asset.sceneId ? { ...item, videoUrl: clipUrl, status: 'Szenenbereit' } : item
      ) : previous);
      setWanProgress('Clip aus der dauerhaften ZERO-Projektablage wiederhergestellt.');
    } catch (error) {
      if (!controller.signal.aborted && ownsProjectOperation(projectId, generation)) {
        if (error instanceof ProjectVideoReadError && (error.status === 401 || error.status === 403)) {
          window.dispatchEvent(new Event('zero:session-expired'));
        }
        throw error;
      }
    } finally {
      if (!previewOwnsSource) source?.release();
      if (restoreControllerRef.current === controller) restoreControllerRef.current = null;
    }
  }

  async function deleteArchivedVideo(asset: ProjectVideoHistoryItem) {
    const projectId = currentProject?.id;
    const generation = activeProjectGenerationRef.current;
    if (!projectId || asset.projectId !== projectId || deletingClipId || !ownsProjectOperation(projectId, generation)) return;
    restoreControllerRef.current?.abort();
    setDeletingClipId(asset.id);
    try {
      const confirmed = await confirmVideoStudioArchiveDeletion(projectId, asset,
        () => ownsProjectOperation(projectId, generation), async () => {
          const response = await fetch(
            `/api/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(asset.id)}`,
            { method: 'DELETE', credentials: 'same-origin' }
          );
          const receipt = await response.json().catch(() => null);
          return response.ok && receipt?.ok === true;
        }, () => refreshVideoHistory(projectId, generation));
      if (!confirmed || !ownsProjectOperation(projectId, generation)) return;
      const nextForScene = confirmed.remainingForScene;
      if (nextForScene.length) {
        await restoreArchivedVideo(nextForScene[0]);
      } else {
        await deleteSceneVideoClip(projectId, asset.sceneId);
        if (!ownsProjectOperation(projectId, generation)) return;
        if (playbackSnapshotRef.current?.projectId === projectId && playbackSnapshotRef.current.assetId === asset.id) {
          if (playbackStorage) clearProjectVideoPlaybackSnapshot(playbackStorage);
          playbackSnapshotRef.current = null;
          pendingPlaybackRestoreRef.current = null;
          if (wanClipUrl?.startsWith('blob:')) objectUrlRegistry.releaseSceneReference(wanClipUrl, projectId, asset.sceneId);
          replaceWanClipPreview(null);
          setWanClipScene('');
        }
        setScenes(previous => ownsProjectOperation(projectId, generation) ? previous.map(item =>
          item.id === asset.sceneId ? { ...item, videoUrl: undefined, status: item.imageUrl ? 'Bild bereit' : 'Entwurf' } : item
        ) : previous);
      }
      if (ownsProjectOperation(projectId, generation)) setVideoHistoryError('');
    } catch (error) {
      if (ownsProjectOperation(projectId, generation)) setVideoHistoryError(error instanceof Error ? error.message : 'Clip konnte nicht gelöscht werden.');
    } finally {
      setDeletingClipId(previous => previous === asset.id ? null : previous);
    }
  }


  useEffect(() => {
    let active = true;
    if (!currentProject) {
      setScenes([]);
      setScenesOwnerProjectId('');
      return () => { active = false; };
    }
    const incoming = timelineQueue.pending(currentProject.id) ?? currentProject.scenes;
    setScenes(previous => scenesOwnerProjectId === currentProject.id && samePersistedTimeline(previous, incoming) ? previous : incoming);
    setScenesOwnerProjectId(currentProject.id);
    Promise.all(currentProject.scenes.map(async (scene) => {
      try {
        const blob = await loadSceneVideoClip(currentProject.id, scene.id);
        return blob ? { sceneId: scene.id, url: objectUrlRegistry.create(blob, { projectId: currentProject.id, sceneId: scene.id, kind: 'restored' }) } : null;
      } catch {
        return null;
      }
    })).then((restored) => {
      if (!active) {
        restored.forEach((item) => { if (item) objectUrlRegistry.releaseSceneReference(item.url, currentProject.id, item.sceneId); });
        return;
      }
      const urls = new Map(restored.filter((item): item is { sceneId: string; url: string } => Boolean(item))
        .map((item) => [item.sceneId, item.url]));
      if (urls.size) {
        setScenes((previous) => previous.map((scene) => {
          const url = urls.get(scene.id);
          return url ? { ...scene, videoUrl: url, status: 'Szenenbereit' } : scene;
        }));
      }
    });
    return () => { active = false; };
  }, [selectedProjectId, currentProject, objectUrlRegistry, timelineQueue]);

  // Debounce writes, retain failed drafts and never render an unconfirmed timeline.
  useEffect(() => {
    if (!currentProject || scenesOwnerProjectId !== currentProject.id) return;
    const projectId = currentProject.id;
    const draft = timelineQueue.stage(currentProject, scenes);
    if (!draft) return;
    setTimelineSaveError(null);
    let enqueued = false;
    const enqueue = () => {
      if (enqueued) return;
      enqueued = true;
      void timelineQueue.enqueue(draft,
        (id, updatedScenes, version) => projectService.update(id, { scenes: updatedScenes }, version),
        updated => {
          onProjectUpdated?.(updated);
          if (exportMountedRef.current && activeProjectIdRef.current === projectId) refreshSaveState(value => value + 1);
        },
        saveError => {
          if (exportMountedRef.current && activeProjectIdRef.current === projectId) {
            setTimelineSaveError(saveError instanceof Error ? saveError.message : 'Timeline konnte nicht dauerhaft gespeichert werden.');
          }
        },
      );
    };
    const timer = window.setTimeout(enqueue, 350);
    return () => {
      window.clearTimeout(timer);
      enqueue();
    };
    // A server-version-only change must not stage the outgoing local scene array.
  }, [scenes, scenesOwnerProjectId, currentProject?.id, timelineQueue, saveAttempt, onProjectUpdated]);

  // Release all outgoing project-owned URLs on A→B and A→B→A transitions.
  useEffect(() => {
    const projectId = currentProject?.id;
    if (wanClipProjectIdRef.current && wanClipProjectIdRef.current !== projectId) {
      wanClipProjectIdRef.current = null;
      wanClipUrlRef.current = null;
      setWanClipUrl(null);
    }
    return () => {
      restoreControllerRef.current?.abort();
      if (projectId) objectUrlRegistry.releaseProject(projectId);
    };
  }, [currentProject?.id, objectUrlRegistry]);

  // Abort exports and release only the result URL owned by this component
  // when the selected project changes or this view unmounts.
  useEffect(() => {
    exportMountedRef.current = true;
    const projectId = currentProject?.id ?? '';
    if (resultProjectIdRef.current && resultProjectIdRef.current !== projectId) {
      setResult(null);
      resultProjectIdRef.current = '';
    }
    // A project switch also ends the visible progress state when an export
    // was aborted before it had produced a result Blob.
    setShareRetryMode(false);
    setExportHandoffMessage('');
    setError(null);
    setRendering(false);
    setRecoveringExport(false);
    setSavingExport(false);
    setExportCheckpointSaved(false);
    setPlanningVoice(false);
    setImportingClip(false);
    setWanBusy(false);
    setWanProgress('');
    setClipNotice('');
    setVoicePlanNotice([]);
    setTimelineSaveError(null);
    setProgress({ pct: 0, label: '' });
    return () => {
      exportMountedRef.current = false;
      const controller = exportControllerRef.current;
      if (controller && !controller.signal.aborted) {
        controller.abort(new DOMException('Videoexport durch Projektwechsel oder Unmount abgebrochen.', 'AbortError'));
      }
      if (exportControllerRef.current === controller) exportControllerRef.current = null;
      const ownedUrl = exportResultUrlRef.current;
      exportResultUrlRef.current = null;
      if (ownedUrl) {
        try { URL.revokeObjectURL(ownedUrl); } catch { /* browser may already have discarded it */ }
      }
      shareGate.setMounted(false);
    };
  }, [currentProject?.id, shareGate]);

  useEffect(() => {
    shareGate.setMounted(true);
    shareGate.updateCurrent(result, result ? resultProjectIdRef.current : '', currentProject?.id ?? '');
    return () => { shareGate.setMounted(false); };
  }, [shareGate, result, currentProject?.id]);

  useEffect(() => () => { objectUrlRegistry.releaseAll(); }, [objectUrlRegistry]);

  useEffect(() => {
    let active = true;
    const projectId = currentProject?.id;
    setVideoHistory([]);
    setVideoHistoryLoaded(false);
    setWanJobHistory([]);
    setVideoHistoryError('');
    if (!projectId) return () => { active = false; };
    fetch(`/api/projects/${encodeURIComponent(projectId)}/videos`, {
      credentials: 'same-origin', cache: 'no-store',
    }).then(async (response) => {
      if (!response.ok) throw new Error('ZERO Clip-Historie konnte nicht geladen werden.');
      const payload = await response.json() as { assets?: ProjectVideoHistoryItem[]; maxProjectClips?: number };
      if (!Array.isArray(payload.assets) || payload.assets.some(asset => !asset || asset.projectId !== projectId)) throw new Error('Clip-Historie konnte nicht eindeutig dem Projekt zugeordnet werden.');
      if (active) {
        setVideoHistory(payload.assets);
        if (Number.isSafeInteger(payload.maxProjectClips) && payload.maxProjectClips! > 0) setVideoHistoryLimit(payload.maxProjectClips!);
        setVideoHistoryLoaded(true);
      }
    }).catch((historyError) => {
      if (active) setVideoHistoryError(historyError instanceof Error ? historyError.message : 'Clip-Historie nicht verfügbar.');
    });
    return () => { active = false; };
  }, [currentProject?.id]);

  useEffect(() => {
    const snapshot = pendingPlaybackRestoreRef.current;
    if (!snapshot || !videoHistoryLoaded) return;
    if (currentProject?.id !== snapshot.projectId) {
      if (projects.length) {
        if (playbackStorage) clearProjectVideoPlaybackSnapshot(playbackStorage);
        pendingPlaybackRestoreRef.current = null;
        playbackSnapshotRef.current = null;
      }
      return;
    }
    const asset = findProjectVideoPlaybackAsset(snapshot, currentProject?.id, videoHistory);
    if (!asset) {
      if (playbackStorage) clearProjectVideoPlaybackSnapshot(playbackStorage);
      pendingPlaybackRestoreRef.current = null;
      playbackSnapshotRef.current = null;
      return;
    }
    void restoreArchivedVideo(asset).catch(error => setVideoHistoryError(error instanceof Error ? error.message : 'Clip konnte nicht wiederhergestellt werden.'));
  }, [currentProject?.id, videoHistoryLoaded, videoHistory]);





  async function restoreWanJobVideo(job: WanJobHistoryItem, scene: FilmScene, isActive: () => boolean = () => true) {
    const projectId = currentProject?.id;
    const projectGeneration = activeProjectGenerationRef.current;
    const stillCurrent = () => Boolean(projectId && isActive() && ownsProjectOperation(projectId, projectGeneration));
    if (!projectId || !stillCurrent() || job.status !== 'succeeded' || !isValidWanJobId(job.id) ||
        !matchWanJobScene(job, projectId, [scene])) return;
    const videoResponse = await fetch(`/api/video/engine/jobs/${encodeURIComponent(job.id)}/video`, { credentials: 'include', cache: 'no-store' });
    if (!stillCurrent()) return;
    if (!videoResponse.ok) throw new Error('Das fertige Wan-MP4 konnte nicht geladen werden.');
    const blob = await videoResponse.blob();
    if (!stillCurrent()) return;
    if (!blob.type.includes('video') || blob.size < 1024 || blob.size > 100 * 1024 * 1024) {
      throw new Error('Der Wan-Worker lieferte keine gültige Videodatei.');
    }
    const clipUrl = objectUrlRegistry.create(blob, { projectId, sceneId: scene.id, kind: 'generated' });
    if (!replaceWanClipPreview(clipUrl, projectId, scene.id, 'generated')) return;
    setWanClipScene(scene.title);
    setScenes(previous => stillCurrent() ? previous.map(item =>
      item.id === scene.id ? { ...item, videoUrl: clipUrl, status: 'Szenenbereit' } : item
    ) : previous);
    try {
      const storageStatus = await saveSceneVideoClip(projectId, scene.id, blob, job.id);
      if (!stillCurrent()) return;
      if (storageStatus.serverPersisted) {
        await refreshVideoHistory(projectId, projectGeneration).catch(() => undefined);
      }
      if (!stillCurrent()) return;
      setWanProgress(storageStatus.serverPersisted
        ? 'Wan-Clip wiederhergestellt · dauerhaft im ZERO-Projekt gespeichert und geräteübergreifend verfügbar.'
        : 'Wan-Clip aus dem persistenten Worker-Speicher wiederhergestellt. Der Clip bleibt über die gespeicherte Job-ID abrufbar.');
    } catch {
      if (stillCurrent()) setWanProgress('Wan-Clip aus dem persistenten Worker-Speicher wiederhergestellt. Die zusätzliche ZERO-Projektsynchronisierung war nicht möglich.');
    }
  }

  async function waitForWanJob(original: WanJobHistoryItem, scene: FilmScene, isActive: () => boolean) {
    const projectId = currentProject?.id;
    const generation = activeProjectGenerationRef.current;
    const stillCurrent = () => Boolean(projectId && isActive() && ownsProjectOperation(projectId, generation));
    if (!projectId || !stillCurrent() || !isValidWanJobId(original.id) || !matchWanJobScene(original, projectId, [scene])) return false;
    for (let attempt = 0; attempt < 180; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 10000));
      if (!stillCurrent()) return false;
      const statusResponse = await fetch(`/api/video/engine/jobs/${encodeURIComponent(original.id)}`, { credentials: 'include', cache: 'no-store' });
      const statusPayload = await statusResponse.json();
      if (!stillCurrent()) return false;
      if (!statusResponse.ok) throw new Error(statusPayload.error || 'Wan-Jobstatus konnte nicht geladen werden.');
      const job = statusPayload.job as WanJobHistoryItem | undefined;
      if (!job || job.id !== original.id || !matchWanJobScene(job, projectId, [scene]) || !WAN_JOB_STATUSES.includes(job.status)) {
        throw new Error('Wan-Auftragsstatus konnte nicht eindeutig dem ursprünglichen Auftrag zugeordnet werden.');
      }
      if (job.status === 'failed') throw new Error(String(job.error || 'Wan-Generierung fehlgeschlagen.'));
      if (job.status === 'cancelled') { setWanProgress('Wan-Auftrag wurde kontrolliert abgebrochen.'); return false; }
      if (job.status === 'succeeded') {
        setWanProgress('MP4 wird aus dem persistenten Wan-Speicher wiederhergestellt...');
        await restoreWanJobVideo(job, scene, stillCurrent);
        return stillCurrent();
      }
      setWanProgress(job.status === 'queued'
        ? 'Gespeicherter Wan-Auftrag wartet auf die GPU...'
        : job.status === 'cancel_requested'
          ? 'Der Worker führt den angeforderten Abbruch aus...'
          : 'Gespeicherter Wan-Auftrag läuft weiter...');
    }
    throw new Error('Wan-Generierung dauert ungewöhnlich lange. Der Auftrag bleibt gespeichert und kann später erneut aufgenommen werden.');
  }

  // On a fresh iPhone page load, discover jobs for this project from the
  // authenticated worker registry and resume polling without creating new work.
  useEffect(() => {
    let active = true;
    const projectId = currentProject?.id;
    const generation = activeProjectGenerationRef.current;
    if (!projectId || !currentProject) return () => { active = false; };
    const stillCurrent = () => active && ownsProjectOperation(projectId, generation);
    (async () => {
      try {
        const jobs = await readWanJobHistory(projectId);
        if (!stillCurrent()) return;
        setWanJobHistory(jobs);
        const plan = planWanJobRecovery(jobs, projectId, currentProject.scenes);
        if (plan.resumable.length || plan.completed.length) {
          setWanBusy(true);
          setWanProgress('Gespeicherte Wan-Aufträge werden nach dem erneuten Öffnen fortgesetzt...');
        }
        for (const job of plan.resumable) {
          if (!stillCurrent()) return;
          const scene = matchWanJobScene(job, projectId, currentProject.scenes);
          if (scene) await waitForWanJob(job, scene, stillCurrent);
        }
        for (const job of plan.completed) {
          if (!stillCurrent()) return;
          const scene = matchWanJobScene(job, projectId, activeProjectRef.current?.scenes ?? []);
          if (scene && !scene.videoUrl) await restoreWanJobVideo(job, scene, stillCurrent);
        }
        if (stillCurrent() && plan.ambiguousSceneIds.length) {
          setWanProgress('Mehrere Wan-Takes für dieselbe Szene gefunden. Bitte den gewünschten Take in der Auftragshistorie auswählen; keine automatische Ersetzung.');
        }
      } catch (restoreError) {
        if (stillCurrent()) setWanProgress(restoreError instanceof Error
          ? `Gespeicherte Wan-Aufträge konnten nicht vollständig wiederhergestellt werden: ${restoreError.message}`
          : 'Gespeicherte Wan-Aufträge konnten nicht vollständig wiederhergestellt werden.');
      } finally {
        if (stillCurrent()) setWanBusy(false);
      }
    })();
    return () => { active = false; };
  }, [currentProject?.id]);


  const visibleVideoHistory = videoHistory.filter(asset => asset.projectId === currentProject?.id);
  const visibleWanJobs = wanJobHistory.filter(job => job.projectId === currentProject?.id);
  const projectAudioAssets = (currentProject?.assets ?? []).filter(
    (a) => a.type === 'music' || a.type === 'audio'
  );
  const mediaSummary = summarizeProductionMedia(scenes);
  const hasVoiceoverCount = mediaSummary.voices;

  const totalDuration = scenes.reduce((sum, s) => sum + s.durationSec, 0);
  const exceedsLimit = totalDuration > MAX_VIDEO_DURATION_SEC;
  const timelineConfirmed = Boolean(currentProject && scenesOwnerProjectId === currentProject.id && timelineQueue.canExport(currentProject, scenes));

  function canImportMotion(scene: FilmScene) {
    const action = resolveNarrativeAction(scene.videoPrompt);
    return canAttachBvh(scene, currentProject) && (action === 'walk' || action === 'speak' || action === 'reaction') &&
      /Renderstil:\s*(?:Figur 2D|Raum 3D)\./u.test(scene.videoPrompt);
  }

  function ensemblePrompt(scene:FilmScene,mode:'dialog'|'begegnung'|'kontakt') {
    const prompt=scene.videoPrompt.trim();
    if(/Ensemble:|Renderstil:|Körperspur(?: HD)?:|Mimikspur:|Phonemspur:/iu.test(prompt))return undefined;
    const candidate=prompt+(prompt&&!/[.!?]$/u.test(prompt)?'.':'')+' Renderstil: Raum 3D. Ensemble: '+mode+'.';
    return compileEnsemble(candidate,scene.characterIds,resolveNarrativeAction(candidate))?candidate:undefined;
  }
  function canEnableEnsemble(scene:FilmScene) {
    return currentProject?.directorMode==='storyboard' && !scene.videoUrl && !scene.imageUrl &&
      !currentProject.assets.some(a=>a.type==='video') && Boolean(ensemblePrompt(scene,'dialog'));
  }
  async function enableEnsemble(scene:FilmScene,mode:'dialog'|'begegnung'|'kontakt') {
    if(!currentProject||!timelineConfirmed||exportControllerRef.current||rendering||planningVoice||importingClip||!canEnableEnsemble(scene))return;
    const projectId=currentProject.id,generation=activeProjectGenerationRef.current,revision=productionRevisionRef.current.revision;
    const controller=new AbortController();exportControllerRef.current=controller;
    const current=()=>isCurrentVideoStudioExportOperation(projectId,activeProjectIdRef.current,generation,activeProjectGenerationRef.current,controller,exportControllerRef.current,exportMountedRef.current);
    setImportingClip(true);setError(null);setClipNotice('');
    try{
      if(await loadSceneVideoClip(projectId,scene.id))throw new Error('Ensemble: vorhandener Archivclip bleibt unverändert.');
      if(!current()||productionRevisionRef.current.revision!==revision)return;
      const videoPrompt=ensemblePrompt(scene,mode);
      if(!videoPrompt)return;
      setScenes(previous=>previous.map(item=>item===scene?{...item,videoPrompt}:item));
      setResult(null);setClipNotice('Lokale Zweifiguren-Regie gewählt. Timeline-Speicherung abwarten. Neue Rollenmix-Aufnahmen mit verifizierten Sprecher-Zeitdaten unterstützen individuelle Mundbewegungen.');
    }catch(error){if(current())setError(error instanceof Error?error.message:'Ensemble konnte nicht aktiviert werden.');}
    finally{if(exportControllerRef.current===controller){const stillCurrent=current();exportControllerRef.current=null;if(stillCurrent)setImportingClip(false);}}
  }

  async function handleAutoLocalCharacterMotion(scene: FilmScene) {
    if (!currentProject || !timelineConfirmed || exportControllerRef.current || rendering || planningVoice || importingClip || !canImportMotion(scene)) return;
    const snapshot = scenes;
    const plan = selectLocalCharacterMotion(snapshot, scene.id, resolveNarrativeAction);
    if (!plan) { setClipNotice('Keine passende freie lokale Bewegungsregie. Vorhandene Regie bleibt unverändert.'); return; }
    const projectId = currentProject.id, generation = activeProjectGenerationRef.current, revision = productionRevisionRef.current.revision;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const current = () => isCurrentVideoStudioExportOperation(projectId, activeProjectIdRef.current, generation, activeProjectGenerationRef.current, controller, exportControllerRef.current, exportMountedRef.current);
    setImportingClip(true); setError(null); setClipNotice('');
    try {
      await assertMotionArchiveClear(projectId, scene.id, controller.signal, fetch, hasLocalSceneVideoRecord);
      if (!current() || productionRevisionRef.current.revision !== revision) return;
      if (plan.tool === 'reuse') {
        await assertMotionArchiveClear(projectId, plan.sourceSceneId, controller.signal, fetch, hasLocalSceneVideoRecord);
        if (!current() || productionRevisionRef.current.revision !== revision) return;
      }
      setScenes(previous => applyLocalCharacterMotion(previous, snapshot, scene.id, plan));
      setResult(null);
      const source = plan.tool === 'reuse' ? snapshot.find(item => item.id === plan.sourceSceneId) : undefined;
      setClipNotice(source ? `Bewegungsdaten derselben Figur aus „${source.title}“ übernommen. Vorhandene Medien und Tonspur unverändert; Timeline-Speicherung abwarten.`
        : 'Lokale prozedurale Choreografie gewählt. Keine KI-Animation oder neue Aufnahme; Timeline-Speicherung abwarten.');
    } catch (error) {
      if (current()) setError(error instanceof Error ? error.message : 'Lokale Bewegungsregie konnte nicht ergänzt werden.');
    } finally {
      if (exportControllerRef.current === controller) {
        const stillCurrent = current();
        exportControllerRef.current = null;
        if (stillCurrent) setImportingClip(false);
      }
    }
  }

  async function handleAutoLocalMotionBatch() {
    if (!currentProject || !timelineConfirmed || exportControllerRef.current || rendering || planningVoice || importingClip || wanBusy || exceedsLimit) return;
    const snapshot = scenes;
    const projectId = currentProject.id, generation = activeProjectGenerationRef.current, revision = productionRevisionRef.current.revision;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const current = () => isCurrentVideoStudioExportOperation(projectId, activeProjectIdRef.current, generation, activeProjectGenerationRef.current, controller, exportControllerRef.current, exportMountedRef.current);
    const unchanged = () => current() && productionRevisionRef.current.revision === revision;
    setImportingClip(true); setError(null); setClipNotice('Lokale Bewegungsregie: prüfe Timeline und Archive…');
    try {
      const batch = await prepareLocalMotionBatch(snapshot, {
        projectId, resolveAction: resolveNarrativeAction, eligible: canImportMotion, signal: controller.signal,
        fetcher: fetch, hasLocal: hasLocalSceneVideoRecord, isCurrent: unchanged,
      });
      if (!unchanged()) return;
      if (batch.edits.size) {
        setScenes(previous => applyLocalMotionBatch(previous, batch));
        setResult(null);
      }
      setClipNotice(`Lokale Filmregie: ${batch.reused} wiederverwendet, ${batch.procedural} prozedural, ${batch.skipped} durch Archive geschützt. ${batch.edits.size ? 'Timeline-Speicherung abwarten.' : 'Keine Änderung.'} Keine KI-Anfragen.`);
    } catch (error) {
      if (unchanged()) { setClipNotice(''); setError(error instanceof Error ? error.message : 'Lokale Filmregie abgebrochen.'); }
    } finally {
      if (exportControllerRef.current === controller) {
        const stillCurrent = current();
        exportControllerRef.current = null;
        if (stillCurrent) setImportingClip(false);
      }
    }
  }

  async function handleAuthoredBodyKeys(scene: FilmScene, draft: BodyKeyframeDraft) {
    if (!currentProject || !timelineConfirmed || exportControllerRef.current || montageRendererOwner.current || rendering || planningVoice || importingClip || wanBusy || !canAuthorBodyKeys(scene,currentProject)) return;
    const projectId=currentProject.id,generation=activeProjectGenerationRef.current,revision=productionRevisionRef.current.revision;
    const controller=new AbortController();exportControllerRef.current=controller;
    const current=()=>isCurrentVideoStudioExportOperation(projectId,activeProjectIdRef.current,generation,activeProjectGenerationRef.current,controller,exportControllerRef.current,exportMountedRef.current);
    setImportingClip(true);setError(null);setClipNotice('');
    try {
      const videoPrompt=compileAuthoredBodyPrompt(scene,currentProject,draft);
      if(videoPrompt===scene.videoPrompt)return;
      await assertMotionArchiveClear(projectId,scene.id,controller.signal,fetch,hasLocalSceneVideoRecord);
      if(!current()||productionRevisionRef.current.revision!==revision)return;
      setScenes(previous=>previous.map(item=>item===scene&&canAuthorBodyKeys(item,currentProject)?{...item,videoPrompt}:item));
      setResult(null);setClipNotice('Eigene lokale Körper-Keyframes übernommen. Bestehende Medien unverändert; Timeline-Speicherung abwarten.');
    } catch(error) {if(current())setError(error instanceof Error?error.message:'Keyframes konnten nicht übernommen werden.');}
    finally {if(exportControllerRef.current===controller){const stillCurrent=current();exportControllerRef.current=null;if(stillCurrent)setImportingClip(false);}}
  }

  async function handleImportMotion(scene: FilmScene, file?: File) {
    if (!file || !currentProject || !timelineConfirmed || exportControllerRef.current || rendering || planningVoice || importingClip || !canImportMotion(scene)) return;
    const projectId = currentProject.id, generation = activeProjectGenerationRef.current, revision = productionRevisionRef.current.revision;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const current = () => isCurrentVideoStudioExportOperation(projectId, activeProjectIdRef.current, generation, activeProjectGenerationRef.current, controller, exportControllerRef.current, exportMountedRef.current);
    setImportingClip(true); setError(null); setClipNotice('');
    try {
      if (!/\.bvh$/iu.test(file.name) || !file.size || file.size > MAX_BVH_BYTES) throw new Error('BVH-Datei bis 512 KiB auswählen.');
      // Refuse existing stored clips even while their object URLs are being restored.
      await assertMotionArchiveClear(projectId, scene.id, controller.signal, fetch, hasLocalSceneVideoRecord);
      if (!current() || productionRevisionRef.current.revision !== revision) return;
      const action = resolveNarrativeAction(scene.videoPrompt);
      const timedMotion = action === 'speak' || action === 'reaction';
      const imported = bvhToDenseBodyCue(await file.text(), 7800 - scene.videoPrompt.length - (timedMotion ? 40 : 3));
      if (!current() || productionRevisionRef.current.revision !== revision) return;
      const timedCue = appendImportedMotionTiming(imported.cue, imported.durationSec, action);
      const videoPrompt = attachBvhCue(scene.videoPrompt, timedCue);
      setScenes(previous => previous.map(item => item === scene && canAttachBvh(item, currentProject) ? { ...item, videoPrompt } : item));
      setResult(null);
      const timingNotice = timedCue === imported.cue ? 'Auf Szenenlänge skaliert.'
        : imported.durationSec > scene.durationSec ? 'Vollständige Bewegung weich auf den kürzeren Schnitt angepasst.'
        : 'Quelltempo und weiche Zwischenposen; am Ende bleiben die importierten Körperoffsets stehen.';
      setClipNotice(`BVH: ${imported.frames} Frames → ${imported.keyframes} Bewegungs-Keyframes / ${imported.channels} Kanäle. ${timingNotice} Keine Originaldatei hochgeladen. Timeline-Speicherung abwarten.`);
    } catch (error) {
      if (current()) setError(error instanceof Error ? error.message : 'BVH konnte nicht importiert werden.');
    } finally {
      if (exportControllerRef.current === controller) {
        const stillCurrent = current();
        exportControllerRef.current = null;
        if (stillCurrent) setImportingClip(false);
      }
    }
  }

  async function handleImportSceneClip(sceneId: string | null, file?: Blob, model?: ZeroGpuModel) {
    const selectedScene = scenes.find(scene => scene.id === sceneId);
    if ((!file && !model) || (file && model) || !currentProject || !timelineConfirmed || montageRendererOwner.current || exportControllerRef.current || (sceneId !== null && !selectedScene) || (sceneId === null && (!model || model === 'sadtalker' || model === 'ltx25audio'))) return;
    const projectId = currentProject.id;
    const generation = activeProjectGenerationRef.current;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const current = () => isCurrentVideoStudioExportOperation(projectId, activeProjectIdRef.current, generation, activeProjectGenerationRef.current, controller, exportControllerRef.current, exportMountedRef.current);
    setImportingClip(true);
    setClipNotice('');
    setError(null);
    let completed = 0;
    let reused = 0;
    let continued = 0;
    let shortClips = 0;
    const archivedDuringBatch = new Map<string, string>();
    try {
      const process = async (scene: FilmScene) => {
        const assertCurrentCut = () => {
          const [, owner, latestScenes] = productionRevisionRef.current.inputs;
          if (!current() || owner !== projectId || !samePersistedTimeline(scenes, latestScenes) ||
              latestScenes.find(item => item.id === scene.id)?.videoUrl !== scene.videoUrl) {
            throw new DOMException('Projekt oder Schnitt wurde geändert. Archivierte Clips bleiben erhalten.', 'AbortError');
          }
        };
        let continuedShot = false;
        const signal = controller.signal;
        const handoff = await prepareStudioSceneClipHandoff(projectId, scene.id, model ? { kind: 'model', execute: async () => {
          const previousClip = continueSceneClips && model !== 'sadtalker'
            ? precedingClipForContinuity(scenes, scene.id, projectId, archivedDuringBatch) : undefined;
          const image = previousClip
            ? await captureStudioCutReference(scenes, scene.id, previousClip, controller.signal, captureContinuationFrame)
            : scene.imageUrl && /^data:image\/(?:jpeg|png|webp);base64,/i.test(scene.imageUrl)
              ? await (await fetch(scene.imageUrl, { signal: controller.signal })).blob() : undefined;
          assertCurrentCut();
          const audio = (model === 'sadtalker' || model === 'ltx25audio') && scene.audioDataUrl && /^data:audio\/(?:wav|wave|x-wav);base64,/i.test(scene.audioDataUrl)
            ? await (await fetch(scene.audioDataUrl, { signal: controller.signal })).blob() : undefined;
          const motion = scene.videoPrompt.replace(/Renderstil:\s*Figur 2D\./gi, '');
          const prompt = [previousClip ? 'Continue the motion naturally from the reference frame. Preserve character identity, clothing, location and lighting.' : image ? 'Preserve the reference character identity, clothing and visual style.' : '', motion, scene.imagePrompt, scene.location].filter(Boolean).join('. ').trim().slice(0, 2000);
          const fresh = await projectService.get(projectId, controller.signal);
          assertCurrentCut();
          if (fresh.id !== projectId || fresh.ownerId !== currentProject.ownerId || !samePersistedTimeline(fresh.scenes, scenes)) throw new Error('Gespeicherter Schnitt wurde geändert. Kein neuer KI-Auftrag.');
          continuedShot = Boolean(previousClip);
          return executeStudioSceneVideo(fresh,scene.id,{model,prompt,image,audio,seed:sceneCharacterSeed(scene.characterIds??[],scene.id)}, {
            missingOnly: sceneId === null,
            hasLocal: hasLocalSceneVideoRecord,
            readState:async()=>{
              assertCurrentCut();
              const base=`/api/projects/${encodeURIComponent(projectId)}`;
              const [jobs,archive]=await Promise.all([
                apiRequest<{jobs:unknown;projectRevision:unknown}>(base+'/clip-jobs',{signal,cache:'no-store'}),
                apiRequest<{assets:ImportedSceneClip[];projectRevision:unknown}>(base+'/videos',{signal,cache:'no-store'}),
              ]);
              assertCurrentCut();
              return {...jobs,assets:archive.assets,archiveRevision:archive.projectRevision};
            },
            readArchive:async asset=>{
              const source=await acquireProjectVideoDecodeSource(`/api/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(asset.id)}`,signal,fetch,requireClipByteIdentity(asset));
              try{return await (await fetch(source.url,{signal})).blob();}finally{source.release();}
            },
            review:blob=>reviewStudioClip(blob,scene.durationSec,signal,inspectVideoFrames),
            archive:(blob,signature)=>importSceneClip(projectId,scene.id,blob,signal,fetch,signature,'ltx'),
            confirm:async scope=>{
              const result=await apiRequest<{confirmed?:boolean}>(`/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(scene.id)}/clip-job/archive`,{method:'POST',body:JSON.stringify(scope),signal,cache:'no-store'});
              if(result.confirmed!==true)throw new Error('Dauerhafte Video-Auftragsbestätigung fehlt.');
            },
          },signal);
        } } : { kind: 'file', file: file!,
          review: clip => reviewStudioClip(clip, scene.durationSec, signal, inspectVideoFrames),
          archive: clip => importSceneClip(projectId, scene.id, clip, signal, fetch),
        }, assertCurrentCut, signal);
        const { asset, review, videoUrl } = handoff;
        archivedDuringBatch.set(scene.id, videoUrl);
        // The archive is independent of the persisted timeline. Do not write a
        // status-only revision between two signed scene jobs in the same batch.
        setScenes(previous => samePersistedTimeline(previous, scenes) ? previous.map(item =>
          item.id === scene.id && item.videoUrl === scene.videoUrl ? { ...item, videoUrl } : item) : previous);
        setVideoHistory(previous => [asset, ...previous.filter(item => item.id !== asset.id)]);
        setResult(null);
        completed++;
        if (handoff.reused) reused++;
        if (continuedShot) continued++;
        if (review.short) shortClips++;
        setClipNotice(`${completed} Clip(s) mit Frame-Stichprobe bestätigt (${reused} wiederverwendet, ${completed - reused} neu archiviert); ${continued} mit Bildreferenz vom vorherigen Schnittende.${shortClips ? ` ${shortClips} Clip(s) kürzer als ihre Szene; lokale Wiederholung möglich, keine vollständigen Szenenclips.` : ''} Nahtlose Bewegung und Lippensynchronisation noch nicht bestätigt.`);
      };
      if (selectedScene) await process(selectedScene);
      else await generateMissingSceneClips(scenes, process, controller.signal);
    } catch (error) {
      if (current()) setError(error instanceof Error ? error.message : 'Szenenclip konnte nicht importiert werden.');
    } finally {
      if (exportControllerRef.current === controller) {
        const stillCurrent = current();
        exportControllerRef.current = null;
        if (stillCurrent) setImportingClip(false);
      }
    }
  }

  async function handleImportSceneImages(files: FileList | null) {
    if (!files?.length || !scenes.length) return;
    const selected = Array.from(files).filter((file) => file.type.startsWith('image/')).slice(0, 10);
    if (!selected.length) {
      setError('Bitte wähle gültige Bilddateien aus.');
      return;
    }
    try {
      const optimized = await Promise.all(selected.map(async (file) => {
        if (file.size > 20 * 1024 * 1024) {
          throw new Error(`„${file.name}“ ist größer als 20 MB.`);
        }
        const source = await new Promise<HTMLImageElement>((resolve, reject) => {
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
          img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`„${file.name}“ konnte nicht geöffnet werden.`)); };
          img.src = url;
        });
        const scale = Math.min(1, 1920 / Math.max(source.width, source.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Bildverarbeitung ist auf diesem Gerät nicht verfügbar.');
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.84);
      }));
      setScenes((previous) => previous.map((scene, index) => ({
        ...scene,
        imageUrl: optimized[index % optimized.length],
        status: 'Bild bereit',
      })));
      setResult(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bilder konnten nicht importiert werden.');
    }
  }

  function updateSceneDuration(id: string, val: number) {
    const safeVal = Math.max(3, Math.min(MAX_VIDEO_DURATION_SEC, val));
    setScenes((prev) => prev.map((s) => (s.id === id ? { ...s, durationSec: safeVal } : s)));
  }

  function updateCamera(id: string, movement: FilmScene['cameraMovement']) {
    setScenes((prev) =>
      prev.map((s) => (s.id === id ? { ...s, cameraMovement: movement } : s))
    );
  }

  function clampToMaxDuration() {
    if (!scenes.length) return;
    const target = MAX_VIDEO_DURATION_SEC;
    const current = scenes.reduce((sum, s) => sum + s.durationSec, 0);
    if (current <= MAX_VIDEO_DURATION_SEC) return;
    const ratio = target / current;
    let sum = 0;
    setScenes((prev) =>
      prev.map((s, idx) => {
        if (idx === prev.length - 1) {
          return { ...s, durationSec: Math.max(4, target - sum) };
        }
        const d = Math.max(4, Math.floor(s.durationSec * ratio));
        sum += d;
        return { ...s, durationSec: d };
      })
    );
  }

  // An export is valid only for the exact inputs used to render it.
  const effectiveAudioUrl = selectedAudioUrl || undefined;
  const productionInputs = [videoStudioExportProjectKey(currentProject), scenesOwnerProjectId, scenes, aspectRatio, burnSubtitles, includeVoiceovers, effectiveAudioUrl, allowOwnServerCpuMp4] as const;
  const productionRevisionRef = useRef({ inputs: productionInputs, revision: 0 });
  if (productionInputs.some((input, index) => !Object.is(input, productionRevisionRef.current.inputs[index]))) {
    productionRevisionRef.current = { inputs: productionInputs, revision: productionRevisionRef.current.revision + 1 };
  }
  const exportInputs = productionRevisionRef.current.revision;
  const resultInputsRef = useRef<number | null>(null);
  const resultIsCurrent = timelineConfirmed && resultInputsRef.current === exportInputs;

  async function handleShareVideo(forceDownload = false) {
    const currentResult = result;
    const projectId = currentProject?.id ?? '';
    if (!resultIsCurrent || !currentResult?.blob || !currentResult.videoDecodeVerified ||
        currentResult.blob.size !== currentResult.sizeBytes || currentResult.mimeType !== 'video/mp4' || !currentResult.audioTrackMetadataVerified) {
      setError('Der geprüfte Video-Blob ist für die erneute Übergabe nicht verfügbar. Bitte den Export erneut erstellen.');
      return;
    }
    const operation = shareGate.begin(currentResult, resultProjectIdRef.current, projectId);
    if (!operation) return;
    setExportHandoffMessage('');
    const fileBaseName = (currentProject?.title || 'zero-film').replace(/[^a-z0-9-_]+/gi, '-').slice(0, 48);
    try {
      const shareVideo = exportDependencies?.share ?? shareOrDownloadVideo;
      const action = await shareVideo({
        blob: currentResult.blob,
        mimeType: currentResult.mimeType,
        fileName: fileBaseName,
        containerVerified: true,
        videoDecodeVerified: currentResult.videoDecodeVerified,
        skipNativeShare: forceDownload || shareRetryMode,
      });
      if (!shareGate.isCurrent(operation) || resultInputsRef.current !== productionRevisionRef.current.revision) return;
      if (action === 'share-unavailable') {
        setShareRetryMode(true);
        setError('Safari konnte den Teilen-Dialog nicht öffnen. Tippe erneut auf „Auf dem iPhone teilen oder sichern“, um den expliziten Download zu starten.');
      } else {
        setShareRetryMode(false);
        setError(null);
        setExportHandoffMessage(action === 'shared' ? 'MP4 an das Teilen-Menü übergeben. Das Speichern ist nicht bestätigt.' :
          action === 'opened' ? 'Safari wurde gebeten, die MP4 in einem neuen Tab zu öffnen. Die Vorschau bleibt verfügbar.' :
          'MP4-Download angefordert. Der Abschluss ist nicht bestätigt; die Vorschau bleibt verfügbar.');
      }
    } catch (err) {
      if (!shareGate.isCurrent(operation) || resultInputsRef.current !== productionRevisionRef.current.revision) return;
      if (isVideoShareAbort(err)) return;
      setError(err instanceof Error ? err.message : 'Video konnte nicht geteilt werden.');
    } finally {
      shareGate.finish(operation);
    }
  }

  async function handlePrepareProduction() {
    const projectId = currentProject?.id ?? '';
    if (!currentProject || !projectId || scenesOwnerProjectId !== projectId || exceedsLimit ||
        !scenes.length || montageRendererOwner.current || exportControllerRef.current) return;
    const projectGeneration = activeProjectGenerationRef.current;
    const revision = productionRevisionRef.current.revision;
    const assets = currentProject.assets;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const operationCurrent = () => isCurrentVideoStudioExportOperation(
      projectId, activeProjectIdRef.current, projectGeneration, activeProjectGenerationRef.current,
      controller, exportControllerRef.current, exportMountedRef.current,
    );
    const inputsCurrent = () => operationCurrent() &&
      productionRevisionRef.current.revision === revision && activeAssetsRef.current === assets &&
      activeProjectRef.current?.version === currentProject.version && activeProjectRef.current?.updatedAt === currentProject.updatedAt;
    const context: { current: AudioContext | null } = { current: null };
    setPlanningVoice(true);
    setError(null);
    setVoicePlanNotice([]);
    try {
      const measure = includeVoiceovers ? (url: string, signal?: AbortSignal) => {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) throw new Error('Audiomessung wird von diesem Browser nicht unterstützt.');
        context.current ??= new AudioCtx();
        return measureVideoVoiceDuration(context.current, url, signal);
      } : undefined;
      const signal = controller.signal;
      let protectedIds = new Set<string>();
      let inventoryWarning: string | undefined;
      if (currentProject.directorMode === 'ltx-full') protectedIds = new Set(scenes.map(scene => scene.id));
      else {
        try {
          protectedIds = await readEditorCutProtection(currentProject, {
            readState: async () => {
              const base = `/api/projects/${encodeURIComponent(projectId)}`;
              const [jobs, archive] = await Promise.all([
                apiRequest<{jobs:unknown;projectRevision:unknown}>(base+'/clip-jobs',{signal,cache:'no-store'}),
                apiRequest<{assets:ImportedSceneClip[];projectRevision:unknown}>(base+'/videos',{signal,cache:'no-store'}),
              ]);
              return {...jobs,assets:archive.assets,archiveRevision:archive.projectRevision};
            }, hasLocal: hasLocalSceneVideoRecord,
          }, signal);
        } catch {
          signal.throwIfAborted();
          protectedIds = new Set(scenes.map(scene => scene.id));
          inventoryWarning = 'Archivstatus nicht vollständig bestätigt. Keine automatische Medien- oder Schnittänderung.';
        }
      }
      const plan = await prepareEditorProduction(scenes, assets, measure, inputsCurrent, signal, protectedIds);
      if (!inputsCurrent()) return;
      if (!samePersistedTimeline(plan.scenes, scenes)) {
        setScenes(previous => previous === scenes ? plan.scenes : previous);
      }
      const music = inventoryWarning ? undefined : suggestProjectMusic(assets, selectedAudioUrl, audioSelections.has(projectId));
      if (music) setSelectedAudioUrl(music);
      setVoicePlanNotice([
        `${plan.imagesAssigned} Bilder und ${plan.voicesAssigned} Sprecheraufnahmen automatisch zugeordnet.`,
        ...(music ? ['Eindeutiger Projekt-Soundtrack ausgewählt.'] : []),
        ...(inventoryWarning ? [inventoryWarning] : []),
        ...plan.warnings,
        plan.warnings.length || inventoryWarning ? 'Hinweise vor dem Export prüfen. Bestehende Archivclips bleiben erhalten.' : 'Fehlende Bilder werden lokal als Storyboard animiert. Nach bestätigter Speicherung kann der Export gestartet werden.',
      ]);
    } catch (err) {
      if (inputsCurrent() && !isVideoShareAbort(err)) setError(err instanceof Error ? err.message : 'Produktionsvorbereitung fehlgeschlagen.');
    } finally {
      if (context.current && context.current.state !== 'closed') await context.current.close().catch(() => {});
      if (exportControllerRef.current === controller) {
        const stillCurrent = operationCurrent();
        exportControllerRef.current = null;
        if (stillCurrent) setPlanningVoice(false);
      }
    }
  }

  function reserveMontageRenderer(): (() => void) | undefined {
    if (montageRendererOwner.current || exportControllerRef.current || rendering || planningVoice || importingClip || wanBusy) return undefined;
    const owner = {};
    montageRendererOwner.current = owner;
    setMontageRendering(true);
    return () => {
      if (montageRendererOwner.current !== owner) return;
      montageRendererOwner.current = null;
      setMontageRendering(false);
    };
  }

  function publishVideoResult(rendered: VideoRenderResult, projectId: string, inputs: number, recovered: boolean, checkpointSaved: boolean) {
    const previousUrl = exportResultUrlRef.current;
    exportResultUrlRef.current = rendered.videoUrl;
    resultProjectIdRef.current = projectId;
    shareGate.updateCurrent(rendered, projectId, projectId);
    resultInputsRef.current = inputs;
    setResultIsRecovered(recovered);
    setExportCheckpointSaved(checkpointSaved);
    setResult(rendered);
    setShareRetryMode(false);
    setExportHandoffMessage('');
    if (previousUrl && previousUrl !== rendered.videoUrl) {
      try { URL.revokeObjectURL(previousUrl); } catch { /* previous preview already released */ }
    }
  }

  async function handleRestoreCompletedMp4(source: ExportCheckpointSource) {
    const project = currentProject;
    if (!project?.ownerId || !timelineConfirmed || montageRendererOwner.current || exportControllerRef.current) return;
    const generation = activeProjectGenerationRef.current;
    const inputs = exportInputs;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const operationCurrent = () => isCurrentVideoStudioExportOperation(project.id, activeProjectIdRef.current,
      generation, activeProjectGenerationRef.current, controller, exportControllerRef.current, exportMountedRef.current);
    const inputsCurrent = () => operationCurrent() && productionRevisionRef.current.revision === inputs;
    let restored: VideoRenderResult | undefined;
    let published = false;
    setRendering(true);
    setRecoveringExport(true);
    setError(null);
    setProgress({ pct: 5, label: 'Lokale MP4-Sicherung prüfen …' });
    try {
      const recovered = await recoverConfirmedMp4(project, {
        read: (identity, signal) => exportCheckpointFor(source).read(identity, signal),
        restore: (stored, signal) => {
          setProgress({ pct: 80, label: 'MP4-Spuren und Browser-Decodierung prüfen …' });
          return restoreTimelineVideo(stored, signal);
        },
        confirm: signal => projectService.get(project.id, signal),
        isCurrent: inputsCurrent,
        release: url => URL.revokeObjectURL(url),
      }, controller.signal);
      restored = recovered.video;
      if (!inputsCurrent()) return;
      publishVideoResult({ ...restored, mediaWarnings: [
        ...(recovered.manifest.studioExport?.warnings ?? recovered.manifest.directorResume?.warnings ?? ['Ältere oder alternative Sicherung: frühere Produktionswarnungen sind nicht vollständig gespeichert.']),
        'Bereits gerenderte lokale MP4-Sicherung. Aktuelle Exportoptionen und heutige Audio-/Videoquellen wurden nicht erneut angewandt oder geprüft.',
      ] }, project.id, inputs, true, true);
      published = true;
      setProgress({ pct: 100, label: 'Gespeicherte MP4 wiederhergestellt – kein neuer Export' });
    } catch (err) {
      if (inputsCurrent() && !isVideoShareAbort(err)) setError(err instanceof Error ? err.message : 'Lokale MP4-Sicherung nicht verfügbar.');
    } finally {
      if (restored && !published) URL.revokeObjectURL(restored.videoUrl);
      if (exportControllerRef.current === controller) {
        const stillCurrent = operationCurrent();
        exportControllerRef.current = null;
        if (stillCurrent) { setRendering(false); setRecoveringExport(false); }
      }
    }
  }

  function persistVideoResult(project: ExportProjectIdentity, rendered: VideoRenderResult, inputsCurrent: () => boolean, signal: AbortSignal) {
    return persistConfirmedStudioMp4(project, rendered, {
      confirm: async activeSignal => (await projectService.list(activeSignal)).find(item => item.id === project.id),
      save: (identity, video, activeSignal) => videoStudioExportCheckpoint.save(identity, video, activeSignal),
      isCurrent: inputsCurrent,
    }, signal);
  }

  // Retry only the private checkpoint of this exact verified Blob. No render,
  // model call, timeline write or silent change of the saved project version.
  async function handleRetryExportCheckpoint() {
    const project = currentProject;
    if (!project?.ownerId || !result || !resultIsCurrent || resultIsRecovered || exportCheckpointSaved ||
        montageRendererOwner.current || exportControllerRef.current) return;
    const identity = { id: project.id, ownerId: project.ownerId, version: project.version, updatedAt: project.updatedAt };
    const generation = activeProjectGenerationRef.current;
    const inputs = exportInputs;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const operationCurrent = () => isCurrentVideoStudioExportOperation(project.id, activeProjectIdRef.current,
      generation, activeProjectGenerationRef.current, controller, exportControllerRef.current, exportMountedRef.current);
    const inputsCurrent = () => operationCurrent() && productionRevisionRef.current.revision === inputs;
    setRendering(true);
    setSavingExport(true);
    setError(null);
    setProgress({ pct: 99, label: 'Geprüfte MP4 lokal sichern und zurücklesen …' });
    try {
      const saved = await persistVideoResult(identity, result, inputsCurrent, controller.signal);
      if (!inputsCurrent()) return;
      setExportCheckpointSaved(saved);
      setProgress({ pct: 100, label: saved ? 'MP4 geprüft und lokal gesichert' : 'MP4 geprüft · Sicherung nicht bestätigt' });
    } catch (err) {
      if (inputsCurrent() && !isVideoShareAbort(err)) {
        // A confirmed stale/deleted project must not keep an eligible export.
        resultInputsRef.current = null;
        setError(err instanceof Error ? err.message : 'Lokale Sicherung nicht verfügbar.');
      }
    } finally {
      if (exportControllerRef.current === controller) {
        const stillCurrent = operationCurrent();
        exportControllerRef.current = null;
        if (stillCurrent) { setRendering(false); setSavingExport(false); }
      }
    }
  }

  async function handleExportVideo() {
    if (montageRendererOwner.current) return;
    if (!currentProject || !timelineQueue.canExport(currentProject, scenes) || scenesOwnerProjectId !== currentProject.id || exceedsLimit || !scenes.length || (exportControllerRef.current && !exportControllerRef.current.signal.aborted)) return;
    const projectId = currentProject.id;
    const identity = { id: projectId, ownerId: currentProject.ownerId, version: currentProject.version, updatedAt: currentProject.updatedAt };
    const projectGeneration = activeProjectGenerationRef.current;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const isCurrent = () => isCurrentVideoStudioExportOperation(
      projectId,
      activeProjectIdRef.current,
      projectGeneration,
      activeProjectGenerationRef.current,
      controller,
      exportControllerRef.current,
      exportMountedRef.current,
    );
    const renderedInputs = exportInputs;
    const inputsCurrent = () => isCurrent() && productionRevisionRef.current.revision === renderedInputs;
    let rendered: VideoRenderResult | undefined;
    let published = false;
    setRendering(true);
    setError(null);
    setProgress({ pct: 2, label: 'Initialisiere Video-Pipeline...' });
    try {
      const { expectedDurationSec, ...cut } = prepareVideoStudioExportCut(currentProject.scenes, scenes);
      const renderVideo = exportDependencies?.render ?? renderTimelineVideo;
      rendered = await renderVideo({
        ...cut,
        aspectRatio,
        burnSubtitles,
        audioUrl: effectiveAudioUrl ? describeBorrowedAudioSource(effectiveAudioUrl).url : undefined,
        includeSceneVoiceovers: includeVoiceovers,
        audioProvenanceProjectId: projectId,
        requireMp4: true,
        allowOwnServerCpuMp4,
        signal: controller.signal,
        onProgress: (pct, label) => {
          if (inputsCurrent()) setProgress({ pct, label });
        },
      });
      if (!inputsCurrent()) return;
      assertReportedVideoFrameDuration(expectedDurationSec, rendered.durationSec);
      setSavingExport(true);
      setProgress({ pct: 99, label: 'Geprüfte MP4 lokal sichern und zurücklesen …' });
      const saved = await persistVideoResult(identity, rendered, inputsCurrent, controller.signal);
      if (!inputsCurrent()) return;
      publishVideoResult(rendered, projectId, renderedInputs, false, saved);
      published = true;
      setProgress({ pct: 100, label: saved ? 'MP4 geprüft und lokal gesichert' : 'MP4 geprüft · Sicherung nicht bestätigt' });
    } catch (err) {
      if (!inputsCurrent()) return;
      if (err instanceof StudioExportProjectChangedError) {
        resultInputsRef.current = null;
        setExportCheckpointSaved(false);
      }
      if (!isVideoShareAbort(err)) setError(err instanceof Error ? err.message : 'Videoexport fehlgeschlagen');
    } finally {
      if (rendered && !published) {
        try { URL.revokeObjectURL(rendered.videoUrl); } catch { /* stale output is not retained */ }
      }
      if (exportControllerRef.current === controller) {
        const operationStillCurrent = isCurrent();
        exportControllerRef.current = null;
        if (operationStillCurrent) { setRendering(false); setSavingExport(false); }
      }
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">ZERO VIDEO STUDIO</h1>
          <p className="text-xs text-slate-400 mt-1">
            Szenen-Schnitt, 1080p-Master (lange iPhone-Exporte speicherschonend 720p), 24 fps, Untertitel & Audio-Mix · Standard: 80 Sekunden · maximal 20 Minuten
          </p>
        </div>

        <select
          value={selectedProjectId}
          onChange={(e) => setSelectedProjectId(e.target.value)}
          className="min-h-[44px] bg-[#11151E] border border-white/[0.1] rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-[#2563EB]"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              Projekt: {p.title}
            </option>
          ))}
        </select>
      </div>

      {currentProject && <ProjectMontageEditor key={JSON.stringify([currentProject.id, currentProject.ownerId ?? null, currentProject.version, currentProject.updatedAt])} project={currentProject}
        resumeRequest={montageOpenRequest?.projectId === currentProject.id ? montageOpenRequest : undefined}
        disabled={rendering || planningVoice || importingClip || wanBusy} reserveRenderer={reserveMontageRenderer} />}
      <fieldset disabled={montageRendering} className="min-w-0 space-y-4 sm:space-y-6">
      {/* Duration Guard Bar: 80-second social preset, 20-minute maximum */}
      <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-white">
            Schnitt-Laufzeit (Social-Media-Standard: 80 Sekunden)
          </span>
          <span
            className={`text-sm font-mono tabular-nums font-semibold ${
              exceedsLimit ? 'text-rose-400' : totalDuration >= 80 ? 'text-emerald-400' : 'text-sky-400'
            }`}
          >
            {totalDuration.toFixed(1)} s / {MAX_VIDEO_DURATION_SEC.toLocaleString('de-DE')} s max
          </span>
        </div>

        <div className="h-2.5 w-full rounded-full bg-[#090B10] overflow-hidden border border-white/[0.06]">
          <div
            className={`h-full transition-all ${
              exceedsLimit ? 'bg-rose-500' : totalDuration >= 80 ? 'bg-emerald-500' : 'bg-[#2563EB]'
            }`}
            style={{ width: `${Math.min(100, (totalDuration / MAX_VIDEO_DURATION_SEC) * 100)}%` }}
          />
        </div>

        {exceedsLimit && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-rose-300">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              Export blockiert: Gesamtlänge überschreitet das 20-Minuten-Limit.
            </span>
            <button
              onClick={clampToMaxDuration}
              className="min-h-[38px] px-3 rounded-lg bg-rose-500 text-white font-medium"
            >
              Auf maximal 20 Minuten begrenzen
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-6">
        {/* Scene Timeline */}
        <div className="lg:col-span-7 space-y-3">
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 space-y-2">
            <label className="text-sm font-medium text-white block">Eigene Szenenbilder vom iPhone hinzufügen</label>
            <p className="text-xs text-slate-400">Wähle bis zu 10 Fotos oder Grafiken aus deiner Mediathek. ZERO verteilt sie automatisch auf die Szenen und nutzt sie für den Videoexport.</p>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => {
                void handleImportSceneImages(event.target.files);
                event.currentTarget.value = '';
              }}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#2563EB] file:px-3 file:py-2 file:text-white"
            />
          </div>
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">KI-Video-Engine</span>
              <span className="text-[10px] font-semibold rounded-full bg-slate-500/15 px-2 py-1 text-slate-300">
                ZEROGPU · EXPERIMENTELL
              </span>
            </div>
            <p className="text-xs text-slate-400">Kostenlose öffentliche ZeroGPU-Clips können pro Szene oder in einem begrenzten Stapel angefordert werden. Bezahlte GPU-Aufträge und Fallbacks bleiben gesperrt. Live-Verfügbarkeit wird vor jedem Auftrag geprüft.</p>
            <p className="text-[11px] text-slate-500">Neue Szenen ohne Bild- oder Videomaterial erhalten automatisch themengesteuerte Motion Graphics aus Titel, Ort und Drehbuchtext (Weltraum, Natur, Stadt, Technik/Wissenschaft, Finanzen, Mystery oder Cinematic). Das läuft offline im Browser und ist keine fotorealistische KI-Videogenerierung. Es gibt keinen kostenpflichtigen oder GPU-basierten Fallback.</p>
            <label className="block text-xs text-slate-400">
              Kostenloses Videomodell
              <select value={zeroGpuModel} disabled={importingClip || rendering || planningVoice} onChange={event => setZeroGpuModel(event.target.value as ZeroGpuModel)} className="mt-1 w-full min-h-[44px] rounded-lg bg-[#090B10] border border-white/10 px-2 text-base text-slate-200">
                <option value="ltx23">LTX 2.3 · Text / Bild zu Video</option>
                <option value="ltx25">LTX 2.5 · Text / Bild zu Video</option>
                <option value="ltx25audio">LTX 2.5 Audio · Bild + 1–10 s WAV (experimentell)</option>
                <option value="sadtalker">SadTalker · Porträt + kurze WAV</option>
              </select>
            </label>
            <label className="flex items-start gap-2 text-xs text-slate-400">
              <input type="checkbox" checked={continueSceneClips} disabled={importingClip || rendering || planningVoice || zeroGpuModel === 'sadtalker'} onChange={event => setContinueSceneClips(event.target.checked)} />
              Bei gleicher Besetzung, gleichem Ort und gleicher Tageszeit: Bild kurz vor dem Ende des vorherigen Clips als Startreferenz an LTX übermitteln. Für bewusste Schnitte deaktivieren.
            </label>
            <button type="button" disabled={!timelineConfirmed || importingClip || rendering || planningVoice || zeroGpuModel === 'sadtalker' || zeroGpuModel === 'ltx25audio' || !scenes.some(scene => !scene.videoUrl)}
              onClick={() => void handleImportSceneClip(null, undefined, zeroGpuModel)}
              className="min-h-[44px] w-full rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white disabled:opacity-40">
              Bis zu 3 fehlende KI-Szenen nacheinander anfordern
            </button>
            <p className="text-[11px] text-slate-400">Übermittelt Szenenprompts und eingebettete Bilder an den ausgewählten öffentlichen Space. Nur Material verwenden, für das du die Rechte besitzt. Bei Kontingentfehler stoppt der Stapel; vorhandene Clips bleiben erhalten.</p>
            {currentProject?.directorMode === 'storyboard' && scenes.some(scene => canImportMotion(scene) && canSelectLocalCharacterMotion(scene, resolveNarrativeAction)) && (
              <div className="space-y-1">
                <button type="button" disabled={!timelineConfirmed || importingClip || rendering || planningVoice || wanBusy || exceedsLimit}
                  onClick={() => void handleAutoLocalMotionBatch()}
                  className="min-h-[44px] w-full rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-40">
                  Lokale Charakterbewegung für den ganzen Film ergänzen
                </button>
                <p className="text-[11px] text-slate-400">Bis zu 120 passende lokale Einzelfigur-Szenen; vorhandene Regie und archivierte Clips bleiben erhalten. Keine KI-Anfrage. Bei unklarem Archivstatus wird nichts geändert.</p>
              </div>
            )}
            {clipNotice && <p role="status" className="text-xs text-emerald-300">{clipNotice}</p>}
            {wanBusy && <div className="text-xs text-sky-300 inline-flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />{wanProgress}</div>}
            {!wanBusy && wanProgress && <p className="text-xs text-emerald-300">{wanProgress}</p>}
            {wanClipUrl && (
              <div className="space-y-2">
                <p className="text-xs text-white">Szenenclip: {wanClipScene}</p>
                <video ref={archivedVideoRef} src={wanClipUrl} onLoadedMetadata={handleArchivedVideoMetadata} controls playsInline preload="metadata" className="w-full rounded-xl bg-black" />
                {playbackResumeBlocked && <p role="status" className="text-xs text-amber-300">Safari hat die automatische Wiedergabe nicht erlaubt. Tippe im Videoplayer auf Play; die gespeicherte Position bleibt erhalten.</p>}
                {videoRecoveryStatus === 'offline' && <p role="status" className="text-xs text-amber-300">Verbindung unterbrochen. ZERO setzt die Prüfung fort, sobald Safari wieder online ist.</p>}
                {videoRecoveryStatus === 'session-expired' && <p role="status" className="text-xs text-amber-300">Sitzung abgelaufen. Bitte erneut anmelden; danach wird die Wiedergabe beim Zurückkehren erneut geprüft. Downloads bitte anschließend erneut antippen.</p>}
                {videoRecoveryStatus === 'missing' && <p role="status" className="text-xs text-rose-300">Dieser Clip ist nicht mehr verfügbar oder wurde gelöscht.</p>}
                {videoRecoveryStatus === 'error' && <p role="status" className="text-xs text-amber-300">Clip-Verbindung konnte nicht geprüft werden. Tippe auf Wiedergabe, um es erneut zu versuchen.</p>}
                <a href={wanClipUrl} download="zero-wan-shot.mp4" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-white/[0.08] px-3 text-xs text-white"><Download className="w-4 h-4" />Wan-MP4 herunterladen</a>
                <p className="text-[10px] text-slate-500">Safari-Download unterbrochen? Erneut antippen. ZERO liefert bytegenaue HTTP-Range-Bereiche mit ETag-Prüfung; die Fortsetzung steuert Safari. Nach erneuter Anmeldung den Download erneut starten.</p>
              </div>
            )}
          </div>
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">ZERO Clip-Historie</h3>
                <p className="text-[11px] text-slate-400">Dauerhaft in PostgreSQL gespeichert · keine automatische Löschung · max. 100 MB pro Clip / 500 MB pro Projekt</p>
              </div>
              <span className="text-xs font-mono text-slate-300">{videoHistoryLoaded ? visibleVideoHistory.length : '–'}/{videoHistoryLimit}</span>
            </div>
            {videoHistoryError && <p className="text-xs text-amber-300">{videoHistoryError}</p>}
            {!videoHistoryLoaded && !videoHistoryError && <p role="status" className="text-xs text-slate-400">Clip-Historie wird geladen …</p>}
            {videoHistoryLoaded && !visibleVideoHistory.length && !videoHistoryError && (
              <p className="text-xs text-slate-500">Noch keine Clips in der ZERO-Projektablage.</p>
            )}
            {visibleVideoHistory.map((asset) => {
              const scene = currentProject?.scenes.find((item) => item.id === asset.sceneId);
              return (
                <div key={asset.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-[#090B10] border border-white/[0.06] p-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{scene?.title || asset.sceneId}</p>
                    <p className="text-[10px] text-slate-400">
                      {(asset.sizeBytes / (1024 * 1024)).toFixed(1)} MB · {new Date(asset.createdAt).toLocaleString('de-DE')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button type="button" onClick={() => void restoreArchivedVideo(asset).catch((restoreError) => setVideoHistoryError(restoreError instanceof Error ? restoreError.message : 'Clip konnte nicht wiederhergestellt werden.'))}
                      className="min-h-[36px] px-3 rounded-lg bg-violet-500/15 text-violet-200 text-[11px]">Wiederherstellen</button>
                    <a href={`/api/projects/${encodeURIComponent(currentProject?.id ?? '')}/videos/${encodeURIComponent(asset.id)}?download=1`}
                      className="min-h-[36px] px-3 rounded-lg bg-white/[0.08] text-white text-[11px] inline-flex items-center gap-1.5"><Download className="w-3.5 h-3.5" />Download</a>
                    <button type="button" disabled={deletingClipId === asset.id} onClick={() => void deleteArchivedVideo(asset).catch((deleteError) => setVideoHistoryError(deleteError instanceof Error ? deleteError.message : 'Clip konnte nicht gelöscht werden.'))}
                      className="min-h-[36px] px-2 rounded-lg bg-rose-500/10 text-rose-300 disabled:opacity-50" aria-label="Clip löschen"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">Wan-Auftragshistorie</h3>
                <p className="text-[11px] text-slate-400">Gespeicherte GPU-Aufträge · abgeschlossene Jobs lassen sich erneut in die ZERO-Projektablage übernehmen</p>
              </div>
              <span className="text-xs font-mono text-slate-300">{visibleWanJobs.length}</span>
            </div>
            {!visibleWanJobs.length && <p className="text-xs text-slate-500">Keine Wan-Aufträge für dieses Projekt gespeichert.</p>}
            {visibleWanJobs.map((job) => {
              const scene = matchWanJobScene(job, currentProject?.id, currentProject?.scenes ?? []);
              const statusLabel = job.status === 'queued' ? 'Wartet' : job.status === 'running' ? 'Läuft' : job.status === 'cancel_requested' ? 'Abbruch angefordert' : job.status === 'cancelled' ? 'Abgebrochen' : job.status === 'succeeded' ? 'Abgeschlossen' : 'Fehlgeschlagen';
              return (
                <div key={job.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-[#090B10] border border-white/[0.06] p-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{scene?.title || job.sceneId || 'Wan-Auftrag'}</p>
                    <p className="text-[10px] text-slate-400">{statusLabel} · {job.createdAt ? new Date(job.createdAt).toLocaleString('de-DE') : 'Zeitpunkt unbekannt'} · {job.id}</p>
                    {job.status === 'failed' && job.error && <p className="text-[10px] text-rose-300">{job.error}</p>}
                    {(job.status === 'cancelled' || job.status === 'cancel_requested') && job.cancelReason && <p className="text-[10px] text-slate-400">{job.cancelReason}</p>}
                  </div>
                  {(job.status === 'queued' || job.status === 'running') && (
                    <button type="button" disabled={cancellingWanJobId === job.id} onClick={() => void cancelWanJob(job)} className="min-h-[36px] px-3 rounded-lg bg-rose-500/10 text-rose-300 text-[11px] disabled:opacity-50">
                      {cancellingWanJobId === job.id ? 'Abbruch läuft…' : 'Auftrag abbrechen'}
                    </button>
                  )}
                  {job.status === 'succeeded' && scene && (
                    <button type="button" disabled={wanBusy} onClick={() => {
                      setWanBusy(true);
                      const projectId = currentProject?.id;
                      const generation = activeProjectGenerationRef.current;
                      if (!projectId) { setWanBusy(false); return; }
                      void restoreWanJobVideo(job, scene)
                        .catch((restoreError) => { if (ownsProjectOperation(projectId, generation)) setVideoHistoryError(restoreError instanceof Error ? restoreError.message : 'Wan-Clip konnte nicht archiviert werden.'); })
                        .finally(() => { if (ownsProjectOperation(projectId, generation)) setWanBusy(false); });
                    }} className="min-h-[36px] px-3 rounded-lg bg-violet-500/15 text-violet-200 text-[11px] disabled:opacity-50">
                      Clip wiederherstellen
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {scenes.map((scene) => (
            <div
              key={scene.id}
              className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 flex flex-col sm:flex-row gap-4"
            >
              <div className="w-full sm:w-36 aspect-video rounded-xl overflow-hidden bg-[#090B10] border border-white/[0.07] shrink-0">
                {scene.videoUrl ? (
                  <video src={scene.videoUrl} controls playsInline preload="none" className="w-full h-full object-contain" />
                ) : scene.imageUrl ? (
                  <img
                    src={scene.imageUrl}
                    alt={scene.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ProceduralSceneThumbnail scene={scene} />
                )}
              </div>

              <div className="flex-1 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-400">
                      Szene {scene.index} · {scene.location}
                    </p>
                    <h3 className="text-sm font-semibold text-white">{scene.title}</h3>
                  </div>
                  <span className="text-xs font-mono text-slate-300 tabular-nums">
                    {scene.durationSec}s
                  </span>
                </div>

                <p className="text-xs text-slate-300 line-clamp-2">{scene.subtitleText}</p>
                {scene.videoUrl && <p className="text-[10px] font-semibold text-emerald-300">VIDEOCLIP ZUGEORDNET · Dekodierung beim Export noch zu prüfen</p>}
                <p className="text-[10px] text-slate-500">ZeroGPU: anonymer, kontingentbegrenzter Zugang. Live-Inferenz noch nicht abgenommen.</p>

                {currentProject && scenesOwnerProjectId === currentProject.id && (
                  <div className="space-y-2">
                    {canEnableEnsemble(scene) && <div className="space-y-1">
                      <p className="text-xs text-slate-300">Lokale 3D-Zweifiguren-Regie (gespeicherte Besetzung)</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={!timelineConfirmed||importingClip||rendering||planningVoice} onClick={()=>void enableEnsemble(scene,'dialog')} className="min-h-[44px] rounded-lg bg-emerald-700 px-3 text-xs text-white disabled:opacity-40">Dialogbühne</button>
                        <button type="button" disabled={!timelineConfirmed||importingClip||rendering||planningVoice} onClick={()=>void enableEnsemble(scene,'begegnung')} className="min-h-[44px] rounded-lg bg-emerald-700 px-3 text-xs text-white disabled:opacity-40">Begegnung</button>
                        {ensemblePrompt(scene,'kontakt')&&<button type="button" disabled={!timelineConfirmed||importingClip||rendering||planningVoice} onClick={()=>void enableEnsemble(scene,'kontakt')} className="min-h-[44px] rounded-lg bg-emerald-700 px-3 text-xs text-white disabled:opacity-40">Handkontakt</button>}
                      </div>
                      <p className="text-[10px] text-slate-400">Keine KI-Aufträge. Vorhandene Szenenmedien werden nicht ersetzt.</p>
                    </div>}
                    {canImportMotion(scene) && canSelectLocalCharacterMotion(scene, resolveNarrativeAction) &&
                      <div className="space-y-1">
                        <button type="button" disabled={!timelineConfirmed || importingClip || rendering || planningVoice}
                          onClick={() => void handleAutoLocalCharacterMotion(scene)}
                          className="min-h-[44px] rounded-lg bg-emerald-700 px-3 text-xs text-white disabled:opacity-40">Lokale Bewegung automatisch ergänzen</button>
                        <p className="text-[10px] text-slate-400">Passende Bewegungsdaten derselben Figur im aktuellen Film oder vorhandene lokale Choreografie. Keine KI-Anfrage.</p>
                      </div>}
                    {currentProject && canAuthorBodyKeys(scene,currentProject) && <BodyKeyframeEditor key={`${currentProject.id}:${scene.id}:${scene.videoPrompt}`} scene={scene} project={currentProject}
                      disabled={!timelineConfirmed||importingClip||rendering||planningVoice||wanBusy||montageRendering}
                      onApply={draft=>void handleAuthoredBodyKeys(scene,draft)}/>}
                    {canImportMotion(scene) && <label className="block text-xs text-slate-300">
                      BVH-Bewegungsdaten importieren (lokale Einzelfigur, max. 512 KiB)
                      <input type="file" accept=".bvh" disabled={!timelineConfirmed || importingClip || rendering || planningVoice}
                        onChange={event => {
                          const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
                          void handleImportMotion(scene, file);
                        }}
                        className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-700 file:px-3 file:py-2 file:text-white" />
                      <span className="block text-[10px] text-slate-400">Nur eigene oder freigegebene Bewegungsdaten. Bis zu 240 kompakte Bewegungs-Keyframes werden als Szenenregie gespeichert. Dialog/Reaktion: Originaltempo, soweit die Schnittdauer reicht, mit weichen Zwischenposen; Gehen bleibt auf die Szene skaliert. Bei späterer KI-Produktion können die Daten Teil des Prompts sein.</span>
                    </label>}
                    <label className="block text-xs text-slate-400">
                      Vorhandenen Videoclip zu dieser Szene hinzufügen (MP4/WebM, max. 100 MB)
                      <input type="file" accept="video/mp4,video/webm,.mp4,.webm"
                        disabled={!timelineConfirmed || importingClip || rendering || planningVoice}
                        onChange={event => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = '';
                          void handleImportSceneClip(scene.id, file);
                        }}
                        className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#2563EB] file:px-3 file:py-2 file:text-white" />
                    </label>
                    <button type="button" disabled={!timelineConfirmed || importingClip || rendering || planningVoice}
                      onClick={() => void handleImportSceneClip(scene.id, undefined, zeroGpuModel)}
                      className="min-h-[44px] w-full rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white disabled:opacity-40">
                      {zeroGpuModel === 'sadtalker' ? 'SadTalker · Sprachportrait anfordern' : zeroGpuModel === 'ltx25audio' ? 'LTX · audiogesteuerten Clip anfordern' : '3 s KI-Clip kostenlos anfordern'}
                    </button>
                    <p className="text-[11px] text-slate-400">Übermittelt Prompt, eingebettetes Bild und bei Audiomodellen die vollständige WAV-Sprachaufnahme an den öffentlichen Space. SadTalker: maximal 2 Sekunden PCM-WAV. LTX Audio: 1–10 Sekunden hörbare PCM-WAV, Startbild erforderlich. Bei fehlender ZeroGPU- oder API-Bestätigung wird nichts hochgeladen. Keine privaten Daten hochladen. Kurze Clips können im Schnitt wiederholt werden; Lippensynchronisation ist nicht bestätigt.</p>
                    {importingClip && <p role="status" className="text-xs text-slate-400">Clip wird angefordert oder archiviert…</p>}
                    {(['image', 'audio'] as const).map((kind) => {
                      const assets = currentProject.assets.filter((asset) => asset.type === kind && asset.url && !asset.url.startsWith('blob:'));
                      const field = kind === 'image' ? 'imageUrl' : 'audioDataUrl';
                      return (
                        <label key={kind} className="block text-xs text-slate-400">
                          {kind === 'image' ? 'Projektbild zuordnen' : 'Projekt-Voiceover zuordnen'}
                          <select
                            value={assets.find((asset) => asset.url === scene[field])?.id ?? ''}
                            disabled={rendering || !assets.length}
                            onChange={(event) => {
                              const asset = assets.find((item) => item.id === event.target.value);
                              if (!asset || activeProjectIdRef.current !== currentProject.id) return;
                              setScenes((previous) => previous.map((item) => item.id === scene.id
                                ? { ...item, [field]: asset.url,
                                  voiceover: kind === 'image' ? item.voiceover : asset.sourceText && asset.modelId
                                    ? { modelId: asset.modelId, sourceText: asset.sourceText } : undefined,
                                  status: (kind === 'image' ? item.audioDataUrl : item.imageUrl) ? 'Szenenbereit' : kind === 'image' ? 'Bild bereit' : 'Audio bereit' }
                                : item));
                            }}
                            className="mt-1 w-full min-h-[44px] rounded-lg bg-[#090B10] border border-white/10 px-2 text-base sm:text-xs text-slate-200"
                          >
                            <option value="" disabled>{assets.length ? 'Medium auswählen' : 'Keine gespeicherten Medien'}</option>
                            {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
                          </select>
                        </label>
                      );
                    })}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <select
                    value={scene.cameraMovement}
                    onChange={(e) =>
                      updateCamera(scene.id, e.target.value as FilmScene['cameraMovement'])
                    }
                    className="min-h-[38px] bg-[#090B10] border border-white/[0.1] rounded-lg px-2.5 text-xs text-slate-200"
                  >
                    <option value="Langsamer Zoom-In">Langsamer Zoom-In</option>
                    <option value="Sanfter Zoom-Out">Sanfter Zoom-Out</option>
                    <option value="Schwenk Links">Schwenk Links</option>
                    <option value="Schwenk Rechts">Schwenk Rechts</option>
                    <option value="Vertikaler Tilt">Vertikaler Tilt</option>
                    <option value="Statisch">Statisch</option>
                  </select>

                  <div className="flex items-center gap-2 bg-[#090B10] border border-white/[0.1] rounded-lg px-2.5">
                    <span className="text-[11px] text-slate-400">Dauer:</span>
                    <input
                      type="number"
                      min={3}
                      max={MAX_VIDEO_DURATION_SEC}
                      value={scene.durationSec}
                      onChange={(e) => updateSceneDuration(scene.id, Number(e.target.value))}
                      className="w-full bg-transparent text-xs font-mono text-white focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Export & Player */}
        <div className="lg:col-span-5 bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4 h-fit">
          <h2 className="text-base font-semibold text-white">Video-Export & Qualitätsprüfung</h2>
          {currentProject && scenesOwnerProjectId === currentProject.id && (
            <section aria-label="Produktionsübersicht" className="space-y-2 rounded-xl bg-[#090B10] border border-white/[0.08] p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-white">Produktionsübersicht</h3>
                <span className="text-xs text-slate-400">{mediaSummary.scenes} Szenen · {mediaSummary.durationSec}s / 1200s</span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-xs text-slate-300">
                <div><dt className="text-slate-500">Szenenbilder</dt><dd>{mediaSummary.images} / {mediaSummary.scenes}</dd></div>
                <div><dt className="text-slate-500">Szenenclips</dt><dd>{mediaSummary.clips} / {mediaSummary.scenes}</dd></div>
                <div><dt className="text-slate-500">Lokales Storyboard</dt><dd>{mediaSummary.storyboard} Szenen</dd></div>
                <div><dt className="text-slate-500">Sprecheraufnahmen</dt><dd>{mediaSummary.voices} / {mediaSummary.scenes}{includeVoiceovers ? '' : ' · aus'}</dd></div>
                <div><dt className="text-slate-500">Untertiteltexte</dt><dd>{mediaSummary.subtitles} / {mediaSummary.scenes}{burnSubtitles ? '' : ' · nur SRT'}</dd></div>
                <div><dt className="text-slate-500">Soundtrack</dt><dd>{selectedAudioUrl ? 'Ausgewählt' : 'Ohne Musik'}</dd></div>
              </dl>
              <p className="text-[11px] text-slate-400">{timelineConfirmed ? 'Timeline bestätigt' : 'Speicherung ausstehend'} · Medienreferenzen, noch keine Decoderprüfung</p>
            </section>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setAspectRatio('16:9')}
              className={`min-h-[42px] rounded-xl text-xs font-medium border transition-colors ${
                aspectRatio === '16:9'
                  ? 'bg-[#2563EB] border-[#2563EB] text-white'
                  : 'bg-[#090B10] border-white/[0.1] text-slate-300'
              }`}
            >
              16:9 Widescreen
            </button>
            <button
              onClick={() => setAspectRatio('9:16')}
              className={`min-h-[42px] rounded-xl text-xs font-medium border transition-colors ${
                aspectRatio === '9:16'
                  ? 'bg-[#2563EB] border-[#2563EB] text-white'
                  : 'bg-[#090B10] border-white/[0.1] text-slate-300'
              }`}
            >
              9:16 iPhone 16 Pro Max
            </button>
          </div>

          <div className="space-y-2">
            <label className="text-xs text-slate-400 inline-flex items-center gap-1.5">
              <Music className="w-3.5 h-3.5" />
              Soundtrack-Audiospur (Music Studio / Projekt)
            </label>
            <select
              value={selectedAudioUrl}
              onChange={(e) => setSelectedAudioUrl(e.target.value)}
              className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-slate-200"
            >
              <option value="">Ohne Musik-Spur</option>
              {projectSoundtrack && (
                <option value={projectSoundtrack.url}>Music Studio: {projectSoundtrack.title}</option>
              )}
              {projectAudioAssets.map((a) => (
                <option key={a.id} value={a.url}>
                  Projekt-Asset: {a.title}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[36px] cursor-pointer">
            <input
              type="checkbox"
              checked={includeVoiceovers}
              onChange={(e) => setIncludeVoiceovers(e.target.checked)}
              className="rounded bg-[#090B10] border-white/20"
            />
            Szenen-Voiceover einmischen ({hasVoiceoverCount} / {scenes.length} Szenen vertont)
          </label>

          <button type="button" onClick={() => void handlePrepareProduction()}
            disabled={importingClip || planningVoice || rendering || exceedsLimit || !scenes.length || !currentProject || scenesOwnerProjectId !== currentProject.id}
            className="w-full min-h-[48px] rounded-xl bg-[#2563EB]/15 border border-[#2563EB]/40 text-xs font-semibold text-sky-200 disabled:opacity-50">
            {planningVoice ? 'Medien und Szenenzeiten werden geprüft…' : 'Produktion automatisch vorbereiten'}
          </button>
          {!!voicePlanNotice.length && (
            <ul role="status" className="space-y-1 text-xs text-slate-300">
              {voicePlanNotice.map((notice, index) => <li key={index}>{notice}</li>)}
            </ul>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[36px] cursor-pointer">
            <input
              type="checkbox"
              checked={burnSubtitles}
              onChange={(e) => setBurnSubtitles(e.target.checked)}
              className="rounded bg-[#090B10] border-white/20"
            />
            Deutsche Untertitel direkt in das Video einbrennen
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300 min-h-[36px] cursor-pointer">
            <input type="checkbox" checked={allowOwnServerCpuMp4} disabled={rendering} onChange={(event) => setAllowOwnServerCpuMp4(event.target.checked)} />
            Wenn natives H.264/AAC nicht bereitsteht: 720p-Ersatzexport über eigenen ZERO-CPU-Server erlauben (temporärer Filmtransfer, max. 120 s / 32 MiB, nur wenn freigegeben)
          </label>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          {rendering && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-slate-300">
                <span>{progress.label}</span>
                <span className="font-mono">{progress.pct}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#090B10] overflow-hidden">
                <div
                  className="h-full bg-[#2563EB] transition-all"
                  style={{ width: `${progress.pct}%` }}
                />
              </div>
            </div>
          )}

          {currentProject && !timelineConfirmed && (
            <div role="status" className="space-y-2 text-xs text-amber-300">
              <p>{timelineSaveError || 'Szenenänderungen werden gespeichert. Der MP4-Export wartet auf Bestätigung.'}</p>
              {timelineSaveError && (
                <button type="button" onClick={() => setSaveAttempt(value => value + 1)}
                  disabled={rendering || planningVoice}
                  className="w-full min-h-[44px] rounded-lg border border-amber-400/30">
                  Speicherung erneut versuchen
                </button>
              )}
            </div>
          )}
          <button
            onClick={handleExportVideo}
            disabled={importingClip || rendering || planningVoice || exceedsLimit || !scenes.length || !timelineConfirmed}
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            {rendering ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {rendering
              ? recoveringExport ? 'MP4-Sicherung wird geprüft …' : savingExport ? 'MP4 wird lokal gesichert …' : `Rendere (${totalDuration}s)...`
              : `Video rendern (${totalDuration}s · 0 €)`}
          </button>

          <button type="button" onClick={() => void handleRestoreCompletedMp4('video-studio')}
            disabled={!currentProject?.ownerId || !timelineConfirmed || importingClip || rendering || planningVoice || montageRendering || wanBusy}
            className="w-full min-h-[44px] rounded-xl border border-white/[0.12] text-sm text-slate-200 disabled:opacity-50">
            Video-Studio-MP4 öffnen (ohne Neurendern)
          </button>
          <button type="button" onClick={() => void handleRestoreCompletedMp4('director')}
            disabled={!currentProject?.ownerId || !timelineConfirmed || importingClip || rendering || planningVoice || montageRendering || wanBusy}
            className="w-full min-h-[44px] rounded-xl border border-white/[0.12] text-sm text-slate-200 disabled:opacity-50">
            Film-Director-MP4 öffnen (ohne Neurendern)
          </button>
          <p className="text-[11px] text-slate-400">Je Studio bleibt nur die letzte geprüfte MP4 im privaten Browserspeicher. Neue Exporte desselben Studios ersetzen sie; Abmeldung oder Browserbereinigung können sie entfernen.</p>
          {result && !resultIsCurrent && <p role="status" className="text-xs text-amber-300">Produktion geändert. Bitte Video erneut rendern oder eine passende lokale Sicherung öffnen.</p>}
          {result && resultIsCurrent && (
            <div className="space-y-3 pt-3 border-t border-white/[0.08]">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  <Film className="w-3.5 h-3.5" />
                  {resultIsRecovered ? 'Gespeicherte MP4' : 'Export fertig'} ({result.durationSec}s)
                </span>
                <span className="font-mono">
                  {(result.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                </span>
              </div>
              <p role="status" className={`text-xs ${exportCheckpointSaved ? 'text-emerald-300' : 'text-amber-300'}`}>
                {exportCheckpointSaved ? 'MP4 im privaten Browserspeicher bestätigt. Dieselbe Projektversion kann ohne Neurendern geöffnet werden.' : 'Lokale MP4-Sicherung nicht bestätigt. Bitte Datei herunterladen oder die Sicherung erneut versuchen.'}
              </p>
              {!exportCheckpointSaved && !resultIsRecovered && currentProject?.ownerId && <button type="button"
                disabled={rendering || importingClip || planningVoice || montageRendering || wanBusy} onClick={() => void handleRetryExportCheckpoint()}
                className="w-full min-h-[44px] rounded-xl border border-white/[0.12] text-xs text-slate-200 disabled:opacity-50">
                MP4-Sicherung erneut versuchen (ohne Neurendern)
              </button>}
              {result.sourceAudioProvenance && <p className="text-xs text-slate-400">
                {resultIsRecovered ? 'Historische Audio-Prüfsummen (heutige Quellen nicht erneut geprüft)' : 'Audio-Quellen geprüft'}: {result.sourceAudioProvenance.voices.length} Sprecheraufnahmen · {result.sourceAudioProvenance.music ? '1 Musikspur' : 'keine Musikspur'} (SHA-256).
              </p>}
              {!!result.mediaWarnings?.length && (
                <ul role="status" className="space-y-1 text-xs text-amber-300">
                  {result.mediaWarnings.map((warning, index) => <li key={index}>{warning}</li>)}
                </ul>
              )}
              <video
                preload="metadata"
                src={result.videoUrl}
                controls
                playsInline
                className="w-full rounded-xl bg-black border border-white/[0.08]"
              />
              {result.subtitleSrt && (
                <SubtitleDownloadButton key={result.videoUrl} srt={result.subtitleSrt} projectTitle={currentProject?.title || 'ZERO Film'} />
              )}
              <button
                type="button"
                onClick={() => void handleShareVideo()}
                className="w-full min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] border border-[#2563EB] text-xs font-semibold text-white inline-flex items-center justify-center gap-2"
              >
                <Share2 className="w-4 h-4" />
                Auf dem iPhone teilen oder sichern
              </button>
              <button type="button" onClick={() => void handleShareVideo(true)}
                className="w-full min-h-[44px] rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                Videodatei herunterladen
              </button>
              {exportHandoffMessage && <p role="status" className="text-xs text-slate-400">{exportHandoffMessage}</p>}
            </div>
          )}
        </div>
      </div>
      </fieldset>
    </div>
  );
}
