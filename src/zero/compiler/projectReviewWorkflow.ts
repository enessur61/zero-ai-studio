import { compileProductionGraph } from '../../../lib/productionGraph.ts';
import type { MemoryEntry, StudioProject } from '../../types/zero.ts';

const steps = [
  { id: 'timeline', title: 'Szenenplan prüfen', module: 'video.timeline', dependsOn: [] },
  { id: 'media', title: 'Medienbestand zusammenfassen', module: 'studio.media', dependsOn: [] },
  { id: 'memory', title: 'Projektwissen zählen', module: 'memory.project', dependsOn: [] },
  { id: 'review', title: 'Prüfbericht abschließen', module: 'evolution.review', dependsOn: ['timeline', 'media', 'memory'] },
] as const;

export const projectReviewWorkflow = steps;
export type ProjectReviewStep = typeof steps[number]['id'];

export function executeProjectReviewStep(
  id: ProjectReviewStep, project: StudioProject, memories: readonly MemoryEntry[],
): string {
  switch (id) {
    case 'timeline': {
      const mode = project.directorMode === 'ltx-full' ? 'full-clips'
        : project.directorMode === 'storyboard' ? 'storyboard' : 'archive-cut';
      const graph = compileProductionGraph(project.scenes, mode);
      return `Szenenplan gültig · ${graph.durationSec.toFixed(2)} s · ${graph.nodes.length} Produktionsschritte.`;
    }
    case 'media': {
      const counts = { image: 0, audio: 0, music: 0, video: 0 };
      for (const asset of project.assets) {
        if (Object.hasOwn(counts, asset.type)) counts[asset.type as keyof typeof counts]++;
      }
      return `Medieneinträge · Bilder ${counts.image} · Audio ${counts.audio} · Musik ${counts.music} · Video ${counts.video}.`;
    }
    case 'memory':
      return `${memories.filter(entry => entry.projectId === project.id).length} Wissenseinträge zu diesem Projekt.`;
    case 'review':
      return 'Szenenplan, Medieneinträge und Projektwissen geprüft. Wiedergabe und Export brauchen eine eigene Abnahme.';
  }
}
