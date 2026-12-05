import type { StudioTask } from '../../../lib/studioSession.ts';

/** UI projection of existing task owners. Does not execute, persist or retry work. */
export const TASK_SOURCES = [
  { id: 'director', label: 'Filmproduktion' },
  { id: 'models', label: 'Modelle' },
  { id: 'brain', label: 'ZERO Brain' },
] as const;
export type TaskSource = typeof TASK_SOURCES[number]['id'];
export type KernelTasks = Readonly<Record<TaskSource, StudioTask | null>>;
export type KernelTaskEvent =
  | { type: 'report'; source: TaskSource; task: StudioTask | null }
  | { type: 'pending-models'; count: number }
  | { type: 'reset' };
function pendingModels(count: number): StudioTask | null {
  return Number.isSafeInteger(count) && count > 0
    ? { state: 'interrupted', label: count + ' angefangene Modellaufträge · im Model Hub fortsetzen', percent: 0 }
    : null;
}
export function createKernelTasks(count = 0): KernelTasks {
  return { director: null, models: pendingModels(count), brain: null };
}
export function reduceKernelTasks(state: KernelTasks, event: KernelTaskEvent): KernelTasks {
  if (event.type === 'reset') return createKernelTasks();
  if (event.type === 'pending-models') {
    // A recovery observation must not overwrite live model progress.
    if (state.models?.state === 'running') return state;
    return { ...state, models: pendingModels(event.count) };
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
