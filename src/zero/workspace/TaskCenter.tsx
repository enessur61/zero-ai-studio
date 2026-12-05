import type { KernelTasks, TaskSource } from '../kernel/taskRegistry.ts';
import { taskProgress, taskRows } from '../kernel/taskRegistry.ts';

export function TaskCenter({ tasks, onOpen }: { tasks: KernelTasks; onOpen: (source: TaskSource) => void }) {
  const rows = taskRows(tasks);
  if (!rows.length) return null;
  return (
    <section aria-label="ZERO TASK CENTER" className="zero-surface mb-4 space-y-3 p-3 sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="zero-eyebrow">ZERO TASK CENTER</h2>
        <span className="text-xs text-slate-400">{rows.filter(row => row.task.state === 'running').length} aktiv</span>
      </header>
      {rows.map(({ id, label, task }) => (
        <div key={id} className="space-y-1 border-t border-white/10 pt-2">
          <button type="button" onClick={() => onOpen(id)} className="zero-action flex w-full items-center justify-between gap-2 text-left text-xs text-white">
            <span>{label} · {task.state === 'running' ? 'Läuft' : task.state === 'ready' ? 'Bereit' : 'Fortsetzen'}</span><span className="text-sky-300">Öffnen ›</span>
          </button>
          <p className="text-xs text-slate-400 break-words" role="status">{task.label}</p>
          {task.state === 'running' && <progress aria-label={label + ' Fortschritt'} className="h-1 w-full" max={100} value={taskProgress(task)} />}
          {task.state === 'running' && task.cancel && <button type="button" className="zero-action text-xs text-amber-300" onClick={task.cancel}>Produktion anhalten (gespeicherte Medien bleiben)</button>}
        </div>
      ))}
    </section>
  );
}
