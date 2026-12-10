import { LOCAL_RESEARCH_MAX_QUERIES, LOCAL_TEXT_WORKFLOW_MAX_STEPS, isLocalResearch, parseLocalStudioCommand, type LocalTextCommand } from '../intelligence/localStudioCommand.ts';

/** Explicitly imported text only. No project memory, storage, network or code execution. */
export const TEXT_FILE_LIMIT = 192 * 1024;
export const TEXT_BATCH_LIMIT = 768 * 1024;
export const TEXT_SOURCE_LIMIT = 8;
export const TEXT_RESULT_LIMIT = 512 * 1024;
const MAX_LINES = 20_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export type TextSource = Readonly<{ name: string; text: string; bytes: number }>;
export type LocalTextArtifact = Readonly<{ fileName: string; text: string; summary: string }>;

function checkText(text: string, limit: number): number {
  if (typeof text !== 'string' || text.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) {
    throw new Error('Nur begrenzte, gueltige Textdaten ohne binaere Steuerzeichen.');
  }
  const bytes = encoder.encode(text);
  if (bytes.length > limit || decoder.decode(bytes) !== text) throw new Error('UTF-8-Textlimit oder ungueltiges Zeichen.');
  return bytes.length;
}

function checkName(name: string): string {
  if (typeof name !== 'string' || name.length > 180 || !name.trim() || /[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name) || name === '.' || name === '..') {
    throw new Error('Ungueltiger lokaler Dateiname.');
  }
  checkText(name, 720);
  return name;
}

function lines(text: string): string[] {
  const result = text.split(/\r\n|\n|\r/u);
  if (result.length > MAX_LINES) throw new Error('Zu viele Textzeilen in einer Quelle.');
  return result;
}

export function createTextSource(name: string, text: string): TextSource {
  const bytes = checkText(text, TEXT_FILE_LIMIT);
  lines(text);
  return Object.freeze({ name: checkName(name), text, bytes });
}

function validateSources(sources: readonly TextSource[]): void {
  if (!sources.length || sources.length > TEXT_SOURCE_LIMIT) throw new Error('Waehle eine bis acht Quellen.');
  let bytes = 0;
  for (const source of sources) {
    const checked = createTextSource(source.name, source.text);
    if (checked.bytes !== source.bytes) throw new Error('Ungueltige Quellengroesse.');
    bytes += checked.bytes;
    if (bytes > TEXT_BATCH_LIMIT) throw new Error('Gesamtes Textlimit ueberschritten.');
  }
}

export async function readTextFiles(files: readonly Pick<File, 'name' | 'size' | 'arrayBuffer'>[], signal?: AbortSignal): Promise<readonly TextSource[]> {
  if (!files.length || files.length > TEXT_SOURCE_LIMIT) throw new Error('Waehle eine bis acht Textdateien.');
  let bytes = 0;
  for (const file of files) {
    checkName(file.name);
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > TEXT_FILE_LIMIT || (bytes += file.size) > TEXT_BATCH_LIMIT) {
      throw new Error('Textdatei oder Dateiauswahl ist zu gross.');
    }
  }
  const sources: TextSource[] = [];
  for (const file of files) {
    signal?.throwIfAborted();
    const data = await file.arrayBuffer();
    signal?.throwIfAborted();
    if (data.byteLength !== file.size) throw new Error('Dateigroesse hat sich geaendert.');
    let text: string;
    try { text = decoder.decode(data); }
    catch { throw new Error('Datei ist kein gueltiger UTF-8-Text.'); }
    sources.push(createTextSource(file.name, text));
  }
  validateSources(sources);
  return Object.freeze(sources);
}

// Parse for syntax, then format the original tokens. JSON.stringify(JSON.parse(...))
// would silently round large integers, change escape spellings and drop duplicate keys.
export function formatLocalJson(source: TextSource): LocalTextArtifact {
  validateSources([source]);
  try { JSON.parse(source.text); }
  catch { throw new Error('Ungueltige JSON-Syntax. Original bleibt unveraendert.'); }
  const tokenPattern = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/gy;
  const whitespace = /[ \t\r\n]*/y;
  const tokens: string[] = [];
  let position = 0;
  while (position < source.text.length) {
    whitespace.lastIndex = position;
    position = whitespace.exec(source.text)![0].length + position;
    if (position === source.text.length) break;
    tokenPattern.lastIndex = position;
    const match = tokenPattern.exec(source.text);
    if (!match) throw new Error('JSON-Token konnte nicht verlustfrei gelesen werden.');
    tokens.push(match[0]);
    position = tokenPattern.lastIndex;
  }
  let depth = 0, characters = 0;
  const output: string[] = [];
  const append = (value: string) => {
    characters += value.length;
    if (characters > TEXT_RESULT_LIMIT) throw new Error('Formatierte Datei ist zu gross.');
    output.push(value);
  };
  const newline = () => '\n' + '  '.repeat(depth);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], previous = tokens[i - 1], next = tokens[i + 1];
    if (token === '{' || token === '[') {
      if (++depth > 100) throw new Error('JSON-Verschachtelung ueber 100 Ebenen.');
      append(token);
      if (next !== (token === '{' ? '}' : ']')) append(newline());
    } else if (token === '}' || token === ']') {
      depth--;
      if (previous !== (token === '}' ? '{' : '[')) append(newline());
      append(token);
    } else if (token === ',') append(',' + newline());
    else if (token === ':') append(': ');
    else append(token);
  }
  append('\n');
  const text = output.join('');
  checkText(text, TEXT_RESULT_LIMIT);
  return { fileName: 'zero-formatiert.json', text, summary: 'JSON-Syntax geprueft. Nur Leerraum geaendert; Originaltokens bleiben erhalten.' };
}

function outputName(name: string): string {
  // Active file formats are always handed off as inert text, never executed or opened as HTML.
  const base = name.replace(/[^A-Za-z0-9._-]/gu, '_').slice(0, 100).replace(/^\.+/u, '') || 'quelle';
  return `zero-bearbeitet-${base}.txt`;
}

/** Textareas normalize CRLF to LF. Conversion is explicit, never an implicit source rewrite. */
export function adaptLocalEditNewlines(text: string, useCrlf: boolean): string {
  return useCrlf ? text.replace(/\r\n|\r|\n/gu, '\r\n') : text;
}

export function replaceExactText(source: TextSource, find: string, replacement: string): LocalTextArtifact {
  validateSources([source]);
  checkText(find, 16 * 1024);
  checkText(replacement, 32 * 1024);
  if (!find || find === replacement) throw new Error('Gib eine nichtleere, tatsaechlich veraenderte Ersetzung an.');
  const start = source.text.indexOf(find);
  if (start < 0) throw new Error('Gesuchter Text fehlt in der Originalquelle.');
  if (source.text.indexOf(find, start + 1) >= 0) throw new Error('Mehrere Treffer. Praezisiere den exakten Suchtext.');
  const end = start + find.length;
  const text = source.text.slice(0, start) + replacement + source.text.slice(end);
  checkText(text, TEXT_RESULT_LIMIT);
  const line = 1 + (source.text.slice(0, start).match(/\r\n|\n|\r/gu)?.length ?? 0);
  return { fileName: outputName(source.name), text, summary: `Genau eine Ersetzung ab Originalzeile ${line}. Keine Originaldatei ueberschrieben.` };
}

function normalizeWord(word: string): string { return word.normalize('NFKC').toLowerCase(); }
const words = (value: string) => [...value.matchAll(/[\p{L}\p{N}\p{M}_]+/gu)];
export type SourceHit = Readonly<{ source: number; line: number; startColumn: number; endColumn: number; excerpt: string; matched: number; completeLine: boolean }>;
export type SourceSearch = Readonly<{ query: string; terms: readonly string[]; hits: readonly SourceHit[]; totalMatchingLines: number }>;

export function searchLocalSources(sources: readonly TextSource[], query: string): SourceSearch {
  validateSources(sources);
  checkText(query, 512);
  const terms = [...new Set(words(query).map(match => normalizeWord(match[0])))];
  if (!terms.length || terms.length > 12) throw new Error('Gib ein bis zwoelf Suchbegriffe ein.');
  const wanted = new Set(terms);
  const hits: SourceHit[] = [];
  let totalMatchingLines = 0;
  const compare = (a: SourceHit, b: SourceHit) => b.matched - a.matched || a.source - b.source || a.line - b.line;
  sources.forEach((source, sourceIndex) => {
    lines(source.text).forEach((line, lineIndex) => {
      const matches = words(line).filter(match => wanted.has(normalizeWord(match[0])));
      if (!matches.length) return;
      totalMatchingLines++;
      // For minified/long lines, cite an exact, bounded excerpt around the first match.
      const first = matches[0];
      let start = Math.max(0, (first.index ?? 0) - Math.min(80, Math.max(0, 512 - first[0].length)));
      if (start && /[\udc00-\udfff]/u.test(line[start])) start--;
      let end = Math.min(line.length, start + 512);
      if (end < line.length && /[\ud800-\udbff]/u.test(line[end - 1])) end--;
      const excerpt = line.slice(start, end);
      // Score only real original tokens intersecting this excerpt, never fragments
      // produced by cutting a long line at arbitrary columns.
      const matched = new Set(matches.filter(match => (match.index ?? 0) < end &&
        (match.index ?? 0) + match[0].length > start).map(match => normalizeWord(match[0]))).size;
      const hit = { source: sourceIndex + 1, line: lineIndex + 1, startColumn: start + 1, endColumn: end,
        excerpt, matched, completeLine: start === 0 && end === line.length };
      // Keep at most 12 candidates, not an unbounded copy of the input corpus.
      hits.push(hit);
      hits.sort(compare);
      if (hits.length > 12) hits.pop();
    });
  });
  return { query, terms, hits, totalMatchingLines };
}

export function researchLocalSources(sources: readonly TextSource[], query: string): LocalTextArtifact {
  const result = searchLocalSources(sources, query);
  const text = [
    'ZERO RESEARCH | Lokale Quellensuche',
    'Lexikalische Treffer, keine KI-Zusammenfassung und keine Webrecherche.',
    `Suchbegriffe: ${result.terms.join(', ')}`,
    `Trefferzeilen: ${result.totalMatchingLines}; angezeigt: ${result.hits.length}. Spalten sind 1-basiert (UTF-16).`,
    '', 'QUELLEN', ...sources.map((source, i) => `S${i + 1}: ${source.name} (${source.bytes} UTF-8-Bytes)`), '', 'BELEGE',
    ...(result.hits.length ? result.hits.map(hit =>
      `[S${hit.source}:L${hit.line}:C${hit.startColumn}-${hit.endColumn}] ${hit.completeLine ? 'Zeile' : 'Ausschnitt'}\n${hit.excerpt}`) : ['Keine Treffer in den ausgewaehlten Quellen.']),
  ].join('\n');
  checkText(text, TEXT_RESULT_LIMIT);
  return { fileName: 'zero-quellenbericht.txt', text, summary: `${result.totalMatchingLines} Trefferzeilen in ${sources.length} lokalen Quellen; ${result.hits.length} Belege exportierbar.` };
}

/** Combine independent searches over the same immutable corpus. Deduplicate
 * only identical evidence spans, and retain every query's own result counts. */
export function researchLocalQuestions(sources: readonly TextSource[], queries: readonly string[], signal?: AbortSignal): LocalTextArtifact {
  if (!Array.isArray(queries) || queries.length < 2 || queries.length > LOCAL_RESEARCH_MAX_QUERIES) throw new Error('Zwei bis vier Suchfragen erforderlich.');
  const evidence = new Map<string, { hit: SourceHit; questions: number[] }>();
  const groups: string[] = [];
  for (const [index, query] of queries.entries()) {
    signal?.throwIfAborted();
    const result = searchLocalSources(sources, query);
    const refs = result.hits.map(hit => {
      const ref = `S${hit.source}:L${hit.line}:C${hit.startColumn}-${hit.endColumn}`;
      const previous = evidence.get(ref);
      if (previous) previous.questions.push(index + 1);
      else evidence.set(ref, { hit, questions: [index + 1] });
      return `[${ref}]`;
    });
    groups.push(`F${index + 1}: ${result.terms.join(', ')} | Trefferzeilen: ${result.totalMatchingLines}; angezeigt: ${refs.length}\n${refs.join(' ') || 'Keine Treffer.'}`);
  }
  signal?.throwIfAborted();
  const text = [
    'ZERO RESEARCH | Kombinierte lokale Quellensuche',
    'Lexikalische Treffer, keine KI-Zusammenfassung und keine Webrecherche. Spalten sind 1-basiert (UTF-16).',
    '', 'QUELLEN', ...sources.map((source, i) => `S${i + 1}: ${source.name} (${source.bytes} UTF-8-Bytes)`),
    '', 'SUCHFRAGEN', ...groups, '', 'EINDEUTIGE BELEGE',
    ...Array.from(evidence, ([ref, { hit, questions }]) => `[${ref}] ${hit.completeLine ? 'Zeile' : 'Ausschnitt'} | ${questions.map(i => `F${i}`).join(', ')}\n${hit.excerpt}`),
  ].join('\n');
  checkText(text, TEXT_RESULT_LIMIT);
  return { fileName: 'zero-recherchepaket.txt', text, summary: `${queries.length} Suchfragen, ${evidence.size} eindeutige Belege aus ${sources.length} lokalen Quellen.` };
}

export function createLocalTextBlob(artifact: LocalTextArtifact): Blob {
  if (artifact.fileName.length > 160 || !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(?:txt|json)$/u.test(artifact.fileName)) throw new Error('Nur inerte Text- und JSON-Ausgaben.');
  checkText(artifact.text, TEXT_RESULT_LIMIT);
  return new Blob([artifact.text], { type: 'text/plain;charset=utf-8' });
}

// A portable, explicitly saved checkpoint contains ONLY hashes and step counts.
// It grants no permission, does not contain executable commands or source text,
// and cannot restore a file until the user supplies the original input and plan.
export type LocalTextWorkflowReceipt = Readonly<{
  version: 1;
  plan: string;
  sources: readonly string[];
  steps: number;
  completed: readonly string[];
}>;
export const TEXT_WORKFLOW_RECEIPT_LIMIT = 4096;
const digestPattern = /^[a-f0-9]{64}$/u;

function receiptDigest(value: unknown): value is string {
  return typeof value === 'string' && digestPattern.test(value);
}
function readReceipt(value: unknown): LocalTextWorkflowReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ungueltiger Auftragsstand.');
  const r = value as Partial<LocalTextWorkflowReceipt>;
  if (Object.keys(value).sort().join(',') !== 'completed,plan,sources,steps,version' || r.version !== 1 ||
      !receiptDigest(r.plan) || !Array.isArray(r.sources) || r.sources.length < 1 || r.sources.length > TEXT_SOURCE_LIMIT ||
      !Array.from(r.sources).every(receiptDigest) || !Number.isSafeInteger(r.steps) || r.steps! < 2 || r.steps! > LOCAL_TEXT_WORKFLOW_MAX_STEPS ||
      !Array.isArray(r.completed) || r.completed.length > r.steps! || !Array.from(r.completed).every(receiptDigest)) {
    throw new Error('Ungueltiger Auftragsstand.');
  }
  return Object.freeze({ version: 1, plan: r.plan, sources: Object.freeze([...r.sources]), steps: r.steps!, completed: Object.freeze([...r.completed]) });
}
export function parseLocalTextWorkflowReceipt(text: string): LocalTextWorkflowReceipt {
  checkText(text, TEXT_WORKFLOW_RECEIPT_LIMIT);
  return readReceipt(JSON.parse(text));
}
export function localTextWorkflowReceiptArtifact(receipt: LocalTextWorkflowReceipt): LocalTextArtifact {
  const text = JSON.stringify(readReceipt(receipt), null, 2) + '\n';
  checkText(text, TEXT_WORKFLOW_RECEIPT_LIMIT);
  return { fileName: 'zero-auftragsstand.json', text, summary: 'Auftragsstand mit SHA-256-Nachweisen; keine Quelldaten oder Befehle enthalten.' };
}

async function workflowDigest(value: unknown, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (!globalThis.crypto?.subtle) throw new Error('SHA-256 braucht einen sicheren Browserkontext.');
  const bytes = encoder.encode(JSON.stringify(value));
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  signal?.throwIfAborted();
  return [...new Uint8Array(result)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export type LocalTextWorkflowProgress = Readonly<{ current: string; receipt: LocalTextWorkflowReceipt }>;
export interface LocalTextWorkflow {
  checkpoint(): LocalTextWorkflowReceipt;
  advance(limit: number, signal?: AbortSignal, progress?: (event: LocalTextWorkflowProgress) => void): Promise<LocalTextWorkflowReceipt>;
  results(): readonly LocalTextArtifact[];
}

/** Explicit, closed text plan. Use the existing immutable editing/search tools.
 * Every step commits only after hashing and checking its candidate result. A
 * live job keeps its verified prefix in memory; an imported receipt is never
 * trusted as execution evidence and its prefix is deterministically replayed.
 * No code, provider call, project mutation or automatic persistence. */
export async function prepareLocalTextWorkflow(
  input: string, sources: readonly TextSource[], resume?: LocalTextWorkflowReceipt, signal?: AbortSignal,
): Promise<LocalTextWorkflow> {
  const command = parseLocalStudioCommand(input);
  if (command.kind !== 'workflow') throw new Error('Ein ausdruecklicher Workflow-Befehl ist erforderlich.');
  validateSources(sources);
  const originals = sources.map(source => createTextSource(source.name, source.text));
  if (command.steps.some(step => !isLocalResearch(step) && !originals[step.source])) throw new Error('Eine Workflow-Quelle fehlt.');
  const plan = await workflowDigest(['zero-text-workflow/v1', command.steps], signal);
  const pins: string[] = [];
  for (const source of originals) pins.push(await workflowDigest([source.name, source.bytes, source.text], signal));
  const expected = resume && readReceipt(resume);
  if (expected && (expected.plan !== plan || expected.steps !== command.steps.length ||
      JSON.stringify(expected.sources) !== JSON.stringify(pins))) throw new Error('Auftragsstand passt nicht zum Plan oder den Originalquellen.');
  let working = originals.slice();
  const output = new Map<number, LocalTextArtifact>();
  const completed: string[] = [];
  let report: LocalTextArtifact | undefined;
  let active = false;
  const checkpoint = (): LocalTextWorkflowReceipt => Object.freeze({ version: 1, plan,
    sources: Object.freeze([...pins]), steps: command.steps.length, completed: Object.freeze([...completed]) });
  const label = (step: LocalTextCommand) => isLocalResearch(step) ? 'Arbeitskopien durchsuchen' :
    step.kind === 'json' ? `S${step.source + 1}: JSON pruefen und formatieren` : `S${step.source + 1}: eindeutige Textstelle bearbeiten`;
  const advance: LocalTextWorkflow['advance'] = async (limit, abort, progress) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > LOCAL_TEXT_WORKFLOW_MAX_STEPS || active) throw new Error('Ungueltige oder bereits laufende Workflow-Ausfuehrung.');
    active = true;
    try {
      for (let count = 0; count < limit && completed.length < command.steps.length; count++) {
        abort?.throwIfAborted();
        const index = completed.length, step = command.steps[index];
        const current = label(step);
        progress?.({ current, receipt: checkpoint() });
        abort?.throwIfAborted();
        let candidate: LocalTextArtifact;
        let next = working;
        if (isLocalResearch(step)) {
          const researched = step.kind === 'research' ? researchLocalSources(working, step.query) : researchLocalQuestions(working, step.queries, abort);
          candidate = { ...researched, summary: `Recherche in den finalen Arbeitskopien. ${researched.summary}`,
            text: 'ZERO WORKFLOW | Belege aus den finalen Arbeitskopien\n\n' + researched.text };
        } else {
          const source = working[step.source];
          const artifact = step.kind === 'json' ? formatLocalJson(source) : replaceExactText(source, step.find, step.replacement);
          next = working.slice();
          next[step.source] = createTextSource(source.name, artifact.text);
          validateSources(next);
          candidate = { ...artifact, fileName: `zero-s${step.source + 1}.${step.kind === 'json' ? 'json' : 'txt'}`,
            summary: `S${step.source + 1} (${source.name}): ${artifact.summary}` };
        }
        createLocalTextBlob(candidate);
        const digest = await workflowDigest([index, step.kind, candidate.fileName, candidate.text], abort);
        if (expected && index < expected.completed.length && digest !== expected.completed[index]) throw new Error('Gespeicherter Schritt konnte nicht bytegleich bestaetigt werden.');
        abort?.throwIfAborted();
        working = next;
        if (isLocalResearch(step)) report = Object.freeze(candidate);
        else output.set(step.source, Object.freeze(candidate));
        completed.push(digest);
        progress?.({ current, receipt: checkpoint() });
      }
      return checkpoint();
    } finally { active = false; }
  };
  if (expected?.completed.length) await advance(expected.completed.length, signal);
  signal?.throwIfAborted();
  return Object.freeze({ checkpoint, advance, results() {
    if (active || completed.length !== command.steps.length) throw new Error('Nur der vollstaendige Workflow gibt Dateien frei.');
    return Object.freeze([...Array.from(output.entries()).sort(([a], [b]) => a - b).map(([, artifact]) => artifact), ...(report ? [report] : [])]);
  } });
}
