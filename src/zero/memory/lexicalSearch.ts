import type { MemoryEntry } from '../../types/zero.ts';

/** Local lexical matching; no embeddings, network calls, or provider inference. */
function normalizeSearchText(value: string): string {
  return value.normalize('NFC').toLowerCase()
    .replace(/\u00e4/gu, 'ae').replace(/\u00f6/gu, 'oe')
    .replace(/\u00fc/gu, 'ue').replace(/\u00df/gu, 'ss')
    .normalize('NFKD').replace(/\p{M}/gu, '');
}

function searchWords(value: string): string[] {
  return normalizeSearchText(value).match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) ?? [];
}

function searchTerms(value: string): string[] {
  return [...new Set(searchWords(value))].slice(0, 24);
}

function wordMatchQuality(words: readonly string[], term: string): number {
  let best = 0;
  for (const word of words) {
    if (word === term) return 1;
    if (term.length >= 4 && word.startsWith(term)) best = Math.max(best, 0.85);
    if (term.length >= 5 && word.endsWith(term)) best = Math.max(best, 0.7);
  }
  return best;
}

/** A short query term must not match an unrelated substring (KI vs Kino,
 * mail vs email). Exact title matches beat tag/content matches. */
export function lexicalMemoryScore(entry: MemoryEntry, terms: readonly string[]): number {
  if (entry.revokedAt) return 0;
  const queryTerms = [...new Set(terms.flatMap(searchWords))].slice(0, 24);
  if (!queryTerms.length) return 0;
  const title = searchWords(entry.title);
  const tags = searchWords(Array.isArray(entry.tags) ? entry.tags.join(' ') : '');
  const content = searchWords(entry.content);
  let score = 0;
  for (const term of queryTerms) {
    score += Math.max(wordMatchQuality(title, term),
      wordMatchQuality(tags, term) * 0.9, wordMatchQuality(content, term) * 0.7);
  }
  return score / queryTerms.length;
}

export function projectResearchQuery(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200) return undefined;
  const query = value.trim().replace(/\s+/gu, ' ');
  return /[\p{L}\p{N}]/u.test(query) ? query : undefined;
}

export function rankKnowledge(entries: readonly MemoryEntry[], query: string) {
  const terms = searchTerms(query);
  const matches = entries.filter(entry => !entry.revokedAt)
    .map(entry => ({ entry, score: terms.length ? lexicalMemoryScore(entry, terms) : 1 }))
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score || (b.entry.updatedAt ?? '').localeCompare(a.entry.updatedAt ?? '') ||
      (b.entry.version ?? 1) - (a.entry.version ?? 1) || a.entry.id.localeCompare(b.entry.id));
  const seen = new Set<string>();
  return matches.filter(({ entry }) => {
    // Never collapse identical notes across project, owner or knowledge type.
    // A user viewing global memory search must retain each project's provenance.
    const key = JSON.stringify([
      entry.ownerId, entry.projectId, entry.type,
      entry.title.trim().toLowerCase(), entry.content.trim(), entry.source?.url, entry.source?.label,
      [...new Set(entry.relatedIds ?? [])].sort(),
      [...new Set(entry.sharedProjectIds ?? [])].sort(),
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


export function knowledgeTopicConflicts(entries: readonly MemoryEntry[]): Set<string> {
  const visible = entries.filter(entry => !entry.revokedAt);
  const scopeTopics = new Map<string, Set<string>>();
  // Even for callers with prefiltered entries, independent owners must never
  // produce false topic conflicts when their project IDs happen to overlap.
  const group = (entry: MemoryEntry) => JSON.stringify([
    entry.ownerId, entry.projectId, entry.type, entry.topic?.trim().toLowerCase(),
  ]);
  for (const entry of visible) {
    if (!entry.topic) continue;
    const key = group(entry);
    const values = scopeTopics.get(key) ?? new Set<string>();
    values.add(entry.content.trim().replace(/\s+/gu, ' '));
    scopeTopics.set(key, values);
  }
  return new Set(visible.filter(entry => entry.topic && (scopeTopics.get(group(entry))?.size ?? 0) > 1).map(entry => entry.id));
}

/** Locate the excerpt with original UTF-16 offsets. Folded German umlauts
 * change string length (e.g. 'Ü' -> 'ue'), so offsets from a normalized
 * string must never be used to slice the unmodified source. */
function firstRelevantContentOffset(content: string, terms: readonly string[]): number | undefined {
  for (const token of content.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:\+\+|#)?/gu)) {
    const normalizedWord = searchWords(token[0])[0];
    if (normalizedWord && terms.some(term => wordMatchQuality([normalizedWord], term) > 0)) {
      return token.index;
    }
  }
  return undefined;
}

function selectKnowledgeMatches(entries: readonly MemoryEntry[], query: string, limit: number) {
  // A retrieval helper must never revive revoked notes, even if a caller
  // accidentally supplies unfiltered database rows or stale relatedIds.
  const visible = entries.filter(entry => !entry.revokedAt);
  const boundedLimit = Number.isSafeInteger(limit) ? Math.min(5, Math.max(0, limit)) : 0;
  // References are ID-only. Never choose between conflicting records, even
  // if the search ranking would otherwise prefer one of them.
  const byId = new Map<string, MemoryEntry>();
  const ambiguous = new Set<string>();
  for (const entry of visible) {
    if (!entry.id || byId.has(entry.id)) ambiguous.add(entry.id);
    else byId.set(entry.id, entry);
  }
  for (const id of ambiguous) byId.delete(id);
  const direct = rankKnowledge([...byId.values()], query).slice(0, boundedLimit)
    .map(({ entry }) => ({ entry, linkedFrom: undefined as string | undefined }));
  const matches = [...direct];
  const included = new Set(direct.map(({ entry }) => entry.id));
  for (const { entry } of direct) {
    for (const id of entry.relatedIds ?? []) {
      if (matches.length >= boundedLimit) break;
      const linked = byId.get(id);
      if (!linked || included.has(id) || linked.ownerId !== entry.ownerId) continue;
      included.add(id);
      matches.push({ entry: linked, linkedFrom: entry.id });
    }
  }
  return matches;
}

const oneLine = (value: string, limit: number) => value.replace(/\s+/gu, ' ').trim().slice(0, limit);
function knowledgeExcerpt(entry: MemoryEntry, query: string): string {
  // Search the same complete note as the ranking. The persisted project
  // corpus admits up to 6000 characters per note; only the displayed window
  // is bounded. Truncating before matching can cite an unrelated excerpt.
  const content = entry.content.replace(/\s+/gu, ' ').trim();
  const hit = firstRelevantContentOffset(content, searchTerms(query));
  const start = hit === undefined ? 0 : Math.max(0, hit - 48);
  return (start ? '…' : '') + content.slice(start, start + 220) + (content.length > start + 220 ? '…' : '');
}

export function researchProjectMemory(entries: readonly MemoryEntry[], query: string, limit = 5) {
  const matches = selectKnowledgeMatches(entries, query, limit);
  const conflicts = knowledgeTopicConflicts(entries);
  const snippets = matches.map(({ entry, linkedFrom }) => {
    const excerpt = knowledgeExcerpt(entry, query);
    const reference = `${oneLine(entry.title, 120)} [${oneLine(entry.id, 100)}]`;
    const provenance = [
      entry.version === undefined ? undefined : `Revision ${entry.version}`,
      entry.source && oneLine(entry.source.label, 130),
      linkedFrom && `Verknüpft über [${oneLine(linkedFrom, 100)}]`,
      conflicts.has(entry.id) ? 'Abweichender Eintrag zum gleichen Thema vorhanden' : undefined,
    ].filter(Boolean);
    return [reference, excerpt, ...provenance].join('\n');
  });
  return {
    text: ['Lokale Projektrecherche', `Suchbegriff: ${query}`,
      ...(snippets.length ? snippets : ['Keine Treffer im ausgewählten Projekt.'])].join('\n\n'),
    memoryRefs: matches.map(({ entry }) => ({ id: entry.id, version: entry.version ?? 1 })),
  };
}

export const RESEARCH_BATCH_HEADER = 'Lokale kombinierte Projektrecherche\n\n';
export const MAX_RESEARCH_BATCH_REFS = 20;

/** A bounded JSON tuple on the existing query transport. No executable expressions. */
export function encodeProjectResearchBatch(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) return undefined;
  const queries = Array.from(value, projectResearchQuery);
  if (queries.some(query => !query)) return undefined;
  const normalized = queries as string[];
  if (new Set(normalized.map(query => query.toLowerCase())).size !== normalized.length) return undefined;
  return JSON.stringify(normalized);
}

export function projectResearchBatchQuery(value: unknown): string | undefined {
  // JSON can encode a 200-character query using at most 1200 escaped characters.
  if (typeof value !== 'string' || value.length > 4820) return undefined;
  try { return encodeProjectResearchBatch(JSON.parse(value)); } catch { return undefined; }
}

/** Reuse the existing lexical ranking and permitted one-hop links. One source
 * identity per report, with separate evidence windows when questions differ. */
export function researchProjectBatch(entries: readonly MemoryEntry[], encoded: string) {
  if (projectResearchBatchQuery(encoded) !== encoded) throw new Error('Ungültiger Rechercheauftrag.');
  const queries = JSON.parse(encoded) as string[];
  const ordered = [...entries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const conflicts = knowledgeTopicConflicts(ordered);
  type Evidence = { entry: MemoryEntry; label: string; excerpts: Map<string, number[]> };
  const evidence = new Map<string, Evidence>();
  const getEvidence = (entry: MemoryEntry): Evidence => {
    let source = evidence.get(entry.id);
    if (!source) {
      source = { entry, label: `B${evidence.size + 1}`, excerpts: new Map() };
      evidence.set(entry.id, source);
    }
    return source;
  };
  const sections = queries.map((query, index) => {
    const matches = selectKnowledgeMatches(ordered, query, 5);
    const direct = matches.filter(match => !match.linkedFrom).length;
    // Register the direct and linked identities first, then render the references.
    for (const { entry } of matches) {
      const source = getEvidence(entry);
      const excerpt = knowledgeExcerpt(entry, query);
      const questions = source.excerpts.get(excerpt) ?? [];
      questions.push(index + 1);
      source.excerpts.set(excerpt, questions);
    }
    const references = matches.map(({ entry, linkedFrom }) => {
      const label = `[${getEvidence(entry).label}]`;
      return linkedFrom ? `${label} (verknüpft über [${evidence.get(linkedFrom)!.label}])` : `${label} (direkt)`;
    });
    return [`Frage ${index + 1}: ${query}`, `Ausgewählte direkte Treffer: ${direct}; verknüpfte Quellen: ${matches.length - direct}.`,
      references.length ? references.join(' · ') : 'Keine Treffer im freigegebenen Wissensstand.'].join('\n');
  });
  const sources = [...evidence.values()].map(({ entry, label, excerpts }) => [
    `[${label}] ${oneLine(entry.title, 120)} · ID ${JSON.stringify(entry.id)} · Revision ${entry.version ?? 1}`,
    entry.source && `Quelle laut Notiz: ${oneLine(entry.source.label, 130)}`,
    conflicts.has(entry.id) && 'Abweichender Eintrag zum gleichen Thema vorhanden.',
    ...[...excerpts].map(([excerpt, questions]) => `Ausschnitt zu Frage(n) ${questions.join(', ')}: ${excerpt}`),
  ].filter(Boolean).join('\n'));
  return {
    text: RESEARCH_BATCH_HEADER + [...sections,
      'Belege aus freigegebenen Projektnotizen (höchstens fünf Quellen je Frage; keine externe Verifikation).',
      ...sources].join('\n\n'),
    memoryRefs: [...evidence.values()].map(({ entry }) => ({ id: entry.id, version: entry.version ?? 1 })),
  };
}
