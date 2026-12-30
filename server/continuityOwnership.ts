import type { ContinuitySeries } from '../src/types/continuity.ts';

/** Resolve against the complete catalog, including archived and foreign rows. */
export function uniqueContinuitySeries(series: readonly ContinuitySeries[], id: string): ContinuitySeries | undefined {
  const matches = series.filter(item => item.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

/** A matching owned row is insufficient when a restored project ID is ambiguous. */
export function ownsSeriesProjectLinks(projectIds: readonly string[], projects: readonly {id:string;ownerId?:string}[], ownerId: string): boolean {
  if (!ownerId || !Array.isArray(projectIds)) return false;
  if (projectIds.length === 0) return true;
  // Check every requested link in one scan, including duplicate restored IDs.
  const wanted = new Set(projectIds);
  if (wanted.size > projects.length) return false;
  const seen = new Set<string>();
  for (const project of projects) {
    if (!wanted.has(project.id)) continue;
    if (!project.id || project.ownerId !== ownerId || seen.has(project.id)) return false;
    seen.add(project.id);
  }
  return seen.size === wanted.size;
}

/** Never infer ownership from a user-editable project link or one duplicate row. */
export function ownsSeries(series: ContinuitySeries, projects: readonly {id:string;ownerId?:string}[], ownerId:string, catalog: readonly ContinuitySeries[]): boolean {
  return Boolean(ownerId && series.ownerId === ownerId && uniqueContinuitySeries(catalog, series.id) === series &&
    ownsSeriesProjectLinks(series.projectIds, projects, ownerId));
}

/** A linked but invalid series is not the same as a standalone film. */
export function activeSeriesForProject(catalog: readonly ContinuitySeries[], projects: readonly {id:string;ownerId?:string}[], ownerId: string, projectId: string): {status:'standalone' | 'blocked'} | {status:'linked';series:ContinuitySeries} {
  const matches = catalog.filter(series => !series.archivedAt && series.projectIds.includes(projectId));
  if (!matches.length) return {status:'standalone'};
  if (matches.length !== 1 || !ownsSeries(matches[0], projects, ownerId, catalog)) return {status:'blocked'};
  return {status:'linked',series:matches[0]};
}
