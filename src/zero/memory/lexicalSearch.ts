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

export function researchProjectMemory(memories: readonly MemoryEntry[], projectId: string, query: string): string {
  const terms = [...new Set(query.toLowerCase().split(/\s+/u))];
  const matches = memories
    .filter(entry => entry.projectId === projectId)
    .map(entry => ({ entry, score: lexicalMemoryScore(entry, terms) }))
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, 5);
  const oneLine = (value: string, limit: number) => value.replace(/\s+/gu, ' ').trim().slice(0, limit);
  const snippets = matches.map(({ entry }) => {
    const content = oneLine(entry.content, 4096);
    const positions = terms.map(term => content.toLowerCase().indexOf(term)).filter(position => position >= 0);
    const start = positions.length ? Math.max(0, Math.min(...positions) - 48) : 0;
    const excerpt = (start ? '…' : '') + content.slice(start, start + 220) + (content.length > start + 220 ? '…' : '');
    return `${oneLine(entry.title, 120)} [${oneLine(entry.id, 100)}]\n${excerpt}`;
  });
  return ['Lokale Projektrecherche', `Suchbegriff: ${query}`, ...(snippets.length ? snippets : ['Keine Treffer im ausgewählten Projekt.'])].join('\n\n');
}
