import { mergeStudioProjectCreation, mergeStudioProjectUpdate } from './lib/projectRevision.ts';
import { LocalArtifactShelf } from './src/zero/studio/localArtifactShelf.ts';
import { findMontageResumeProject } from './src/zero/studio/projectMontage.ts';
import { StudioFusionProvider, LocalArtifactShelfPanel } from './src/zero/workspace/StudioFusion.tsx';
import { videoExportCheckpoint, videoStudioExportCheckpoint } from './lib/videoExportCheckpoint.ts';
import { StudioPane } from './src/zero/workspace/StudioPane.tsx';
import { createKernelTasks, reduceKernelTasks, KernelSessionEpoch, reportOwnedTask, type TaskSource } from './src/zero/kernel/taskRegistry.ts';
import { TaskCenter } from './src/zero/workspace/TaskCenter.tsx';
import type { GoalDestination } from './src/zero/intelligence/goalRouter.ts';
import type { GoalHandoff } from './src/zero/workspace/useGoalHandoff.ts';
import { canResumeWorkspaceFilm, type WorkspaceFilmStart } from './src/zero/workspace/workspaceFilmRun.ts';
import { WEBGPU_PENDING_EVENT } from './lib/webgpuPendingModels.ts';
import { getPendingWebGPULocalModelIds } from './lib/webgpuLocalModel.ts';
import { lazy, useCallback, useEffect, useMemo, useRef, useState, useReducer, type FormEvent } from 'react';
import {
  Cpu,
  Database,
  Film,
  FolderKanban,
  Home,
  LayoutGrid,
  Loader2,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { apiRequest } from './lib/api.ts';
import { clearRememberedFilmProject, clearStudioSession, localPreviewVersion, sessionStorageOrUndefined, restoreRememberedFilmProject, retainVisitedStudio, shouldKeepStudioMounted, type StudioTask } from './lib/studioSession.ts';
import { ObjectUrlLease } from './lib/objectUrlLease.ts';
import { filmProgressStorage, readFilmProgressObservation, saveFilmProgressObservation } from './lib/filmProgressCheckpoint.ts';
import { readProjectVideoPlaybackSnapshot, shouldOpenVideoStudioForPlaybackSnapshot } from './lib/projectVideoPlayback.ts';
import type {
  AutomationRun,
  BackupConfigState,
  BudgetGuardState,
  CharacterProfile,
  ChatMessage,
  DevelopmentPhase,
  IstZustandItem,
  MemoryEntry,
  ModelDefinition,
  NavigationTab,
  ProjectAsset,
  StudioProject,
  SystemBackupMeta,
} from './types/zero.ts';
const HomeView = lazy(() => import('./components/HomeView.tsx').then((module) => ({ default: module.HomeView })));
const CreateView = lazy(() => import('./components/CreateView.tsx').then((module) => ({ default: module.CreateView })));
const BrainView = lazy(() => import('./components/BrainView.tsx').then((module) => ({ default: module.BrainView })));
const ModelHubView = lazy(() => import('./components/ModelHubView.tsx').then((module) => ({ default: module.ModelHubView })));
const ImageStudioView = lazy(() => import('./components/ImageStudioView.tsx').then((module) => ({ default: module.ImageStudioView })));
const VideoStudioView = lazy(() => import('./components/VideoStudioView.tsx').then((module) => ({ default: module.VideoStudioView })));
const AudioStudioView = lazy(() => import('./components/AudioStudioView.tsx').then((module) => ({ default: module.AudioStudioView })));
const MusicStudioView = lazy(() => import('./components/MusicStudioView.tsx').then((module) => ({ default: module.MusicStudioView })));
const FilmDirectorView = lazy(() => import('./components/FilmDirectorView.tsx').then((module) => ({ default: module.FilmDirectorView })));
const ProjectsCharactersView = lazy(() => import('./components/ProjectsCharactersView.tsx').then((module) => ({ default: module.ProjectsCharactersView })));
const MemoryView = lazy(() => import('./components/MemoryView.tsx').then((module) => ({ default: module.MemoryView })));
const SettingsView = lazy(() => import('./components/SettingsView.tsx').then((module) => ({ default: module.SettingsView })));


interface NavItem {
  id: NavigationTab;
  label: string;
  icon: typeof Home;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'ÜBERSICHT', icon: Home },
  { id: 'create', label: 'ERSTELLEN', icon: Sparkles },
  { id: 'projects', label: 'PROJEKTE', icon: FolderKanban },
  { id: 'models', label: 'MODEL HUB', icon: Cpu },
  { id: 'memory', label: 'BIBLIOTHEK', icon: Database },
  { id: 'settings', label: 'EINSTELLUNGEN', icon: Settings },
];

function readSavedVideoPlayback() {
  try {
    const storage = sessionStorageOrUndefined();
    return storage ? readProjectVideoPlaybackSnapshot(storage) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [previewVersion] = useState(localPreviewVersion);
  const [activeTab, setActiveTab] = useState<NavigationTab>(() =>
    shouldOpenVideoStudioForPlaybackSnapshot(readSavedVideoPlayback()) ? 'video' :
      previewVersion && window.location.pathname === '/studio/film' ? 'director' : 'home');
  // Mount expensive workspaces only after their first visit. Hide them on
  // navigation rather than destroying their active workers and drafts.
  const [visitedStudios, setVisitedStudios] = useState<NavigationTab[]>([activeTab]);
  const [kernelTasks, dispatchTask] = useReducer(reduceKernelTasks, undefined, () => createKernelTasks(getPendingWebGPULocalModelIds().length));
  const taskEpoch = useRef(new KernelSessionEpoch());
  const taskTicket = taskEpoch.current.capture();
  const artifactShelf = useMemo(() => new LocalArtifactShelf(() => taskEpoch.current.isCurrent(taskTicket)), [taskTicket]);
  const artifactShelfRef = useRef(artifactShelf);
  artifactShelfRef.current = artifactShelf;
  const setLocalTask = useCallback((task: StudioTask | null) => { reportOwnedTask(taskEpoch.current, taskTicket, dispatchTask, 'local', task); }, [taskTicket]);
  const setMontageTask = useCallback((task: StudioTask | null) => { reportOwnedTask(taskEpoch.current, taskTicket, dispatchTask, 'montage', task); }, [taskTicket]);
  const setFilmTask = useCallback((task: StudioTask | null) => {
    if (!reportOwnedTask(taskEpoch.current, taskTicket, dispatchTask, 'director', task)) return;
    if (task?.checkpoint && task.history?.length && task.checkpoint.projectId === task.projectId) {
      saveFilmProgressObservation(filmProgressStorage(), task.checkpoint, task.history);
    }
  }, [taskTicket]);
  const setModelTask = useCallback((task: StudioTask | null) => { reportOwnedTask(taskEpoch.current, taskTicket, dispatchTask, 'models', task); }, [taskTicket]);
  const setBrainTask = useCallback((task: StudioTask | null) => { reportOwnedTask(taskEpoch.current, taskTicket, dispatchTask, 'brain', task); }, [taskTicket]);
  const setMusicTask = useCallback((task: StudioTask | null) => { reportOwnedTask(taskEpoch.current, taskTicket, dispatchTask, 'music', task); }, [taskTicket]);
  const [goalRequest, setGoalRequest] = useState<(GoalHandoff & { destination: GoalDestination }) | null>(null);
  const goalSequence = useRef(0);
  const [goalNotice, setGoalNotice] = useState('');
  const workspaceFilmStartRef = useRef<WorkspaceFilmStart | null>(null);
  const [workspaceFilmReady, setWorkspaceFilmReady] = useState(false);
  useEffect(() => {
    const refresh = () => {
      const count = getPendingWebGPULocalModelIds().length;
      dispatchTask({ type: 'pending-models', count });
    };
    window.addEventListener(WEBGPU_PENDING_EVENT, refresh);
    window.addEventListener('pageshow', refresh);
    return () => { window.removeEventListener(WEBGPU_PENDING_EVENT, refresh); window.removeEventListener('pageshow', refresh); };
  }, []);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [cloudflareAccess, setCloudflareAccess] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [showIosInstallHint, setShowIosInstallHint] = useState(false);

  const [models, setModels] = useState<ModelDefinition[]>([]);
  const [budgetGuard, setBudgetGuard] = useState<BudgetGuardState | null>(null);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const deletedProjectIds = useRef(new Set<string>());
  const [montageOpenRequest, setMontageOpenRequest] = useState<{ projectId: string }>();
  const liveMontageTask = kernelTasks.montage;
  const montageResumeProject = useMemo(() => !liveMontageTask || liveMontageTask.state === 'interrupted'
    ? findMontageResumeProject(sessionStorageOrUndefined(), projects) : undefined, [projects, activeTab, liveMontageTask]);
  const visibleTasks = montageResumeProject ? {
    ...kernelTasks, montage: { state: 'interrupted' as const, label: liveMontageTask?.label ?? 'Gesicherter Schnitt verfügbar · Quellen prüfen', percent: 0, projectId: montageResumeProject },
  } : kernelTasks;
  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [directorIdea, setDirectorIdea] = useState<string | undefined>(undefined);
  const [directorProjectRequest, setDirectorProjectRequest] = useState<{ projectId: string; keepCurrentEpisode?: boolean } | null>(null);
  const [automationRuns, setAutomationRuns] = useState<AutomationRun[]>([]);
  const [backups, setBackups] = useState<SystemBackupMeta[]>([]);
  const [backupConfig, setBackupConfig] = useState<BackupConfigState>({
    currentVersion: '1.1.0',
    autoZipOnChange: true,
    lastVerifiedAt: null,
    zipBackups: [],
    changelogHistory: [],
  });
  const [excludedSecrets, setExcludedSecrets] = useState<string[]>([]);
  const [istZustand, setIstZustand] = useState<IstZustandItem[]>([]);
  const [roadmap, setRoadmap] = useState<DevelopmentPhase[]>([]);
  const [videoProjectId, setVideoProjectId] = useState<string | undefined>(undefined);
  const [audioAssetToLoad, setAudioAssetToLoad] = useState<ProjectAsset | null>(null);
  const [videoSoundtrack, setVideoSoundtrack] = useState<{ projectId: string; url: string; title: string } | null>(
    null
  );
  const videoSoundtrackLeaseRef = useRef(new ObjectUrlLease());

  useEffect(() => {
    const url = videoSoundtrack?.url;
    if (!url) return;
    videoSoundtrackLeaseRef.current.adopt(url);
    return () => {
      videoSoundtrackLeaseRef.current.release(url);
    };
  }, [videoSoundtrack?.url]);


  useEffect(() => {
    const onSessionExpired = () => {
      artifactShelfRef.current.close();
      clearStudioSession(sessionStorageOrUndefined());
      clearRememberedFilmProject();
      taskEpoch.current.invalidate();
      deletedProjectIds.current.clear();
      setProjects([]);
      setVideoSoundtrack(null);
      setVideoProjectId(undefined);
      setAudioAssetToLoad(null);
      dispatchTask({ type: 'reset' });
      goalSequence.current++;
      setGoalRequest(null);
      setGoalNotice('');
      setVisitedStudios([]);
      setActiveTab('home');
      setDirectorIdea(undefined);
      setDirectorProjectRequest(null);
      setAuthRequired(true);
      setLoading(false);
      setAuthStatusLoading(false);
    };
    window.addEventListener('zero:session-expired', onSessionExpired);
    return () => window.removeEventListener('zero:session-expired', onSessionExpired);
  }, []);

  useEffect(() => {
    const userAgent = window.navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/i.test(userAgent);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setShowIosInstallHint(isIos && !isStandalone);
  }, []);

  const loadAllData = useCallback(async (restoreVideoAfterLogin = false) => {
    const ticket = taskEpoch.current.capture();
    setLoading(true);
    setLoadError(null);
    try {
      const [modelsRes, projRes, charRes, memRes, brainRes, autoRes, auditRes, zipRes] =
        await Promise.all([
          apiRequest<{ models: ModelDefinition[]; budgetGuard: BudgetGuardState }>('/api/models'),
          apiRequest<{ projects: StudioProject[] }>('/api/projects'),
          apiRequest<{ characters: CharacterProfile[] }>('/api/characters'),
          apiRequest<{ memories: MemoryEntry[] }>('/api/memory'),
          apiRequest<{ messages: ChatMessage[] }>('/api/brain/history'),
          apiRequest<{ runs: AutomationRun[] }>('/api/automation'),
          apiRequest<{
            istZustand: IstZustandItem[];
            roadmap: DevelopmentPhase[];
            budgetGuard: BudgetGuardState;
            backups: SystemBackupMeta[];
          }>('/api/system/audit'),
          apiRequest<
            BackupConfigState & {
              totalStorageBytes: number;
              excludedSecrets: string[];
            }
          >('/api/system/zip-backups'),
        ]);

      if (!taskEpoch.current.isCurrent(ticket)) return;
      setModels(modelsRes.models);
      setBudgetGuard(auditRes.budgetGuard);
      setProjects(previous => taskEpoch.current.isCurrent(ticket) ? projRes.projects.filter(project => !deletedProjectIds.current.has(project.id)) : previous);
      if (restoreVideoAfterLogin) {
        const playback = readSavedVideoPlayback();
        if (playback && projRes.projects.some(project => project.id === playback.projectId)) {
          setActiveTab('video');
          setVisitedStudios(previous => retainVisitedStudio(previous, 'video'));
        }
      }
      const pendingModels = getPendingWebGPULocalModelIds().length;
      if (pendingModels) dispatchTask({ type: 'pending-models', count: pendingModels });
      const recovered = restoreRememberedFilmProject(projRes.projects.map(project => project.id));
      if (recovered) {
        const project = projRes.projects.find(item => item.id === recovered);
        const history = project?.ownerId ? readFilmProgressObservation(filmProgressStorage(), { projectId: recovered, ownerId: project.ownerId }) : [];
        dispatchTask({ type: 'recover-film', projectId: recovered, history });
      }
      setCharacters(charRes.characters);
      setMemories(memRes.memories);
      setChatMessages(brainRes.messages);
      setAutomationRuns(autoRes.runs);
      setBackups(auditRes.backups);
      setIstZustand(auditRes.istZustand);
      setRoadmap(auditRes.roadmap);
      setBackupConfig({
        currentVersion: zipRes.currentVersion,
        autoZipOnChange: zipRes.autoZipOnChange,
        lastVerifiedAt: zipRes.lastVerifiedAt,
        zipBackups: zipRes.zipBackups,
        changelogHistory: zipRes.changelogHistory,
      });
      setExcludedSecrets(zipRes.excludedSecrets ?? []);
    } catch (err) {
      if (!taskEpoch.current.isCurrent(ticket)) return;
      const message = err instanceof Error ? err.message : 'Backend konnte nicht geladen werden.';
      if (message.includes('401') || message.includes('Anmeldung erforderlich')) {
        setAuthRequired(true);
        setLoadError(null);
      } else {
        setLoadError(message);
      }
    } finally {
      if (taskEpoch.current.isCurrent(ticket)) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setAuthStatusLoading(true);
      try {
        const status = await apiRequest<{
          required: boolean;
          configured: boolean;
          authenticated: boolean;
          access?: 'cloudflare';
        }>('/api/auth/status');
        if (cancelled) return;
        setCloudflareAccess(status.access === 'cloudflare');
        setAuthEnabled(status.required);
        setAuthConfigured(status.configured);
        if (status.required && (!status.configured || !status.authenticated)) {
          setAuthRequired(true);
          setLoading(false);
          return;
        }
        await loadAllData();
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Backend konnte nicht geladen werden.');
          setLoading(false);
        }
      } finally {
        if (!cancelled) setAuthStatusLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAllData]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password: authPassword }),
      });
      const status = await apiRequest<{ authenticated: boolean }>('/api/auth/status');
      if (!status.authenticated) throw new Error('Anmeldung konnte nicht bestätigt werden.');
      videoExportCheckpoint.enable();
      videoStudioExportCheckpoint.enable();
      setAuthRequired(false);
      setAuthPassword('');
      await loadAllData(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    artifactShelfRef.current.close();
    // Block queued checkpoint writes immediately; cleanup is best effort.
    void videoExportCheckpoint.disableAndClear();
    void videoStudioExportCheckpoint.disableAndClear();
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      clearStudioSession(sessionStorageOrUndefined());
      clearRememberedFilmProject();
      taskEpoch.current.invalidate();
      deletedProjectIds.current.clear();
      setProjects([]);
      setVideoSoundtrack(null);
      setVideoProjectId(undefined);
      setAudioAssetToLoad(null);
      dispatchTask({ type: 'reset' });
      goalSequence.current++;
      setGoalRequest(null);
      setGoalNotice('');
      setVisitedStudios([]);
      setActiveTab('home');
      setDirectorIdea(undefined);
      setDirectorProjectRequest(null);
      setAuthRequired(true);
      setAuthPassword('');
      setMobileSheetOpen(false);
      setLoading(false);
      if (cloudflareAccess) window.location.replace('/cdn-cgi/access/logout');
    }
  }

  function navigateTo(tab: NavigationTab) {
    if (tab !== 'video') setMontageOpenRequest(undefined);
    goalSequence.current++;
    setGoalRequest(null);
    setGoalNotice('');
    setActiveTab(tab);
    setVisitedStudios(previous => retainVisitedStudio(previous, tab));
    setMobileSheetOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openTask(source: TaskSource, resumeProjectId?: string) {
    if (source === 'montage' && resumeProjectId && resumeProjectId === findMontageResumeProject(sessionStorageOrUndefined(), projects)) {
      setVideoProjectId(resumeProjectId);
      setMontageOpenRequest({ projectId: resumeProjectId });
    }
    if (source === 'director' && resumeProjectId && kernelTasks.director?.state === 'interrupted' &&
        kernelTasks.director.projectId === resumeProjectId && projects.some(project => project.id === resumeProjectId)) {
      setDirectorIdea(undefined);
      setDirectorProjectRequest({ projectId: resumeProjectId, keepCurrentEpisode: true });
    }
    navigateTo(source === 'local' ? 'brain' : source === 'montage' ? 'video' : source);
  }

  function startWorkspaceFilm(text: string) {
    if (!workspaceFilmStartRef.current || !workspaceFilmReady) {
      setGoalNotice('Die Film-Engine ist noch nicht bereit. Kein Auftrag gestartet.');
      return;
    }
    if (kernelTasks.director?.state === 'running') {
      setGoalNotice('Eine Filmproduktion läuft bereits. Kein zweiter Auftrag gestartet.');
      return;
    }
    try {
      // Direct call within the original click: Safari AudioContext activation
      // must not be deferred to a React effect or a lazy navigation.
      workspaceFilmStartRef.current({ kind: 'new', idea: text });
      goalSequence.current++;
      setGoalRequest(null);
      setDirectorIdea(undefined);
      setDirectorProjectRequest(null);
      setGoalNotice('ZERO INFINITY hat den Filmauftrag übernommen. Aktuelle Schritte im Task Center.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setGoalNotice(error instanceof Error ? error.message : 'Filmauftrag konnte nicht gestartet werden.');
    }
  }

  function resumeWorkspaceFilm(projectId: string) {
    const project = projects.find(item => item.id === projectId);
    if (!workspaceFilmStartRef.current || !workspaceFilmReady || kernelTasks.director?.state !== 'interrupted' || kernelTasks.director.projectId !== projectId || !canResumeWorkspaceFilm(project)) {
      setGoalNotice('Die Episode ist nicht zum direkten Fortsetzen bereit. Kein neuer Auftrag gestartet.');
      return;
    }
    try {
      workspaceFilmStartRef.current({ kind: 'resume', projectId });
      setVisitedStudios(previous => retainVisitedStudio(previous, 'director'));
      goalSequence.current++;
      setGoalRequest(null);
      setDirectorIdea(undefined);
      setDirectorProjectRequest(null);
      setGoalNotice('ZERO setzt die gespeicherte Episode fort. Aktuelle Schritte im Task Center.');
    } catch (error) {
      setGoalNotice(error instanceof Error ? error.message : 'Episode konnte nicht fortgesetzt werden.');
    }
  }

  function openWorkspaceGoal(goal: { destination: GoalDestination; text: string }) {
    const taskSource = goal.destination === 'automation' ? 'brain' : goal.destination;
    if ((taskSource === 'director' || taskSource === 'brain' || taskSource === 'music') && kernelTasks[taskSource]?.state === 'running') {
      setGoalNotice('Dieses Studio arbeitet noch. Dein Entwurf bleibt unter Erstellen erhalten.');
      return;
    }
    if (goal.destination === 'director') {
      setDirectorIdea(undefined);
      setDirectorProjectRequest(null);
    }
    if (goal.destination === 'audio') setAudioAssetToLoad(null);
    navigateTo(goal.destination);
    const id = ++goalSequence.current;
    setGoalRequest({
      ...goal, id,
      isCurrent: candidateId => goalSequence.current === candidateId,
      complete: (completedId, accepted) => {
        if (goalSequence.current !== completedId) return;
        setGoalRequest(current => current?.id === completedId ? null : current);
        setGoalNotice(accepted ? 'Entwurf übernommen. Prüfe die Studio-Einstellungen und starte bei Bedarf.' : 'Studio beschäftigt. Dein ursprünglicher Entwurf bleibt unter Erstellen erhalten.');
      },
    });
  }
  const goalFor = (destination: GoalDestination) => goalRequest?.destination === destination && activeTab === destination ? goalRequest : undefined;

  const handleAudioAssetLoaded = useCallback(() => setAudioAssetToLoad(null), []);

  const handleProjectUpdated = useCallback((updated: StudioProject) => {
    setProjects(previous => taskEpoch.current.isCurrent(taskTicket) && !deletedProjectIds.current.has(updated.id)
      ? mergeStudioProjectUpdate(previous, updated) : previous);
  }, [taskTicket]);
  const handleProjectCreated = useCallback((created: StudioProject) => {
    setProjects(previous => taskEpoch.current.isCurrent(taskTicket) && !deletedProjectIds.current.has(created.id)
      ? mergeStudioProjectCreation(previous, created) : previous);
  }, [taskTicket]);

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'ERSTELLEN';

  if (authStatusLoading || loading) {
    return (
      <div className="min-h-screen bg-[#090B10] text-white flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-[#F43F5E]" />
          ZERO AI STUDIO initialisiert Module...
        </div>
      </div>
    );
  }

  if (authRequired && cloudflareAccess) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-5 p-6 text-center">
        <h1 className="text-xl font-semibold">ZERO AI STUDIO</h1>
        <p className="text-sm text-slate-300">Dein privater Zugang muss erneut bestätigt werden.</p>
        <a className="rounded-xl bg-rose-600 px-5 py-3 text-sm font-medium" href="/">Mit Cloudflare anmelden</a>
      </main>
    );
  }

  if (authRequired) {
    return (
      <div className="min-h-screen bg-[#090B10] text-white flex items-center justify-center p-6">
        <div className="w-full max-w-sm bg-[#11151E] border border-white/[0.1] rounded-2xl p-6 space-y-5">
          <div className="space-y-2">
            <p className="text-[10px] tracking-[0.24em] text-rose-400 font-semibold">BEYOND LIMITS.</p>
            <h1 className="text-xl font-semibold">ZERO AI STUDIO</h1>
            <p className="text-sm text-slate-400">
              {authConfigured
                ? 'Dieser ZERO-Server ist geschützt. Melde dich mit deinem Admin-Passwort an.'
                : 'Der Server ist noch nicht sicher konfiguriert. Setze ZERO_ADMIN_PASSWORD (mindestens 12 Zeichen) und ZERO_SESSION_SECRET (mindestens 32 Zeichen) in den Hosting-Umgebungsvariablen.'}
            </p>
          </div>
          {authConfigured ? (
            <form onSubmit={handleLogin} className="space-y-3">
              <label className="block text-xs text-slate-300" htmlFor="zero-admin-password">Admin-Passwort</label>
              <input
                id="zero-admin-password"
                type="password"
                autoComplete="current-password"
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
                required
                className="w-full min-h-[48px] rounded-xl bg-[#090B10] border border-white/10 px-4 text-sm text-white outline-none focus:border-rose-400"
                placeholder="Admin-Passwort eingeben"
              />
              {authError && <p className="text-xs text-rose-300">{authError}</p>}
              <button
                type="submit"
                disabled={authBusy || !authPassword}
                className="w-full min-h-[48px] rounded-xl bg-[#F43F5E] text-white text-sm font-semibold disabled:opacity-50"
              >
                {authBusy ? 'Anmeldung läuft...' : 'Sicher anmelden'}
              </button>
            </form>
          ) : (
            <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-200">
              Bis beide Variablen gesetzt sind, bleiben alle privaten API-Daten gesperrt.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#090B10] text-white flex items-center justify-center p-6">
        <div className="max-w-md bg-[#11151E] border border-white/[0.1] rounded-2xl p-6 space-y-4">
          <h1 className="text-lg font-semibold text-white">Verbindungsfehler</h1>
          <p className="text-xs text-rose-300">{loadError}</p>
          <button
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-4 rounded-xl bg-[#F43F5E] text-white text-sm font-medium"
          >
            Erneut verbinden
          </button>
        </div>
      </div>
    );
  }

  return (
    <StudioFusionProvider shelf={artifactShelf} reportTask={setLocalTask} reportMontageTask={setMontageTask}>
    <div className="min-h-screen bg-[#090B10] text-[#F1F4F9] flex flex-col">
      {/* Desktop Top Bar (3-Zone Contract) */}
      <header className="hidden lg:flex h-14 px-4 xl:px-6 border-b border-white/[0.08] bg-[#090B10]/95 backdrop-blur-md sticky top-0 z-30 items-center justify-between gap-3">
        <button
          onClick={() => navigateTo('home')}
          className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          ZERO AI STUDIO
        </button>

        <nav aria-label="Hauptnavigation" className="flex min-w-0 flex-1 items-center justify-center gap-0.5 text-[10px] font-medium text-slate-400">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeTab || (item.id === 'create' && ['brain','automation','director','image','video','audio','music'].includes(activeTab));
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-2 transition-colors hover:bg-white/[0.05] hover:text-white ${active ? 'bg-white/[0.07] text-white' : ''}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          {authEnabled && (
            <button
              onClick={() => void handleLogout()}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white"
            >
              Abmelden
            </button>
          )}
          <button
            onClick={() => navigateTo('create')}
            className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#F43F5E] hover:bg-[#E11D48] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            Erstellen
          </button>
        </div>
      </header>

      {/* Mobile Compact Top Bar (<= 52px) */}
      <header className="lg:hidden min-h-[64px] pt-safe px-4 border-b border-white/[0.08] bg-[#090B10]/95 backdrop-blur-md sticky top-0 z-30 flex items-center justify-between gap-3">
        <button
          onClick={() => navigateTo('home')}
          className="text-sm font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          <span className="block">ZERO AI STUDIO</span>
          <span className="block text-[9px] tracking-[0.24em] text-rose-400 font-medium">BEYOND LIMITS.</span>
        </button>
        <span className="text-xs font-medium text-slate-400 truncate">{activeNavLabel}</span>
        <button
          onClick={() => setMobileSheetOpen(true)}
          className="min-h-[40px] px-2.5 text-xs font-medium text-sky-400 whitespace-nowrap shrink-0"
        >
          Alle Studios
        </button>
      </header>

      {/* Main Layout */}
      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-white/[0.08] p-4 gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigateTo(item.id)}
                className={`min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#F43F5E] text-white'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Active Studio Viewport */}
        <main className="flex-1 min-w-0 p-3 sm:p-6 lg:p-8 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] lg:pb-12">
          {cloudflareAccess && activeTab === 'home' && (
            <aside aria-label="Speicherort" className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 text-xs">
              <span className="inline-flex items-center gap-2 text-slate-300">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Hauptstudio · Neon
              </span>
              <a className="inline-flex min-h-[44px] items-center text-sky-300 underline underline-offset-4" href="/film/" target="_blank" rel="noopener">
                Offline-Editor öffnen
              </a>
            </aside>
          )}
          {previewVersion && (
            <aside aria-label="Private Testversion" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/25 bg-sky-400/5 px-3 py-2.5">
              <div>
                <p className="text-sm font-semibold text-sky-200">Private Preview <span className="ml-1 font-mono text-xs font-normal text-sky-300">{previewVersion}</span></p>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">Eigene Testdaten · Keine externen KI-Aufträge</p>
              </div>
              {activeTab !== 'director' && <button type="button" className="min-h-[44px] rounded-lg border border-sky-400/40 px-3 text-sm text-sky-200"
                onClick={() => navigateTo('director')}>Film testen</button>}
            </aside>
          )}
          {showIosInstallHint && !previewVersion && (
            <section className="mb-5 rounded-2xl border border-rose-400/20 bg-[#11151E] p-4" aria-label="ZERO auf dem iPhone installieren">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold tracking-[0.16em] text-rose-300">ZERO AUF DEM IPHONE</p>
                  <p className="mt-1 text-sm font-semibold text-white">Als App zum Home-Bildschirm hinzufügen</p>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">
                    In Safari auf „Teilen“ tippen, „Zum Home-Bildschirm“ auswählen und anschließend „Hinzufügen“ bestätigen.
                  </p>
                </div>
                <button type="button" onClick={() => setShowIosInstallHint(false)} className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-white" aria-label="Installationshinweis schließen">
                  <X className="mx-auto h-4 w-4" />
                </button>
              </div>
            </section>
          )}
          <TaskCenter tasks={visibleTasks} onOpen={openTask} projects={projects}
            onProjectUpdated={handleProjectUpdated}
            onResumeDirector={previewVersion ? undefined : resumeWorkspaceFilm}
            directResumeReady={workspaceFilmReady && canResumeWorkspaceFilm(projects.find(project => project.id === kernelTasks.director?.projectId))} />
          <LocalArtifactShelfPanel onOpen={navigateTo} />
          {goalNotice && <p role="status" className="zero-surface mb-3 p-3 text-xs text-slate-300">{goalNotice}</p>}
          {shouldKeepStudioMounted(activeTab, visitedStudios, ['create']) && (
            <StudioPane label="Workspace" hidden={activeTab !== 'create'}><CreateView onNavigate={navigateTo} onOpenGoal={openWorkspaceGoal} onStartFilm={startWorkspaceFilm} filmReady={workspaceFilmReady} filmBusy={kernelTasks.director?.state === 'running'} /></StudioPane>
          )}

          {activeTab === 'home' && (
            <StudioPane label="Übersicht"><HomeView
              models={models}
              projects={projects}
              istZustand={istZustand}
              roadmap={roadmap}
              spentEur={budgetGuard?.totalSpentEur ?? 0}
              onNavigate={navigateTo}
            /></StudioPane>
          )}

          {shouldKeepStudioMounted(activeTab, visitedStudios, ['brain', 'automation']) && (
            <StudioPane label="ZERO Brain" hidden={activeTab !== 'brain' && activeTab !== 'automation'} onFailure={() => setBrainTask(null)}><BrainView
              onTaskChange={setBrainTask}
              goalHandoff={goalFor('brain')}
              automationGoalHandoff={goalFor('automation')}
              initialMessages={chatMessages}
              projects={projects}
              initialRuns={automationRuns}
              initialMode={activeTab === 'automation' ? 'automation' : 'assistant'}
              onUseAsFilmIdea={(idea) => {
                setDirectorProjectRequest(null);
                setDirectorIdea(idea);
                navigateTo('director');
              }}
            /></StudioPane>
          )}

          {shouldKeepStudioMounted(activeTab, visitedStudios, ['models']) && (
            <StudioPane label="Model Hub" hidden={activeTab !== 'models'} onFailure={() => setModelTask(null)}><ModelHubView
              onTaskChange={setModelTask}
              models={models}
              onModelUpdated={(updated) =>
                setModels((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
              }
              onModelsReplaced={setModels}
            /></StudioPane>
          )}

          {activeTab === 'image' && (
            <StudioPane label="Image Studio"><ImageStudioView
              goalHandoff={goalFor('image')}
              characters={characters}
              projects={projects}
              onProjectUpdated={handleProjectUpdated}
            /></StudioPane>
          )}

          {activeTab === 'video' && (
            <StudioPane label="Video Studio"><VideoStudioView
              projects={projects}
              activeProjectId={videoProjectId}
              montageOpenRequest={montageOpenRequest}
              soundtrack={videoSoundtrack}
              onProjectUpdated={handleProjectUpdated}
            /></StudioPane>
          )}

          {activeTab === 'audio' && (
            <StudioPane label="Audio Studio"><AudioStudioView goalHandoff={goalFor('audio')} projects={projects} onProjectUpdated={handleProjectUpdated} assetToLoad={audioAssetToLoad} onAudioAssetLoaded={handleAudioAssetLoaded} /></StudioPane>
          )}

          {shouldKeepStudioMounted(activeTab, visitedStudios, ['music']) && (
            <StudioPane label="Music Studio" hidden={activeTab !== 'music'} onFailure={() => setMusicTask(null)}><MusicStudioView
              visible={activeTab === 'music'}
              onTaskChange={setMusicTask}
              goalHandoff={goalFor('music')}
              projects={projects}
              onProjectUpdated={handleProjectUpdated}
              onUseInVideoStudio={(url, title, projectId) => {
                if (!taskEpoch.current.isCurrent(taskTicket) || !projectId || !projects.some(project => project.id === projectId)) return;
                videoSoundtrackLeaseRef.current.adopt(url);
                setVideoSoundtrack({ projectId, url, title });
                setVideoProjectId(projectId);
                navigateTo('video');
              }}
            /></StudioPane>
          )}

          {(shouldKeepStudioMounted(activeTab, visitedStudios, ['director', 'create']) || Boolean(kernelTasks.director?.projectId)) && (
            <StudioPane label="Film Director" hidden={activeTab !== 'director'} onFailure={() => { setFilmTask(null); setWorkspaceFilmReady(false); setGoalNotice('Film-Engine konnte nicht geladen werden. Öffne Film Director zur Wiederherstellung; kein Auftrag gestartet.'); }}><FilmDirectorView
              workspaceFilmStartRef={workspaceFilmStartRef}
              onWorkspaceReady={setWorkspaceFilmReady}
              visible={activeTab === 'director'}
              onTaskChange={setFilmTask}
              goalHandoff={goalFor('director')}
              initialIdea={directorIdea}
              openProjectRequest={directorProjectRequest}
              projects={projects}
              characters={characters}
              onProjectCreated={handleProjectCreated}
              onCharactersCreated={profiles => setCharacters(prev => [...profiles, ...prev.filter(character => !profiles.some(item => item.id === character.id))])}
              onProjectUpdated={handleProjectUpdated}
              onOpenVideoStudio={(pid) => {
                setVideoProjectId(pid);
                navigateTo('video');
              }}
            /></StudioPane>
          )}

          {activeTab === 'projects' && (
            <StudioPane label="Projekte"><ProjectsCharactersView
              projects={projects}
              characters={characters}
              onProjectCreated={handleProjectCreated}
              onProjectDeleted={(id, remainingCharacters) => {
                if (!taskEpoch.current.isCurrent(taskTicket)) return;
                deletedProjectIds.current.add(id);
                setProjects(previous => taskEpoch.current.isCurrent(taskTicket) ? previous.filter(item => item.id !== id) : previous);
                setCharacters(previous => taskEpoch.current.isCurrent(taskTicket) ? remainingCharacters : previous);
              }}
              onCharacterDeleted={(id) => setCharacters((prev) => prev.filter((item) => item.id !== id))}
              onProjectUpdated={handleProjectUpdated}
              onCharacterCreated={(c) => setCharacters((prev) => [c, ...prev])}
              onOpenDirector={(projectId) => {
                setDirectorIdea(undefined);
                setDirectorProjectRequest({ projectId });
                navigateTo('director');
              }}
              onLoadAudioAsset={(asset) => {
                setAudioAssetToLoad(asset);
                navigateTo('audio');
              }}
            /></StudioPane>
          )}

          {activeTab === 'memory' && (
            <StudioPane label="Bibliothek"><MemoryView
              memories={memories}
              projects={projects}
              onMemoryAdded={(entry) => setMemories((prev) => [entry, ...prev.filter(item => item.id !== entry.id)])}
              onMemoryDeleted={(id) =>
                setMemories((prev) => prev.filter((item) => item.id !== id))
              }
            /></StudioPane>
          )}

          {activeTab === 'settings' && budgetGuard && (
            <StudioPane label="Einstellungen"><SettingsView
              budgetGuard={budgetGuard}
              initialBackups={backups}
              initialBackupConfig={backupConfig}
              initialExcludedSecrets={excludedSecrets}
              onRestored={() => void loadAllData()}
            /></StudioPane>
          )}
        </main>
      </div>

      {/* ZERO mobile primary navigation: six clear destinations */}
      <nav aria-label="Hauptnavigation" className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[72px] pb-[env(safe-area-inset-bottom,0px)] bg-[#090B10]/96 backdrop-blur-xl border-t border-white/[0.10] grid grid-cols-6 items-center px-1">
        {([
          { id: 'home', label: 'Übersicht', icon: LayoutGrid, active: activeTab === 'home' },
          { id: 'create', label: 'Erstellen', icon: Sparkles, active: ['create','brain','automation','director','image','video','audio','music'].includes(activeTab) },
          { id: 'projects', label: 'Projekte', icon: Film, active: activeTab === 'projects' },
          { id: 'models', label: 'Modelle', icon: Cpu, active: activeTab === 'models' },
          { id: 'memory', label: 'Bibliothek', icon: FolderKanban, active: activeTab === 'memory' },
          { id: 'settings', label: 'Setup', icon: Settings, active: activeTab === 'settings' },
        ] as const).map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} onClick={() => navigateTo(item.id)} aria-current={item.active ? 'page' : undefined}
              className={`relative min-h-[60px] flex flex-col items-center justify-center gap-1 transition-colors ${item.active ? 'text-[#F43F5E]' : 'text-slate-400'}`}>
              {item.active && <span className="absolute top-0 left-1/2 -translate-x-1/2 w-9 h-[3px] rounded-full bg-[#F43F5E]" />}
              <Icon className="w-[21px] h-[21px]" strokeWidth={item.active ? 2.3 : 1.8} />
              <span className="text-[10px] font-medium tracking-tight whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Bottom Sheet for all 12 Navigation Destinations */}
      {mobileSheetOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="w-full bg-[#11151E] border-t border-white/[0.1] rounded-t-3xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] space-y-4 max-h-[82dvh] overflow-y-auto overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-white/20 rounded-full mx-auto" />
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Alle ZERO Studios</h2>
              <button
                onClick={() => setMobileSheetOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => navigateTo(item.id)}
                    className={`min-h-[48px] px-3.5 rounded-xl border text-left flex items-center gap-2.5 text-xs font-medium ${
                      isActive
                        ? 'bg-[#F43F5E] border-[#F43F5E] text-white'
                        : 'bg-[#090B10] border-white/[0.08] text-slate-200'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
            {cloudflareAccess && (
              <a className="flex min-h-[44px] items-center justify-center rounded-xl border border-white/10 text-sm text-sky-300" href="/film/" target="_blank" rel="noopener">
                Offline-Editor auf diesem Gerät
              </a>
            )}
            {authEnabled && (
              <button
                onClick={() => void handleLogout()}
                className="w-full min-h-[44px] rounded-xl border border-white/10 text-sm text-slate-300"
              >
                Sicher abmelden
              </button>
            )}
          </div>
        </div>
      )}
    </div>
    </StudioFusionProvider>
  );
}
