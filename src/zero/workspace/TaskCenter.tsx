import type { KernelTasks, TaskSource } from '../kernel/taskRegistry.ts';
import { taskProgress, taskRows } from '../kernel/taskRegistry.ts';

export function TaskCenter({ tasks, onOpen, onResumeDirector, directResumeReady = false }: { tasks: KernelTasks; onOpen: (source: TaskSource, resumeProjectId?: string) => void; onResumeDirector?: (projectId:string) => void; directResumeReady?: boolean }) {
  const rows = taskRows(tasks);
  if (!rows.length) return null;
  return (
    <section aria-label="ZERO TASK CENTER" className="zero-surface mb-4 space-y-3 p-3 sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="zero-eyebrow">ZERO TASK CENTER</h2>
        <span className="text-xs text-slate-400">{rows.filter(row => row.task.state === 'running').length} aktiv</span>
      </header>
      {rows.map(({ id, label, task }) => {
        const resumeProjectId = (id === 'director' || id === 'montage') && task.state === 'interrupted' ? task.projectId : undefined;
        const status = task.state === 'running' ? 'Läuft' : task.state === 'ready' ? 'Bereit' : 'Unterbrochen';
        const progress = taskProgress(task);
        return (
          <div key={id} className="space-y-1 border-t border-white/10 pt-2">
            <button type="button" onClick={() => onOpen(id, resumeProjectId)} className="zero-action flex w-full items-center justify-between gap-2 text-left text-xs text-white">
              <span>{label} · {status}</span>
              <span className="text-right text-sky-300">{resumeProjectId ? id === 'montage' ? 'Schnitt öffnen' : 'Episode öffnen' : 'Studio öffnen'} ›</span>
            </button>
            <p className="break-words text-xs text-slate-400" role="status">{task.label}</p>
            {id === 'director' && resumeProjectId && onResumeDirector && directResumeReady && <div className="space-y-1">
              <button type="button" className="zero-action w-full rounded-lg border border-sky-400/40 px-3 text-xs font-semibold text-sky-200" onClick={() => onResumeDirector(resumeProjectId)}>Episode direkt fortsetzen · ursprüngliche Medienfreigabe</button>
              <p className="text-[11px] leading-relaxed text-slate-400">Der Klick erlaubt nur die gespeicherten kostenlosen Produktionswege, einschließlich ursprünglich gewählter Text-, Bild- und Audioübertragung an öffentliche KI-Dienste oder eigenen CPU-Ersatzexport. Keine privaten Daten übermitteln. Archivierte Medien bleiben erhalten; unbekannte Provideraufträge werden nicht neu gestartet.</p>
            </div>}
            {task.state === 'running' && (
              <div className="flex items-center gap-2">
                <progress aria-label={label + ' Fortschritt'} className="h-1 w-full" max={100} value={progress} />
                {progress !== undefined && <span aria-hidden="true" className="text-xs tabular-nums text-slate-400">{Math.round(progress)} %</span>}
              </div>
            )}
            {task.history && task.history.length > 0 && <details open className="rounded-lg border border-white/10 p-2">
              <summary className="cursor-pointer text-xs font-medium text-slate-200">Produktionsprotokoll · {task.history.length} Meldungen</summary>
              <ol className="mt-2 max-h-64 space-y-2 overflow-y-auto" aria-label="Tatsächlich gemeldete Produktionsschritte">
                {task.history.map((event, index) => <li key={index} className="flex gap-2 text-xs text-slate-300"><span className="shrink-0 tabular-nums text-slate-500">{Math.round(event.percent)} %</span><span className="min-w-0 break-words">{event.label}</span></li>)}
              </ol>
            </details>}
            {task.state === 'running' && task.cancel && <button type="button" className="zero-action text-xs text-amber-300" onClick={task.cancel}>Auftrag anhalten</button>}
          </div>
        );
      })}
    </section>
  );
}
