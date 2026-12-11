import type { ContinuitySeries } from '../src/types/continuity.ts';
/** Never infer ownership from a user-editable project link. */
export function ownsSeries(series: ContinuitySeries, projects: readonly {id:string;ownerId?:string}[], ownerId:string): boolean {
  return Boolean(ownerId && series.ownerId === ownerId && series.projectIds.every(id => projects.some(p => p.id === id && p.ownerId === ownerId)));
}
