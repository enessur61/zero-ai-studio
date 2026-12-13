import { detectLocalFilmIntent } from '../src/zero/intelligence/goalRouter.ts';
import { PersistentStudioOrder } from '../src/zero/workspace/PersistentStudioOrder.tsx';
import { LocalStudioAssistant } from './LocalStudioAssistant.tsx';
import { localCommandHandoff } from '../src/zero/intelligence/localStudioCommand.ts';
import { ProjectPreflight } from '../src/zero/workspace/ProjectPreflight.tsx';
import { useGoalHandoff, type GoalHandoff } from '../src/zero/workspace/useGoalHandoff.ts';
import type { StudioTask } from '../lib/studioSession.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Play,
  Send,
  ShieldAlert,
  Trash2,
  Workflow,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { getAutomationActionError } from '../lib/automationActionError.ts';
import { chooseAutomaticChatRuntime, reusableLocalChatHistory } from '../lib/zeroChatRuntime.ts';
import {
  type NativeIOSTextModelId,
  isNativeIOSCoreMLAvailable,
  runNativeCoreMLPrompt,
  runNativeIOSDiagnostics,
  type CoreMLBridgeResponse,
} from '../lib/iosCoreMLBridge.ts';
import type { AutomationArtifact, AutomationRun, ChatMessage, StudioProject, StudioWorkflowKind } from '../types/zero.ts';
import { downloadVideoSubtitles, triggerBrowserDownload } from '../lib/videoExport.ts';
import { validStudioArtifact } from '../src/zero/intelligence/studioToolEngine.ts';
import {
  generateWebGPULocalChat,
  isWebGPULocalModelLoaded,
  loadWebGPULocalModel,
  unloadWebGPULocalModel,
  WEBGPU_LOCAL_MODEL_ID,
  type WebGPULocalModelProgress,
} from '../lib/webgpuLocalModel.ts';

function saveStudioArtifact(artifact: AutomationArtifact, title: string) {
  if (!validStudioArtifact(artifact)) throw new Error('Das gespeicherte Werkzeugergebnis ist ungültig.');
  if (artifact.format === 'srt') return downloadVideoSubtitles(artifact.text, title);
  if (artifact.format === 'wav') {
    const bytes = Uint8Array.from(atob(artifact.text), char => char.charCodeAt(0));
    return triggerBrowserDownload(new Blob([bytes], { type: 'audio/wav' }), 'zero-szenengeraeusch.wav');
  }
  if (artifact.format === 'json' || artifact.format === 'jpg') throw new Error('Textpaket bitte aktuell im Task Center abrufen.');
  return triggerBrowserDownload(new Blob([artifact.text], { type: 'text/plain;charset=utf-8' }), 'zero-projektrecherche.txt');
}

interface BrainViewProps {
  goalHandoff?: GoalHandoff;
  automationGoalHandoff?: GoalHandoff;
  initialMessages: ChatMessage[];
  projects: StudioProject[];
  initialRuns: AutomationRun[];
  initialMode?: 'assistant' | 'web' | 'automation';
  onUseAsFilmIdea?: (idea: string) => void;
  onTaskChange?: (task: StudioTask | null) => void;
}

export function BrainView({
  initialMessages,
  projects,
  initialRuns,
  initialMode = 'assistant',
  onUseAsFilmIdea,
  onTaskChange,
  goalHandoff,
  automationGoalHandoff,
}: BrainViewProps) {
  const [mode, setMode] = useState<'assistant' | 'web' | 'automation' | 'local'>(initialMode);
  const [localCommand, setLocalCommand] = useState('');

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  useEffect(() => {
    if (mode !== 'local') setLocalCommand('');
  }, [mode]);

  // Assistant state
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useStudioDraft<string>('brain-message', '');
  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [useProjectMemory, setUseProjectMemory] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);
  const [persistentBusy, setPersistentBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [nativeDiagnostics, setNativeDiagnostics] = useState<CoreMLBridgeResponse | null>(null);
  const [nativeDiagnosticsLoading, setNativeDiagnosticsLoading] = useState(false);
  const [webgpuModelLoaded, setWebgpuModelLoaded] = useState(isWebGPULocalModelLoaded());
  const [webgpuModelLoading, setWebgpuModelLoading] = useState(false);
  const [webgpuProgress, setWebgpuProgress] = useState<WebGPULocalModelProgress | null>(null);
  const [webgpuAssistantDraft, setWebgpuAssistantDraft] = useState('');
  const [openCodeStatus, setOpenCodeStatus] = useState<{
    configured: boolean;
    reachable: boolean;
    modelReady: boolean;
    modelId: string;
    availableModels: string[];
    message: string;
  } | null>(null);
  const [openCodeAuthBusy, setOpenCodeAuthBusy] = useState(false);
  const [openCodeAuthAttempt, setOpenCodeAuthAttempt] = useState<{
    integrationId: string;
    attemptID: string;
    url: string;
    instructions: string;
    mode: 'auto' | 'code';
    paste?: true;
  } | null>(null);
  const [openCodeAuthCode, setOpenCodeAuthCode] = useState('');
  const [openCodeAuthMessage, setOpenCodeAuthMessage] = useState('');

  async function startOpenCodeConnection() {
    if (openCodeAuthBusy) return;
    setOpenCodeAuthBusy(true);
    setOpenCodeAuthMessage('');
    try {
      const options = await apiRequest<{ integrations: Array<{ id: string; name: string; methods: Array<{ id: string; label: string; type: string }> }> }>('/api/opencode/auth-options');
      const integration = options.integrations.find((item) => item.id === 'opencode' && item.methods.some((method) => method.type === 'oauth'))
        ?? options.integrations.find((item) => item.methods.some((method) => method.type === 'oauth'));
      const method = integration?.methods.find((item) => item.type === 'oauth');
      if (!integration || !method) throw new Error('Der OpenCode-Server bietet derzeit keine OAuth-Anmeldung an.');
      const result = await apiRequest<{ attempt: { attemptID: string; url: string; instructions: string; mode: 'auto' | 'code'; paste?: true } }>('/api/opencode/connect', {
        method: 'POST',
        body: JSON.stringify({ integrationId: integration.id, methodId: method.id }),
      });
      setOpenCodeAuthAttempt({ integrationId: integration.id, ...result.attempt });
      setOpenCodeAuthMessage('Anmeldelink bereit. Öffne ihn und prüfe danach hier den Status.');
    } catch (error) {
      setOpenCodeAuthMessage(error instanceof Error ? error.message : 'OpenCode-Anmeldung konnte nicht gestartet werden.');
    } finally {
      setOpenCodeAuthBusy(false);
    }
  }

  async function refreshOpenCodeConnection() {
    if (!openCodeAuthAttempt || openCodeAuthBusy) return;
    setOpenCodeAuthBusy(true);
    try {
      const result = await apiRequest<{ data?: { status?: string; message?: string } }>(
        `/api/opencode/connect/${encodeURIComponent(openCodeAuthAttempt.integrationId)}/${encodeURIComponent(openCodeAuthAttempt.attemptID)}`
      );
      const status = result.data?.status ?? 'pending';
      if (status === 'complete') {
        const updated = await apiRequest<typeof openCodeStatus>('/api/opencode/status');
        if (updated) setOpenCodeStatus(updated);
        setOpenCodeAuthMessage('OpenCode-Anmeldung abgeschlossen. ZERO prüft jetzt alle verfügbaren kostenlosen OpenCode-Modelle.');
        setOpenCodeAuthAttempt(null);
      } else {
        setOpenCodeAuthMessage(result.data?.message || (status === 'expired' ? 'Anmeldelink abgelaufen. Bitte erneut verbinden.' : 'Anmeldung noch nicht abgeschlossen.'));
      }
    } catch (error) {
      setOpenCodeAuthMessage(error instanceof Error ? error.message : 'OpenCode-Status konnte nicht geprüft werden.');
    } finally {
      setOpenCodeAuthBusy(false);
    }
  }

  async function completeOpenCodeConnection() {
    if (!openCodeAuthAttempt || !openCodeAuthCode.trim() || openCodeAuthBusy) return;
    setOpenCodeAuthBusy(true);
    try {
      await apiRequest<void>(
        `/api/opencode/connect/${encodeURIComponent(openCodeAuthAttempt.integrationId)}/${encodeURIComponent(openCodeAuthAttempt.attemptID)}/complete`,
        { method: 'POST', body: JSON.stringify({ code: openCodeAuthCode.trim() }) }
      );
      setOpenCodeAuthCode('');
      const result = await apiRequest<{ data?: { status?: string; message?: string } }>(
        `/api/opencode/connect/${encodeURIComponent(openCodeAuthAttempt.integrationId)}/${encodeURIComponent(openCodeAuthAttempt.attemptID)}`
      );
      if (result.data?.status === 'complete') {
        const updated = await apiRequest<NonNullable<typeof openCodeStatus>>('/api/opencode/status');
        setOpenCodeStatus(updated);
        setOpenCodeAuthMessage('OpenCode-Anmeldung abgeschlossen. ZERO prüft jetzt alle verfügbaren kostenlosen OpenCode-Modelle.');
        setOpenCodeAuthAttempt(null);
      } else {
        setOpenCodeAuthMessage(result.data?.message || 'Code übermittelt. Bitte den Anmeldestatus erneut prüfen.');
      }
    } catch (error) {
      setOpenCodeAuthMessage(error instanceof Error ? error.message : 'OAuth-Code konnte nicht abgeschlossen werden.');
    } finally {
      setOpenCodeAuthBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    void apiRequest<{
      configured: boolean;
      reachable: boolean;
      modelReady: boolean;
      modelId: string;
      availableModels: string[];
      message: string;
    }>('/api/opencode/status')
      .then((status) => { if (active) setOpenCodeStatus(status); })
      .catch(() => {
        if (active) setOpenCodeStatus({
          configured: false,
          reachable: false,
          modelReady: false,
          modelId: 'mimo-v2.6-flash-free',
          availableModels: [],
          message: 'OpenCode-Status konnte nicht geladen werden.',
        });
      });
    return () => { active = false; };
  }, []);

  // Web Intelligence state
  const [researchQuery, setResearchQuery] = useState('');
  const [researchLoading, setResearchLoading] = useState(false);
  const [researchResult, setResearchResult] = useState<{
    report: string;
    sources: Array<{ title: string; uri: string }>;
    modelUsed: string;
  } | null>(null);
  const [researchError, setResearchError] = useState<string | null>(null);

  // Automation Engine state
  const [autoGoal, setAutoGoal] = useStudioDraft<string>('brain-automation-goal', '');
  const [includeGate, setIncludeGate] = useState(true);
  const [runs, setRuns] = useState<AutomationRun[]>(initialRuns);
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [reviewScheduling, setReviewScheduling] = useState(false);
  const [cancellingRunId, setCancellingRunId] = useState<string | null>(null);
  const [confirmingRunId, setConfirmingRunId] = useState<string | null>(null);
  const goalHandoffAvailable = !chatLoading && !researchLoading && !autoLoading && !webgpuModelLoading;
  useGoalHandoff(goalHandoff, setInput, goalHandoffAvailable);
  useGoalHandoff(automationGoalHandoff, setAutoGoal, goalHandoffAvailable && !confirmingRunId);
  useEffect(() => {
    onTaskChange?.(webgpuModelLoading ? { state: 'running', label: webgpuProgress?.text || 'Lokales Sprachmodell wird geladen', percent: Math.round((webgpuProgress?.progress || 0) * 100) } : chatLoading || researchLoading || autoLoading ? { state: 'running', label: chatLoading ? 'Antwort wird erstellt' : researchLoading ? 'Recherche läuft' : 'Automation läuft', percent: 0 } : null);
  }, [onTaskChange, webgpuModelLoading, webgpuProgress, chatLoading, researchLoading, autoLoading]);

  async function handleNativeDiagnostics() {
    if (selectedModel !== 'apple-foundation-model' || nativeDiagnosticsLoading) return;
    setNativeDiagnosticsLoading(true);
    setNativeDiagnostics(null);
    try {
      const result = await runNativeIOSDiagnostics(selectedModel);
      setNativeDiagnostics(result);
    } catch (err) {
      setNativeDiagnostics({
        ok: false,
        available: false,
        readyForGerman: false,
        status: 'NATIVE iOS NICHT ERREICHBAR',
        error: err instanceof Error ? err.message : 'Native Diagnostik fehlgeschlagen.',
      });
    } finally {
      setNativeDiagnosticsLoading(false);
    }
  }

  async function handleLoadWebGPULocalModel() {
    setChatError(null);
    setWebgpuModelLoading(true);
    setWebgpuProgress({ progress: 0, text: 'Prüfe WebGPU-GPU-Adapter …' });
    try {
      await loadWebGPULocalModel(setWebgpuProgress);
      const probe = await generateWebGPULocalChat([
        { role: 'user', content: 'Antworte exakt mit dem Wort BEREIT.' },
      ]);
      if (!probe.trim()) throw new Error('Das lokale Modell hat den Inferenztest nicht bestanden.');
      await apiRequest<{ model: { id: string } }>('/api/models/webgpu/activate', {
        method: 'POST',
        body: JSON.stringify({ probeResponse: probe.slice(0, 1000) }),
      });
      setWebgpuModelLoaded(true);
      setWebgpuProgress({
        progress: 1,
        text: 'Llama 3.2 1B ist lokal geladen, erfolgreich getestet und automatisch aktiviert.',
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Lokales Modell konnte nicht geladen werden.');
    } finally {
      setWebgpuModelLoading(false);
    }
  }

  async function handleUnloadWebGPULocalModel() {
    try {
      await unloadWebGPULocalModel();
      setWebgpuModelLoaded(false);
      setWebgpuProgress(null);
      setWebgpuAssistantDraft('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Lokales Modell konnte nicht entladen werden.');
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || chatLoading || persistentBusy) return;
    setChatError(null);
    const promptText = input.trim();
    const localDraft = localCommandHandoff(promptText);
    if (localDraft !== undefined) {
      setLocalCommand(localDraft);
      setInput('');
      setMode('local');
      return; // Local commands never enter the provider route or chat history.
    }
    const projectId = selectedProjectId || undefined;
    const includeKnowledge = useProjectMemory && Boolean(projectId);
    const localMessageScope = { projectId, ...(includeKnowledge && { memoryContextUsed: true as const }) };
    const loadLocalContext = async () => {
      if (!includeKnowledge) return '';
      const { context } = await apiRequest<{ context: string }>('/api/brain/local-context', {
        method: 'POST', body: JSON.stringify({ projectId, query: promptText.slice(0, 200), useProjectMemory: true }),
      });
      return context;
    };
    setUseProjectMemory(false);
    const pendingId = `msg-pending-${Date.now()}`;
    const pendingTimestamp = new Date().toISOString();
    // Show the user's message immediately; do not wait for the model/server.
    setMessages((prev) => [
      ...prev,
      { id: pendingId, role: 'user', content: promptText, timestamp: pendingTimestamp },
    ]);
    setChatLoading(true);
    try {
      const route = selectedModel === 'auto' ? await chooseAutomaticChatRuntime({
        prompt: promptText, webSearch: useWebSearch, projectContext: Boolean(projectId), projectMemory: includeKnowledge,
        loadedWebGpu: () => isWebGPULocalModelLoaded(WEBGPU_LOCAL_MODEL_ID),
        probeNative: () => isNativeIOSCoreMLAvailable()
          ? runNativeIOSDiagnostics('apple-foundation-model', 2500) : Promise.resolve(undefined),
        probeCoding: async () => {
          const status = await apiRequest<NonNullable<typeof openCodeStatus>>('/api/opencode/status', {
            signal: AbortSignal.timeout(3500),
          });
          setOpenCodeStatus(status);
          return status.modelReady === true;
        },
      }) : undefined;
      const effectiveModel = route === 'webgpu' ? 'webgpu-llama-3.2-1b'
        : route === 'apple-native' ? 'apple-foundation-model' : selectedModel;
      if (effectiveModel === 'webgpu-llama-3.2-1b') {
        if (!isWebGPULocalModelLoaded(WEBGPU_LOCAL_MODEL_ID)) {
          throw new Error('Bitte zuerst das lokale Llama-Modell laden. Der erste Download umfasst etwa 705 MB.');
        }
        const context = await loadLocalContext();
        const history = reusableLocalChatHistory(messages.filter(message => message.role === 'user' || message.role === 'assistant'), projectId)
          .map((message) => ({
            role: message.role as 'user' | 'assistant',
            content: message.content,
          }));
        const localMessages = [
          {
            role: 'system' as const,
            content:
              'Du bist ZERO BRAIN, ein lokaler Assistent. Antworte standardmäßig auf Deutsch, klar und hilfreich. Du hast keinen Webzugriff und darfst keine aktuellen Informationen erfinden. Du bist ein kleines On-Device-Modell: Weise bei komplexen Aufgaben ehrlich auf mögliche Grenzen hin.' + (context ? '\n\n' + context : ''),
          },
          ...history,
          { role: 'user' as const, content: promptText },
        ];
        setInput('');
        setWebgpuAssistantDraft('');
        const reply = await generateWebGPULocalChat(localMessages, (token) => {
          setWebgpuAssistantDraft((previous) => previous + token);
        }, WEBGPU_LOCAL_MODEL_ID);
        if (!reply.trim()) throw new Error('Das lokale Modell hat keinen Antworttext geliefert.');
        setMessages((prev) => [
          ...prev.filter((message) => message.id !== pendingId),
          { id: pendingId, role: 'user', content: promptText, timestamp: pendingTimestamp, ...localMessageScope },
          {
            id: `msg-local-${Date.now()}`,
            role: 'assistant',
            content: reply,
            ...localMessageScope,
            modelUsed: 'Llama 3.2 1B · WebGPU',
            routingSteps: ['ZERO CORE -> WebGPU GPU · lokal im Browser · 0,00 €'],
            timestamp: new Date().toISOString(),
          },
        ]);
        setWebgpuAssistantDraft('');
      } else if (
        effectiveModel === 'llama-3.2-1b-coreml' ||
        effectiveModel === 'llama-3.2-3b-coreml' ||
        effectiveModel === 'qwen-2.5-3b-coreml' ||
        effectiveModel === 'gemma-3-4b-it' ||
        effectiveModel === 'deepseek-r1-distill-1.5b' ||
        effectiveModel === 'apple-foundation-model'
      ) {
        if (!isNativeIOSCoreMLAvailable()) throw new Error('Das gewählte lokale Modell benötigt die native ZERO-iOS-App.');
        const context = await loadLocalContext();
        const res = await runNativeCoreMLPrompt({
          modelId: effectiveModel,
          prompt: context ? `${context}\n\nNutzeranfrage:\n${promptText}` : promptText,
        });
        const responseText = res.text ?? '';
        if (!responseText.trim()) throw new Error('Die native Laufzeit hat keinen Antworttext geliefert.');
        if (selectedModel === 'apple-foundation-model' && !includeKnowledge) {
          await apiRequest<{ model: { id: string } }>('/api/models/native/activate', {
            method: 'POST',
            body: JSON.stringify({ probeResponse: responseText.slice(0, 1000) }),
          });
        }
        const now = new Date().toISOString();
        setMessages((prev) => [
          ...prev.filter((message) => message.id !== pendingId),
          { id: pendingId, role: 'user', content: promptText, timestamp: pendingTimestamp, ...localMessageScope },
          {
            id: `msg-a-${Date.now() + 1}`,
            role: 'assistant',
            content: responseText,
            ...localMessageScope,
            modelUsed: effectiveModel,
            routingSteps: [
              `ZERO CORE -> native iOS (${effectiveModel} · On-Device · 0,00 €)`,
            ],
            timestamp: new Date().toISOString(),
          },
        ]);
        setInput('');
      } else {
        setInput('');
        setWebgpuAssistantDraft('');
        const routeToOpenCode = route === 'opencode' || selectedModel.startsWith('opencode-');
        const response = await fetch(
          routeToOpenCode ? '/api/brain/opencode' : '/api/brain/chat',
          {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            message: promptText,
            ...(selectedModel === 'auto' ? {} : { modelId: selectedModel }),
            useWebSearch,
            projectId: selectedProjectId,
            ...(includeKnowledge && { useProjectMemory: true }),
          }),
          }
        );
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.error || 'ZERO-Fehler (HTTP ' + response.status + ')');
        }
        if (!response.body) throw new Error('ZERO-Streaming wird von diesem Browser nicht unterstützt.');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalMessages: ChatMessage[] | null = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';
          for (const event of events) {
            const line = event.split('\n').find((part) => part.startsWith('data: '));
            if (!line) continue;
            const payload = JSON.parse(line.slice(6)) as {
              type: 'start' | 'delta' | 'done' | 'error';
              text?: string;
              error?: string;
              messages?: ChatMessage[];
            };
            if (payload.type === 'delta' && payload.text) {
              setWebgpuAssistantDraft((previous) => previous + payload.text);
            } else if (payload.type === 'done' && payload.messages) {
              finalMessages = payload.messages;
            } else if (payload.type === 'error') {
              throw new Error(payload.error || 'ZERO-Streaming fehlgeschlagen.');
            }
          }
        }
        if (!finalMessages) throw new Error('ZERO hat den Antwort-Stream unerwartet beendet.');
        setMessages(finalMessages);
        setWebgpuAssistantDraft('');
      }
    } catch (err) {
      // Keep the pending user bubble visible so a failed/slow request never looks unsent.
      setChatError(err instanceof Error ? err.message : 'Fehler bei ZERO BRAIN');
    } finally {
      setChatLoading(false);
    }
  }

  async function handleClearChat() {
    const data = await apiRequest<{ messages: ChatMessage[] }>('/api/brain/clear', {
      method: 'POST',
    });
    setMessages(data.messages);
  }

  async function handleResearch(e: React.FormEvent) {
    e.preventDefault();
    if (!researchQuery.trim() || researchLoading) return;
    setResearchLoading(true);
    setResearchError(null);
    try {
      const data = await apiRequest<{
        report: string;
        sources: Array<{ title: string; uri: string }>;
        modelUsed: string;
      }>('/api/web/research', {
        method: 'POST',
        body: JSON.stringify({ query: researchQuery.trim() }),
      });
      setResearchResult(data);
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Recherche fehlgeschlagen');
    } finally {
      setResearchLoading(false);
    }
  }

  async function handleStartAutomation(e: React.FormEvent) {
    e.preventDefault();
    if (!autoGoal.trim() || autoLoading) return;
    setAutoLoading(true);
    setAutoError(null);
    try {
      const data = await apiRequest<{ run: AutomationRun }>('/api/automation/run', {
        method: 'POST',
        body: JSON.stringify({
          goal: autoGoal.trim(),
          includeExternalPublishGate: includeGate,
        }),
      });
      setRuns((prev) => [data.run, ...prev]);
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : 'Automatisierung fehlgeschlagen');
    } finally {
      setAutoLoading(false);
    }
  }

  const pendingReview = runs.some(run => run.execution && run.execution.kind !== 'studio-model-v1' && (run.status === 'geplant' || run.status === 'läuft'));
  useEffect(() => {
    if (mode !== 'automation' || !pendingReview) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function refresh() {
      try {
        const { runs: latest } = await apiRequest<{ runs: AutomationRun[] }>('/api/automation', { signal: controller.signal });
        if (controller.signal.aborted) return;
        const byId = new Map(latest.map(run => [run.id, run]));
        setRuns(current => current.map(run => run.execution && run.status !== 'abgebrochen' ? byId.get(run.id) ?? run : run));
        failures = 0;
        timeout = setTimeout(refresh, 2000);
      } catch {
        if (!controller.signal.aborted && ++failures < 3) timeout = setTimeout(refresh, 5000);
      }
    }
    timeout = setTimeout(refresh, 800);
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [mode, pendingReview]);

  async function handleScheduleReview(project: StudioProject, workflow: StudioWorkflowKind, sharedProject?: StudioProject, query?: string, confirmedModel?: boolean) {
    if (reviewScheduling) return;
    setReviewScheduling(true);
    setAutoError(null);
    try {
      const { run } = await apiRequest<{ run: AutomationRun }>('/api/automation/project-review', {
        method: 'POST',
        body: JSON.stringify({
          projectId: project.id, projectVersion: project.version, projectUpdatedAt: project.updatedAt, workflow,
          ...(query && { query }),
          ...(workflow === 'studio-model-v1' && { confirmedModel: confirmedModel === true }),
          ...(sharedProject && { sharedKnowledge: {
            authorized: true, projectId: sharedProject.id, version: sharedProject.version, updatedAt: sharedProject.updatedAt,
          } }),
        }),
      });
      setRuns(current => [run, ...current.filter(item => item.id !== run.id)]);
    } catch (error) {
      setAutoError(getAutomationActionError(error, 'Projektprüfung konnte nicht gestartet werden.'));
    } finally {
      setReviewScheduling(false);
    }
  }

  async function handleCancelReview(runId: string) {
    if (cancellingRunId) return;
    setCancellingRunId(runId);
    setAutoError(null);
    try {
      const { run } = await apiRequest<{ run: AutomationRun }>(`/api/automation/${runId}/cancel`, { method: 'POST' });
      setRuns(current => current.map(item => item.id === runId ? run : item));
    } catch (error) {
      setAutoError(getAutomationActionError(error, 'Studioauftrag konnte nicht abgebrochen werden.'));
    } finally {
      setCancellingRunId(null);
    }
  }

  async function handleConfirmGate(runId: string) {
    if (confirmingRunId) return;
    setConfirmingRunId(runId);
    setAutoError(null);
    try {
      const data = await apiRequest<{ run: AutomationRun }>(`/api/automation/${runId}/confirm`, {
        method: 'POST',
      });
      setRuns((prev) => prev.map((r) => (r.id === runId ? data.run : r)));
    } catch (error) {
      setAutoError(getAutomationActionError(error, 'Freigabe konnte nicht gespeichert werden.'));
    } finally {
      setConfirmingRunId(null);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">ZERO BRAIN & Intelligence</h1>
          <p className="text-xs text-slate-400 mt-1">
            Zentrales KI-Gehirn · Verifizierte Webrecherche · Mehrstufige Automatisierung
          </p>
        </div>

        {/* Segmented Control */}
        <div className="grid w-full grid-cols-2 items-center p-1 bg-[#11151E] border border-white/[0.08] rounded-xl sm:inline-flex sm:w-auto sm:self-start">
          <button
            onClick={() => setMode('assistant')}
            className={`min-h-[44px] min-w-0 justify-center px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs leading-tight text-center font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-normal sm:whitespace-nowrap ${
              mode === 'assistant' ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            Assistent
          </button>
          <button type="button"
            onClick={() => { setLocalCommand(''); setMode('local'); }}
            disabled={chatLoading || researchLoading || autoLoading || webgpuModelLoading}
            className={`min-h-[44px] px-2 sm:px-3.5 py-2 text-xs rounded-lg transition-colors disabled:opacity-50 ${mode === 'local' ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-white'}`}>
            Lokale Werkzeuge
          </button>
          <button
            onClick={() => setMode('web')}
            className={`min-h-[44px] min-w-0 justify-center px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs leading-tight text-center font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-normal sm:whitespace-nowrap ${
              mode === 'web' ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Web Intelligence
          </button>
          <button
            onClick={() => setMode('automation')}
            className={`min-h-[44px] min-w-0 justify-center px-2 sm:px-3.5 py-2 text-[11px] sm:text-xs leading-tight text-center font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-normal sm:whitespace-nowrap ${
              mode === 'automation' ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Workflow className="w-3.5 h-3.5" />
            Automation Engine
          </button>
        </div>
      </div>

      {mode === 'local' && <LocalStudioAssistant initialCommand={localCommand} />}

      {mode === 'assistant' && (
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl overflow-hidden flex flex-col">
          {/* Controls bar */}
          <div className="p-4 border-b border-white/[0.08] flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="grid w-full min-w-0 grid-cols-1 gap-2 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center">
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="min-h-[44px] w-full min-w-0 max-w-full bg-[#090B10] border border-white/[0.1] rounded-lg px-3 text-xs text-slate-200 focus:outline-none focus:border-[#2563EB] sm:w-auto sm:max-w-full sm:flex-1"
              >
                <option value="auto">ZERO AUTO · Laufzeit und Modell nach Aufgabe</option>
                <option value="gemini-3.8-flash">Gemini 3.8 Flash (Free-Tier, API-Key erforderlich)</option>
                <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite (Schnell · 0 €)</option>
                <option value="gemini-3.6-flash">Gemini 3.6 Flash (Free-Tier)</option>
                <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite (Free-Tier · Schnell)</option>
                <option value="gpt-oss-20b-free" disabled>
                  GPT-OSS 20B (Open Cloud · deaktiviert)
                </option>
                {(openCodeStatus?.availableModels ?? []).map((modelId) => (
                  <option key={modelId} value={`opencode-${modelId}`}>
                    {modelId} (OpenCode · verifiziert 0 €)
                  </option>
                ))}
                <option value="llama-3.2-1b-coreml">
                  Llama 3.2 1B (Apple CoreML · iPhone Lokal · 0 €)
                </option>
                <option value="llama-3.2-3b-coreml">
                  Llama 3.2 3B (Apple CoreML · iPhone Lokal · 0 €)
                </option>
                <option value="qwen-2.5-3b-coreml">
                  Qwen 2.5 3B (Apple MLX · iPhone Lokal · 0 €)
                </option>
                <option value="deepseek-r1-distill-1.5b">
                  DeepSeek-R1 1.5B (Apple MLX · iPhone Lokal · 0 €)
                </option>
                <option value="gemma-3-4b-it">
                  Gemma 3 4B IT (MediaPipe · iPhone Lokal · 0 €)
                </option>
                <option value="apple-foundation-model">
                  Apple Foundation Models (iOS 26+ · Apple Intelligence · lokal · 0 €)
                </option>
                <option value="webgpu-llama-3.2-1b">
                  Llama 3.2 1B (WebGPU · Safari 26+ · lokal · 0 €)
                </option>
              </select>
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 text-[10px] leading-4 text-slate-500">
                  OpenCode: {openCodeStatus?.message ?? 'Verbindungsstatus wird geprüft …'}
                </p>
                {openCodeStatus?.configured && !openCodeStatus.modelReady && (
                  <button type="button" onClick={startOpenCodeConnection} disabled={openCodeAuthBusy} className="min-h-[34px] rounded-lg border border-violet-400/30 px-3 text-[10px] text-violet-200 disabled:opacity-50">
                    {openCodeAuthBusy ? 'Verbinde …' : 'OpenCode verbinden'}
                  </button>
                )}
              </div>
              {openCodeAuthAttempt && (
                <div className="sm:col-span-2 rounded-xl border border-violet-400/20 bg-violet-500/[0.05] p-3 space-y-2">
                  <a href={openCodeAuthAttempt.url} target="_blank" rel="noreferrer" className="text-xs text-violet-200 underline">OpenCode-Autorisierung öffnen</a>
                  <p className="text-[10px] text-slate-400">{openCodeAuthAttempt.instructions}</p>
                  {(openCodeAuthAttempt.paste || openCodeAuthAttempt.mode === 'code') && (
                    <div className="flex gap-2">
                      <input value={openCodeAuthCode} onChange={(event) => setOpenCodeAuthCode(event.target.value)} placeholder="OAuth-Code oder Redirect-URL" className="min-w-0 flex-1 min-h-[38px] rounded-lg bg-[#090B10] border border-white/10 px-2 text-xs text-white" />
                      <button type="button" onClick={completeOpenCodeConnection} disabled={!openCodeAuthCode.trim() || openCodeAuthBusy} className="min-h-[38px] px-3 rounded-lg bg-violet-500/20 text-xs text-violet-100 disabled:opacity-40">Code senden</button>
                    </div>
                  )}
                  <button type="button" onClick={refreshOpenCodeConnection} disabled={openCodeAuthBusy} className="min-h-[36px] rounded-lg bg-white/[0.08] px-3 text-[10px] text-white disabled:opacity-50">Anmeldestatus prüfen</button>
                </div>
              )}
              {openCodeAuthMessage && <p role="status" className="sm:col-span-2 text-[10px] text-violet-200">{openCodeAuthMessage}</p>}

              <select
                value={selectedProjectId}
                onChange={(e) => { setSelectedProjectId(e.target.value); setUseProjectMemory(false); }}
                className="min-h-[44px] w-full min-w-0 max-w-full bg-[#090B10] border border-white/[0.1] rounded-lg px-3 text-xs text-slate-200 focus:outline-none focus:border-[#2563EB] sm:w-auto sm:max-w-full sm:flex-1"
              >
                <option value="">Kein Projektkontext</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    Projekt: {p.title}
                  </option>
                ))}
              </select>
              {selectedProjectId && <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={useProjectMemory}
                  onChange={event => setUseProjectMemory(event.target.checked)} />
                Passende Projektnotizen bei dieser Anfrage an das Modell übergeben
              </label>}

              <button
                type="button"
                onClick={() => setUseWebSearch((v) => !v)}
                disabled={selectedModel === 'webgpu-llama-3.2-1b'}
                className={`min-h-[44px] w-full justify-center px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap sm:w-auto sm:shrink-0 ${
                  selectedModel === 'webgpu-llama-3.2-1b'
                    ? 'bg-[#090B10] border-white/[0.1] text-slate-600 opacity-50 cursor-not-allowed'
                    : useWebSearch
                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                      : 'bg-[#090B10] border-white/[0.1] text-slate-400 hover:text-white'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                Websuche {useWebSearch ? 'Ein' : 'Aus'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleClearChat}
              className="min-h-[44px] self-start px-3 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/[0.05] inline-flex items-center gap-1.5 transition-colors sm:self-auto sm:shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Verlauf leeren
            </button>
          </div>

          {selectedModel === 'apple-foundation-model' && (
            <div className="mx-4 mt-4 rounded-xl border border-white/[0.08] bg-[#090B10] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-200">Apple Foundation Models · Geräteprüfung</div>
                <button
                  type="button"
                  onClick={() => void handleNativeDiagnostics()}
                  disabled={nativeDiagnosticsLoading}
                  className="min-h-[34px] rounded-lg border border-white/[0.12] px-3 text-[11px] font-medium text-slate-200 disabled:opacity-50"
                >
                  {nativeDiagnosticsLoading ? 'Prüfe …' : 'Verfügbarkeit prüfen'}
                </button>
              </div>
              {nativeDiagnostics && (
                <div className="space-y-1 text-[11px]">
                  <div className={nativeDiagnostics.readyForGerman ? 'text-emerald-300' : 'text-amber-300'}>
                    {nativeDiagnostics.status || (nativeDiagnostics.ok ? 'STATUS UNBEKANNT' : 'PRÜFUNG FEHLGESCHLAGEN')}
                  </div>
                  <p className="text-slate-400">
                    {nativeDiagnostics.message || nativeDiagnostics.error || 'Keine Diagnosedetails verfügbar.'}
                  </p>
                  {nativeDiagnostics.available && nativeDiagnostics.contextSize && (
                    <p className="text-slate-500">Kontextlimit: {nativeDiagnostics.contextSize.toLocaleString('de-DE')} Tokens</p>
                  )}
                </div>
              )}
              {!nativeDiagnostics && (
                <p className="text-[11px] text-slate-500">
                  Verfügbarkeit wird erst auf der nativen ZERO-iOS-App geprüft. iOS-Version allein garantiert keine Modellbereitschaft.
                </p>
              )}
            </div>
          )}

          {selectedModel === 'webgpu-llama-3.2-1b' && (
            <div className="mx-4 mt-4 p-3.5 rounded-xl border border-sky-500/20 bg-sky-500/[0.06] space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-sky-200">Lokales Llama 3.2 1B · WebGPU</div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Einmaliger Download ca. 705 MB · etwa 879 MB GPU-Speicher · danach lokal im Browser-Cache.
                    WLAN empfohlen. Keine API-Kosten; Safari kann Cache-Daten bei Speichermangel löschen.
                  </p>
                </div>
                <div className="flex gap-2 shrink-0">
                  {!webgpuModelLoaded ? (
                    <button
                      type="button"
                      onClick={handleLoadWebGPULocalModel}
                      disabled={webgpuModelLoading}
                      className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      {webgpuModelLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                      {webgpuModelLoading ? 'Lädt …' : 'Modell laden'}
                    </button>
                  ) : (
                    <>
                      <span className="min-h-[36px] px-3 rounded-lg border border-emerald-500/30 text-emerald-300 text-xs inline-flex items-center">
                        Lokal bereit
                      </span>
                      <button
                        type="button"
                        onClick={handleUnloadWebGPULocalModel}
                        className="min-h-[36px] px-3 rounded-lg border border-white/[0.1] text-slate-300 text-xs"
                      >
                        GPU freigeben
                      </button>
                    </>
                  )}
                </div>
              </div>
              {webgpuModelLoading && webgpuProgress && (
                <div className="space-y-1.5">
                  <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-[width]"
                      style={{ width: `${Math.round(webgpuProgress.progress * 100)}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {Math.round(webgpuProgress.progress * 100)}% · {webgpuProgress.text}
                  </div>
                </div>
              )}
              {!webgpuModelLoading && webgpuProgress && (
                <div className="text-[10px] text-emerald-300">{webgpuProgress.text}</div>
              )}
            </div>
          )}

          {/* Messages */}
          <div className="p-4 sm:p-6 space-y-4 max-h-[52vh] min-h-[320px] overflow-y-auto">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#161B26] border border-white/[0.08] text-slate-100'
                  }`}
                >
                  {m.content}
                  {m.role === 'assistant' && m.content.trim() && onUseAsFilmIdea && (
                    <button type="button" disabled={chatLoading} onClick={() => onUseAsFilmIdea(m.content)} className="mt-3 block min-h-[44px] rounded-lg border border-sky-400/30 px-3 text-xs font-medium text-sky-200 disabled:opacity-50">Als Filmidee übernehmen</button>
                  )}
                  {m.routingSteps && m.routingSteps.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-white/[0.08] text-[11px] text-slate-400 font-mono space-y-0.5">
                      {m.routingSteps.map((step, idx) => (
                        <div key={idx}>{step}</div>
                      ))}
                    </div>
                  )}
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-white/[0.08] flex flex-wrap gap-3">
                      {m.sources.map((src, i) => (
                        <a
                          key={i}
                          href={src.uri}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-sky-400 hover:underline inline-flex items-center gap-1"
                        >
                          {src.title}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {(webgpuAssistantDraft || (chatLoading && selectedModel !== 'webgpu-llama-3.2-1b')) && (
              <div className="flex flex-col items-start">
                <div className="max-w-[92%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap bg-[#161B26] border border-sky-500/20 text-slate-100">
                  {webgpuAssistantDraft || 'ZERO denkt nach …'}
                </div>
              </div>
            )}
          </div>

          {chatError && (
            <div className="mx-4 mb-3 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {chatError}
            </div>
          )}

          {/* Input */}
          <form
            onSubmit={handleSendChat}
            className="p-4 border-t border-white/[0.08] flex items-center gap-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Aufgabe an ZERO BRAIN · /lokal für lokale Werkzeuge"
              className="flex-1 min-w-0 min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-4 text-base sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
            />
            <button
              type="submit"
              disabled={chatLoading || persistentBusy || !input.trim() || (localCommandHandoff(input) === undefined && selectedModel === 'webgpu-llama-3.2-1b' && !webgpuModelLoaded)}
              className="min-h-[48px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {chatLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span className="hidden sm:inline">Senden</span>
            </button>
          </form>
        </div>
      )}

      {mode === 'assistant' && <PersistentStudioOrder projects={projects} modes={['chat','coding']} prompt={input} onBusyChange={setPersistentBusy}
        disabled={chatLoading || Boolean(localCommandHandoff(input)) || Boolean(detectLocalFilmIntent(input)) || useProjectMemory || useWebSearch || selectedModel !== 'auto'} />}

      {mode === 'web' && (
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white">ZERO WEB INTELLIGENCE</h2>
            <p className="text-xs text-slate-400 mt-1">
              Echte Websuche über Gemini 2.5 Flash-Lite Free Tier mit belegten Quellenlinks; ZERO begrenzt Suchläufe zusätzlich auf 100 pro Tag.
            </p>
          </div>

          <form onSubmit={handleResearch} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={researchQuery}
              onChange={(e) => setResearchQuery(e.target.value)}
              placeholder="Recherchethema eingeben (z.B. Apple MLX Swift iOS 18 Performance oder Open-Source TTS Lizenzen)..."
              className="flex-1 min-w-0 min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-4 text-base sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
            />
            <button
              type="submit"
              disabled={researchLoading || !researchQuery.trim()}
              className="min-h-[48px] px-5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {researchLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
              Recherchieren
            </button>
          </form>

          {researchError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {researchError}
            </div>
          )}

          {researchResult ? (
            <div className="space-y-4 pt-2 border-t border-white/[0.08]">
              <div className="text-xs text-slate-400 font-mono">
                {researchResult.modelUsed} · Kosten: 0,00 € · {researchResult.sources.length} Quellen
              </div>
              <div className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                {researchResult.report}
              </div>
              {researchResult.sources.length > 0 && (
                <div className="pt-3 border-t border-white/[0.08] space-y-2">
                  <h3 className="text-xs font-semibold text-slate-300">Verifizierte Quellenangaben</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {researchResult.sources.map((s, idx) => (
                      <a
                        key={idx}
                        href={s.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="p-3 rounded-xl bg-[#090B10] border border-white/[0.08] hover:border-sky-500/40 text-xs text-sky-400 flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{s.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-slate-500">
              Starte eine Recherche, um geprüfte Fakten und Quellenberichte zu generieren.
            </div>
          )}
        </div>
      )}

      {mode === 'automation' && (
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white">ZERO AUTOMATION ENGINE</h2>
            <p className="text-xs text-slate-400 mt-1">
              Erstellt einen Plan aus kostenlosen Arbeitsschritten. Externe Aktionen erfordern eine gesonderte Freigabe.
            </p>
          </div>

          <form onSubmit={handleStartAutomation} className="space-y-3">
            <textarea
              rows={2}
              aria-label="Automatisierungsziel"
              placeholder="Zum Beispiel einen Ablauf für Projektprüfung, Audio und Export planen"
              value={autoGoal}
              onChange={(e) => setAutoGoal(e.target.value)}
              className="w-full bg-[#090B10] border border-white/[0.1] rounded-xl p-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={includeGate}
                  onChange={(e) => setIncludeGate(e.target.checked)}
                  className="rounded border-white/20 bg-[#090B10]"
                />
                Externe Freigabe-Schranke (Safety Gate) einschließen
              </label>

              <button
                type="submit"
                disabled={autoLoading || !autoGoal.trim()}
                className="min-h-[48px] px-5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                {autoLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Workflow planen
              </button>
            </div>
          </form>

          <ProjectPreflight projects={projects} scheduling={reviewScheduling}
            onSchedule={(project, workflow, source, query, confirmedModel) => void handleScheduleReview(project, workflow, source, query, confirmedModel)} />

          {autoError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {autoError}
            </div>
          )}

          <div className="space-y-4">
            {runs.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Noch kein Automatisierungslauf gestartet.
              </p>
            ) : (
              runs.map((run) => (
                <div
                  key={run.id}
                  className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-white">{run.goal}</p>
                    <span className="text-xs font-mono text-sky-400">
                      {run.status === 'pausiert_bestätigung'
                        ? 'WARTET AUF FREIGABE'
                        : run.status.toUpperCase()}
                    </span>
                    {run.execution && run.execution.kind !== 'studio-model-v1' && (run.status === 'geplant' || run.status === 'läuft') &&
                      <button type="button" disabled={Boolean(cancellingRunId)} onClick={() => void handleCancelReview(run.id)}
                        className="zero-action rounded-lg bg-slate-700 px-3 text-xs text-white disabled:opacity-50">
                        Auftrag abbrechen
                      </button>}
                  </div>
                  <div className="space-y-2">
                    {run.steps.map((st) => (
                      <div
                        key={st.id}
                        className="flex items-start justify-between gap-3 py-2 border-t border-white/[0.06] text-xs"
                      >
                        <div>
                          <p className="font-medium text-slate-200">
                            {st.title} <span className="text-slate-500">· {st.module}</span>
                          </p>
                          <p className="text-slate-400 mt-0.5">{st.outputSummary}</p>
                          {run.status === 'abgeschlossen' && run.execution && st.status === 'erfolgreich' && st.artifact &&
                            <button type="button" className="zero-action mt-2 rounded-lg bg-slate-700 px-3 text-xs text-white"
                              onClick={async () => {
                                try {
                                  const artifact = st.artifact?.format === 'txt'
                                    ? (await apiRequest<{ artifact: AutomationArtifact }>(`/api/automation/${run.id}/knowledge-report`)).artifact
                                    : st.artifact;
                                  if (artifact) saveStudioArtifact(artifact, run.goal);
                                } catch (error) { setAutoError(getAutomationActionError(error, 'Ergebnis konnte nicht gespeichert werden.')); }
                              }}>
                              {{ srt: 'SRT-Entwurf speichern', wav: 'WAV-Geräusch speichern', txt: 'Recherchebericht speichern', json: 'Textpaket speichern', jpg: 'Bild im Task Center abrufen' }[st.artifact.format]}
                            </button>}
                        </div>
                        {st.status === 'bestätigung_erforderlich' ? (
                          <button
                            disabled={confirmingRunId === run.id}
                            onClick={() => void handleConfirmGate(run.id)}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold inline-flex items-center gap-1.5 shrink-0"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {confirmingRunId === run.id ? 'Speichere...' : 'Freigabe erteilen'}
                          </button>
                        ) : (
                          <span className={`inline-flex items-center gap-1 shrink-0 font-mono ${
                            st.status === 'erfolgreich' ? 'text-emerald-400' :
                            st.status === 'fehler' ? 'text-rose-400' :
                            st.status === 'freigegeben' ? 'text-sky-400' :
                            st.status === 'läuft' ? 'text-amber-300' : 'text-slate-400'
                          }`}>
                            {st.status === 'erfolgreich' ? 'ERFOLGREICH' :
                              st.status === 'fehler' ? 'FEHLER' :
                              st.status === 'freigegeben' ? 'FREIGEGEBEN · WARTET AUF AUSFÜHRUNG' :
                              st.status === 'läuft' ? 'LÄUFT' : st.status === 'abgebrochen' ? 'ABGEBROCHEN' : 'WARTEND'}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
