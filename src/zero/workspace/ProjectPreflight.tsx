import { useState } from 'react';
import { compileProductionGraph } from '../../../lib/productionGraph.ts';
import type { StudioProject } from '../../types/zero.ts';

function reviewProject(project: StudioProject) {
  const mode = project.directorMode === 'ltx-full' ? 'full-clips'
    : project.directorMode === 'storyboard' ? 'storyboard' : 'archive-cut';
  const assets = project.assets ?? [];
  const counts = { image: 0, audio: 0, music: 0, video: 0 };
  for (const asset of assets) {
    if (asset.type !== 'script') counts[asset.type]++;
  }
  try {
    const graph = compileProductionGraph(project.scenes, mode);
    return { counts, graph };
  } catch (error) {
    return { counts, problem: error instanceof Error ? error.message : 'Szenenplan konnte nicht geprüft werden.' };
  }
}

export function ProjectPreflight({ projects, onSchedule, scheduling }: {
  projects: readonly StudioProject[];
  onSchedule?: (project: StudioProject) => void;
  scheduling?: boolean;
}) {
  const [projectId, setProjectId] = useState('');
  const [review, setReview] = useState<{ project: StudioProject; result: ReturnType<typeof reviewProject> }>();
  const project = projects.find(item => item.id === projectId);
  const result = project && review?.project === project ? review.result : undefined;
  if (!projects.length) return null;
  return (
    <form className="space-y-2 border-t border-white/10 pt-4" onSubmit={event => {
      event.preventDefault();
      if (project) setReview({ project, result: reviewProject(project) });
    }}>
      <label htmlFor="zero-agent-review-project" className="block text-sm font-medium text-slate-200">Projekt lokal prüfen</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select id="zero-agent-review-project" value={projectId} onChange={event => setProjectId(event.target.value)}
          className="zero-field min-h-[44px] min-w-0 flex-1 px-3">
          <option value="">Projekt wählen</option>
          {projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="submit" disabled={!project} className="zero-action rounded-lg bg-slate-700 px-4 text-sm text-white disabled:opacity-50">
          Szenenplan prüfen
        </button>
        {onSchedule && <button type="button" disabled={!project || scheduling}
          onClick={() => { if (project) onSchedule(project); }}
          className="zero-action rounded-lg bg-blue-700 px-4 text-sm text-white disabled:opacity-50">
          Dauerhafte Prüfung starten
        </button>}
      </div>
      {result && (
        <div role="status" className="space-y-1 text-xs leading-relaxed text-slate-300">
          {result.graph ? (
            <p>Szenenplan für Version {project?.version} gültig · {result.graph.durationSec.toLocaleString('de-DE', { maximumFractionDigits: 2 })} s · {result.graph.nodes.length} Produktionsschritte</p>
          ) : <p className="text-rose-300">{result.problem}</p>}
          <p>Medieneinträge im Projekt · Bilder {result.counts.image} · Audio {result.counts.audio} · Musik {result.counts.music} · Video {result.counts.video}</p>
          <p className="text-slate-400">Die Prüfung liest den Szenenplan und die Medieneinträge. Wiedergabe und Export brauchen eine eigene Prüfung.</p>
        </div>
      )}
    </form>
  );
}
