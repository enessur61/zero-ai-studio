import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { StudioOperationLease, watchStudioBackground } from '../src/zero/kernel/studioOperationLease.ts';
import { LOCAL_COMMAND_LIMIT, LOCAL_TEXT_WORKFLOW_EXAMPLE, LOCAL_TEXT_WORKFLOW_MAX_STEPS, isLocalResearch, parseLocalStudioCommand } from '../src/zero/intelligence/localStudioCommand.ts';
import { triggerBrowserDownload } from '../lib/videoExport.ts';
import {
  adaptLocalEditNewlines, createLocalTextBlob, createTextSource, formatLocalJson, readTextFiles, replaceExactText, researchLocalSources,
  TEXT_FILE_LIMIT, TEXT_WORKFLOW_RECEIPT_LIMIT, prepareLocalTextWorkflow, parseLocalTextWorkflowReceipt, localTextWorkflowReceiptArtifact,
  type LocalTextWorkflow, type LocalTextWorkflowReceipt, type LocalTextArtifact, type TextSource,
} from '../src/zero/studio/localTextWorkbench.ts';

type Mode = 'research' | 'json' | 'replace' | 'workflow';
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
  const [workflowPlan, setWorkflowPlan] = useState(LOCAL_TEXT_WORKFLOW_EXAMPLE);
  const [importedReceipt, setImportedReceipt] = useState<LocalTextWorkflowReceipt>();
  const [receipt, setReceipt] = useState<LocalTextWorkflowReceipt>();
  const [workflowResults, setWorkflowResults] = useState<readonly LocalTextArtifact[]>();
  const workflow = useRef<LocalTextWorkflow | undefined>(undefined);
  const workflowToken = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const owner = lease.current;
    owner.mount();
    return () => owner.dispose();
  }, []);
  const invalidate = () => { setResult(undefined); setProblem(''); setNotice(''); };
  const resetWorkflow = () => { workflow.current = undefined; setReceipt(undefined); setWorkflowResults(undefined); };
  const acceptSources = (next: readonly TextSource[]) => {
    resetWorkflow();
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
  function downloadArtifact(artifact: LocalTextArtifact) {
    setProblem(''); setNotice('');
    try {
      const action = triggerBrowserDownload(createLocalTextBlob(artifact), artifact.fileName);
      setNotice(action === 'opened' ? 'Textdatei zum Speichern geöffnet.' : 'Download angefordert. Bitte den tatsächlichen Download prüfen.');
    } catch (error) { setProblem(message(error)); }
  }
  function download() { if (result) downloadArtifact(result); }
  async function importReceipt(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || busy) return;
    if (file.size > TEXT_WORKFLOW_RECEIPT_LIMIT) { setProblem('Auftragsstand ist zu gross.'); return; }
    const owner = lease.current, token = owner.begin();
    if (!token) return;
    setBusy(true); invalidate();
    try {
      const [source] = await readTextFiles([file], token.signal);
      const next = parseLocalTextWorkflowReceipt(source.text);
      if (owner.owns(token)) { resetWorkflow(); setImportedReceipt(next); }
    } catch (error) { if (owner.owns(token)) setProblem(message(error)); }
    finally { if (owner.finish(token)) setBusy(false); }
  }
  async function advanceWorkflow(limit: number) {
    const owner = lease.current, token = owner.begin();
    if (!token) return;
    workflowToken.current = token; setBusy(true); invalidate();
    const unwatch = watchStudioBackground(() => token.abort());
    try {
      let job = workflow.current;
      if (!job) {
        job = await prepareLocalTextWorkflow(workflowPlan, sources, importedReceipt, token.signal);
        if (!owner.owns(token)) return;
        workflow.current = job; setReceipt(job.checkpoint()); setImportedReceipt(undefined);
      }
      const next = await job.advance(limit, token.signal, event => { if (owner.owns(token)) setReceipt(event.receipt); });
      if (owner.owns(token)) {
        setReceipt(next);
        if (next.completed.length === next.steps) setWorkflowResults(job.results());
      }
    } catch (error) { if (owner.owns(token)) setProblem(message(error)); }
    finally {
      unwatch();
      if (owner.finish(token)) {
        workflowToken.current = undefined; setBusy(false);
        if (token.signal.aborted) setNotice('Auftrag unterbrochen. Nur bestaetigte Schritte bleiben erhalten.');
      }
    }
  }
  let planSteps: readonly string[] = [];
  if (mode === 'workflow') {
    try {
      const parsed = parseLocalStudioCommand(workflowPlan);
      if (parsed.kind === 'workflow') planSteps = parsed.steps.map(step => isLocalResearch(step) ? 'Recherche in finalen Arbeitskopien' :
        `S${step.source + 1} | ${step.kind === 'json' ? 'JSON formatieren' : 'Exakte Textaenderung'}`);
    } catch { /* User can edit incomplete plan before explicit confirmation. */ }
  }
  const current = sources[selected];
  const preview = (value: string) => value.slice(0, 6000) + (value.length > 6000 ? '\n… Vorschau gekürzt; der Download enthält den vollständigen Text.' : '');
  return (
    <details className="zero-surface p-4 sm:p-5">
      <summary className="cursor-pointer text-sm font-semibold text-white">ZERO CODING &amp; RESEARCH · Lokale Werkzeuge</summary>
      <div className="mt-4 space-y-3">
        <p className="text-xs leading-relaxed text-slate-400">Quelltext und Notizen lokal durchsuchen, JSON formatieren oder eine eindeutige Textstelle bearbeiten. Keine KI-Inferenz, kein Upload, kein Ausführen von Code. Entwürfe bleiben im Arbeitsspeicher der geöffneten App und werden nicht dauerhaft gespeichert. Beim Abmelden oder Neuladen gehen sie verloren. Workflow-Auftragsstaende lassen sich ausdruecklich als Datei sichern; sie enthalten nur Pruefhashes.</p>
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
            acceptSources([]); setQuery(''); setPaste(''); setImportedReceipt(undefined); setWorkflowPlan(LOCAL_TEXT_WORKFLOW_EXAMPLE);
          }}>Lokale Daten leeren</button>
        </div>
        {busy && <p role="status" className="text-xs text-slate-300">{workflowToken.current ? 'Lokalen Workflow ausfuehren ...' : 'Dateien lokal lesen und pruefen ...'}</p>}
        {!!sources.length && <>
          <p className="text-xs text-slate-400">{sources.length} Quellen · {sources.reduce((sum, source) => sum + source.bytes, 0).toLocaleString('de-DE')} Bytes</p>
          <label className="block text-sm text-slate-200">Werkzeug
            <select className={`${field} mt-1`} disabled={busy} value={mode} onChange={event => {
              const value = event.target.value;
              if (value === 'research' || value === 'json' || value === 'replace' || value === 'workflow') { setMode(value); invalidate(); }
            }}>
              <option value="research">Recherche · lokale Quellensuche</option>
              <option value="json">Coding · JSON verlustfrei formatieren</option>
              <option value="replace">Coding · exakte Textänderung</option>
              <option value="workflow">Coding &amp; Research · mehrstufiger lokaler Auftrag</option>
            </select>
          </label>
          {mode === 'workflow' ? <div className="space-y-3 rounded-xl border border-sky-400/20 p-3">
            <label className="block text-sm text-slate-200">Freigegebener Workflow-Plan
              <textarea aria-label="Lokaler Workflow-Plan" className={`${field} mt-1 py-2 font-mono`} rows={4} maxLength={LOCAL_COMMAND_LIMIT} value={workflowPlan} disabled={busy} onChange={event => { setWorkflowPlan(event.target.value); resetWorkflow(); invalidate(); }} />
            </label>
            <p className="text-xs text-slate-400">Workflow: JSON-Liste mit 2 bis 8 Textbefehlen. Ersetzen verwendet das bestehende JSON-Wertepaar. Eine Recherche darf nur am Ende stehen. Keine Skriptausfuehrung und kein Upload.</p>
            {planSteps.length ? <ol aria-label="Workflow-Schritte" className="list-decimal space-y-1 pl-5 text-xs text-slate-300">{planSteps.map((step, index) => <li key={index}>{step}</li>)}</ol> : <p className="text-xs text-slate-400">Plan noch nicht gueltig.</p>}
            <label className="block text-xs text-slate-300">Gesicherten Auftragsstand laden (optional)
              <input aria-label="Workflow-Auftragsstand laden" type="file" accept=".json,application/json" disabled={busy} onChange={event => void importReceipt(event)} className="mt-1 block w-full min-h-[44px] text-sm" />
            </label>
            {importedReceipt && <div className="text-xs text-slate-300">{importedReceipt.completed.length}/{importedReceipt.steps} gespeicherte Schritte. Noch nicht verifiziert. Originale und Plan werden bei Ausfuehrung neu geprueft. <button type="button" className={button} disabled={busy} onClick={() => setImportedReceipt(undefined)}>Auftragsstand entfernen</button></div>}
            {receipt && <p role="status" className="text-xs text-slate-200">{receipt.completed.length}/{receipt.steps} verifizierte Schritte</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy || !planSteps.length || Boolean(workflowResults)} onClick={() => void advanceWorkflow(1)}>Naechsten Workflow-Schritt ausfuehren</button>
              <button type="button" className={button} disabled={busy || !planSteps.length || Boolean(workflowResults)} onClick={() => void advanceWorkflow(LOCAL_TEXT_WORKFLOW_MAX_STEPS)}>Workflow vollstaendig ausfuehren</button>
              {busy && workflowToken.current && <button type="button" className={button} onClick={() => workflowToken.current?.abort()}>Workflow unterbrechen</button>}
              {receipt && <button type="button" className={button} disabled={busy} onClick={() => downloadArtifact(localTextWorkflowReceiptArtifact(receipt))}>Auftragsstand speichern</button>}
            </div>
            <p className="text-xs text-slate-400">Auftragsstand speichert nur Hashes. Fuer spaeteres Fortsetzen dieselben Originale und denselben Plan erneut auswaehlen. Gespeicherte Schritte werden vor Wiederverwendung bytegleich nachgerechnet.</p>
            {workflowResults?.map(artifact => <div key={artifact.fileName} className="space-y-2 border-t border-white/10 pt-2">
              <p className="text-xs text-slate-200">{artifact.fileName} | {artifact.summary}</p>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-200">{preview(artifact.text)}</pre>
              <button type="button" className={button} onClick={() => downloadArtifact(artifact)}>Arbeitskopie speichern</button>
            </div>)}
          </div> : <>{mode === 'research' ? <label className="block text-sm text-slate-200">Suchbegriffe (lexikalische Suche über alle Quellen)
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
          </button></>}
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
