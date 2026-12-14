import { useEffect, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  FileArchive,
  HardDriveDownload,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type {
  BackupConfigState,
  BudgetGuardState,
  SystemBackupMeta,
  ZipBackupVersion,
} from '../types/zero.ts';

interface ZipImportPreview {
  version: string;
  projects: number;
  videos: number;
  expiresAt: number;
  confirmation: string;
}

interface SettingsViewProps {
  budgetGuard: BudgetGuardState;
  initialBackups: SystemBackupMeta[];
  initialBackupConfig: BackupConfigState;
  initialExcludedSecrets: string[];
  onRestored: () => void;
}

export function SettingsView({
  budgetGuard,
  initialBackups,
  initialBackupConfig,
  initialExcludedSecrets,
  onRestored,
}: SettingsViewProps) {
  const [backups, setBackups] = useState<SystemBackupMeta[]>(initialBackups);
  const [note, setNote] = useState('Sicherheitsbackup vor iOS-Export');
  const [creating, setCreating] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [quotaUsage, setQuotaUsage] = useState(budgetGuard.freeQuotaUsage);
  const [resettingQuota, setResettingQuota] = useState<string | null>(null);

  // Versioned ZIP Backup & Export Center state
  const [backupConfig, setBackupConfig] = useState<BackupConfigState>(initialBackupConfig);
  const [zipChangelog, setZipChangelog] = useState(
    'Vollständiges Projekt-Backup (Frontend, Backend, Modelle, Assets & DB)'
  );
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<ZipImportPreview | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [creatingZip, setCreatingZip] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [restoringZipId, setRestoringZipId] = useState<string | null>(null);
  const [protectingZipId, setProtectingZipId] = useState<string | null>(null);
  const [deletingZipId, setDeletingZipId] = useState<string | null>(null);
  const [exportManifest, setExportManifest] = useState<{
    fileCount: number;
    sizeBytes: number;
    verified: boolean;
    files: string[];
  } | null>(null);
  const [loadingManifest, setLoadingManifest] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [costGuardStatus, setCostGuardStatus] = useState<{
    dayUtc: string; requestsUsed: number; dailyLimit: number; remainingRequests: number;
    paused: boolean; configured: boolean; persistenceAvailable?: boolean;
    providers: { cloudflare: string; gemini: string };
    recentEvents: Array<{ createdAt: string; provider: string; modelId: string; studio: string; action: string; decision: string; reason: string }>;
  } | null>(null);
  const [loadingCostGuard, setLoadingCostGuard] = useState(false);
  const [updatingCostGuard, setUpdatingCostGuard] = useState(false);
  const [geminiDiagnostic, setGeminiDiagnostic] = useState<{
    ok: boolean;
    apiKeyConfigured: boolean;
    freeTierGuardEnabled: boolean;
    googleConnection: string;
    modelResponse: string;
    modelId: string;
    responseVerified?: boolean;
    paidFallback: boolean;
    message: string;
  } | null>(null);

  const totalZipStorageBytes = backupConfig.zipBackups.reduce((sum, b) => sum + b.sizeBytes, 0);
  async function loadCostGuardStatus() {
    setLoadingCostGuard(true);
    try {
      const status = await apiRequest<NonNullable<typeof costGuardStatus>>('/api/system/cost-guard');
      setCostGuardStatus(status);
    } catch (err) {
      setCostGuardStatus(null);
      setErrorMsg(err instanceof Error ? err.message : 'ZERO COST GUARD konnte nicht geladen werden.');
    } finally {
      setLoadingCostGuard(false);
    }
  }

  useEffect(() => {
    void loadCostGuardStatus();
  }, []);

  async function handleToggleCostGuardPause() {
    if (!costGuardStatus || updatingCostGuard) return;
    const nextPaused = !costGuardStatus.paused;
    const confirmed = window.confirm(nextPaused
      ? 'ZERO COST GUARD jetzt zentral pausieren? Alle durch diesen Guard geschützten Provider-Aufrufe werden blockiert.'
      : 'Die manuelle Pause aufheben? Provider bleiben trotzdem gesperrt, solange die serverseitigen Free-Tier- und Kostenfreigaben nicht ausdrücklich konfiguriert sind.');
    if (!confirmed) return;
    setUpdatingCostGuard(true);
    setErrorMsg(null);
    try {
      const result = await apiRequest<NonNullable<typeof costGuardStatus>>('/api/system/cost-guard/pause', {
        method: 'POST', body: JSON.stringify({ paused: nextPaused }),
      });
      setCostGuardStatus(result);
      setStatusMsg(nextPaused
        ? 'ZERO COST GUARD wurde zentral pausiert.'
        : 'Manuelle Pause aufgehoben. Server- und Providerfreigaben bleiben separat erforderlich.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kostenwächter-Einstellung konnte nicht gespeichert werden.');
    } finally {
      setUpdatingCostGuard(false);
    }
  }


  async function handleConfirmProviderQuotaReset(modelId: string) {
    if (resettingQuota) return;
    const confirmed = window.confirm(
      'Hast du im Google AI Studio / Google Cloud Konto geprüft, dass das kostenlose Kontingent für dieses Modell tatsächlich zurückgesetzt wurde? ZERO kann den Provider-Status nicht selbst prüfen. Nur fortfahren, wenn du den Reset extern bestätigt hast.'
    );
    if (!confirmed) return;

    setResettingQuota(modelId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const result = await apiRequest<{
        ok: boolean;
        modelId: string;
        quota: { requestsToday: number; dailySoftLimit: number; exhausted: boolean; lastResetDate: string };
        providerVerifiedByZero: boolean;
      }>('/api/system/quota/confirm-provider-reset', {
        method: 'POST',
        body: JSON.stringify({ modelId, confirmedProviderReset: true }),
      });
      setQuotaUsage((previous) => ({ ...previous, [modelId]: result.quota }));
      setStatusMsg(
        `Manueller Reset für ${modelId} gespeichert. Provider-Prüfung erfolgte durch dich, nicht durch ZERO.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kontingent-Reset konnte nicht bestätigt werden.');
    } finally {
      setResettingQuota(null);
    }
  }

  async function handleGeminiConnectionTest() {
    if (testingGemini) return;
    setTestingGemini(true);
    setGeminiDiagnostic(null);
    setErrorMsg(null);
    try {
      const result = await apiRequest<{
        ok: boolean;
        apiKeyConfigured: boolean;
        freeTierGuardEnabled: boolean;
        googleConnection: string;
        modelResponse: string;
        modelId: string;
        responseVerified?: boolean;
        paidFallback: boolean;
        message: string;
      }>('/api/system/gemini-connection-test', { method: 'POST' });
      setGeminiDiagnostic(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gemini-Verbindungstest fehlgeschlagen');
    } finally {
      setTestingGemini(false);
    }
  }

  async function handleInspectManifest() {
    setLoadingManifest(true);
    setErrorMsg(null);
    try {
      const data = await apiRequest<{
        fileCount: number;
        sizeBytes: number;
        verified: boolean;
        files: string[];
      }>('/api/system/export-manifest');
      setExportManifest(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Dateiprüfung fehlgeschlagen');
    } finally {
      setLoadingManifest(false);
    }
  }

  async function handleCreateVersionedZip() {
    if (creatingZip) return;
    setCreatingZip(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const data = await apiRequest<{
        backup: ZipBackupVersion;
        backupConfig: BackupConfigState;
      }>('/api/system/zip-backups', {
        method: 'POST',
        body: JSON.stringify({ changelog: zipChangelog }),
      });
      setBackupConfig(data.backupConfig);
      setStatusMsg(
        `Versioniertes ZIP-Backup v${data.backup.version} (${data.backup.fileCount} Dateien, CRC32 verifiziert & geschützt) erstellt.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP-Backup fehlgeschlagen');
    } finally {
      setCreatingZip(false);
    }
  }

  async function handleToggleAutoZip() {
    if (togglingAuto) return;
    setTogglingAuto(true);
    setErrorMsg(null);
    try {
      const next = !backupConfig.autoZipOnChange;
      const data = await apiRequest<{ backupConfig: BackupConfigState }>(
        '/api/system/zip-backups/settings',
        {
          method: 'POST',
          body: JSON.stringify({ autoZipOnChange: next }),
        }
      );
      setBackupConfig(data.backupConfig);
      setStatusMsg(
        next
          ? 'Automatische ZIP-Versionierung bei Projektänderungen aktiviert.'
          : 'Automatische ZIP-Versionierung pausiert.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Einstellung konnte nicht gespeichert werden');
    } finally {
      setTogglingAuto(false);
    }
  }

  async function handleToggleProtectZip(id: string) {
    setProtectingZipId(id);
    setErrorMsg(null);
    try {
      const data = await apiRequest<{ backup: ZipBackupVersion }>(
        `/api/system/zip-backups/${id}/protect`,
        { method: 'POST' }
      );
      setBackupConfig((prev) => ({
        ...prev,
        zipBackups: prev.zipBackups.map((b) => (b.id === id ? data.backup : b)),
      }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Schutz-Status konnte nicht geändert werden');
    } finally {
      setProtectingZipId(null);
    }
  }

  async function handleDeleteZip(id: string) {
    setDeletingZipId(id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const data = await apiRequest<{ backupConfig: BackupConfigState }>(
        `/api/system/zip-backups/${id}`,
        { method: 'DELETE' }
      );
      setBackupConfig(data.backupConfig);
      setStatusMsg('Ungeschützte ZIP-Version entfernt.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Löschen blockiert');
    } finally {
      setDeletingZipId(null);
    }
  }

  async function handleRestoreZip(b: ZipBackupVersion) {
    if (restoringZipId || importBusy) return;
    const confirmed = window.confirm(
      `ZERO AI STUDIO wirklich auf ZIP-Version v${b.version} zurücksetzen? Der aktuelle Stand wird vorher automatisch als Sicherheitsbackup gespeichert.`
    );
    if (!confirmed) return;
    setRestoringZipId(b.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const data = await apiRequest<{
        restoredVersion: string;
        safetyBackup: ZipBackupVersion;
        backupConfig: BackupConfigState;
      }>(`/api/system/zip-backups/${b.id}/restore`, { method: 'POST' });
      setBackupConfig(data.backupConfig);
      setStatusMsg(
        `Version v${data.restoredVersion} erfolgreich wiederhergestellt. Vorab-Sicherheitsbackup v${data.safetyBackup.version} automatisch gesichert.`
      );
      onRestored();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP-Wiederherstellung fehlgeschlagen');
    } finally {
      setRestoringZipId(null);
    }
  }

  async function handlePreviewImport() {
    if (!importFile || importBusy) return;
    setImportPreview(null);
    setImportBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      setImportPreview(await apiRequest<ZipImportPreview>('/api/system/zip-import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: importFile,
      }));
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'ZIP-Vorprüfung fehlgeschlagen.');
    } finally {
      setImportBusy(false);
    }
  }

  async function handleRestoreImport() {
    if (!importFile || !importPreview || importBusy || restoringZipId || restoringId) return;
    const { confirmation } = importPreview;
    setImportPreview(null);
    setImportBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const result = await apiRequest<{
        restoredVersion: string;
        safetyBackup: ZipBackupVersion;
        backupConfig: BackupConfigState;
      }>('/api/system/zip-import/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', 'X-Zero-Zip-Confirmation': confirmation },
        body: importFile,
      });
      setBackupConfig(result.backupConfig);
      setStatusMsg(`App-ZIP v${result.restoredVersion} wiederhergestellt. Sicherheitsbackup v${result.safetyBackup.version} gespeichert.`);
      onRestored();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'ZIP-Import fehlgeschlagen.');
    } finally {
      setImportBusy(false);
    }
  }

  async function handleBackup() {
    setCreating(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const data = await apiRequest<{ backup: SystemBackupMeta }>('/api/system/backup', {
        method: 'POST',
        body: JSON.stringify({ note }),
      });
      setBackups((prev) => [data.backup, ...prev]);
      setStatusMsg(`JSON-Backup "${data.backup.filename}" erfolgreich gespeichert.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON-Backup konnte nicht erstellt werden.');
    } finally {
      setCreating(false);
    }
  }

  async function handleRestore(id: string) {
    if (restoringId || importBusy) return;
    const selected = backups.find((backup) => backup.id === id);
    const confirmed = window.confirm(
      `JSON-Backup "${selected?.filename ?? id}" wirklich wiederherstellen? Der aktuelle Datenstand wird vorher automatisch als Sicherheitsbackup gespeichert.`
    );
    if (!confirmed) return;
    setRestoringId(id);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await apiRequest('/api/system/restore', {
        method: 'POST',
        body: JSON.stringify({ backupId: id }),
      });
      setStatusMsg('JSON-Backup erfolgreich wiederhergestellt. Der vorherige Datenstand liegt als Sicherheitsbackup vor.');
      onRestored();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON-Backup konnte nicht wiederhergestellt werden.');
    } finally {
      setRestoringId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">SETTINGS, BACKUP & EXPORT</h1>
        <p className="text-xs text-slate-400 mt-1">
          Versioniertes ZIP-Backup-Center · Verbindliche 0 € Schranken · iPhone 16 Pro Max Architektur
        </p>
      </div>

      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* ZERO COST GUARD · iPhone-first live status and manual stop */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 sm:p-6 space-y-4" aria-labelledby="zero-cost-guard-title">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-mono tracking-[0.18em] text-sky-400">ZERO CORE · COST CONTROL</p>
            <h2 id="zero-cost-guard-title" className="text-lg font-semibold text-white mt-1">ZERO COST GUARD</h2>
            <p className="text-xs text-slate-400 mt-1">Gemeinsames Tagesbudget für alle Studios · UTC</p>
          </div>
          <button type="button" onClick={() => void loadCostGuardStatus()} disabled={loadingCostGuard}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-white/10 text-slate-300 inline-flex items-center justify-center disabled:opacity-50"
            aria-label="Kostenstatus aktualisieren">
            <Loader2 className={loadingCostGuard ? 'w-4 h-4 animate-spin' : 'w-4 h-4 hidden'} />
            {!loadingCostGuard && <ShieldCheck className="w-4 h-4" />}
          </button>
        </div>
        {costGuardStatus ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-[#090B10] border border-white/[0.07] p-3">
                <span className="text-[11px] text-slate-400 block">Heute verbraucht</span>
                <strong className="mt-1 block text-2xl tabular-nums text-white">{costGuardStatus.requestsUsed}</strong>
                <span className="text-[10px] text-slate-500">Anfragen · kein €- oder Tokenwert</span>
              </div>
              <div className="rounded-xl bg-[#090B10] border border-white/[0.07] p-3">
                <span className="text-[11px] text-slate-400 block">Restbudget</span>
                <strong className="mt-1 block text-2xl tabular-nums text-emerald-300">{costGuardStatus.remainingRequests}</strong>
                <span className="text-[10px] text-slate-500">von {costGuardStatus.dailyLimit} Anfragen</span>
              </div>
            </div>
            <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden" role="progressbar"
              aria-valuenow={costGuardStatus.dailyLimit > 0 ? Math.min(100, costGuardStatus.requestsUsed / costGuardStatus.dailyLimit * 100) : 0}
              aria-valuemin={0} aria-valuemax={100} aria-label="Verbrauchtes Tagesbudget">
              <div className="h-full rounded-full bg-sky-400 transition-all"
                style={{ width: costGuardStatus.dailyLimit > 0 ? Math.min(100, costGuardStatus.requestsUsed / costGuardStatus.dailyLimit * 100) + '%' : '0%' }} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-[#090B10] border border-white/[0.07] p-3 flex items-center justify-between gap-2">
                <span className="text-slate-300">Cloudflare Workers AI</span>
                <span className={costGuardStatus.providers.cloudflare === 'FREIGEGEBEN' ? 'text-emerald-300' : 'text-rose-300'}>{costGuardStatus.providers.cloudflare}</span>
              </div>
              <div className="rounded-xl bg-[#090B10] border border-white/[0.07] p-3 flex items-center justify-between gap-2">
                <span className="text-slate-300">Gemini Free Tier</span>
                <span className={costGuardStatus.providers.gemini === 'FREIGEGEBEN' ? 'text-emerald-300' : 'text-rose-300'}>{costGuardStatus.providers.gemini}</span>
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#090B10] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-300">Zentraler Kostenwächter</span>
                <span className={(costGuardStatus.paused || !costGuardStatus.configured) ? 'text-rose-300 text-xs font-semibold' : 'text-emerald-300 text-xs font-semibold'}>
                  {costGuardStatus.paused ? 'MANUELL PAUSIERT' : costGuardStatus.configured ? 'KONFIGURIERT' : 'STANDARDMÄSSIG GESPERRT'}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                {costGuardStatus.persistenceAvailable === false
                  ? 'PostgreSQL nicht verfügbar. Der Guard bleibt gesperrt.'
                  : 'Die Anzeige zählt interne Provider-Anfragen. Sie bestätigt weder den tatsächlichen Anbieter-Tarif noch Neurons, Tokens oder reale Abrechnung.'}
              </p>
              <button type="button" onClick={() => void handleToggleCostGuardPause()} disabled={updatingCostGuard || !costGuardStatus.persistenceAvailable}
                className={(costGuardStatus.paused ? 'w-full min-h-[48px] rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50' : 'w-full min-h-[48px] rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50')}>
                {updatingCostGuard ? <Loader2 className="w-4 h-4 animate-spin" /> : costGuardStatus.paused ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                {updatingCostGuard ? 'Wird gespeichert…' : costGuardStatus.paused ? 'Manuelle Pause aufheben' : 'Alle Provider-Aufrufe pausieren'}
              </button>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-300">Letzte Kostenereignisse</h3>
                <span className="text-[10px] text-slate-500">{costGuardStatus.dayUtc}</span>
              </div>
              {costGuardStatus.recentEvents.length ? costGuardStatus.recentEvents.slice(0, 6).map((event, index) => (
                <div key={event.createdAt + event.modelId + index} className="rounded-lg bg-[#090B10] p-2.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="font-mono text-slate-200 break-all">{event.modelId}</span>
                    <span className={event.decision === 'RESERVED_FREE' ? 'text-emerald-300' : 'text-rose-300'}>{event.decision}</span>
                  </div>
                  <p className="mt-1 text-slate-500">{event.studio} · {event.action} · {new Date(event.createdAt).toLocaleTimeString('de-DE')}</p>
                </div>
              )) : <p className="text-[11px] text-slate-500">Noch keine protokollierten Reservierungen.</p>}
            </div>
          </>
        ) : (
          <p className="text-xs text-slate-400">{loadingCostGuard ? 'Kostenstatus wird geladen…' : 'Kostenstatus derzeit nicht verfügbar.'}</p>
        )}
      </section>

      {/* SETTINGS -> GEMINI CONNECTION DIAGNOSTIC */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-xs font-mono text-sky-400">SYSTEM · LIVE CONNECTION CHECK</p>
            <h2 className="text-lg font-semibold text-white mt-1">Google Gemini-Verbindung</h2>
            <p className="text-xs text-slate-400 mt-1">
              Echter Server-Test mit gemini-3.8-flash. Der API-Schlüssel bleibt geheim; kostenpflichtige Fallbacks sind ausgeschlossen.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGeminiConnectionTest}
            disabled={testingGemini}
            className="min-h-[44px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-2 shrink-0"
          >
            {testingGemini ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {testingGemini ? 'Verbindung wird geprüft…' : 'Gemini-Verbindung testen'}
          </button>
        </div>
        {geminiDiagnostic && (
          <div className="rounded-xl bg-[#090B10] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center gap-2">
              {geminiDiagnostic.ok
                ? <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                : <ShieldAlert className="w-5 h-5 text-rose-400" />}
              <span className={geminiDiagnostic.ok ? 'text-emerald-300 font-semibold text-sm' : 'text-rose-300 font-semibold text-sm'}>
                {geminiDiagnostic.ok ? 'Gemini-Verbindung erfolgreich' : 'Gemini-Verbindung nicht bestätigt'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="flex justify-between gap-3"><span className="text-slate-400">API-Schlüssel vorhanden</span><span className="text-white">{geminiDiagnostic.apiKeyConfigured ? 'Ja' : 'Nein'}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">0-€-Schutz aktiv</span><span className="text-white">{geminiDiagnostic.freeTierGuardEnabled ? 'Ja' : 'Nein'}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">Google-Verbindung</span><span className="text-white">{geminiDiagnostic.googleConnection}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">Modellantwort</span><span className="text-white">{geminiDiagnostic.modelResponse}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">Modell</span><span className="text-white font-mono">{geminiDiagnostic.modelId}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">Kostenpflichtiger Fallback</span><span className="text-emerald-300">{geminiDiagnostic.paidFallback ? 'Nicht ausgeschlossen' : 'Ausgeschlossen'}</span></div>
            </div>
            <p className="text-xs text-slate-300">{geminiDiagnostic.message}</p>
          </div>
        )}
      </section>

      {/* SETTINGS -> PROJECT BACKUP & EXPORT */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-sky-400">
              SETTINGS · PROJECT BACKUP & EXPORT
            </p>
            <h2 className="text-lg font-semibold text-white inline-flex items-center gap-2 mt-1">
              <FileArchive className="w-5 h-5 text-sky-400" />
              Versionierte ZIP-Sicherung & Vollständiger Export
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Aktuelle Projektversion:{' '}
              <span className="font-mono text-white">v{backupConfig.currentVersion}</span> ·
              Archivierter Speicher:{' '}
              <span className="font-mono text-white">
                {(totalZipStorageBytes / (1024 * 1024)).toFixed(2)} MB
              </span>{' '}
              · Letzte Verifizierung:{' '}
              <span className="font-mono text-emerald-400">
                {backupConfig.lastVerifiedAt
                  ? new Date(backupConfig.lastVerifiedAt).toLocaleString('de-DE')
                  : 'Bereit'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleAutoZip}
              disabled={togglingAuto}
              className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap ${
                backupConfig.autoZipOnChange
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-[#090B10] border-white/[0.1] text-slate-300'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Auto-ZIP: {backupConfig.autoZipOnChange ? 'Aktiv' : 'Aus'}
            </button>

            <button
              type="button"
              onClick={handleInspectManifest}
              disabled={loadingManifest}
              className="min-h-[42px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center gap-2 whitespace-nowrap"
            >
              {loadingManifest && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Dateiliste prüfen
            </button>

            <a
              href="/api/system/export-zip"
              download={`ZERO_AI_STUDIO_v${backupConfig.currentVersion}.zip`}
              className="min-h-[42px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-medium text-white inline-flex items-center gap-2 whitespace-nowrap"
            >
              <HardDriveDownload className="w-4 h-4" />
              Aktuelles ZIP herunterladen (v{backupConfig.currentVersion})
            </a>
          </div>
        </div>

        {/* Create new versioned ZIP backup */}
        <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={zipChangelog}
            onChange={(e) => setZipChangelog(e.target.value)}
            placeholder="Changelog / Änderungsnotiz für diese ZIP-Version..."
            className="flex-1 min-h-[44px] bg-[#11151E] border border-white/[0.1] rounded-xl px-3.5 text-xs text-white focus:outline-none focus:border-[#2563EB]"
          />
          <button
            type="button"
            onClick={handleCreateVersionedZip}
            disabled={creatingZip}
            className="min-h-[44px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            {creatingZip ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileArchive className="w-4 h-4" />
            )}
            Neue ZIP-Version erstellen & prüfen
          </button>
        </div>

        <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-3">
          <label className="block text-sm font-medium text-white" htmlFor="app-zip-import">App-ZIP importieren</label>
          <div className="flex flex-wrap items-center gap-3">
            <input
              id="app-zip-import"
              type="file"
              accept=".zip,application/zip"
              disabled={importBusy}
              onChange={(event) => {
                setImportFile(event.target.files?.[0] ?? null);
                setImportPreview(null);
              }}
              className="text-xs text-slate-300 disabled:opacity-50"
            />
            <button type="button" onClick={handlePreviewImport} disabled={!importFile || importBusy}
              className="min-h-[42px] px-3 rounded-xl bg-white/[0.08] text-xs text-white disabled:opacity-50">
              ZIP vorprüfen
            </button>
          </div>
          {importBusy && <p role="status" className="text-xs text-slate-300">ZIP wird verarbeitet …</p>}
          {importPreview && (
            <div className="space-y-2" role="group" aria-label="Geprüftes App-ZIP">
              <p className="text-xs text-slate-200">
                Version {importPreview.version} · {importPreview.projects} Projekte · {importPreview.videos} Projektvideos
              </p>
              <p className="text-xs text-slate-300">
                Der Import ersetzt den App-Zustand und die Projektvideos. Vorher wird ein Sicherheitsbackup gespeichert.
              </p>
              <button type="button" onClick={handleRestoreImport} disabled={Boolean(restoringZipId || restoringId)}
                className="min-h-[42px] px-3 rounded-xl bg-blue-700 text-xs text-white disabled:opacity-50">
                Wiederherstellung bestätigen
              </button>
            </div>
          )}
        </div>

        {exportManifest && (
          <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.07] space-y-2">
            <p className="text-xs text-slate-300 font-mono">
              {exportManifest.fileCount} Dateien ·{' '}
              {(exportManifest.sizeBytes / (1024 * 1024)).toFixed(2)} MB · CRC32:{' '}
              {exportManifest.verified ? 'VERIFIZIERT' : 'FEHLER'}
            </p>
            <div className="max-h-36 overflow-y-auto text-[11px] font-mono text-slate-400 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1">
              {exportManifest.files.map((f) => (
                <div key={f} className="truncate">
                  {f}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Excluded Secrets Notice */}
        <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs text-slate-400 space-y-1">
          <p className="text-slate-200 font-medium inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Geheimnis-Schutz & Wiederherstellungs-Sicherheit
          </p>
          <p>
            Vor jeder Wiederherstellung prüft ZERO CORE das ZIP (PKZIP/CRC32 + Pflichtdateien) und legt automatisch ein geschütztes Sicherheitsbackup an. Aus Sicherheitsgründen ausgeschlossen:{' '}
            <span className="font-mono text-slate-300">
              {initialExcludedSecrets.join(' · ')}
            </span>
          </p>
        </div>

        {/* Versioned ZIP Backups History */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              Historische ZIP-Versionen ({backupConfig.zipBackups.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              Geschützte Backups werden niemals überschrieben oder gelöscht
            </span>
          </div>

          {backupConfig.zipBackups.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              Noch keine versionierte ZIP-Datei im Verlauf gespeichert — klicke oben auf „Neue ZIP-Version erstellen & prüfen“.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
              {backupConfig.zipBackups.map((z) => (
                <div
                  key={z.id}
                  className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-slate-400">
                      <span className="font-mono font-semibold text-white">v{z.version}</span>
                      <span>·</span>
                      <span className="font-mono">
                        {new Date(z.createdAt).toLocaleString('de-DE')}
                      </span>
                      <span>·</span>
                      <span>
                        {z.trigger === 'manual'
                          ? 'Manuell'
                          : z.trigger === 'pre_restore'
                            ? 'Vor-Restore Sicherheit'
                            : 'Auto-ZIP'}
                      </span>
                      <span>·</span>
                      <span className="font-mono">
                        {z.fileCount} Dateien · {(z.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                      </span>
                      <span>·</span>
                      <span className={z.verified ? 'text-emerald-400' : 'text-rose-400'}>
                        {z.verified ? 'CRC32 Verifiziert' : 'Ungeprüft'}
                      </span>
                      {z.protected && (
                        <>
                          <span>·</span>
                          <span className="text-sky-400">Geschützt</span>
                        </>
                      )}
                    </div>
                    <p className="text-slate-200 truncate">{z.changelog}</p>
                    <p className="text-[11px] font-mono text-slate-500 truncate">{z.filename}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={`/api/system/zip-backups/${z.id}/download`}
                      download={z.filename}
                      className="min-h-[38px] px-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium inline-flex items-center gap-1.5"
                    >
                      <HardDriveDownload className="w-3.5 h-3.5" />
                      Download
                    </a>

                    <button
                      type="button"
                      onClick={() => handleRestoreZip(z)}
                      disabled={restoringZipId === z.id}
                      className="min-h-[38px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 inline-flex items-center gap-1.5"
                    >
                      {restoringZipId === z.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ArchiveRestore className="w-3.5 h-3.5" />
                      )}
                      Wiederherstellen
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleProtectZip(z.id)}
                      disabled={protectingZipId === z.id}
                      className="min-h-[38px] px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 inline-flex items-center gap-1"
                      title={z.protected ? 'Schutz aufheben' : 'Backup schützen'}
                    >
                      {z.protected ? (
                        <Lock className="w-3.5 h-3.5 text-sky-400" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      {z.protected ? 'Geschützt' : 'Schützen'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteZip(z.id)}
                      disabled={z.protected || deletingZipId === z.id}
                      className="min-h-[38px] px-2.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-35 text-rose-300 inline-flex items-center gap-1"
                      title={
                        z.protected
                          ? 'Geschützte Versionen können nicht gelöscht werden'
                          : 'Ungeschützte ZIP-Version löschen'
                      }
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Budget Guard + JSON Backups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              0 € Kosten- und Sicherheitssystem
            </h2>
            <span className="font-mono text-sm text-emerald-400">
              {budgetGuard.totalSpentEur.toFixed(2).replace('.', ',')} € / 0,00 €
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.07]">
              <span className="text-slate-400 block">Kostenpflichtige Anbieter</span>
              <span className="text-emerald-400 font-medium mt-0.5 block">
                {budgetGuard.paidProvidersDisabled ? 'Dauerhaft deaktiviert' : 'Aktiv'}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.07]">
              <span className="text-slate-400 block">Bezahlte Fallbacks</span>
              <span className="text-emerald-400 font-medium mt-0.5 block">
                {budgetGuard.autoFallbackDisabled ? 'Strikt blockiert' : 'Erlaubt'}
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            <h3 className="text-xs font-semibold text-slate-300">Free-Tier Kontingent-Überwachung</h3>
            {Object.entries(quotaUsage).map(([modelId, q]) => {
              const todayUtc = new Date().toISOString().slice(0, 10);
              const needsManualReset =
                !q.lastResetDate ||
                q.lastResetDate !== todayUtc ||
                q.exhausted ||
                q.requestsToday >= q.dailySoftLimit;
              return (
                <div key={modelId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs py-1">
                  <div className="min-w-0">
                    <span className="text-slate-300 font-mono truncate block">{modelId}</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {q.requestsToday} / {q.dailySoftLimit} {q.exhausted ? '(GESTOPPT)' : '(LOKAL)'}
                      {q.lastResetDate ? ` · Resetmarke ${q.lastResetDate}` : ' · Resetmarke fehlt'}
                    </span>
                  </div>
                  {needsManualReset && modelId.startsWith('gemini-') && (
                    <button
                      type="button"
                      onClick={() => handleConfirmProviderQuotaReset(modelId)}
                      disabled={resettingQuota !== null}
                      className="min-h-[34px] px-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-200 disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
                    >
                      {resettingQuota === modelId
                        ? <Loader2 className="w-3 h-3 animate-spin" />
                        : <Unlock className="w-3 h-3" />}
                      Provider-Reset bestätigen
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* JSON Snapshot Backup & Restore */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-white">Datenbank-Snapshots (JSON)</h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              aria-label="Notiz für Snapshot"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="min-w-0 sm:flex-1 min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-xs text-white"
            />
            <button
              onClick={handleBackup}
              disabled={creating}
              className="min-h-[44px] justify-center px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {creating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <HardDriveDownload className="w-3.5 h-3.5" />
              )}
              Snapshot erstellen
            </button>
          </div>

          <div className="space-y-2 max-h-[210px] overflow-y-auto">
            {backups.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                Noch kein JSON-Snapshot in dieser Sitzung angelegt (Initial-Snapshot liegt unter backups/initial-snapshot.json).
              </p>
            ) : (
              backups.map((b) => (
                <div
                  key={b.id}
                  className="p-3 rounded-xl bg-[#090B10] border border-white/[0.07] flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="font-medium text-white">{b.note}</p>
                    <p className="text-slate-500 font-mono">
                      {b.filename} · {(b.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <button
                    onClick={() => handleRestore(b.id)}
                    disabled={restoringId === b.id}
                    className="min-h-[36px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <ArchiveRestore className="w-3.5 h-3.5" />
                    Laden
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Audit Log & iOS SwiftUI Bridge */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold text-white">Sicherheits- & Budget-Protokoll</h2>
          <div className="space-y-2 max-h-[260px] overflow-y-auto">
            {budgetGuard.auditLog.slice(0, 12).map((ev) => (
              <div
                key={ev.id}
                className="py-2 border-b border-white/[0.06] last:border-b-0 text-xs flex items-start justify-between gap-3"
              >
                <div>
                  <p className="font-medium text-slate-200">
                    {ev.action} · <span className="font-mono text-slate-400">{ev.modelId}</span>
                  </p>
                  <p className="text-slate-400 mt-0.5">{ev.reason}</p>
                </div>
                <span
                  className={`font-mono shrink-0 ${
                    ev.decision === 'ERLAUBT_0_EUR' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {ev.costEur.toFixed(2)} €
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold text-white inline-flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-sky-400" />
            Native iPhone 16 Pro Max Zielarchitektur (Phase 12)
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            ZERO ist für die iPhone-Bedienung optimiert. Unter <span className="font-mono text-white">ios/ZeroCoreML/</span> liegen native Swift-Adapter und eine WKWebView-Bridge als Quellcode. Das ist noch kein installierbares iOS-App-Bundle und wird deshalb nicht als einsatzbereit markiert.
          </p>
          <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-5">
            <li>WebGPU Llama 3.2 1B: experimenteller lokaler Browser-Chat in Safari 26+; ca. 705 MB Erstdownload und ca. 879 MB GPU-Speicher, ohne API-Kosten.</li>
            <li>Apple Foundation Models: iOS-26+-Adapter und nativer ZERO-WKWebView-App-Host vorhanden; Apple Intelligence, signierte Installation und echter iPhone-Gerätetest sind noch erforderlich.</li>
            <li>Weitere CoreML-/MLX-Textmodelle sowie Whisper, Piper und Kokoro: Swift-Adapter-Quellcode vorhanden; Modellgewichte und vollständige native Runtime fehlen noch.</li>
            <li>Video: lokaler Browser-Timeline-Editor mit Full-HD-Export bis 20 Minuten. LTX-Animationsclips sind auf 10 Sekunden pro Produktionsabschnitt begrenzt.</li>
          </ul>
          <div className="pt-2 border-t border-white/[0.06] text-[11px] text-slate-400 inline-flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Ehrlicher Status: Der Swift-Paket-Build prüft nur, ob der Quellcode kompiliert. Das native XcodeGen-App-Target ist vorhanden und der Simulator-Build besteht; eine signierte Installation und echte iPhone-Gerätetests fehlen noch. Die Web-Version kann CoreML-/MLX-Modelle nicht direkt starten; das WebGPU-Llama-Modell läuft davon unabhängig lokal im Browser.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
