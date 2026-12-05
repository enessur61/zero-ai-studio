import type { KernelTasks, TaskSource } from '../kernel/taskRegistry.ts';
import { taskProgress, taskRows } from '../kernel/taskRegistry.ts';

export function TaskCenter({ tasks, onOpen }: { tasks: KernelTasks; onOpen: (source: TaskSource, resumeProjectId?: string) => void }) {
  const rows = taskRows(tasks);
  if (!rows.length) return null;
  return (
    <section aria-label="ZERO TASK CENTER" className="zero-surface mb-4 space-y-3 p-3 sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="zero-eyebrow">ZERO TASK CENTER</h2>
        <span className="text-xs text-slate-400">{rows.filter(row => row.task.state === 'running').length} aktiv</span>
      </header>
      {rows.map(({ id, label, task }) => {
        const resumeProjectId = id === 'director' && task.state === 'interrupted' ? task.projectId : undefined;
        const status = task.state === 'running' ? 'Läuft' : task.state === 'ready' ? 'Bereit' : 'Unterbrochen';
        const progress = taskProgress(task);
        return (
          <div key={id} className="space-y-1 border-t border-white/10 pt-2">
            <button type="button" onClick={() => onOpen(id, resumeProjectId)} className="zero-action flex w-full items-center justify-between gap-2 text-left text-xs text-white">
              <span>{label} · {status}</span>
              <span className="text-right text-sky-300">{resumeProjectId ? 'Episode öffnen' : 'Studio öffnen'} ›</span>
            </button>
            <p className="break-words text-xs text-slate-400" role="status">{task.label}</p>
            {task.state === 'running' && (
              <div className="flex items-center gap-2">
                <progress aria-label={label + ' Fortschritt'} className="h-1 w-full" max={100} value={progress} />
                {progress !== undefined && <span aria-hidden="true" className="text-xs tabular-nums text-slate-400">{Math.round(progress)} %</span>}
              </div>
            )}
            {task.state === 'running' && task.cancel && <button type="button" className="zero-action text-xs text-amber-300" onClick={task.cancel}>Auftrag anhalten</button>}
          </div>
        );
      })}
    </section>
  );
}
