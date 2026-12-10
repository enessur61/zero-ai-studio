import type { MemoryEntry } from '../../types/zero.ts';

export function lexicalMemoryScore(entry: MemoryEntry, terms: readonly string[]): number {
  const searchable = `${entry.title} ${entry.content} ${entry.tags.join(' ')}`.toLowerCase();
  return terms.filter(term => searchable.includes(term)).length / Math.max(1, terms.length);
}

export function projectResearchQuery(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200) return undefined;
  const query = value.trim().replace(/\s+/gu, ' ');
  return /[\p{L}\p{N}]/u.test(query) ? query : undefined;
}

export function rankKnowledge(entries: readonly MemoryEntry[], query: string) {
  const terms = [...new Set(query.toLowerCase().split(/\s+/u).filter(Boolean))];
  const matches = entries.map(entry => ({ entry, score: terms.length ? lexicalMemoryScore(entry, terms) : 1 }))
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score || (b.entry.updatedAt ?? '').localeCompare(a.entry.updatedAt ?? '') ||
      (b.entry.version ?? 1) - (a.entry.version ?? 1) || a.entry.id.localeCompare(b.entry.id));
  const seen = new Set<string>();
  return matches.filter(({ entry }) => {
    const key = JSON.stringify([entry.title.trim().toLowerCase(), entry.content.trim(), entry.source?.url]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


export function knowledgeTopicConflicts(entries: readonly MemoryEntry[]): Set<string> {
  const scopeTopics = new Map<string, Set<string>>();
  const group = (entry: MemoryEntry) => JSON.stringify([entry.projectId, entry.type, entry.topic?.trim().toLowerCase()]);
  for (const entry of entries) {
    if (!entry.topic) continue;
    const key = group(entry);
    const values = scopeTopics.get(key) ?? new Set<string>();
    values.add(entry.content.trim().replace(/\s+/gu, ' '));
    scopeTopics.set(key, values);
  }
  return new Set(entries.filter(entry => entry.topic && (scopeTopics.get(group(entry))?.size ?? 0) > 1).map(entry => entry.id));
}

function selectKnowledgeMatches(entries: readonly MemoryEntry[], query: string, limit: number) {
  const direct = rankKnowledge(entries, query).slice(0, limit).map(({ entry }) => ({ entry, linkedFrom: undefined as string | undefined }));
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const matches = [...direct];
  const included = new Set(direct.map(({ entry }) => entry.id));
  for (const { entry } of direct) {
    for (const id of entry.relatedIds ?? []) {
      if (matches.length >= limit) break;
      const linked = byId.get(id);
      if (!linked || included.has(id)) continue;
      included.add(id);
      matches.push({ entry: linked, linkedFrom: entry.id });
    }
  }
  return matches;
}

const oneLine = (value: string, limit: number) => value.replace(/\s+/gu, ' ').trim().slice(0, limit);
function knowledgeExcerpt(entry: MemoryEntry, query: string) {
  const terms = [...new Set(query.toLowerCase().split(/\s+/u))];
  const content = oneLine(entry.content, 4096);
  const positions = terms.map(term => content.toLowerCase().indexOf(term)).filter(position => position >= 0);
  const start = positions.length ? Math.max(0, Math.min(...positions) - 48) : 0;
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
