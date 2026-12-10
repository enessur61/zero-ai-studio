import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { StudioOperationLease } from '../src/zero/kernel/studioOperationLease.ts';
import { triggerBrowserDownload } from '../lib/videoExport.ts';
import {
  adaptLocalEditNewlines, createLocalTextBlob, createTextSource, formatLocalJson, readTextFiles, replaceExactText, researchLocalSources,
  TEXT_FILE_LIMIT, type LocalTextArtifact, type TextSource,
} from '../src/zero/studio/localTextWorkbench.ts';

type Mode = 'research' | 'json' | 'replace';
const field = 'zero-field min-h-[44px] w-full px-3 text-base';
const button = 'zero-action min-h-[44px] rounded-xl border border-white/10 bg-white/[0.06] px-3 text-sm text-slate-100 disabled:opacity-50';
const message = (error: unknown) => error instanceof Error ? error.message : 'Lokales Werkzeug konnte nicht ausgeführt werden.';

/** A private, memory-only workbench. Neither file selection nor tool execution uses a server. */
export function LocalTextWorkbench() {
  const lease = useRef(new StudioOperationLease());
  const [sources, setSources] = useState<readonly TextSource[]>([]);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<Mode>('research');
  const [paste, setPaste] = useState('');
  const [query, setQuery] = useState('');
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [useCrlf, setUseCrlf] = useState(false);
  const [result, setResult] = useState<LocalTextArtifact>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const owner = lease.current;
    owner.mount();
    return () => owner.dispose();
  }, []);
  const invalidate = () => { setResult(undefined); setProblem(''); setNotice(''); };
  const acceptSources = (next: readonly TextSource[]) => {
    setSources(next); setSelected(0); setPaste(''); setQuery(''); setFind(''); setReplacement(''); setUseCrlf(false); invalidate();
  };
  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    const owner = lease.current;
    const token = owner.begin();
    if (!token) return;
    setBusy(true); invalidate();
    try {
      const next = await readTextFiles(files, token.signal);
      if (owner.owns(token)) acceptSources(next);
    } catch (error) {
      if (owner.owns(token)) setProblem(message(error) + ' Die bisherige Quellenauswahl bleibt erhalten.');
    } finally {
      if (owner.finish(token)) setBusy(false);
    }
  }
  function acceptPaste() {
    invalidate();
    try { acceptSources([createTextSource('eingabe.txt', paste)]); }
    catch (error) { setProblem(message(error)); }
  }
  function execute() {
    invalidate();
    try {
      if (mode === 'research') setResult(researchLocalSources(sources, query));
      else {
        const source = sources[selected];
        if (!source) throw new Error('Zuerst eine Quelle auswählen.');
        setResult(mode === 'json' ? formatLocalJson(source) : replaceExactText(source, adaptLocalEditNewlines(find, useCrlf), adaptLocalEditNewlines(replacement, useCrlf)));
      }
    } catch (error) { setProblem(message(error)); }
  }
  function download() {
    if (!result) return;
    setProblem(''); setNotice('');
    try {
      const action = triggerBrowserDownload(createLocalTextBlob(result), result.fileName);
      setNotice(action === 'opened' ? 'Textdatei zum Speichern geöffnet.' : 'Download angefordert. Bitte den tatsächlichen Download prüfen.');
    } catch (error) { setProblem(message(error)); }
  }
  const current = sources[selected];
  const preview = (value: string) => value.slice(0, 6000) + (value.length > 6000 ? '\n… Vorschau gekürzt; der Download enthält den vollständigen Text.' : '');
  return (
    <details className="zero-surface p-4 sm:p-5">
      <summary className="cursor-pointer text-sm font-semibold text-white">ZERO CODING &amp; RESEARCH · Lokale Werkzeuge</summary>
      <div className="mt-4 space-y-3">
        <p className="text-xs leading-relaxed text-slate-400">Quelltext und Notizen lokal durchsuchen, JSON formatieren oder eine eindeutige Textstelle bearbeiten. Keine KI-Inferenz, kein Upload, kein Ausführen von Code. Entwürfe bleiben im Arbeitsspeicher der geöffneten App und werden nicht dauerhaft gespeichert. Beim Abmelden oder Neuladen gehen sie verloren.</p>
        <label className="block text-sm text-slate-200">Text- und Quelldateien auswählen (ersetzt die lokale Auswahl)
          <input type="file" multiple disabled={busy} onChange={event => void importFiles(event)}
            className="mt-1 block w-full min-h-[44px] text-sm text-slate-300 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:py-3 file:text-white" />
        </label>
        <p className="text-xs text-slate-400">UTF-8 · 1–8 Dateien · je 192 KiB, zusammen 768 KiB. Keine PDF- oder Office-Extraktion.</p>
        <label className="block text-sm text-slate-200">Oder Text einfügen
          <textarea className={`${field} mt-1 py-2 font-mono`} rows={4} value={paste} disabled={busy}
            onChange={event => {
              if (event.target.value.length > TEXT_FILE_LIMIT) { setProblem('Eingabetext ist zu groß.'); return; }
              setPaste(event.target.value); setProblem('');
            }} placeholder="JSON, Quellcode oder Notizen" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy || !paste.length} onClick={acceptPaste}>Text als Quelle übernehmen</button>
          <button type="button" className={button} disabled={busy || (!sources.length && !paste.length && !result)} onClick={() => {
            acceptSources([]); setQuery(''); setPaste('');
          }}>Lokale Daten leeren</button>
        </div>
        {busy && <p role="status" className="text-xs text-slate-300">Dateien lokal lesen und prüfen …</p>}
        {!!sources.length && <>
          <p className="text-xs text-slate-400">{sources.length} Quellen · {sources.reduce((sum, source) => sum + source.bytes, 0).toLocaleString('de-DE')} Bytes</p>
          <label className="block text-sm text-slate-200">Werkzeug
            <select className={`${field} mt-1`} disabled={busy} value={mode} onChange={event => {
              const value = event.target.value;
              if (value === 'research' || value === 'json' || value === 'replace') { setMode(value); invalidate(); }
            }}>
              <option value="research">Recherche · lokale Quellensuche</option>
              <option value="json">Coding · JSON verlustfrei formatieren</option>
              <option value="replace">Coding · exakte Textänderung</option>
            </select>
          </label>
          {mode === 'research' ? <label className="block text-sm text-slate-200">Suchbegriffe (lexikalische Suche über alle Quellen)
            <input className={`${field} mt-1`} value={query} maxLength={512} disabled={busy}
              onChange={event => { setQuery(event.target.value); invalidate(); }} />
          </label> : <>
            <label className="block text-sm text-slate-200">Originalquelle
              <select className={`${field} mt-1`} value={selected} disabled={busy} onChange={event => { setSelected(Number(event.target.value)); setFind(''); setReplacement(''); setUseCrlf(false); invalidate(); }}>
                {sources.map((source, i) => <option key={i} value={i}>S{i + 1} · {source.name}</option>)}
              </select>
            </label>
            {current && <details className="rounded-lg border border-white/10 p-2"><summary className="cursor-pointer text-xs text-slate-300">Originalvorschau</summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs text-slate-300">{preview(current.text)}</pre>
            </details>}
            {mode === 'replace' && <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-sm text-slate-200">Exakter Originaltext (ein Treffer erforderlich)
                <textarea rows={3} className={`${field} mt-1 py-2 font-mono`} maxLength={16384} value={find} disabled={busy}
                  onChange={event => { setFind(event.target.value); invalidate(); }} />
              </label>
              <label className="block text-sm text-slate-200">Ersetzung (leer = entfernen)
                <textarea rows={3} className={`${field} mt-1 py-2 font-mono`} maxLength={32768} value={replacement} disabled={busy}
                  onChange={event => { setReplacement(event.target.value); invalidate(); }} />
              </label>
              {current?.text.includes('\r\n') && <label className="flex items-center gap-2 text-xs text-slate-300 sm:col-span-2">
                <input type="checkbox" checked={useCrlf} disabled={busy}
                  onChange={event => { setUseCrlf(event.target.checked); invalidate(); }} />
                Zeilenumbrüche der Eingabefelder ausdrücklich als CRLF verwenden
              </label>}
            </div>}
          </>}
          <button type="button" disabled={busy || (mode === 'research' && !query.trim()) || (mode === 'replace' && (!find || find === replacement))}
            onClick={execute} className="zero-action min-h-[44px] rounded-xl bg-slate-700 px-4 font-medium text-white disabled:opacity-50">
            {mode === 'research' ? 'Lokale Quellen durchsuchen' : mode === 'json' ? 'JSON prüfen und formatieren' : 'Änderung als Entwurf erzeugen'}
          </button>
        </>}
        {result && <div className="space-y-2 rounded-xl border border-white/10 p-3">
          <p className="text-sm text-slate-200">{result.summary}</p>
          <pre aria-label="Lokales Werkzeugergebnis" className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/30 p-2 text-xs text-slate-200">{preview(result.text)}</pre>
          <button type="button" disabled={busy} className={button} onClick={download}>Ergebnis speichern · {result.fileName}</button>
        </div>}
        {problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}
        {notice && <p role="status" className="text-xs text-slate-300">{notice}</p>}
      </div>
    </details>
  );
}
