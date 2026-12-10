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

export function researchProjectMemory(entries: readonly MemoryEntry[], query: string, limit = 5) {
  const terms = [...new Set(query.toLowerCase().split(/\s+/u))];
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
  const conflicts = knowledgeTopicConflicts(entries);
  const oneLine = (value: string, limit: number) => value.replace(/\s+/gu, ' ').trim().slice(0, limit);
  const snippets = matches.map(({ entry, linkedFrom }) => {
    const content = oneLine(entry.content, 4096);
    const positions = terms.map(term => content.toLowerCase().indexOf(term)).filter(position => position >= 0);
    const start = positions.length ? Math.max(0, Math.min(...positions) - 48) : 0;
    const excerpt = (start ? '…' : '') + content.slice(start, start + 220) + (content.length > start + 220 ? '…' : '');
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
