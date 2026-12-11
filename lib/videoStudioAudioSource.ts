export type BorrowedAudioUrlKind = 'data' | 'blob' | 'remote' | 'other';
export interface BorrowedAudioSource { url: string; kind: BorrowedAudioUrlKind; ownedByVideoStudio: false; }
export function describeBorrowedAudioSource(url: string): BorrowedAudioSource {
  const kind: BorrowedAudioUrlKind = url.startsWith('data:') ? 'data' : url.startsWith('blob:') ? 'blob' : /^https?:\/\//i.test(url) ? 'remote' : 'other';
  return { url, kind, ownedByVideoStudio: false };
}

export interface ProjectSoundtrack { projectId: string; url: string; title: string; }

export function soundtrackForProject(projectId: string | undefined, soundtrack?: ProjectSoundtrack | null): ProjectSoundtrack | null {
  return projectId && soundtrack?.projectId === projectId ? soundtrack : null;
}

/** An explicit empty selection means silence, not a request for the default track. */
export function resolveProjectAudioSelection(
  projectId: string | undefined,
  soundtrack: ProjectSoundtrack | null | undefined,
  selections: ReadonlyMap<string, string>,
  assets: readonly { type: string; url: string }[],
): string {
  if (!projectId) return '';
  const scoped = soundtrackForProject(projectId, soundtrack);
  const selected = selections.get(projectId) ?? scoped?.url ?? '';
  if (!selected) return '';
  return selected === scoped?.url || assets.some(asset => (asset.type === 'music' || asset.type === 'audio') && asset.url === selected) ? selected : '';
}
