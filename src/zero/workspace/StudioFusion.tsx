import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { StudioTask } from '../../../lib/studioSession.ts';
import { StudioOperationLease, watchStudioBackground } from '../kernel/studioOperationLease.ts';
import { LocalArtifactShelf, rasterBlobFromDataUrl, type LocalArtifact, type LocalArtifactKind, type LocalArtifactSource } from '../studio/localArtifactShelf.ts';
import { triggerBrowserDownload } from '../../../lib/videoExport.ts';

const FusionContext = createContext<{ shelf: LocalArtifactShelf; reportTask: (task: StudioTask | null) => void; reportMontageTask?: (task: StudioTask | null) => void } | null>(null);
const EMPTY: readonly LocalArtifact[] = Object.freeze([]);
const noSubscribe = () => () => {};
const noEntries = () => EMPTY;
const button = 'zero-action min-h-[44px] rounded-lg border border-white/10 bg-white/[0.06] px-3 text-xs text-slate-100 disabled:opacity-50';
export function StudioFusionProvider({ shelf, reportTask, reportMontageTask, children }: { shelf: LocalArtifactShelf; reportTask: (task: StudioTask | null) => void; reportMontageTask?: (task: StudioTask | null) => void; children: ReactNode }) {
  const live = useSyncExternalStore(shelf.subscribe, shelf.isOpen, shelf.isOpen);
  return live ? <FusionContext.Provider value={{ shelf, reportTask, reportMontageTask }}>{children}</FusionContext.Provider> : null;
}
export function useStudioFusion() { return useContext(FusionContext); }
function useArtifacts(shelf?: LocalArtifactShelf) {
  return useSyncExternalStore(shelf?.subscribe ?? noSubscribe, shelf?.snapshot ?? noEntries, noEntries);
}
const names: Record<LocalArtifactSource, string> = { brain: 'ZERO Brain', music: 'Musik', audio: 'Audio', image: 'Bild' };
function artifactOriginLabel(entry: LocalArtifact): string {
  return entry.deliveryOrigin ? ` · ${entry.deliveryOrigin.derivation ? 'Lokal bearbeitete Kopie aus' : 'Kopie aus'} ${entry.deliveryOrigin.projectTitle} (v${entry.deliveryOrigin.projectVersion})` : '';
}

/** Explicit publish only. No project save, no borrowed object URL ownership. */
export function ShareLocalArtifact({ source, name, blob, rasterUrl, disabled = false }: { source: LocalArtifactSource; name: string; blob?: Blob; rasterUrl?: string; disabled?: boolean }) {
  const fusion = useStudioFusion();
  const shelf = fusion?.shelf;
  const entries = useArtifacts(shelf);
  const lease = useRef(new StudioOperationLease()).current;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => { lease.mount(); return () => lease.dispose(); }, [lease, shelf, blob, rasterUrl]);
  useEffect(() => { setBusy(false); setNotice(''); }, [shelf, blob, rasterUrl]);
  if (!shelf || (!blob && !rasterUrl)) return null;
  const shared = entries.some(entry => entry.blob === blob);
  async function share() {
    const token = lease.begin();
    if (!token || !shelf) return;
    setBusy(true); setNotice('');
    try {
      const media = blob ?? rasterBlobFromDataUrl(rasterUrl!);
      const result = await shelf.publish({ source, name, blob: media }, token.signal);
      if (lease.owns(token)) setNotice(result.reused ? 'Identische Datei bereits vorhanden; vorhandene Kopie wiederverwendet.' : 'Lokal freigegeben. Im Zielstudio ausdrücklich übernehmen.');
    } catch (error) {
      if (lease.owns(token)) setNotice(error instanceof Error ? error.message : 'Lokale Freigabe fehlgeschlagen.');
    } finally { if (lease.finish(token)) setBusy(false); }
  }
  return <div className="space-y-1">
    <button type="button" className={button} disabled={disabled || busy || shared} onClick={() => void share()}>{shared ? 'In lokaler Medienablage' : busy ? 'Medium wird geprüft …' : 'Für andere Studios lokal freigeben'}</button>
    {notice && <p role="status" className="text-xs text-slate-300">{notice}</p>}
  </div>;
}

/** Publish the complete media selection in one transaction on the existing
 * shelf. Text reports and manifests remain downloads, not media entries. */
export function ShareLocalArtifactBatch({ files, disabled = false }: { files: readonly { fileName: string; blob: Blob }[]; disabled?: boolean }) {
  const shelf = useStudioFusion()?.shelf;
  const entries = useArtifacts(shelf);
  const lease = useRef(new StudioOperationLease()).current;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => { lease.mount(); return () => lease.dispose(); }, [lease, shelf, files]);
  useEffect(() => { setBusy(false); setNotice(''); }, [shelf, files]);
  const media = files.filter(file => /^(?:audio\/wav|image\/(?:png|jpeg|webp))$/u.test(file.blob.type));
  if (!shelf || media.length < 2) return null;
  const shared = media.every(file => entries.some(entry => entry.blob === file.blob));
  async function share() {
    if (!shelf || disabled || shared) return;
    const token = lease.begin();
    if (!token) return;
    const stopWatching = watchStudioBackground(() => token.abort());
    token.signal.addEventListener('abort', stopWatching, { once: true });
    setBusy(true); setNotice('');
    try {
      const results = await shelf.publishBatch(media.map(file => ({ source: 'brain', name: file.fileName, blob: file.blob })), token.signal);
      if (lease.owns(token)) setNotice(`${results.length} Medien bestätigt · ${results.filter(result => result.reused).length} identische Kopien wiederverwendet. Im Zielstudio ausdrücklich übernehmen.`);
    } catch (error) {
      if (lease.owns(token)) setNotice(error instanceof Error ? error.message : 'Lokale Paketfreigabe fehlgeschlagen.');
    } finally {
      stopWatching();
      token.signal.removeEventListener('abort', stopWatching);
      if (lease.finish(token)) {
        setBusy(false);
        if (token.signal.aborted) setNotice('Paketfreigabe abgebrochen.');
      }
    }
  }
  return <div className="space-y-1">
    <button type="button" className={button} disabled={disabled || shared || busy} onClick={() => void share()}>{shared ? 'Alle Medien in lokaler Ablage' : busy ? 'Medienpaket wird geprüft …' : `Alle ${media.length} Medien gemeinsam freigeben`}</button>
    <p className="text-xs text-slate-400">Nur wenn die gesamte Medienauswahl gültig ist und in die lokale Ablage passt.</p>
    {notice && <p role="status" className="text-xs text-slate-300">{notice}</p>}
  </div>;
}

/** Selection is explicit; re-read from the live session on the click. No
 * automatic replacement, tool execution, upload or permission inheritance. */
export function LocalArtifactPicker({ kind, disabled, onSelect }: { kind: LocalArtifactKind; disabled?: boolean; onSelect: (artifact: LocalArtifact) => void }) {
  const shelf = useStudioFusion()?.shelf;
  const entries = useArtifacts(shelf).filter(entry => entry.kind === kind);
  const [id, setId] = useState('');
  const selected = entries.some(entry => entry.id === id) ? id : '';
  if (!shelf || !entries.length) return null;
  return <div className="space-y-1 rounded-lg border border-sky-400/20 p-2">
    <label className="block text-xs text-slate-300">Lokale Medienablage · {kind === 'audio' ? 'WAV' : 'Bild'}
      <select aria-label={kind === 'audio' ? 'Freigegebene WAV' : 'Freigegebenes Bild'} className="zero-field min-h-[44px] w-full px-2 text-sm" value={selected} disabled={disabled} onChange={event => setId(event.target.value)}>
        <option value="">Medium auswählen</option>
        {entries.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {names[entry.source]} · {entry.detail}{artifactOriginLabel(entry)}</option>)}
      </select>
    </label>
    <button type="button" className={button} disabled={disabled || !selected} onClick={() => {
      if (disabled) return;
      const entry = shelf.read(selected, kind);
      if (entry) { onSelect(entry); setId(''); }
    }}>Lokal übernehmen</button>
  </div>;
}

export function LocalArtifactShelfPanel({ onOpen }: { onOpen: (studio: 'audio' | 'image' | 'brain' | 'video' | 'music') => void }) {
  const shelf = useStudioFusion()?.shelf;
  const entries = useArtifacts(shelf);
  const [notice, setNotice] = useState('');
  if (!shelf || !entries.length) return null;
  return <details className="zero-surface mb-3 space-y-2 p-3">
    <summary className="cursor-pointer text-xs font-medium text-slate-200">ZERO STUDIO FUSION · {entries.length} lokale Medien · {(entries.reduce((sum, entry) => sum + entry.blob.size, 0) / 1048576).toFixed(2)} MiB</summary>
    <p className="text-xs text-slate-400">Nur in dieser Sitzung. Im Video-Studio zuerst ein Projekt und dann die lokale Montage wählen. Identische Dateien derselben Herkunft werden wiederverwendet; verschiedene Projektherkünfte bleiben getrennt. Das Entfernen betrifft nur die Ablagekopie, nicht bereits übernommene Entwürfe oder gespeicherte Projekte. Kein Upload. Projektherkunft kennzeichnet die bestätigte Quellversion zum Zeitpunkt der Freigabe, nicht die aktuelle Projektversion oder ein neues Ausführungsrecht.</p>
    {entries.map(entry => <div key={entry.id} className="space-y-1 border-t border-white/10 pt-2">
      <p className="break-all text-xs text-slate-200">{entry.name} · {names[entry.source]} · {entry.detail}{artifactOriginLabel(entry)}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => { if (shelf.read(entry.id, entry.kind)) onOpen(entry.kind); }}>Zielstudio öffnen</button>
        <button type="button" className={button} onClick={() => { if (shelf.read(entry.id, entry.kind)) onOpen('brain'); }}>ZERO Brain öffnen</button>
        <button type="button" className={button} onClick={() => { if (shelf.read(entry.id, entry.kind)) onOpen('video'); }}>Video-Studio öffnen</button>
        {entry.kind === 'audio' && <button type="button" className={button} onClick={() => { if (shelf.read(entry.id, 'audio')) onOpen('music'); }}>Music Studio öffnen</button>}
        <button type="button" className={button} onClick={() => {
          const live = shelf.read(entry.id, entry.kind);
          if (!live) return;
          try { triggerBrowserDownload(live.blob, live.name); setNotice('Dateiübergabe angefordert.'); }
          catch { setNotice('Datei konnte nicht zum Speichern geöffnet werden.'); }
        }}>Speichern</button>
        <button type="button" className={button} onClick={() => shelf.remove(entry.id)}>Ablagekopie entfernen</button>
      </div>
    </div>)}
    <button type="button" className={button} onClick={() => shelf.clear()}>Lokale Ablage leeren</button>
    {notice && <p role="status" className="text-xs text-slate-300">{notice}</p>}
  </details>;
}
