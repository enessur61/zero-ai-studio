import { isStudioTool, type StudioToolId } from '../intelligence/studioToolEngine.ts';
import type { StudioWorkflowKind } from '../../types/zero.ts';

type StudioStep = { id: string; title: string; module: StudioToolId; dependsOn: readonly string[] };

const timeline = { id: 'timeline', title: 'Szenenplan prüfen', module: 'video.timeline', dependsOn: [] } as const;
const media = { id: 'media', title: 'Medienbestand zusammenfassen', module: 'studio.media', dependsOn: [] } as const;
const memory = { id: 'memory', title: 'Projektwissen zählen', module: 'memory.project', dependsOn: [] } as const;
const speech = { id: 'speech', title: 'Sprachregie prüfen', module: 'audio.speech', dependsOn: [] } as const;
const shared = { id: 'shared', title: 'Freigegebenes Projektwissen prüfen', module: 'memory.shared', dependsOn: [] } as const;
const sound = { id: 'sound', title: 'Geräuscheinsatz prüfen', module: 'music.sound-cues', dependsOn: ['timeline'] } as const;
const subtitles = { id: 'subtitles', title: 'SRT-Entwurf erstellen', module: 'video.subtitles', dependsOn: ['timeline', 'speech'] } as const;

export const studioWorkflowLabels = {
  'project-review-v1': 'Projektprüfung',
  'film-delivery-v1': 'Filmübergabe und SRT',
  'speech-review-v1': 'Sprachregie',
  'project-research-v1': 'Lokale Projektrecherche',
  'project-research-batch-v1': 'Kombinierte Projektrecherche · geprüft',
  'scene-sfx-v1': 'Szenengeräusch als WAV',
  'studio-assets-v1': 'Lokales Produktionspaket · SRT + WAV',
  'studio-image-reuse-v1': 'Archivbild · geprüfte lokale Wiederverwendung',
  'studio-text-v1': 'Lokale Text-/Coding-Arbeitskopien',
  'studio-score-v1': 'Lokales Musikmotiv · 4 s WAV',
  'studio-model-v1': 'Kostenfreier Modellauftrag · Chat / Coding / Bild / Sprache',
} satisfies Record<StudioWorkflowKind, string>;

export function isStudioWorkflowKind(value: unknown): value is StudioWorkflowKind {
  return typeof value === 'string' && Object.hasOwn(studioWorkflowLabels, value);
}

/** Validate the graph before accepting a persisted step or scheduling a tool. */
export function compileStudioSteps(steps: readonly StudioStep[]): readonly StudioStep[] {
  const resolved = new Set<string>();
  for (const step of steps) {
    if (!step.id || resolved.has(step.id) || !isStudioTool(step.module) || !step.dependsOn.every(id => resolved.has(id))) {
      throw new Error('Ungültiger Werkzeuggraph.');
    }
    resolved.add(step.id);
  }
  return steps;
}

/** One deterministic selection per supported Studio request. User and model
 * text never selects a runtime tool ID or defines executable arguments. */
export function compileStudioWorkflow(kind: StudioWorkflowKind, includeSharedKnowledge = false): readonly StudioStep[] {
  if (!isStudioWorkflowKind(kind) || kind === 'studio-model-v1') throw new Error('Unbekannter Studioablauf.');
  if (kind === 'project-research-v1') return compileStudioSteps([
    { id: 'research', title: 'Projektwissen durchsuchen', module: 'memory.research', dependsOn: [] },
  ]);
  if (kind === 'project-research-batch-v1') return compileStudioSteps([
    { id: 'research', title: 'Freigegebenes Wissen kombiniert durchsuchen', module: 'memory.research-batch', dependsOn: [] },
    { id: 'verify', title: 'Quellenrevisionen bestätigen', module: 'evolution.research-check', dependsOn: ['research'] },
  ]);
  if (kind === 'studio-image-reuse-v1') return compileStudioSteps([
    { id: 'creative', title: 'Archivbild und Dateiidentität prüfen', module: 'image.archive-pin', dependsOn: [] },
    { id: 'verify', title: 'Bildbytes erneut bestätigen', module: 'evolution.image-pin-check', dependsOn: ['creative'] },
  ]);
  if (kind === 'studio-text-v1') return compileStudioSteps([
    { id: 'creative', title: 'Textwerkzeug ausführen', module: 'text.workbench', dependsOn: [] },
    { id: 'verify', title: 'Arbeitskopien prüfen', module: 'evolution.text-check', dependsOn: ['creative'] },
  ]);
  if (kind === 'studio-score-v1') return compileStudioSteps([
    timeline, speech,
    { id: 'score', title: 'Musikmotiv lokal rendern', module: 'music.score', dependsOn: ['timeline', 'speech'] },
    { id: 'verify', title: 'Musikmotiv prüfen', module: 'evolution.score-check', dependsOn: ['score'] },
  ]);
  if (kind === 'studio-assets-v1') return compileStudioSteps([
    timeline, speech, sound, subtitles,
    { id: 'sfx', title: 'Einzelgeräusch als WAV rendern', module: 'audio.scene-sfx', dependsOn: ['sound'] },
    { id: 'verify', title: 'SRT und WAV gemeinsam prüfen', module: 'evolution.assets-check', dependsOn: ['subtitles', 'sfx'] },
  ]);
  if (kind === 'scene-sfx-v1') return compileStudioSteps([
    timeline, sound,
    { id: 'sfx', title: 'Einzelgeräusch als WAV rendern', module: 'audio.scene-sfx', dependsOn: ['sound'] },
    { id: 'verify', title: 'WAV-Signal prüfen', module: 'evolution.wav-check', dependsOn: ['sfx'] },
  ]);
  if (kind === 'project-review-v1') return compileStudioSteps([
    timeline, media, memory,
    { id: 'review', title: 'Prüfbericht abschließen', module: 'evolution.review', dependsOn: ['timeline', 'media', 'memory'] },
  ]);
  if (kind === 'speech-review-v1') return compileStudioSteps([
    timeline, speech, memory, sound,
    { id: 'review', title: 'Sprachbericht abschließen', module: 'evolution.delivery', dependsOn: ['speech', 'memory', 'sound'] },
  ]);
  return compileStudioSteps([
    timeline, media, speech, memory, ...(includeSharedKnowledge ? [shared] : []), sound, subtitles,
    {
      id: 'review', title: 'Übergabe prüfen', module: 'evolution.delivery',
      dependsOn: ['media', 'memory', 'sound', 'subtitles', ...(includeSharedKnowledge ? ['shared'] : [])],
    },
  ]);
}
