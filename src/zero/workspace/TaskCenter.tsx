import { assertStudioMediaProjectUpdate } from '../studio/projectMediaDelivery.ts';
import { MAX_STUDIO_MEDIA_BATCH, prepareStudioMediaBatch, type StudioMediaBatchSelection, readStudioModelResult } from '../studio/projectModelCommand.ts';
import { materializeProjectImagePin, readProjectImagePin } from '../studio/projectImageDelivery.ts';
import { readProjectTextPackage } from '../studio/projectTextDelivery.ts';
import { createLocalTextBlob } from '../studio/localTextWorkbench.ts';
import { useEffect, useRef, useState } from 'react';
import type { AutomationArtifact, ProjectAsset, StudioProject, StudioDeliverySummary, StudioWorkspaceTask } from '../../types/zero.ts';
import { apiRequest } from '../../../lib/api.ts';
import { triggerBrowserDownload } from '../../../lib/videoExport.ts';
import { StudioOperationLease, watchStudioBackground } from '../kernel/studioOperationLease.ts';
import { materializeStudioDelivery, readStudioDeliveryList, readStudioWorkspaceTasks, verifyStudioMediaBatchAck, verifyStudioModelMediaAsset, verifyStudioLocalAudioAsset, type LocalArtifactShelf } from '../studio/localArtifactShelf.ts';
import { useStudioFusion } from './StudioFusion.tsx';
import type { KernelTasks, TaskSource } from '../kernel/taskRegistry.ts';
import { taskProgress, taskRows } from '../kernel/taskRegistry.ts';
import { localPreviewVersion } from '../../../lib/studioSession.ts';

export function TaskCenter({ tasks, onOpen, onResumeDirector, directResumeReady = false, projects, onProjectUpdated }: { tasks: KernelTasks; onOpen: (source: TaskSource, resumeProjectId?: string) => void; onResumeDirector?: (projectId:string) => void; directResumeReady?: boolean; projects?: readonly StudioProject[]; onProjectUpdated?: (project: StudioProject) => void }) {
  const rows = taskRows(tasks);
  const compact = Boolean(localPreviewVersion());
  const shelf = useStudioFusion()?.shelf;
  if (!rows.length && !shelf) return null;
  return (
    <section aria-label="ZERO TASK CENTER" className="zero-surface mb-4 space-y-3 p-3 sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="zero-eyebrow">ZERO TASK CENTER</h2>
        <span className="text-xs text-slate-400">{rows.filter(row => row.task.state === 'running').length} aktiv</span>
      </header>
      {rows.map(({ id, label, task }) => {
        const resumeProjectId = (id === 'director' || id === 'montage') && task.state === 'interrupted' ? task.projectId : undefined;
        const status = task.state === 'running' ? 'Läuft' : task.state === 'ready' ? 'Bereit' : 'Unterbrochen';
        const progress = taskProgress(task);
        return (
          <div key={id} className="space-y-1 border-t border-white/10 pt-2">
            <button type="button" onClick={() => onOpen(id, resumeProjectId)} className="zero-action flex w-full items-center justify-between gap-2 text-left text-xs text-white">
              <span>{label} · {status}</span>
              <span className="text-right text-sky-300">{resumeProjectId ? id === 'montage' ? 'Schnitt öffnen' : 'Episode öffnen' : 'Studio öffnen'} ›</span>
            </button>
            <p className="break-words text-xs text-slate-400" role="status">{task.label}</p>
            {id === 'director' && resumeProjectId && onResumeDirector && directResumeReady && <div className="space-y-1">
              <button type="button" className="zero-action w-full rounded-lg border border-sky-400/40 px-3 text-xs font-semibold text-sky-200" onClick={() => onResumeDirector(resumeProjectId)}>Episode direkt fortsetzen · ursprüngliche Medienfreigabe</button>
              <p className="text-[11px] leading-relaxed text-slate-400">Der Klick erlaubt nur die gespeicherten kostenlosen Produktionswege, einschließlich ursprünglich gewählter Text-, Bild- und Audioübertragung an öffentliche KI-Dienste oder eigenen CPU-Ersatzexport. Keine privaten Daten übermitteln. Archivierte Medien bleiben erhalten; unbekannte Provideraufträge werden nicht neu gestartet.</p>
            </div>}
            {task.state === 'running' && (
              <div className="flex items-center gap-2">
                <progress aria-label={label + ' Fortschritt'} className="h-1 w-full" max={100} value={progress} />
                {progress !== undefined && <span aria-hidden="true" className="whitespace-nowrap text-xs tabular-nums text-slate-400">{Math.round(progress)} %</span>}
              </div>
            )}
            {task.history && task.history.length > 0 && <details open={!compact} className="rounded-lg border border-white/10 p-2">
              <summary className="cursor-pointer text-xs font-medium text-slate-200">Produktionsprotokoll · {task.history.length} Meldungen</summary>
              <ol className="mt-2 max-h-64 space-y-2 overflow-y-auto" aria-label="Tatsächlich gemeldete Produktionsschritte">
                {task.history.map((event, index) => <li key={index} className="flex gap-2 text-xs text-slate-300"><span className="shrink-0 tabular-nums text-slate-500">{Math.round(event.percent)} %</span><span className="min-w-0 break-words">{event.label}</span></li>)}
              </ol>
            </details>}
            {task.state === 'running' && task.cancel && <button type="button" className="zero-action text-xs text-amber-300" onClick={task.cancel}>Auftrag anhalten</button>}
          </div>
        );
      })}
      {shelf && <PersistentDeliveryPanel shelf={shelf} projects={projects} onProjectUpdated={onProjectUpdated} />}
    </section>
  );
}

const deliveryButton = 'zero-action min-h-[44px] rounded-lg border border-white/10 px-3 text-xs text-slate-200 disabled:opacity-50';
const deliveryNames: Record<StudioDeliverySummary['kind'], string> = {
  'studio-assets-v1': 'Produktionspaket', 'scene-sfx-v1': 'Szenengeräusch', 'project-research-batch-v1': 'Kombinierte Recherche', 'studio-score-v1': 'Musikmotiv', 'studio-text-v1': 'Text-/Coding-Arbeitskopien', 'studio-image-reuse-v1': 'Archivbild-Nachweis', 'studio-model-v1': 'Modellauftrag',
};

/** Explicit refresh only: no idle polling, no implicit generation, no report
 * content retained in React state. Every file action revalidates on the server. */
function PersistentDeliveryPanel({ shelf, projects = [], onProjectUpdated }: { shelf: LocalArtifactShelf; projects?: readonly StudioProject[]; onProjectUpdated?: (project: StudioProject) => void }) {
  const [modelPreview, setModelPreview] = useState<{ runId: string; sha256: string; result: NonNullable<ReturnType<typeof readStudioModelResult>> } | null>(null);
  const [textFiles, setTextFiles] = useState<{ runId: string; sha256: string; names: string[] } | null>(null);
  const [results, setResults] = useState<StudioDeliverySummary[] | null>(null);
  const [tasks, setTasks] = useState<StudioWorkspaceTask[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [targetId, setTargetId] = useState('');
  const [roleTarget, setRoleTarget] = useState('');
  const [batchSelections, setBatchSelections] = useState<StudioMediaBatchSelection[]>([]);
  const [batchConsent, setBatchConsent] = useState('');
  const target = projects.find(project => project.id === targetId);
  const roleOptions = target?.directorVoice === 'gemini' && target.status !== 'Exportiert' ? target.scenes.flatMap(scene => (scene.speechTurns ?? []).flatMap((turn, turnIndex) =>
    turn.geminiVoice && !turn.audioAssetId ? [{ key: JSON.stringify([target.id, target.version, target.updatedAt, scene.id, turnIndex, turn.speakerId, turn.text, turn.geminiVoice, turn.performance]), sceneId: scene.id, turnIndex, label: `${scene.title} · ${turn.speakerId} · ${turn.geminiVoice} · ${turn.text.slice(0, 60)}` }] : [])) : [];
  const selectedRole = roleOptions.find(option => option.key === roleTarget);
  const batchRequest = prepareStudioMediaBatch(target, batchSelections);
  const batchCandidates = results?.filter(result=>result.kind==='studio-model-v1'&&result.files.length===1&&['jpg','wav'].includes(result.files[0].format))??[];
  const batchKey = batchRequest && JSON.stringify([target?.ownerId, batchRequest]);
  // Changing target or refreshing the listing never silently reauthorizes a
  // selected set of results against a different revision.
  useEffect(() => { setBatchSelections([]); setBatchConsent(''); }, [target?.id, target?.ownerId, target?.version, target?.updatedAt, results]);
  const selectedBatchRole = (runId: string) => {
    const role = batchSelections.find(item=>item.result.runId===runId)?.roleTarget;
    return role ? roleOptions.find(option=>option.sceneId===role.sceneId&&option.turnIndex===role.turnIndex)?.label??'nicht mehr bestätigt' : '';
  };
  function selectBatch(result: StudioDeliverySummary, checked: boolean) {
    setBatchConsent('');
    const role = result.files[0]?.format==='wav' && selectedRole ? {sceneId:selectedRole.sceneId,turnIndex:selectedRole.turnIndex} : undefined;
    setBatchSelections(previous => checked ? previous.length>=MAX_STUDIO_MEDIA_BATCH || previous.some(item=>item.result.runId===result.runId) ? previous : [...previous,{result,...(role&&{roleTarget:role})}] : previous.filter(item=>item.result.runId!==result.runId));
  }
  const lease = useRef(new StudioOperationLease()).current;
  useEffect(() => {
    lease.mount(); setTextFiles(null); setModelPreview(null); setResults(null); setTasks(null); setBusy(false); setNotice(''); setTargetId(''); setRoleTarget('');
    return () => lease.dispose();
  }, [lease, shelf]);

  async function perform(action: (token: AbortController, current: () => boolean) => Promise<void>) {
    if (!shelf.isOpen()) return;
    const token = lease.begin();
    if (!token) return;
    const current = () => lease.owns(token) && shelf.isOpen();
    const unwatch = watchStudioBackground(() => token.abort());
    token.signal.addEventListener('abort', unwatch, { once: true });
    setBusy(true); setNotice('');
    try { await action(token, current); }
    catch (error) {
      if (current()) {
        setResults(null); setTasks(null);
        setNotice(error instanceof Error ? error.message : 'Resultat konnte nicht bestätigt werden.');
      }
    } finally {
      unwatch(); token.signal.removeEventListener('abort', unwatch);
      if (lease.finish(token) && shelf.isOpen()) {
        setBusy(false);
        if (token.signal.aborted) { setResults(null); setTasks(null); setNotice('Anfrage unterbrochen. Aktuellen Auftragsstand erneut abrufen.'); }
      }
    }
  }
  function refresh(includeHistorical = false) {
    void perform(async (token, current) => {
      const response = await apiRequest<{ deliveries: unknown }>(`/api/automation/deliveries${includeHistorical ? '?historical=1' : ''}`, { cache: 'no-store', signal: token.signal });
      const list = readStudioDeliveryList(response.deliveries);
      if (current()) { setTextFiles(null); setModelPreview(null); setResults(list); }
    });
  }
  function refreshTasks() {
    void perform(async (token, current) => {
      const response = await apiRequest<{ tasks: unknown }>('/api/automation/workspace', { cache: 'no-store', signal: token.signal });
      const list = readStudioWorkspaceTasks(response.tasks);
      if (current()) setTasks(list);
    });
  }
  function control(task: StudioWorkspaceTask, action: 'cancel' | 'retry' | 'resume') {
    if (action === 'cancel' ? !task.canCancel : action === 'resume' ? !task.canResume : !task.recovery) return;
    void perform(async (token, current) => {
      const response = await apiRequest<{ runId: unknown; tasks: unknown }>(`/api/automation/${encodeURIComponent(task.runId)}/control`, {
        method: 'POST', cache: 'no-store', signal: token.signal,
        body: JSON.stringify({ action, revision: task.revision, confirmed: true }),
      });
      const list = readStudioWorkspaceTasks(response.tasks);
      const changed = list.find(item => item.runId === response.runId);
      if (!changed || (action === 'cancel' ? changed.runId !== task.runId || changed.status !== 'abgebrochen'
        : action === 'resume' ? changed.runId !== task.runId : changed.recoverySourceId !== task.runId || changed.runId === task.runId)) throw new Error('Auftragsantwort konnte nicht bestätigt werden. Bitte aktualisieren.');
      if (current()) {
        setTasks(list); setTextFiles(null); setModelPreview(null); setResults(null);
        setNotice(action === 'retry' ? 'Wiederaufnahme eingeplant. Der ursprüngliche Auftrag bleibt erhalten. Status ausdrücklich aktualisieren.' : action === 'resume' ? 'Gespeicherte Ausführung angefordert. Aktuellen Status ausdrücklich aktualisieren.' : 'Lokaler Auftrag abgebrochen. Keine Teilresultate freigegeben.');
      }
    });
  }
  function reconcileModel(task: StudioWorkspaceTask) {
    if (task.kind !== 'studio-model-v1' || (task.directorClip || task.directorRole) || task.status !== 'läuft' || (!task.current && !task.historicalModel)) return;
    void perform(async (token, current) => {
      const response = await apiRequest<{ journal: unknown; tasks: unknown }>(`/api/automation/${encodeURIComponent(task.runId)}/reconcile-model`, {
        method: 'POST', cache: 'no-store', signal: token.signal, body: JSON.stringify(task.historicalModel ? {historical:true} : {}),
      });
      const list = readStudioWorkspaceTasks(response.tasks);
      if (!current()) return;
      const messages = { FAILED: 'Providerjournal bestätigt Fehler. Auftrag abgeschlossen, keine Wiederholung.', SUCCEEDED: 'HTTP-Erfolg protokolliert, aber keine bestätigten Ergebnisbytes. Keine Freigabe oder Wiederholung.', UNKNOWN: 'Provider-Ausgang bleibt unbekannt. Keine Wiederholung.', RESERVED: 'Providerreservierung besteht. Keine Wiederholung.', NOT_FOUND: 'Kein eindeutiger Journalnachweis. Auftrag bleibt gesperrt.' } as const;
      if (typeof response.journal !== 'string' || !Object.hasOwn(messages, response.journal)) throw new Error('Journalantwort ungültig.');
      setTasks(list); setResults(null); setNotice(messages[response.journal as keyof typeof messages]);
    });
  }
  function deliver(result: StudioDeliverySummary, format: AutomationArtifact['format'], mode: 'download' | 'share' | 'prepare' | 'text-files' | 'image-share' | 'model-preview') {
    if (result.historical && mode !== 'download' && mode !== 'model-preview') return;
    void perform(async (token, current) => {
      const response = await apiRequest<{ delivery: unknown }>(`/api/automation/${encodeURIComponent(result.runId)}/delivery${result.historical ? '?historical=1' : ''}`, { cache: 'no-store', signal: token.signal });
      if (!current()) return;
      const files = await materializeStudioDelivery(result, response.delivery, token.signal);
      const file = files.find(item => item.format === format);
      if (!file) throw new Error('Bestätigte Datei fehlt.');
      if (!current()) return;
      if (mode === 'image-share') {
        if (result.kind !== 'studio-image-reuse-v1' || file.format !== 'json') throw new Error('Bestätigter Bildnachweis fehlt.');
        const pin = readProjectImagePin(await file.blob.text());
        const matching = projects.filter(project => project.id === result.projectId && project.version === result.projectVersion && project.updatedAt === result.projectUpdatedAt);
        if (matching.length !== 1) throw new Error('Aktuelle Projektversion fehlt. Projekt neu laden.');
        const blob = await materializeProjectImagePin(matching[0], pin, token.signal);
        if (!current()) return;
        const published = await shelf.publish({ source: 'brain', name: `zero-archivbild.${pin.mime === 'image/jpeg' ? 'jpg' : pin.mime.slice(6)}`, blob, deliveryOrigin: { ...file.origin, sha256: pin.sha256 } }, token.signal);
        if (current()) setNotice(published.reused ? 'Bestätigte Bildkopie wiederverwendet.' : 'Originalbild bytegleich und dekodiert. Lokal im Zielstudio übernehmen.');
      } else if (mode === 'model-preview') {
        if (result.kind !== 'studio-model-v1' || file.format !== 'txt') throw new Error('Bestätigte Modellantwort fehlt.');
        const parsed = readStudioModelResult(await file.blob.text());
        if (!parsed) throw new Error('Modellantwort konnte nicht bestätigt werden.');
        if (current()) setModelPreview({ runId: result.runId, sha256: file.sha256, result: parsed });
      } else if (mode === 'text-files') {
        if (file.format !== 'json') throw new Error('Bestätigtes Textpaket fehlt.');
        const parsed = readProjectTextPackage(await file.blob.text());
        if (current()) setTextFiles({ runId: result.runId, sha256: file.sha256, names: parsed.files.map(file => file.fileName) });
      } else if (mode !== 'download') {
        if (format !== 'wav' && (format !== 'jpg' || mode !== 'share')) throw new Error('Nur bestätigte WAV- und JPEG-Medien können lokal freigegeben werden.');
        const published = mode === 'prepare' ? await shelf.prepareDeliveryAudio(file, token.signal)
          : await shelf.publish({ source: 'brain', name: file.name, blob: file.blob, deliveryOrigin: file.origin }, token.signal);
        if (current()) setNotice(mode === 'prepare' ? published.reused ? 'Vorhandene 48-kHz-Mono-Kopie wiederverwendet.'
          : '48-kHz-Mono-Kopie lokal bereit. Original bleibt unverändert. Im Zielstudio ausdrücklich übernehmen.'
          : published.reused ? 'Bestätigte Medienkopie wiederverwendet.' : 'Medium mit Projektherkunft lokal freigegeben. Im Zielstudio ausdrücklich übernehmen.');
      } else {
        triggerBrowserDownload(file.blob, file.name);
        if (current()) setNotice('Dateiübergabe angefordert.');
      }
    });
  }
  function saveMedia(result: StudioDeliverySummary, format: 'wav' | 'jpg', bindRole = false, release = false) {
    const file = result.files.find(item => item.format === format);
    if (!target || !file || !onProjectUpdated || (result.historical && !release)) return;
    const selected = target;
    const role = bindRole ? selectedRole : undefined;
    if (bindRole && (!role || result.kind !== 'studio-model-v1' || format !== 'wav')) return;
    void perform(async (token, current) => {
      if (format === 'jpg' || result.historical) {
        // Decode the exact original before requesting a durable project copy.
        const response = await apiRequest<{ delivery: unknown }>(`/api/automation/${encodeURIComponent(result.runId)}/delivery${result.historical ? '?historical=1' : ''}`, { cache: 'no-store', signal: token.signal });
        const verified = await materializeStudioDelivery(result, response.delivery, token.signal);
        if (!verified.some(item => item.format === format && item.sha256 === file.sha256)) throw new Error('Bestätigtes Original fehlt.');
        if (!current()) return;
      }
      const response = await apiRequest<{ project: StudioProject; asset: ProjectAsset; reused: boolean; archived?: boolean }>(`/api/automation/${encodeURIComponent(result.runId)}/${format === 'jpg' ? 'accept-image' : 'accept-audio'}`, {
        method: 'POST', cache: 'no-store', signal: token.signal,
        body: JSON.stringify({ confirmed: true, projectId: selected.id, projectVersion: selected.version,
          projectUpdatedAt: selected.updatedAt, sha256: file.sha256, ...(release && {archiveAndRelease:true}), ...(result.historical && {historicalSource:true}), ...(role && { roleTarget: { sceneId: role.sceneId, turnIndex: role.turnIndex } }) }),
      });
      if (!current()) return;
      const { project, asset, reused } = response;
      if (release && response.archived !== true) throw new Error('Archivfreigabe nicht bestätigt. Bitte Projekt und Aufträge aktualisieren.');
      const prefix = format === 'jpg' ? 'data:image/jpeg;base64,' : 'data:audio/wav;base64,';
      if (!project || project.id !== selected.id || project.version !== selected.version ||
          project.ownerId !== selected.ownerId || !Number.isFinite(Date.parse(project.updatedAt)) || Date.parse(project.updatedAt) < Date.parse(selected.updatedAt) || !Array.isArray(project.assets) || typeof reused !== 'boolean' ||
          !asset || asset.type !== (format === 'jpg' ? 'image' : result.kind === 'studio-score-v1' ? 'music' : 'audio') ||
          typeof asset.url !== 'string' || !asset.url.startsWith(prefix) ||
          asset.url.length !== prefix.length + Math.ceil(file.byteLength / 3) * 4 ||
          !project.assets.some(item => item.id === asset.id && item.type === asset.type && item.url === asset.url)) {
        throw new Error('Projektantwort konnte nicht bestätigt werden. Projekt neu laden.');
      }
      if (result.kind === 'studio-model-v1') {
        // Use the same proof checks as the batch path, including the actual
        // project asset, without decoding and hashing a large image twice.
        assertStudioMediaProjectUpdate(selected, project, [asset.id]);
        await verifyStudioModelMediaAsset(selected, project, {result,...(role&&{roleTarget:{sceneId:role.sceneId,turnIndex:role.turnIndex}})}, asset.id, reused, token.signal);
      } else {
        await verifyStudioLocalAudioAsset(selected, project, result, asset.id, reused, token.signal);
      }
      if (current()) {
        onProjectUpdated(project); setResults(null); setTasks(null);
        setNotice(release ? 'Original im Zielprojekt bestätigt. Doppelte Auftragskopie freigegeben; Auftragsnachweis bleibt erhalten.' : reused ? 'Identische Datei bereits im Zielprojekt vorhanden. Keine neue Kopie.' : 'Bestätigtes Medium unverändert im Zielprojekt gespeichert. Projektstand und Resultate aktualisieren.');
      }
    });
  }
  function saveBatch() {
    if (!target || !batchRequest || !batchKey || batchConsent!==batchKey || !onProjectUpdated) return;
    const selected = target, selections = [...batchSelections], request = batchRequest;
    setBatchConsent('');
    void perform(async (token,current)=>{
      // Sequential verification avoids keeping eight decoded media blobs in memory.
      for (const {result} of selections) {
        const response = await apiRequest<{delivery:unknown}>(`/api/automation/${encodeURIComponent(result.runId)}/delivery${result.historical ? '?historical=1' : ''}`,{cache:'no-store',signal:token.signal});
        const files = await materializeStudioDelivery(result,response.delivery,token.signal);
        if (files.length!==1 || files[0].sha256!==result.files[0].sha256) throw new Error('Bestätigtes Original fehlt. Keine Teilübernahme.');
        if (!current()) return;
      }
      const response = await apiRequest<unknown>('/api/automation/accept-media-batch',{method:'POST',cache:'no-store',signal:token.signal,body:JSON.stringify(request)});
      if (!current()) return;
      const updated = await verifyStudioMediaBatchAck(selected,selections,response,token.signal);
      if (current()) {
        onProjectUpdated(updated); setResults(null); setTasks(null); setBatchSelections([]);
        setNotice(`${selections.length} Originale gemeinsam archiviert. Doppelte Auftragskopien freigegeben. Keine neue Modellanfrage.`);
      }
    });
  }
  return <details className="space-y-2 border-t border-white/10 pt-2" aria-label="Gespeicherte Produktionsresultate">
    <summary className="cursor-pointer text-xs font-medium text-slate-200">Persistente Aufträge und Produktionsresultate {results ? `· ${results.length} Resultate` : ''}</summary>
    <p className="text-xs text-slate-400">Lokale SRT-/WAV-Pakete, adaptive Szenengeräusche, 4-s-Musikmotive, lokale Text-Arbeitskopien, Archivbild-Nachweise, kombinierte Recherche und ausdrücklich freigegebene Modellaufträge. Status nur auf ausdrücklichen Abruf; keine Hintergrundabfragen. Ein Folgeauftrag übernimmt gültige Schritte, ohne den ursprünglichen Auftrag zu überschreiben.</p>
    <button type="button" className={deliveryButton} disabled={busy} onClick={refreshTasks}>{tasks ? 'Aufträge aktualisieren' : 'Aufträge abrufen'}</button>
    {tasks?.length === 0 && <p className="text-xs text-slate-400">Keine lokalen Aufträge in dieser Übersicht.</p>}
    {tasks?.map(task => <div key={task.runId} className="space-y-1 rounded-lg border border-white/10 p-2">
      <p className="break-words text-xs font-medium text-slate-200">{task.directorRole ? 'Qwen-Rollenauftrag' : task.directorClip ? 'KI-Szenenauftrag' : deliveryNames[task.kind]} · {task.projectTitle} · Version {task.projectVersion}</p>
      <p className="text-xs text-slate-400">{task.kind === 'studio-model-v1' && task.status === 'läuft' ? (task.directorClip||task.directorRole) && task.completedSteps === 1 ? 'Provider-Event gesichert · Archiv noch offen' : 'Start reserviert · Ausgang offen' : task.status} · {task.completedSteps}/{task.totalSteps} Schritte als erfolgreich gespeichert{task.modelMediaArchived ? ' · Original im Zielprojekt archiviert (historischer Beleg)' : task.current ? '' : task.historicalModel ? ' · Historischer Modellstand' : ' · Quellenstand geändert'}</p>
      {task.kind === 'studio-model-v1' && task.status === 'läuft' && <p className="text-xs text-amber-300">Unbekannter Providerstatus wird nicht automatisch wiederholt. Aktualisieren prüft nur den gespeicherten Stand.</p>}
      {task.kind === 'studio-model-v1' && !task.directorClip && !task.directorRole && task.status === 'läuft' && (task.current || task.historicalModel) && <button type="button" className={deliveryButton} disabled={busy} onClick={() => reconcileModel(task)}>Providerjournal prüfen (kein Modellaufruf)</button>}
      {task.directorClip && task.status === 'läuft' && <p className="text-xs text-slate-400">Im ursprünglichen Film Director oder Video Studio fortsetzen. Vorhandenes Event und signiertes Archiv werden geprüft; kein neuer Auftrag allein durch Öffnen.</p>}
      {task.directorRole && task.status==='läuft' && <p className="text-xs text-slate-400">Im Film Director fortsetzen. Gespeicherte Qwen-Events werden ohne neue Synthese abgerufen.</p>}
      {task.directorRole && task.status==='abgeschlossen' && <p className="text-xs text-slate-400">Historischer Rollenarchivnachweis. Originalbytes werden vor Wiederverwendung geprüft.</p>}
      {task.directorClip && task.status === 'abgeschlossen' && <p className="text-xs text-slate-400">Historischer Archivnachweis. Aktuelle Clipbytes werden beim Öffnen im Produktionsstudio erneut geprüft.</p>}
      {task.recoverySourceId && <p className="text-xs text-slate-300">Folgeauftrag · {task.recoveryRetainedSteps} Prüfpunkte übernommen</p>}
      {task.recoverySuccessorId && <p className="text-xs text-slate-400">Wiederaufnahme bereits angefordert.</p>}
      {task.canResume && <button type="button" className={deliveryButton} disabled={busy} onClick={() => control(task, 'resume')}>Gespeicherten Ablauf fortsetzen</button>}
      {task.canCancel && <button type="button" className={deliveryButton} disabled={busy} onClick={() => control(task, 'cancel')}>Persistenten Auftrag anhalten</button>}
      {task.recovery && <div className="space-y-1">
        <p className="text-xs text-slate-400">{task.recovery.retainedSteps} Prüfpunkte übernehmen · {task.recovery.remainingSteps} Schritte ausführen. Einmaliger lokaler Folgeauftrag.</p>
        <button type="button" className={deliveryButton} disabled={busy} onClick={() => control(task, 'retry')}>Fehlende Schritte erneut starten</button>
      </div>}
    </div>)}
    <p className="text-xs text-slate-400">Standardmäßig nur Resultate der aktuellen Projektversion. Historische Modellresultate können ausdrücklich geprüft werden. Keine Neuproduktion oder automatische Rollenbindung.</p>
    <button type="button" className={deliveryButton} disabled={busy} onClick={() => refresh()}>{results ? 'Resultate aktualisieren' : 'Resultate abrufen'}</button>
    <button type="button" className={deliveryButton} disabled={busy} onClick={() => refresh(true)}>Auch historische Modellresultate prüfen</button>
    {busy && <p role="status" className="text-xs text-slate-400">Resultate werden geprüft …</p>}
    {results?.length === 0 && <p className="text-xs text-slate-400">Keine bestätigten Resultate in dieser Auswahl vorhanden.</p>}
    {onProjectUpdated && results?.some(result => result.files.some(file => file.format === 'wav' || file.format === 'jpg')) && projects.length > 0 && <label className="block space-y-1 text-xs text-slate-300">
      Zielprojekt für Medienübernahme (ausdrücklich wählen)
      <select aria-label="Zielprojekt für Produktionsresultat" className="zero-field min-h-[44px] w-full px-2" value={target?.id ?? ''} disabled={busy} onChange={event => { setTargetId(event.target.value); setRoleTarget(''); }}>
        <option value="">Projekt auswählen</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select>
      <span className="block text-slate-400">Nur die bestätigten Originalbytes speichern. Kein neuer Auftrag. Im Quellprojekt Modellmedien mit Archivfreigabe übernehmen, damit keine Auftragskopie durch die neue Revision verloren geht.</span>
    </label>}
    {onProjectUpdated && roleOptions.length > 0 && results?.some(result => result.kind === 'studio-model-v1' && result.files.some(file => file.format === 'wav')) && <label className="block space-y-1 text-xs text-slate-300">Optionale Zuordnung zur gespeicherten Filmrolle
      <select className="zero-field min-h-[44px] w-full px-2" value={selectedRole?.key ?? ''} disabled={busy} onChange={event => setRoleTarget(event.target.value)}>
        <option value="">Keine Rollenbindung</option>
        {roleOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
      </select>
      <span className="block text-slate-400">Nur bei exakt passendem Text, Modellstimme und Rollenregie. Vorhandene Aufnahmen bleiben unverändert.</span>
    </label>}
    {onProjectUpdated && target && results && batchCandidates.length>=2 && <div className="space-y-2 rounded-lg border border-white/10 p-2">
      <p className="text-xs font-medium text-slate-200">Gemeinsame Medienübernahme · {batchSelections.length}/{MAX_STUDIO_MEDIA_BATCH} ausgewählt</p>
      <p className="text-xs text-slate-400">Mindestens zwei bestätigte Modellmedien unten auswählen. Bei WAV wird die beim Auswählen eingestellte Filmrolle übernommen. Alle Originale werden gemeinsam gespeichert oder keines. Bestätigte Bild- und Sprachresultate desselben Zielprojekts müssen vollständig ausgewählt oder zuerst in ein anderes eigenes Projekt übernommen werden. Andere Resultate (z. B. Text und Musik) bitte vor einer Revisionsänderung sichern.</p>
      {batchSelections.length>=2 && !batchRequest && <p className="text-xs text-amber-300">Auswahl ungültig (z. B. dieselbe Filmrolle mehrfach). Bitte korrigieren.</p>}
      <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" disabled={busy||!batchRequest} checked={Boolean(batchKey&&batchConsent===batchKey)} onChange={event=>setBatchConsent(event.target.checked&&batchKey?batchKey:'')} />Genau diese Originale im gewählten Projekt archivieren und doppelte Auftragskopien freigeben.</label>
      <button type="button" className={deliveryButton} disabled={busy||!batchKey||batchConsent!==batchKey} onClick={saveBatch}>Auswahl gemeinsam archivieren</button>
    </div>}
    {results?.map(result => <div key={result.runId} className="space-y-1 rounded-lg border border-white/10 p-2">
      <p className="break-words text-xs font-medium text-slate-200">{deliveryNames[result.kind]} · {result.projectTitle} · Version {result.projectVersion}{result.historical ? ' · Historischer Stand' : ''}</p>
      {result.historical && <p className="text-xs text-amber-300">Originalauftrag aus einer früheren Projektrevision. Keine aktuelle Inhaltsfreigabe. Nur ausdrücklich herunterladen oder Originale im gewählten Projekt archivieren.</p>}
      <p className="break-words text-xs text-slate-400">{result.files.map(file => `${file.format.toUpperCase()} ${(file.byteLength / 1024).toFixed(1)} KiB`).join(' · ')}</p>
      {onProjectUpdated && target && batchCandidates.length>=2 && result.kind==='studio-model-v1' && result.files.length===1 && ['jpg','wav'].includes(result.files[0].format) && <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={batchSelections.some(item=>item.result.runId===result.runId)} disabled={busy||batchSelections.length>=MAX_STUDIO_MEDIA_BATCH&&!batchSelections.some(item=>item.result.runId===result.runId)} onChange={event=>selectBatch(result,event.target.checked)} />Zur gemeinsamen Übernahme auswählen{selectedBatchRole(result.runId) && ` · Rolle: ${selectedBatchRole(result.runId)}`}</label>}
      <div className="flex flex-wrap gap-2">
        {result.kind === 'studio-image-reuse-v1' && <button type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, 'json', 'image-share')}>Archivbild prüfen und lokal freigeben</button>}
        {result.kind === 'studio-model-v1' && result.files.some(file => file.format === 'txt') && <button type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, 'txt', 'model-preview')}>Bestätigte Modellantwort anzeigen</button>}
        {result.kind === 'studio-text-v1' && <button type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, 'json', 'text-files')}>Einzeldateien prüfen</button>}
        {result.files.map(file => <button key={file.format} type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, file.format, 'download')}>{result.kind === 'studio-image-reuse-v1' ? 'Bildnachweis speichern' : file.format.toUpperCase() + ' speichern'}</button>)}
        {onProjectUpdated && !result.historical && result.files.some(file => file.format === 'wav') && <button type="button" className={deliveryButton} disabled={busy || !target} onClick={() => saveMedia(result, 'wav')}>WAV im gewählten Projekt speichern</button>}
        {onProjectUpdated && !result.historical && selectedRole && result.kind === 'studio-model-v1' && result.files.some(file => file.format === 'wav') && <button type="button" className={deliveryButton} disabled={busy || !target} onClick={() => saveMedia(result, 'wav', true)}>WAV als gewählte Filmrollenaufnahme sichern</button>}
        {onProjectUpdated && !result.historical && result.files.some(file => file.format === 'jpg') && <button type="button" className={deliveryButton} disabled={busy || !target} onClick={() => saveMedia(result, 'jpg')}>JPEG im gewählten Projekt speichern</button>}
        {onProjectUpdated && result.kind === 'studio-model-v1' && result.files.some(file => file.format === 'jpg' || file.format === 'wav') && <button type="button" className={deliveryButton} disabled={busy || !target} onClick={() => {
          const format = result.files.some(file => file.format === 'jpg') ? 'jpg' : 'wav';
          saveMedia(result, format, format === 'wav' && Boolean(selectedRole), true);
        }}>Original im Zielprojekt archivieren und doppelte Auftragskopie freigeben</button>}
        {!result.historical && result.files.some(file => file.format === 'jpg') && <button type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, 'jpg', 'share')}>JPEG prüfen und lokal freigeben</button>}
        {!result.historical && result.files.some(file => file.format === 'wav') && <button type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, 'wav', 'share')}>WAV lokal für Studios freigeben</button>}
        {!result.historical && result.files.some(file => file.format === 'wav') && <button type="button" className={deliveryButton} disabled={busy} onClick={() => deliver(result, 'wav', 'prepare')}>48-kHz-Mono-Kopie vorbereiten</button>}
      </div>
      {modelPreview?.runId === result.runId && modelPreview.sha256 === result.files.find(file => file.format === 'txt')?.sha256 && <section className="space-y-1 rounded border border-white/10 p-2" aria-label="Bestätigte Modellantwort">
        <p className="break-words text-xs text-slate-400">{modelPreview.result.modelId} · {modelPreview.result.mode} · technisch geprüft, Inhalt nicht fachlich bestätigt</p>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-100">{modelPreview.result.answer}</pre>
        <button type="button" className={deliveryButton} onClick={() => setModelPreview(null)}>Antwort schließen</button>
      </section>}
      {textFiles?.runId === result.runId && textFiles.sha256 === result.files.find(file => file.format === 'json')?.sha256 && <div className="space-y-1">
        {textFiles.names.map(name => <button key={name} type="button" className={deliveryButton} disabled={busy} onClick={() => {
          void perform(async (token, current) => {
            const response = await apiRequest<{ delivery: unknown }>(`/api/automation/${encodeURIComponent(result.runId)}/delivery${result.historical ? '?historical=1' : ''}`, { cache: 'no-store', signal: token.signal });
            const verified = (await materializeStudioDelivery(result, response.delivery, token.signal)).find(item => item.format === 'json');
            if (!verified) throw new Error('Bestätigtes Textpaket fehlt.');
            const item = readProjectTextPackage(await verified.blob.text()).files.find(entry => entry.fileName === name);
            if (!item) throw new Error('Arbeitskopie hat sich geändert.');
            if (current()) triggerBrowserDownload(createLocalTextBlob(item), item.fileName);
          });
        }}>{name} speichern</button>)}
      </div>}
    </div>)}
    <p className="text-xs text-slate-400">Textpakete enthalten bestätigte, inerte Arbeitskopien. Archivbilder werden erst nach SHA-256-Prüfung und tatsächlicher Browserdekodierung in die lokale Medienablage übernommen. Die Originalquellen bleiben unverändert.</p>
    <p className="text-xs text-slate-400">Freigegebene WAVs sind lokale Arbeitskopien mit Herkunftsnachweis, keine automatisch gespeicherten Projektmedien. Die 48-kHz-Mono-Variante ist eine lokal geprüfte Qualitätskopie mit eigenem Dateihash. Gleichspannungsanteil und Spitzenpegelreserve werden geprüft; abgeschnittene Spitzen oder starke Mono-Auslöschung sperren die Kopie. Recherchetexte werden nur zum Download angefordert.</p>
    {notice && <p role="status" className="break-words text-xs text-slate-300">{notice}</p>}
  </details>;
}
