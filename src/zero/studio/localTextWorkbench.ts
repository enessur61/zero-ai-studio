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

export function createLocalTextBlob(artifact: LocalTextArtifact): Blob {
  if (artifact.fileName.length > 160 || !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(?:txt|json)$/u.test(artifact.fileName)) throw new Error('Nur inerte Text- und JSON-Ausgaben.');
  checkText(artifact.text, TEXT_RESULT_LIMIT);
  return new Blob([artifact.text], { type: 'text/plain;charset=utf-8' });
}
