import { LocalArtifactPicker, ShareLocalArtifact, ShareLocalArtifactBatch, useStudioFusion } from '../src/zero/workspace/StudioFusion.tsx';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { StudioOperationLease, watchStudioBackground } from '../src/zero/kernel/studioOperationLease.ts';
import { LOCAL_COMMAND_EXAMPLES, LOCAL_COMMAND_LIMIT, LOCAL_TEXT_WORKFLOW_EXAMPLE, LOCAL_RESEARCH_SET_EXAMPLE, LOCAL_PACKAGE_EXAMPLE } from '../src/zero/intelligence/localStudioCommand.ts';
import { executeLocalStudioCommand, verifyLocalStudioPackage, LOCAL_IMAGE_LIMIT, type LocalStudioOutcome, type LocalStudioProgress } from '../src/zero/studio/localStudioAssistant.ts';
import { readTextFiles, type TextSource } from '../src/zero/studio/localTextWorkbench.ts';
import { MAX_STUDIO_AUDIO_BYTES } from '../lib/localAudioEditor.ts';
import { triggerBrowserDownload } from '../lib/videoExport.ts';

const field = 'zero-field min-h-[44px] w-full px-3 text-base';
const button = 'zero-action min-h-[44px] rounded-xl border border-white/10 bg-white/[0.06] px-3 text-sm text-slate-100 disabled:opacity-50';
const message = (error: unknown) => error instanceof Error ? error.message : 'Lokaler Auftrag konnte nicht ausgeführt werden.';

function LocalAudioPreview({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? <audio controls preload="metadata" src={url} className="w-full" /> : null;
}

/** Deliberately separate from server-backed chat history and project memory. */
export function LocalStudioAssistant({ initialCommand = '' }: { initialCommand?: string }) {
  const lease = useRef(new StudioOperationLease());
  const reportTask = useStudioFusion()?.reportTask;
  const tokenRef = useRef<AbortController | null>(null);
  const [command, setCommand] = useState(initialCommand);
  const [sources, setSources] = useState<readonly TextSource[]>([]);
  const [audio, setAudio] = useState<File>();
  const [image, setImage] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<LocalStudioProgress>();
  const [outcome, setOutcome] = useState<LocalStudioOutcome>();
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const owner = lease.current;
    owner.mount();
    return () => owner.dispose();
  }, []);
  useEffect(() => () => reportTask?.(null), [reportTask]);
  function invalidate() { setOutcome(undefined); setProgress(undefined); setProblem(''); setNotice(''); reportTask?.(null); }
  function updateCommand(value: string) { setCommand(value); invalidate(); }
  function requestCancel(token: AbortController) {
    if (!lease.current.owns(token)) return;
    token.abort(); setCancelling(true);
    reportTask?.({ state: 'running', label: 'Lokaler Abbruch angefordert · Browser-Schritt läuft aus', percent: 0 });
  }
  async function runOperation(work: (token: AbortController) => Promise<void>) {
    const owner = lease.current;
    const token = owner.begin();
    if (!token) return;
    tokenRef.current = token; setBusy(true); setCancelling(false); invalidate();
    reportTask?.({ state: 'running', label: 'Lokaler Auftrag · Eingabe prüfen', percent: 0, cancel: () => requestCancel(token) });
    const stopWatching = watchStudioBackground(() => requestCancel(token));
    token.signal.addEventListener('abort', stopWatching, { once: true });
    try {
      await work(token);
      if (owner.owns(token)) reportTask?.({ state: 'ready', label: 'Lokale Ausführung abgeschlossen · Ergebnisse im Studio', percent: 100 });
    }
    catch (error) {
      if (owner.owns(token)) { setProblem(message(error)); reportTask?.({ state: 'interrupted', label: 'Lokaler Auftrag nicht abgeschlossen · Eingabe im Studio prüfen', percent: 0 }); }
    } finally {
      stopWatching();
      token.signal.removeEventListener('abort', stopWatching);
      if (owner.finish(token)) {
        if (token.signal.aborted) { setOutcome(undefined); setProgress(undefined); setNotice('Lokaler Auftrag abgebrochen.'); reportTask?.({ state: 'interrupted', label: 'Lokaler Auftrag abgebrochen', percent: 0 }); }
        tokenRef.current = null; setBusy(false); setCancelling(false);
      }
    }
  }
  async function importSources(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    await runOperation(async token => {
      setSources([]);
      const next = await readTextFiles(files, token.signal);
      if (lease.current.owns(token)) setSources(next);
    });
  }
  function selectMedia(event: ChangeEvent<HTMLInputElement>, kind: 'audio' | 'image') {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy) return;
    invalidate();
    if (kind === 'audio') {
      setAudio(undefined);
      if (file.size < 44 || file.size > MAX_STUDIO_AUDIO_BYTES) { setProblem('WAV-Datei fehlt oder überschreitet 12 MiB.'); return; }
      setAudio(file);
    } else {
      setImage(undefined);
      if (file.size < 12 || file.size > LOCAL_IMAGE_LIMIT || !/^image\/(?:png|jpeg|webp)$/u.test(file.type)) { setProblem('Nur PNG, JPEG oder WebP bis 8 MiB.'); return; }
      setImage(file);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !command.trim()) return;
    await runOperation(async token => {
      const result = await executeLocalStudioCommand(command, { sources, audio, image }, {
        signal: token.signal,
        onProgress: next => { if (lease.current.owns(token)) {
          setProgress(next);
          reportTask?.({ state: 'running', label: next.current, percent: 0, cancel: () => requestCancel(token) });
        } },
      });
      if (lease.current.owns(token)) { setOutcome(result); setProgress(undefined); }
    });
  }
  async function importPackage(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!selected.length || busy) return;
    await runOperation(async token => {
      const result = await verifyLocalStudioPackage(selected, {
        signal: token.signal,
        onProgress: next => { if (lease.current.owns(token)) {
          setProgress(next);
          reportTask?.({ state: 'running', label: next.current, percent: 0, cancel: () => requestCancel(token) });
        } },
      });
      if (lease.current.owns(token)) { setOutcome(result); setProgress(undefined); }
    });
  }
  function clear() {
    if (busy) return;
    setSources([]); setAudio(undefined); setImage(undefined); setCommand(''); invalidate();
  }
  return <section aria-label="ZERO lokaler Assistent" className="zero-surface space-y-4 p-4 sm:p-5">
    <header className="space-y-1">
      <h2 className="text-base font-semibold text-white">ZERO LOCAL INTELLIGENCE</h2>
      <p className="text-xs leading-relaxed text-slate-400">Regelbasierte Werkzeuge für ausdrücklich ausgewählte Dateien. Keine KI-Inferenz, Websuche, Server-Speicherung oder Projektgedächtnis. Ein Paket verbindet mehrere Studioaufträge und gibt erst nach vollständiger Prüfung Dateien mit SHA-256-Nachweis aus.</p>
      <p className="text-xs leading-relaxed text-slate-400">Musik kann direkt im Audio-Zielformat ausgegeben werden. Gespeicherte Pakete lassen sich ohne Neuproduktion prüfen; nur Text-Auftragsstände erlauben die Wiederaufnahme einer Ausführung. Lokale Entwürfe vor dem Moduswechsel sichern.</p>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="min-w-0 text-xs text-slate-300">Text / Code (1–8 Dateien)
        <input aria-label="Lokale Textquellen" type="file" multiple disabled={busy} onChange={event => void importSources(event)} className="mt-1 block w-full min-w-0 text-xs" />
        {sources.map((source, i) => <span key={i} className="block break-all text-slate-400">{i + 1}. {source.name}</span>)}
      </label>
      <label className="min-w-0 text-xs text-slate-300">Audio (PCM16-WAV)
        <input aria-label="Lokale WAV-Quelle" type="file" accept=".wav,audio/wav,audio/x-wav" disabled={busy} onChange={event => selectMedia(event, 'audio')} className="mt-1 block w-full min-w-0 text-xs" />
        {audio && <span className="block break-all text-slate-400">{audio.name}</span>}
      </label>
      <label className="min-w-0 text-xs text-slate-300">Bild (PNG / JPEG / WebP)
        <input aria-label="Lokale Bildquelle" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={event => selectMedia(event, 'image')} className="mt-1 block w-full min-w-0 text-xs" />
        {image && <span className="block break-all text-slate-400">{image.name}</span>}
      </label>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <LocalArtifactPicker kind="audio" disabled={busy} onSelect={entry => { invalidate(); setAudio(new File([entry.blob], entry.name, { type: entry.blob.type })); }} />
      <LocalArtifactPicker kind="image" disabled={busy} onSelect={entry => { invalidate(); setImage(new File([entry.blob], entry.name, { type: entry.blob.type })); }} />
    </div>
    <div className="flex flex-wrap gap-2" aria-label="Lokale Befehlsbeispiele">
      {[...LOCAL_COMMAND_EXAMPLES, LOCAL_TEXT_WORKFLOW_EXAMPLE, LOCAL_RESEARCH_SET_EXAMPLE, LOCAL_PACKAGE_EXAMPLE].map(example => <button key={example} type="button" className={button} disabled={busy} onClick={() => updateCommand(example)}>{example === LOCAL_PACKAGE_EXAMPLE ? 'Paket: Musik + Audio' : example.split('\n')[0]}{example.includes('\n') ? ' …' : ''}</button>)}
    </div>
    <form className="space-y-2" onSubmit={event => void submit(event)}>
      <label className="block text-xs text-slate-300" htmlFor="zero-local-command">Lokaler Auftrag</label>
      <textarea id="zero-local-command" value={command} disabled={busy} rows={3} maxLength={LOCAL_COMMAND_LIMIT} onChange={event => updateCommand(event.target.value)} className={`${field} resize-y py-2`} placeholder="Musik: 8 s düstere Spannung" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !command.trim()} className="zero-action min-h-[44px] rounded-xl bg-sky-700 px-4 font-medium text-white disabled:opacity-50">Lokal ausführen</button>
        {busy && <button type="button" className={button} disabled={cancelling} onClick={() => { if (tokenRef.current) requestCancel(tokenRef.current); }}>{cancelling ? 'Wird beendet …' : 'Abbrechen'}</button>}
        <button type="button" disabled={busy} className={button} onClick={clear}>Lokale Daten leeren</button>
      </div>
    </form>
    <label className="block text-xs text-slate-300">Gespeichertes Paket erneut prüfen (Nachweis und alle Dateien auswählen)
      <input aria-label="Gespeichertes lokales Paket" type="file" multiple disabled={busy} onChange={event => void importPackage(event)} className="mt-1 block w-full min-w-0 text-xs" />
      <span className="block text-slate-400">Prüft die vorhandenen Dateien, startet keine Produktion und gibt Medien nicht automatisch frei.</span>
    </label>
    {busy && <div role="status" className="text-sm text-slate-300">
      {cancelling ? 'Abbruch angefordert. Laufender Browser-Schritt wird beendet; sein Ergebnis wird verworfen.' : progress?.current ?? 'Lokale Eingabe wird gelesen …'}
      {progress?.completed.map(label => <div key={label} className="mt-1 text-xs text-emerald-300">✓ {label}</div>)}
    </div>}
    {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
    {notice && <p role="status" className="text-xs text-slate-300">{notice}</p>}
    {outcome && <section aria-label="Lokales Auftragsergebnis" className="space-y-3 rounded-xl border border-white/10 p-3">
      <p role="status" className="text-sm text-emerald-300">{outcome.summary}</p>
      <div className="space-y-1 text-xs text-slate-300">{outcome.completed.map(label => <div key={label}>✓ {label}</div>)}</div>
      <ShareLocalArtifactBatch files={outcome.files} disabled={busy} />
      {outcome.files.map(file => <div key={file.fileName} className="space-y-2 border-t border-white/10 pt-2">
        <p className="break-all text-xs text-slate-300">{file.fileName} · {file.blob.size.toLocaleString('de-DE')} Bytes</p>
        {file.preview !== undefined && <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-black/20 p-2 text-xs text-slate-200">{file.preview}{file.blob.size > new TextEncoder().encode(file.preview).length ? '\n… Vorschau gekürzt; Download vollständig.' : ''}</pre>}
        {file.blob.type === 'audio/wav' && <LocalAudioPreview blob={file.blob} />}
        {/^(?:audio\/wav|image\/(?:png|jpeg|webp))$/.test(file.blob.type) && <ShareLocalArtifact source="brain" name={file.fileName} blob={file.blob} />}
        <button type="button" className={button} onClick={() => {
          try { const action = triggerBrowserDownload(file.blob, file.fileName); setNotice(action === 'opened' ? 'Datei zum Speichern geöffnet.' : 'Download angefordert. Bitte Download prüfen.'); }
          catch (error) { setProblem(message(error)); }
        }}>Datei speichern</button>
      </div>)}
    </section>}
  </section>;
}
