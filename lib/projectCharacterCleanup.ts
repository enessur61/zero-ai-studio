import type { CharacterProfile, FilmScene, MemoryEntry, StudioProject } from '../src/types/zero.ts';

function addIds(ids: readonly string[] | undefined, target: Set<string>): void {
  if (!Array.isArray(ids)) return;
  for (const id of ids) {
    if (typeof id === 'string' && id.length > 0 && id !== 'narrator') target.add(id);
  }
}

function addSceneIds(scenes: readonly FilmScene[] | undefined, target: Set<string>): void {
  if (!Array.isArray(scenes)) return;
  for (const scene of scenes) {
    addIds(scene.characterIds, target);
    for (const turn of scene.speechTurns ?? []) {
      if (typeof turn.speakerId === 'string' && turn.speakerId !== 'narrator' && turn.speakerId.length > 0) {
        target.add(turn.speakerId);
      }
    }
  }
}

/** Include past snapshots, dialog turns and original director choice. */
export function projectReferencedCharacterIds(project: StudioProject): Set<string> {
  const ids = new Set<string>();
  addIds(project.characterIds, ids);
  addSceneIds(project.scenes, ids);
  if (project.directorInput?.characterId) ids.add(project.directorInput.characterId);
  for (const snapshot of project.snapshots ?? []) {
    if (!snapshot.state) continue;
    addIds(snapshot.state.characterIds, ids);
    addSceneIds(snapshot.state.scenes, ids);
  }
  return ids;
}

export function characterUsedByAnyProject(
  character: CharacterProfile | string,
  projects: readonly StudioProject[],
): boolean {
  const id = typeof character === 'string' ? character : character.id;
  const sourceProjectId = typeof character === 'string' ? undefined : character.sourceProjectId;
  return projects.some((project) =>
    (sourceProjectId !== undefined && project.id === sourceProjectId) ||
    projectReferencedCharacterIds(project).has(id)
  );
}

/** Cascade exclusively linked and auto-generated cast, never shared cast. */
export function charactersToRemoveWithProject(
  project: StudioProject,
  remainingProjects: readonly StudioProject[],
  characters: readonly CharacterProfile[],
): CharacterProfile[] {
  const linked = projectReferencedCharacterIds(project);
  return characters.filter((character) =>
    (linked.has(character.id) || character.sourceProjectId === project.id) &&
    !characterUsedByAnyProject(character, remainingProjects)
  );
}

/** Remove project-linked or exact character memories, preserving unrelated history. */
export function removeDeletedCharacterMemories(
  memories: readonly MemoryEntry[],
  removedCharacters: readonly CharacterProfile[],
  remainingCharacters: readonly CharacterProfile[],
  deletedProjectId?: string,
): MemoryEntry[] {
  const removedIds = new Set(removedCharacters.map((character) => character.id));
  return memories.filter((memory) => {
    if (deletedProjectId && memory.projectId === deletedProjectId) return false;
    if (memory.sourceCharacterId && removedIds.has(memory.sourceCharacterId)) return false;
    if (memory.type !== 'character' || memory.projectId) return true;
    const legacy = removedCharacters.some((character) =>
      memory.title === 'Charakterprofil: ' + character.name &&
      memory.content === character.role + ' — ' + character.consistencyPrompt &&
      memory.tags?.includes('charakter') &&
      !remainingCharacters.some((other) =>
        other.name === character.name &&
        other.role === character.role &&
        other.consistencyPrompt === character.consistencyPrompt
      )
    );
    return !legacy;
  });
}
