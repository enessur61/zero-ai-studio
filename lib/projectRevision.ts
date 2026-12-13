/** Project revisions are (version, updatedAt): media-only mutations may leave
 * the storyboard version unchanged. The server remains authoritative. */
export interface OwnedProjectRevision {
  id: string;
  ownerId?: string;
  version: number;
  updatedAt: string;
}
function validRevision(project: OwnedProjectRevision): boolean {
  return typeof project.id === 'string' && Boolean(project.id) && typeof project.ownerId === 'string' && Boolean(project.ownerId) &&
    Number.isSafeInteger(project.version) && project.version >= 1 && typeof project.updatedAt === 'string' && Number.isFinite(Date.parse(project.updatedAt));
}
/** An acknowledgement can advance exactly one existing, owned project. Never
 * resurrect a deleted project, replace a foreign owner or rewind newer media. */
export function mergeStudioProjectUpdate<T extends OwnedProjectRevision>(projects: T[], updated: T): T[] {
  if (!validRevision(updated)) return projects;
  const matches = projects.filter(project => project.id === updated.id);
  if (matches.length !== 1) return projects;
  const previous = matches[0];
  if (!validRevision(previous) || previous.ownerId !== updated.ownerId || updated.version < previous.version ||
      (updated.version === previous.version && Date.parse(updated.updatedAt) <= Date.parse(previous.updatedAt))) return projects;
  return projects.map(project => project === previous ? updated : project);
}
/** Creation has a different authority from an update, but duplicate ACKs
 * must not replace a newer project or create duplicate entries. */
export function mergeStudioProjectCreation<T extends OwnedProjectRevision>(projects: T[], created: T): T[] {
  if (!validRevision(created)) return projects;
  return projects.some(project => project.id === created.id) ? mergeStudioProjectUpdate(projects, created) : [created, ...projects];
}
/** Advance the existing revision clock even when two writes occur within one
 * millisecond or the wall clock moves backwards. No schema/signature change. */
export function nextProjectUpdatedAt(previous: string, now: string = new Date().toISOString()): string {
  const previousTime = Date.parse(previous), wallTime = Date.parse(now);
  if (!Number.isFinite(previousTime) || !Number.isFinite(wallTime)) throw new Error('Projektrevision konnte nicht bestätigt werden.');
  const next = new Date(Math.max(previousTime + 1, wallTime));
  if (!Number.isFinite(next.getTime())) throw new Error('Projektrevision konnte nicht fortgeschrieben werden.');
  return next.toISOString();
}

export type SceneTextField = 'narrationText' | 'dialogueText' | 'subtitleText';
/** The approval is for the exact revision and before/after text, not whatever
 * happens to be visible when the network request eventually starts. */
export function sceneCorrectionConsent(project: OwnedProjectRevision, sceneId: string, field: SceneTextField, previous: string, replacement: string): string {
  return JSON.stringify([project.ownerId,project.id,project.version,project.updatedAt,sceneId,field,previous,replacement.trim()]);
}
export function readSceneCorrectionProject<T extends OwnedProjectRevision & {scenes: ({id:string} & Partial<Record<SceneTextField,string>>)[]}>(value: unknown, previous: T, sceneId: string, field: SceneTextField, replacement: string): T | undefined {
  if (!value || typeof value !== 'object') return;
  const result = value as {applied?:unknown;project?:T;field?:unknown;replacementText?:unknown};
  const project = result.project;
  if (result.applied !== true || result.field !== field || result.replacementText !== replacement.trim() || !project || !validRevision(project) ||
      project.id !== previous.id || project.ownerId !== previous.ownerId || project.version !== previous.version+1 || Date.parse(project.updatedAt) <= Date.parse(previous.updatedAt) || !Array.isArray(project.scenes)) return;
  const matches = project.scenes.filter(scene=>scene?.id===sceneId);
  return matches.length===1 && matches[0][field]===replacement.trim() ? project : undefined;
}
