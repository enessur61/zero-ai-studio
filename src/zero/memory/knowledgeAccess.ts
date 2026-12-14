import type { AutomationArtifact, ChatMessage, MemoryEntry, MemoryRevision, MemoryType, StudioProject } from '../../types/zero.ts';
import { RESEARCH_BATCH_HEADER } from './lexicalSearch.ts';

const legacyOwner = 'admin:primary';
const memoryTypes = new Set<MemoryType>([
  'conversation', 'project', 'preference', 'character', 'knowledge', 'production', 'series', 'style', 'workflow',
]);

type OwnedProject = Pick<StudioProject, 'id' | 'ownerId'>;

/** An ID-only project reference grants access only if it resolves uniquely
 * in the complete project list, including records owned by other principals. */
function uniquelyOwnedProject(projects: readonly OwnedProject[], ownerId: string, projectId: string): boolean {
  const matches = projects.filter(project => project.id === projectId);
  return matches.length === 1 && matches[0].ownerId === ownerId;
}

export function knowledgeVersion(entry: MemoryEntry): number {
  return entry.version ?? 1;
}

export function ownsKnowledge(entry: Pick<MemoryEntry, 'ownerId' | 'projectId'>, ownerId: string, projects: readonly OwnedProject[]): boolean {
  if (entry.ownerId !== undefined && entry.ownerId !== ownerId) return false;
  if (entry.projectId !== undefined) {
    return uniquelyOwnedProject(projects, ownerId, entry.projectId);
  }
  return (entry.ownerId ?? legacyOwner) === ownerId;
}

/** A receiving project sees only explicit grants from projects still owned by the same principal. */
export function projectKnowledge(entries: readonly MemoryEntry[], projects: readonly OwnedProject[], ownerId: string, projectId: string): MemoryEntry[] {
  if (!uniquelyOwnedProject(projects, ownerId, projectId)) return [];
  return entries.filter(entry => !entry.revokedAt && ownsKnowledge(entry, ownerId, projects) &&
    (entry.projectId === projectId || Boolean(entry.projectId && entry.sharedProjectIds?.includes(projectId))));
}

export function knowledgeView(entry: MemoryEntry): Omit<MemoryEntry, 'embedding'> {
  const { embedding: _embedding, revisions, ...rest } = entry;
  return {
    ...rest, version: knowledgeVersion(entry),
    revisionHistory: revisions?.map(({ version, updatedAt }) => ({ version, updatedAt })),
  };
}

function bounded(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text && text.length <= limit ? text : undefined;
}

function uniqueIds(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8 || value.some(id => !bounded(id, 128))) return undefined;
  return [...new Set(value as string[])];
}

export function readKnowledgeInput(value: Record<string, unknown>, entries: readonly MemoryEntry[],
  projects: readonly OwnedProject[], ownerId: string, scope?: string, currentId?: string,
) {
  const title = bounded(value.title, 160);
  const content = bounded(value.content, 6000);
  const type = value.type ?? 'knowledge';
  const topic = value.topic === '' || value.topic === undefined ? undefined : bounded(value.topic, 120);
  const rawTags = typeof value.tags === 'string' ? value.tags.split(',') : value.tags ?? [];
  if (!title || !content || typeof type !== 'string' || !memoryTypes.has(type as MemoryType) ||
      (!topic && value.topic !== '' && value.topic !== undefined) ||
      !Array.isArray(rawTags) || rawTags.length > 12 ||
      rawTags.some(tag => typeof tag !== 'string' || tag.trim().length > 40)) return undefined;
  const relatedIds = uniqueIds(value.relatedIds);
  const sharedProjectIds = uniqueIds(value.sharedProjectIds);
  if (!relatedIds || !sharedProjectIds ||
      (scope !== undefined && !uniquelyOwnedProject(projects, ownerId, scope)) ||
      sharedProjectIds.some(id => !scope || id === scope || !uniquelyOwnedProject(projects, ownerId, id)) ||
      relatedIds.some(id => {
        const matches = entries.filter(entry => entry.id === id);
        return id === currentId || matches.length !== 1 || Boolean(matches[0].revokedAt) ||
          matches[0].projectId !== scope || !ownsKnowledge(matches[0], ownerId, projects);
      })) return undefined;

  let source: MemoryRevision['source'];
  if (value.source !== undefined) {
    if (!value.source || typeof value.source !== 'object' || Array.isArray(value.source)) return undefined;
    const candidate = value.source as Record<string, unknown>;
    const label = bounded(candidate.label, 160);
    const url = candidate.url === undefined || candidate.url === '' ? undefined : bounded(candidate.url, 1000);
    if (!label || (!url && candidate.url !== undefined && candidate.url !== '')) return undefined;
    if (url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
      } catch { return undefined; }
    }
    source = { label, ...(url && { url }) };
  }
  const tags = [...new Set(rawTags.map(tag => (tag as string).trim()).filter(Boolean))];
  return { title, content, type: type as MemoryType, tags, topic, source, relatedIds, sharedProjectIds };
}

export function reviseKnowledge(entry: MemoryEntry, patch: Pick<MemoryEntry,
  'title' | 'content' | 'tags' | 'source' | 'topic' | 'relatedIds' | 'sharedProjectIds'>,
  ownerId: string, now: string,
): MemoryEntry {
  const old: MemoryRevision = {
    version: knowledgeVersion(entry), title: entry.title, content: entry.content, tags: entry.tags,
    source: entry.source, topic: entry.topic, relatedIds: entry.relatedIds, updatedAt: entry.updatedAt,
  };
  return {
    ...entry, ...patch, ownerId, version: old.version + 1, updatedAt: now, embedding: undefined,
    revisions: [old, ...(entry.revisions ?? [])].slice(0, 12),
  };
}

export function isCurrentKnowledgeReport(artifact: AutomationArtifact | undefined, visible: ReadonlyMap<string, number>): boolean {
  return artifact?.format === 'txt' && typeof artifact.text === 'string' && !artifact.text.startsWith(RESEARCH_BATCH_HEADER) && Array.isArray(artifact.memoryRefs) &&
    artifact.memoryRefs.length <= 5 && artifact.memoryRefs.every(ref => ref && visible.get(ref.id) === ref.version);
}

export function reusableBrainHistory(messages: readonly ChatMessage[], projects: readonly OwnedProject[],
  ownerId: string, projectId?: string,
): ChatMessage[] {
  return messages.filter(message => !message.memoryContextUsed && message.ownerId === ownerId &&
    message.projectId === projectId && ownsKnowledge(message, ownerId, projects));
}
