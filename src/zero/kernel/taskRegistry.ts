import type { StudioTask } from '../../../lib/studioSession.ts';

/** UI projection of existing task owners. Does not execute, persist or retry work. */
export const TASK_SOURCES = [
  { id: 'director', label: 'Filmproduktion' },
  { id: 'models', label: 'Modelle' },
  { id: 'brain', label: 'ZERO Brain' },
  { id: 'music', label: 'Musik & Sound' },
] as const;
export type TaskSource = typeof TASK_SOURCES[number]['id'];
export type KernelTasks = Readonly<Record<TaskSource, StudioTask | null>>;
export type KernelTaskEvent =
  | { type: 'report'; source: TaskSource; task: StudioTask | null }
  | { type: 'pending-models'; count: number }
  | { type: 'recover-film'; projectId: string }
  | { type: 'reset' };
function pendingModels(count: number): StudioTask | null {
  return Number.isSafeInteger(count) && count > 0
    ? { state: 'interrupted', label: count + ' angefangene Modellaufträge · im Model Hub fortsetzen', percent: 0 }
    : null;
}
export function createKernelTasks(count = 0): KernelTasks {
  return { director: null, models: pendingModels(count), brain: null, music: null };
}
export function reduceKernelTasks(state: KernelTasks, event: KernelTaskEvent): KernelTasks {
  if (event.type === 'reset') return createKernelTasks();
  if (event.type === 'pending-models') {
    // A recovery observation must not overwrite live model progress.
    if (state.models?.state === 'running') return state;
    return { ...state, models: pendingModels(event.count) };
  }
  if (event.type === 'recover-film') {
    // Recovery is an observation, not an instruction to overwrite live work.
    if (!event.projectId || state.director?.state === 'running' || state.director?.state === 'ready') return state;
    return { ...state, director: { state: 'interrupted', label: 'Gespeicherte Episode kann fortgesetzt werden', percent: 0, projectId: event.projectId } };
  }
  return { ...state, [event.source]: event.task };
}
export function taskRows(state: KernelTasks) {
  return TASK_SOURCES.flatMap(source => {
    const task = state[source.id];
    return task ? [{ ...source, task }] : [];
  });
}
export function taskProgress(task: StudioTask): number | undefined {
  return Number.isFinite(task.percent) && task.percent > 0 ? Math.min(100, task.percent) : undefined;
}

/** Session ownership for async reports and recovery reads. A reset invalidates
 * all captured tickets synchronously, including callbacks held by old views. */
export class KernelSessionEpoch {
  private generation = 0;
  capture(): number { return this.generation; }
  isCurrent(ticket: number): boolean { return ticket === this.generation; }
  invalidate(): void { this.generation++; }
}
export function reportOwnedTask(
  epoch: KernelSessionEpoch, ticket: number, dispatch: (event: KernelTaskEvent) => void,
  source: TaskSource, task: StudioTask | null,
): boolean {
  if (!epoch.isCurrent(ticket)) return false;
  dispatch({ type: 'report', source, task });
  return true;
}
