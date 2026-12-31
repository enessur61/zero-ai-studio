import { WEBGPU_PENDING_EVENT } from '../lib/webgpuPendingModels.ts';
import type { StudioTask } from '../lib/studioSession.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Play, Power, RefreshCw, Rocket, Search } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { cloudflareClient } from '../lib/studioUpload.ts';
import { isNativeIOSCoreMLAvailable } from '../lib/iosCoreMLBridge.ts';
import {
  type IOSRuntimeSuiteInfo,
  ModelRegistry,
  type RegistryVerificationResult,
} from '../lib/modelRegistry.ts';
import type {
  ExecutionMode,
  FreeTierClassification,
  ModelCategory,
  ModelDefinition,
} from '../types/zero.ts';
import { StatusLabel } from './StatusLabel.tsx';
import {
  checkWebGPULocalModelSupport,
  generateWebGPULocalChat,
  getLoadedWebGPULocalModelId,
  getLoadedWebGPULocalModelIds,
  getPendingWebGPULocalModelIds,
  discardPendingWebGPUModel,
  type WebGPULocalModelId,
  getWebGPULocalMemoryUsageMB,
  restorePersistedWebGPULocalModels,
  isWebGPULocalModelLoaded,
  loadWebGPULocalModel,
  WEBGPU_LOCAL_MODEL_ID,
  WEBGPU_LOCAL_MODELS,
} from '../lib/webgpuLocalModel.ts';
import { IPhoneRuntimePanel } from './IPhoneRuntimePanel.tsx';
import { runLocalModelTypeSuite } from '../lib/localModelTypeSuite.ts';

interface ModelHubViewProps {
  models: ModelDefinition[];
  onModelUpdated: (updated: ModelDefinition) => void;
  onModelsReplaced?: (models: ModelDefinition[]) => void;
  onTaskChange?: (task: StudioTask | null) => void;
}

const FREE_TIER_LABELS: Array<'ALLE' | FreeTierClassification> = [
  'ALLE',
  'DAUERHAFT KOSTENLOS (LOKAL)',
  'DAUERHAFT KOSTENLOS (OPEN CLOUD)',
  'EINGESCHRÄNKT KOSTENLOS (FREE TIER)',
  'HARDWARE / SERVER ERFORDERLICH',
  'GESPERRT (KOSTENPFLICHTIG)',
];

export function ModelHubView({
  models,
  onModelUpdated,
  onModelsReplaced,
  onTaskChange,
}: ModelHubViewProps) {
  const [search, setSearch] = useStudioDraft<string>('model-search', '');
  const [execFilter, setExecFilter] = useState<'ALLE' | ExecutionMode>('ALLE');
  const [catFilter, setCatFilter] = useState<'ALLE' | ModelCategory>('ALLE');
  const [tierFilter, setTierFilter] = useState<'ALLE' | FreeTierClassification>('ALLE');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [registeringCoreML, setRegisteringCoreML] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [iosRuntime, setIosRuntime] = useState<IOSRuntimeSuiteInfo | null>(null);
  const [registryReport, setRegistryReport] = useState<RegistryVerificationResult | null>(null);
  const [webGpuSupported, setWebGpuSupported] = useState<boolean | null>(null);
  const [webGpuMessage, setWebGpuMessage] = useState('Noch nicht geprüft.');
  const [webGpuLoading, setWebGpuLoading] = useState(false);
  const [webGpuProgress, setWebGpuProgress] = useState(0);
  const [webGpuProgressText, setWebGpuProgressText] = useState('');
  const [pendingModels, setPendingModels] = useState(getPendingWebGPULocalModelIds);
  useEffect(() => {
    const refresh = () => setPendingModels(getPendingWebGPULocalModelIds());
    window.addEventListener(WEBGPU_PENDING_EVENT, refresh);
    window.addEventListener('pageshow', refresh);
    refresh();
    return () => { window.removeEventListener(WEBGPU_PENDING_EVENT, refresh); window.removeEventListener('pageshow', refresh); };
  }, []);
  useEffect(() => {
    onTaskChange?.(webGpuLoading ? { state: 'running', label: webGpuProgressText || 'Lokales Modell wird vorbereitet', percent: Math.round(webGpuProgress * 100) }
      : pendingModels.length ? { state: 'interrupted', label: pendingModels.length + ' angefangene Modellaufträge · im Model Hub fortsetzen', percent: 0 } : null);
  }, [onTaskChange, webGpuLoading, webGpuProgress, webGpuProgressText, pendingModels]);
  const [selectedWebGpuModelId, setSelectedWebGpuModelId] = useState<string>(() => getPendingWebGPULocalModelIds()[0] ?? getLoadedWebGPULocalModelId() ?? WEBGPU_LOCAL_MODEL_ID);
  const [webGpuLoaded, setWebGpuLoaded] = useState(() => isWebGPULocalModelLoaded(selectedWebGpuModelId as WebGPULocalModelId));
  const [residentModelIds, setResidentModelIds] = useState<string[]>(getLoadedWebGPULocalModelIds());
  const [residentMemoryMB, setResidentMemoryMB] = useState(getWebGPULocalMemoryUsageMB());
  const webGpuProbeRef = useRef(false);
  const nativeBridgeActive = isNativeIOSCoreMLAvailable();

  async function verifyAndActivateLoadedWebGpuModel(modelId: typeof WEBGPU_LOCAL_MODELS[number]['modelId'] = selectedWebGpuModelId as typeof WEBGPU_LOCAL_MODELS[number]['modelId']) {
    if (!isWebGPULocalModelLoaded() || webGpuProbeRef.current) return;
    webGpuProbeRef.current = true;
    try {
      const probe = await generateWebGPULocalChat([
        { role: 'user', content: 'Antworte exakt mit dem Wort BEREIT.' },
      ], undefined, modelId);
      if (!probe.trim()) throw new Error('Das Modell hat auf den lokalen Inferenztest nicht geantwortet.');
      const data = await apiRequest<{ model: ModelDefinition }>('/api/models/webgpu/activate', {
        method: 'POST',
        body: JSON.stringify({
          // The server catalog uses ZERO IDs; WebLLM uses a separate runtime model ID.
          modelId: WEBGPU_LOCAL_MODELS.find((item) => item.modelId === modelId)?.id ?? '',
          probeResponse: probe.slice(0, 1000),
        }),
      });
      onModelUpdated(data.model);
      setWebGpuLoaded(true);
      setResidentModelIds(getLoadedWebGPULocalModelIds());
      setResidentMemoryMB(getWebGPULocalMemoryUsageMB());
      setWebGpuMessage('Lokale WebGPU-Inferenz auf diesem Gerät erfolgreich. ZERO hat die lokale Verfügbarkeit gespeichert; der Server bestätigt damit ausdrücklich keinen verifizierten Adapter.');
    } catch (err) {
      setWebGpuMessage(err instanceof Error ? err.message : 'Lokaler Inferenztest fehlgeschlagen.');
      webGpuProbeRef.current = false;
    }
  }

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      const remembered = getLoadedWebGPULocalModelIds();
      if (remembered.length === 0) {
        setWebGpuLoaded(false);
        setResidentModelIds([]);
        setResidentMemoryMB(0);
      }
      const persisted = await restorePersistedWebGPULocalModels((modelName, progress) => {
        if (cancelled) return;
        setWebGpuLoading(true);
        setWebGpuProgress(progress.progress);
        setWebGpuProgressText(`${modelName}: ${progress.text}`);
      });
      if (cancelled) return;
      const loaded = getLoadedWebGPULocalModelIds();
      setResidentModelIds(loaded);
      setResidentMemoryMB(getWebGPULocalMemoryUsageMB());
      setWebGpuLoaded(loaded.includes(selectedWebGpuModelId as typeof WEBGPU_LOCAL_MODELS[number]['modelId']));
      if (loaded.length > 0) {
        setSelectedWebGpuModelId(loaded[loaded.length - 1]);
        for (const modelId of cloudflareClient() ? [] : persisted.restored) {
          webGpuProbeRef.current = false;
          await verifyAndActivateLoadedWebGpuModel(modelId);
          if (cancelled) return;
        }
        setWebGpuMessage(`ZERO LOCAL RUNTIME wiederhergestellt: ${loaded.length} Modell(e) erneut in den GPU-Speicher geladen.`);
      }
      if (persisted.failures.length > 0) {
        setWebGpuMessage(`Runtime-Wiederherstellung teilweise fehlgeschlagen: ${persisted.failures.join(' · ')}`);
      }
      setWebGpuLoading(false);
    };
    void restore().catch((error) => {
      if (!cancelled) {
        setWebGpuMessage(error instanceof Error ? error.message : 'WebGPU-Runtime konnte nicht wiederhergestellt werden.');
        setWebGpuLoading(false);
      }
    });
    return () => { cancelled = true; };
    // Restore only the user's previously loaded local models when the Model Hub opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const registryRef = useRef<ModelRegistry>(new ModelRegistry(models));

  useEffect(() => {
    registryRef.current.syncFromList(models);
  }, [models]);

  const verifyAndRegisterLlama = useCallback(
    async (announceFeedback: boolean) => {
      setRegisteringCoreML(true);
      try {
        const result = await registryRef.current.verifyAndRegisterLlama32();
        setIosRuntime(result.iosRuntime);
        setRegistryReport(result);

        if (onModelsReplaced) {
          onModelsReplaced(result.allModels);
        } else {
          result.registeredModels.forEach((m) => onModelUpdated(m));
        }

        if (announceFeedback) {
          const readyNames = result.registeredModels
            .map((m) => `${m.id} (${m.status})`)
            .join(', ');
          setFeedback(
            `ModelRegistry Prüfung abgeschlossen (${result.latencyMs} ms): ${readyNames}.`
          );
        }
      } catch (err) {
        if (announceFeedback) {
          setFeedback(
            err instanceof Error
              ? err.message
              : 'ModelRegistry Adapter-Prüfung fehlgeschlagen'
          );
        }
      } finally {
        setRegisteringCoreML(false);
      }
    },
    [onModelUpdated, onModelsReplaced]
  );

  useEffect(() => {
    if (cloudflareClient()) {
      // Opening the hub must not advance the migrated database's revision.
      // Only the explicit registration button may update the shared registry.
      const request = new AbortController();
      void apiRequest<IOSRuntimeSuiteInfo>('/api/models/ios-runtime', { signal: request.signal })
        .then(info => { if (!request.signal.aborted) setIosRuntime(info); })
        .catch(() => { if (!request.signal.aborted) setFeedback('iOS-Paket konnte nicht geprüft werden.'); });
      return () => request.abort();
    }
    void verifyAndRegisterLlama(false);
    // Run dynamic adapter verification & Llama 3.2 registration on Hub mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const categories = useMemo(() => {
    const set = new Set<ModelCategory>(models.map((m) => m.category));
    return ['ALLE', ...Array.from(set)] as Array<'ALLE' | ModelCategory>;
  }, [models]);

  const filtered = useMemo(() => {
    return models.filter((m) => {
      if (execFilter !== 'ALLE' && m.executionMode !== execFilter) return false;
      if (catFilter !== 'ALLE' && m.category !== catFilter) return false;
      if (tierFilter !== 'ALLE' && m.freeTierType !== tierFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.family.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q) ||
          m.license.toLowerCase().includes(q) ||
          m.capabilities.some((c) => c.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [models, execFilter, catFilter, tierFilter, search]);

  async function handleLoadWebGpuModel(modelId = selectedWebGpuModelId) {
    if (webGpuLoading || isWebGPULocalModelLoaded(modelId as WebGPULocalModelId)) return;
    setSelectedWebGpuModelId(modelId);
    webGpuProbeRef.current = false;
    setWebGpuLoading(true);
    setWebGpuProgress(0);
    setFeedback(null);
    try {
      const support = await checkWebGPULocalModelSupport();
      setWebGpuSupported(support.supported);
      setWebGpuMessage(support.message);
      if (!support.supported) throw new Error(support.message);
      const selectedPreset = WEBGPU_LOCAL_MODELS.find((item) => item.modelId === modelId);
      if (!selectedPreset) throw new Error('Unbekanntes lokales Modell.');
      await loadWebGPULocalModel((progress) => {
        setWebGpuProgress(progress.progress);
        setWebGpuProgressText(progress.text);
      }, selectedPreset.modelId);
      setWebGpuLoaded(true);
      setResidentModelIds(getLoadedWebGPULocalModelIds());
      setResidentMemoryMB(getWebGPULocalMemoryUsageMB());
      await verifyAndActivateLoadedWebGpuModel(selectedPreset.modelId);
      setFeedback(
        webGpuProbeRef.current
          ? `${selectedPreset.name} wurde lokal geladen und der Inferenztest gestartet.`
          : `${selectedPreset.name} wurde lokal geladen. ZERO prüft jetzt die lokale Inferenz.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'WebGPU-Modell konnte nicht geladen werden.');
    } finally {
      setWebGpuLoading(false);
    }
  }


  async function handleLoadAllWebGpuModels() {
    if (webGpuLoading || testingAll) return;
    setWebGpuLoading(true);
    setWebGpuProgress(0);
    const results: string[] = [];
    try {
      const support = await checkWebGPULocalModelSupport();
      setWebGpuSupported(support.supported);
      if (!support.supported) throw new Error(support.message);
      for (const preset of WEBGPU_LOCAL_MODELS) {
        try {
          await loadWebGPULocalModel((progress) => {
            setWebGpuProgress(progress.progress);
            setWebGpuProgressText(`${preset.name}: ${progress.text}`);
          }, preset.modelId);
          setSelectedWebGpuModelId(preset.modelId);
          setWebGpuLoaded(true);
          webGpuProbeRef.current = false;
          await verifyAndActivateLoadedWebGpuModel(preset.modelId);
          results.push(`${preset.name}: geladen und Inferenz geprüft`);
        } catch (error) {
          results.push(`${preset.name}: ${error instanceof Error ? error.message : 'Laden fehlgeschlagen'}`);
        }
        setResidentModelIds(getLoadedWebGPULocalModelIds());
        setResidentMemoryMB(getWebGPULocalMemoryUsageMB());
      }
      setFeedback(`Multi-Modell-Ladevorgang abgeschlossen. ${results.join(' · ')}`);
    } finally {
      setResidentModelIds(getLoadedWebGPULocalModelIds());
      setResidentMemoryMB(getWebGPULocalMemoryUsageMB());
      setWebGpuLoaded(isWebGPULocalModelLoaded(selectedWebGpuModelId as typeof WEBGPU_LOCAL_MODELS[number]['modelId']));
      setWebGpuLoading(false);
    }
  }

  async function handleTest(model: ModelDefinition) {
    setTestingId(model.id);
    setFeedback(null);
    try {
      const updated = await registryRef.current.verifyAndRegisterModel(model.id);
      onModelUpdated(updated);
      setFeedback(`${updated.name}: ${updated.lastTestMessage}`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Test fehlgeschlagen');
    } finally {
      setTestingId(null);
    }
  }

  async function handleTestAll() {
    if (testingAll || webGpuLoading) return;
    setTestingAll(true);
    setFeedback(null);
    const report: string[] = [];
    let latestModels = models;
    try {
      const data = await registryRef.current.verifyAndRegisterAll();
      latestModels = data.models;
      if (onModelsReplaced) {
        onModelsReplaced(data.models);
      } else {
        data.models.forEach((m) => onModelUpdated(m));
      }
      const okCount = data.models.filter(
        (m) => m.status === 'FUNKTIONIERT' || m.status === 'LOKAL INSTALLIERT'
      ).length;
      const activeCount = data.models.filter((m) => m.enabled).length;
      report.push(`Cloud-/Serverprüfung: ${okCount}/${data.testedCount} erfolgreich; ${activeCount} kostenlose Modelle aktiviert.`);
    } catch (err) {
      report.push(`Cloud-/Serverprüfung: ${err instanceof Error ? err.message : 'fehlgeschlagen'}.`);
    }

    // Probe the local creative engines on this device. These are editing/rendering
    // tools, not generative image/video AI models.
    try {
      const localSuite = await runLocalModelTypeSuite((label) => setFeedback(label));
      const activated: ModelDefinition[] = [];
      for (const probe of localSuite.probes) {
        const result = await apiRequest<{ model: ModelDefinition }>('/api/models/local/activate', {
          method: 'POST',
          body: JSON.stringify({ modelId: probe.modelId, probeResponse: probe.probeResponse }),
        });
        activated.push(result.model);
      }
      const updatedModels = latestModels.map((model) => activated.find((item) => item.id === model.id) ?? model);
      if (onModelsReplaced) onModelsReplaced(updatedModels);
      else activated.forEach((model) => onModelUpdated(model));
      report.push(`Lokale Kreativ-Engines: ${activated.length}/3 Geräte-Proben erfolgreich (Canvas-Bildbearbeitung, Timeline-Video, WebAudio-Musik). Die Verfügbarkeit ist gespeichert; der Server führt diese Proben nicht als verifizierte Adaptertests.`);
      if (localSuite.failures.length) report.push(`Nicht bestanden: ${localSuite.failures.join(' | ')}.`);
    } catch (err) {
      report.push(`Lokale Kreativ-Engines: ${err instanceof Error ? err.message : 'Browser-Test fehlgeschlagen'}.`);
    }

    // Browser GPU work must happen on the user's device. Download only the selected,
    // registry-confirmed model; never try to load every model into iPhone memory.
    setWebGpuLoading(true);
    setWebGpuProgress(0);
    try {
      const support = await checkWebGPULocalModelSupport();
      setWebGpuSupported(support.supported);
      setWebGpuMessage(support.message);
      if (!support.supported) {
        report.push('Lokales WebGPU-Modell: auf diesem Browser/Gerät nicht verfügbar; kein Download gestartet.');
      } else {
        const preset = WEBGPU_LOCAL_MODELS.find((item) => item.modelId === selectedWebGpuModelId) ?? WEBGPU_LOCAL_MODELS[0];
        await loadWebGPULocalModel((progress) => {
          setWebGpuProgress(progress.progress);
          setWebGpuProgressText(progress.text);
        }, preset.modelId);
        setWebGpuLoaded(true);
        setResidentModelIds(getLoadedWebGPULocalModelIds());
        setResidentMemoryMB(getWebGPULocalMemoryUsageMB());
        // The server-side full test may revoke stale browser-model activation; always re-probe here.
        webGpuProbeRef.current = false;
        await verifyAndActivateLoadedWebGpuModel();
        report.push(`Lokales WebGPU-Modell: ${preset.name} geladen. Der genaue Inferenz-/Aktivierungsstatus steht im WebGPU-Statusfeld.`);
      }
    } catch (err) {
      setWebGpuLoaded(false);
      report.push(`Lokales WebGPU-Modell: ${err instanceof Error ? err.message : 'Laden fehlgeschlagen'}.`);
    } finally {
      setWebGpuLoading(false);
      setTestingAll(false);
    }
    setFeedback(`Ein-Schritt-Prüfung abgeschlossen. ${report.join(' ')} Kostenpflichtige Modelle und externe GPU-Fallbacks bleiben gesperrt.`);
  }

  async function handleToggle(model: ModelDefinition) {
    setTogglingId(model.id);
    setFeedback(null);
    try {
      const data = await apiRequest<{ model: ModelDefinition }>(`/api/models/${model.id}/toggle`, {
        method: 'POST',
      });
      onModelUpdated(data.model);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Umschalten blockiert');
    } finally {
      setTogglingId(null);
    }
  }

  function tierColor(tier?: FreeTierClassification): string {
    if (tier === 'DAUERHAFT KOSTENLOS (LOKAL)') return 'text-emerald-400';
    if (tier === 'DAUERHAFT KOSTENLOS (OPEN CLOUD)') return 'text-sky-400';
    if (tier === 'EINGESCHRÄNKT KOSTENLOS (FREE TIER)') return 'text-amber-300';
    if (tier === 'GESPERRT (KOSTENPFLICHTIG)') return 'text-rose-400';
    return 'text-slate-400';
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">ZERO MODEL HUB</h1>
          <p className="text-xs text-slate-400 mt-1">
            Klare Trennung nach lokalen Werkzeugen, Gemini-Free-Tier (API-Key/Kontingent), nicht verfügbaren Providern, Hardware-Pflicht und gesperrten Bezahlanbietern.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleTestAll()}
          disabled={testingAll || webGpuLoading}
          className="min-h-[42px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-xs font-medium text-white inline-flex items-center justify-center gap-2 min-w-0 max-w-full sm:shrink-0"
        >
          {testingAll ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
          Alle kostenlosen Modelle einrichten & testen
        </button>
      </div>

      {/* Browser-local WebGPU model, independent from the native iOS/CoreML package. */}
      <section className="bg-[#11151E] border border-sky-500/25 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-full space-y-1">
            <p className="text-xs font-mono text-sky-300">ZERO LOCAL RUNTIME · WEBGPU</p>
            <h2 className="text-base font-semibold text-white">Lokale Open-Source-Modelle · direkt auf diesem Gerät</h2>
            <label className="block text-xs text-slate-300 mt-2">
              Lokales Modell auswählen
              <select value={selectedWebGpuModelId} onChange={(event) => { const nextId = event.target.value; webGpuProbeRef.current = false; setSelectedWebGpuModelId(nextId); setWebGpuLoaded(isWebGPULocalModelLoaded(nextId as typeof WEBGPU_LOCAL_MODELS[number]['modelId'])); setWebGpuProgress(0); }} disabled={webGpuLoading} className="mt-1 block w-full min-h-[40px] rounded-lg bg-[#090B10] border border-white/10 px-3 text-white">
                {WEBGPU_LOCAL_MODELS.map((item) => <option key={item.modelId} value={item.modelId}>{item.name} · ca. {item.vramMB} MB GPU{residentModelIds.includes(item.modelId) ? ' · geladen' : ''}</option>)}
              </select>
            </label>
            <p className="text-xs text-slate-400">Modell-ID: {selectedWebGpuModelId}</p>
            <p className="text-xs text-slate-300">Einmaliger Download und GPU-Speicherbedarf variieren je nach Modell. Kostenlos und lokal; kein Cloud-Fallback.</p>
          </div>
          <span className={`text-xs font-medium ${webGpuLoaded ? 'text-emerald-300' : webGpuSupported === false ? 'text-rose-300' : 'text-slate-300'}`}>
            {webGpuLoaded ? 'Lokal geladen' : webGpuLoading ? 'Wird geladen…' : webGpuSupported === false ? 'Nicht unterstützt' : 'Noch nicht geladen'}
          </span>
        </div>
        <p className="text-xs text-slate-300">{webGpuMessage}</p>
        <p className="text-xs text-sky-200">GPU-Modelle im Speicher: {residentModelIds.length ? residentModelIds.map((id) => WEBGPU_LOCAL_MODELS.find((item) => item.modelId === id)?.name ?? id).join(' · ') : 'keines'} · geschätzt {residentMemoryMB} MB belegt / 1.600 MB ZERO-Budget</p>
        {webGpuLoading && (
          <div className="space-y-1.5">
            <div className="h-2 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-sky-400 transition-all" style={{ width: `${Math.round(webGpuProgress * 100)}%` }} /></div>
            <p className="text-[11px] text-slate-400">{Math.round(webGpuProgress * 100)}% · {webGpuProgressText}</p>
          </div>
        )}
        {pendingModels.length > 0 && !webGpuLoading && <div className="space-y-2 rounded-lg border border-amber-400/20 p-3">
          <p className="text-xs font-medium text-amber-200">Unterbrochene Modellaufträge</p>
          <p className="text-xs text-slate-400">ZERO hat die gewünschten Modelle gespeichert. WebLLM verwendet vorhandene Cache-Dateien erneut, soweit verfügbar. Die genaue Restmenge ist nicht bekannt.</p>
          {pendingModels.map(id => <div key={id} className="flex flex-wrap items-center gap-2">
            <span className="flex-1 text-xs text-white">{WEBGPU_LOCAL_MODELS.find(item => item.modelId === id)?.name ?? id}</span>
            <button type="button" className="min-h-[40px] px-3 rounded-lg bg-sky-500/20 text-xs text-sky-200" onClick={() => void handleLoadWebGpuModel(id)}>Fortsetzen</button>
            <button type="button" className="min-h-[40px] px-2 text-xs text-slate-400" onClick={() => discardPendingWebGPUModel(id)}>Auftrag verwerfen</button>
          </div>)}
        </div>}
        <button type="button" onClick={() => void handleLoadWebGpuModel()} disabled={webGpuLoading || webGpuLoaded} className="min-h-[44px] px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sm font-medium text-sky-200 disabled:opacity-50">
          {webGpuLoading ? 'Modell wird heruntergeladen…' : webGpuLoaded ? 'Modell ist geladen' : 'Kostenloses lokales Modell herunterladen & laden'}
        </button>
        <button type="button" onClick={() => void handleLoadAllWebGpuModels()} disabled={webGpuLoading || testingAll || residentModelIds.length === WEBGPU_LOCAL_MODELS.length} className="min-h-[44px] px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-sm font-medium text-emerald-200 disabled:opacity-50">Alle kompatiblen Textmodelle im GPU-Speicher laden</button>
        <p className="text-[11px] text-amber-200/80">Hinweis: Der Download benötigt eine stabile WLAN-Verbindung und ausreichend freien Gerätespeicher. Safari kann große GPU-Modelle je nach iOS-Speicherverwaltung abbrechen; ein erfolgreicher Download allein gilt noch nicht als Inferenztest.</p>
      </section>

      {/* Filters */}
      <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-5">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Modelle durchsuchen (GPT-OSS, Qwen, FLUX, Sana, Whisper...)"
              className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl pl-10 pr-4 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as 'ALLE' | ModelCategory)}
            className="md:col-span-3 min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3.5 text-sm text-slate-200 focus:outline-none focus:border-[#2563EB]"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'ALLE' ? 'Alle Kategorien' : c}
              </option>
            ))}
          </select>

          <select
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as 'ALLE' | FreeTierClassification)}
            className="md:col-span-4 min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3.5 text-sm text-slate-200 focus:outline-none focus:border-[#2563EB]"
          >
            {FREE_TIER_LABELS.map((t) => (
              <option key={t} value={t}>
                {t === 'ALLE' ? 'Alle Kosten-Klassen' : t}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALLE', 'FREE CLOUD', 'LOCAL ON-DEVICE', 'SELF-HOSTED'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setExecFilter(mode)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                execFilter === mode
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-[#090B10] text-slate-400 hover:text-white border border-white/[0.08]'
              }`}
            >
              {mode === 'ALLE' ? `Alle (${models.length})` : mode}
            </button>
          ))}
        </div>
      </div>

      <IPhoneRuntimePanel />

      {feedback && (
        <div className="p-3.5 rounded-xl bg-[#161B26] border border-white/[0.1] text-xs text-slate-200">
          {feedback}
        </div>
      )}

      {iosRuntime && (
        <div className="bg-[#11151E] border border-teal-500/25 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-mono text-teal-300 inline-flex items-center gap-1.5">
                <Rocket className="w-3.5 h-3.5" />
                ModelRegistry · ZERO Swift 6 Runtime ({iosRuntime.models.length} Modelladapter)
              </p>
              <h2 className="text-sm font-semibold text-white mt-0.5">
                Swift-Paket „{iosRuntime.packageRoot}“ —{' '}
                {iosRuntime.allFilesPresent
                  ? `Quellpaket vollständig geprüft (${iosRuntime.totalFilesChecked} Dateien) · Modellinferenz nicht bestätigt`
                  : 'Quellpaket unvollständig · Dateien fehlen'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono text-slate-300">
                WKWebView Bridge: {nativeBridgeActive ? 'Handler vorhanden' : 'Nicht verbunden (Web/PWA)'}
              </span>
              <button
                type="button"
                onClick={() => void verifyAndRegisterLlama(true)}
                disabled={registeringCoreML}
                className="min-h-[36px] px-3 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-xs font-medium text-teal-300 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {registeringCoreML ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Llama 3.2 prüfen & registrieren
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-300">{iosRuntime.notes}</p>

          {registryReport && (
            <div className="text-[11px] font-mono text-emerald-300">
              Registry-Sync ({registryReport.latencyMs} ms):{' '}
              {registryReport.registeredModels
                .map((m) => `${m.id} = ${m.status}`)
                .join(' · ')}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] font-mono">
            {iosRuntime.files.map((f) => (
              <div
                key={f.path}
                className="p-2.5 rounded-xl bg-[#090B10] border border-white/[0.07] flex items-center justify-between gap-2"
              >
                <span className="truncate text-slate-300">{f.path.replace('ios/ZeroCoreML/', '')}</span>
                <span className={f.exists ? 'text-emerald-400 shrink-0 inline-flex items-center gap-1' : 'text-rose-400 shrink-0'}>
                  {f.exists && <CheckCircle2 className="w-3 h-3" />}
                  {(f.sizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Model List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filtered.map((m) => (
          <div
            key={m.id}
            className="min-w-0 [overflow-wrap:anywhere] bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-auto">
                  <p className="text-xs text-slate-400">
                    {m.category} · {m.executionMode} · {m.version}
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-white">{m.name}</h3>
                </div>
                <StatusLabel status={m.status} />
              </div>

              {m.freeTierType && (
                <p className={`text-xs font-medium ${tierColor(m.freeTierType)}`}>
                  {m.freeTierType}
                </p>
              )}

              <p className="text-xs text-slate-300 leading-relaxed">{m.iosNotes}</p>

              {/* Clean Zero-Pill Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-white/[0.06] text-xs">
                <div>
                  <span className="text-slate-500 block">Lizenz</span>
                  <span className="text-slate-200 truncate block">{m.license}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">{m.adapterId === 'coreml-llama-3.2-adapter' ? 'Größe / RAM (Schätzung)' : 'Größe / RAM'}</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {m.sizeGB > 0
                      ? `${m.sizeGB} GB / ${m.ramRequirementGB} GB${m.adapterId === 'coreml-llama-3.2-adapter' ? ' (geschätzt)' : ''}`
                      : m.executionMode === 'LOCAL ON-DEVICE'
                        ? 'Systemverwaltet'
                        : 'Cloud / Web'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">iOS-Kompatibilität</span>
                  <span className={m.iosCompatible ? 'text-emerald-400' : 'text-slate-400'}>
                    {m.iosCompatible ? 'Kompatibel' : 'GPU-Server nötig'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Kosten</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {m.requiresPaidKey ? 'Gesperrt (Paid)' : '0,00 €'}
                  </span>
                </div>
              </div>

              <div className="space-y-1 pt-2 border-t border-white/[0.06] text-xs">
                <p className="text-slate-400">
                  <span className="text-slate-500">Fähigkeiten: </span>
                  {m.capabilities.join(' · ')}
                </p>
                {m.prerequisites && (
                  <p className="text-slate-400">
                    <span className="text-slate-500">Voraussetzung: </span>
                    {m.prerequisites}
                  </p>
                )}
                <p className="text-slate-400">
                  <span className="text-slate-500">Limits: </span>
                  {m.limitations}
                </p>
                <p className="text-slate-400">
                  <span className="text-slate-500">Testprotokoll: </span>
                  {m.lastTestMessage}
                  {m.lastTestLatencyMs !== null && (
                    <span className="font-mono text-slate-300 ml-2">
                      ({m.lastTestLatencyMs} ms)
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
              <button
                onClick={() => handleTest(m)}
                disabled={testingId === m.id}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                {testingId === m.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Modell live testen
              </button>

              <button
                onClick={() => handleToggle(m)}
                disabled={togglingId === m.id || m.requiresPaidKey || !m.hasRealAdapter}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                  m.enabled
                    ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                    : 'bg-[#090B10] border border-white/[0.1] text-slate-300'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {m.enabled ? 'Aktiviert' : 'Deaktiviert'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
