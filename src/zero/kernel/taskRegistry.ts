import type { StudioTask } from '../../../lib/studioSession.ts';

/** UI projection of existing task owners. Does not execute, persist or retry work. */
export const TASK_SOURCES = [
  { id: 'director', label: 'Filmproduktion' },
  { id: 'models', label: 'Modelle' },
  { id: 'brain', label: 'ZERO Brain' },
  { id: 'music', label: 'Musik & Sound' },
  { id: 'local', label: 'Lokale Studio-Werkzeuge' },
  { id: 'montage', label: 'Lokale Medienmontage' },
] as const;
export type TaskSource = typeof TASK_SOURCES[number]['id'];
export type KernelTasks = Readonly<Record<TaskSource, StudioTask | null>>;
export type KernelTaskEvent =
  | { type: 'report'; source: TaskSource; task: StudioTask | null }
  | { type: 'pending-models'; count: number }
  | { type: 'recover-film'; projectId: string; history?: StudioTask['history'] }
  | { type: 'reset' };
function pendingModels(count: number): StudioTask | null {
  return Number.isSafeInteger(count) && count > 0
    ? { state: 'interrupted', label: count + ' angefangene Modellaufträge · im Model Hub fortsetzen', percent: 0 }
    : null;
}
export function createKernelTasks(count = 0): KernelTasks {
  return { director: null, models: pendingModels(count), brain: null, music: null, local: null, montage: null };
}
export function reduceKernelTasks(state: KernelTasks, event: KernelTaskEvent): KernelTasks {
  if (event.type === 'reset') return createKernelTasks();
  if (event.type === 'pending-models') {
    if (state.models?.state === 'running' || state.models?.state === 'ready') return state;
    const pending = pendingModels(event.count);
    if (state.models?.label === pending?.label && state.models?.percent === pending?.percent) return state;
    return { ...state, models: pending };
  }
  if (event.type === 'recover-film') {
    // The studio's interruption can carry progress and provider recovery details.
    // A project checkpoint only fills an empty row.
    if (!event.projectId || state.director) return state;
    return { ...state, director: { state: 'interrupted', label: 'Gespeicherte Episode kann fortgesetzt werden', percent: 0, projectId: event.projectId, ...(event.history?.length ? { history: event.history } : {}) } };
  }
  if (event.source === 'director' && event.task?.state === 'interrupted' && event.task.projectId &&
      event.task.projectId === state.director?.projectId && state.director.state === 'interrupted' &&
      !event.task.history?.some(item => item.stage !== 'interrupted') && state.director.history?.length) {
    return { ...state, director: { ...event.task, history: state.director.history } };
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
