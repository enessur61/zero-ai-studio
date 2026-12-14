import { executeProjectImagePin, projectImageCommand, readProjectImagePin } from '../studio/projectImageDelivery.ts';
import { executeProjectText, projectTextCommand, readProjectTextPackage } from '../studio/projectTextDelivery.ts';
import { studioScorePlan, renderStudioScore, verifyStudioScore, scoreBytesToBase64, STUDIO_SCORE_BASE64_LENGTH } from '../../../lib/studioScore.ts';
import { compileProductionGraph } from '../../../lib/productionGraph.ts';
import { readSpeechTurns, sceneSpeechText } from '../../../lib/sceneSpeech.ts';
import { isSceneAmbience, planSceneSound, renderSceneSound, resolveSceneSounds, SCENE_SOUND_DURATION_SEC, SCENE_SOUND_SAMPLE_RATE, type SceneSound } from '../../../lib/sceneSound.ts';
import { createVideoFramePlan, VIDEO_EXPORT_FPS } from '../../../lib/videoFramePlan.ts';
import { buildVideoSubtitleCues, videoSubtitlesToSrt, inspectStudioSrt } from '../../../lib/videoSubtitles.ts';
import { audioBufferToWavBytes } from '../../../lib/localAudioSynth.ts';
import { inspectGeneratedStudioWav } from '../../../lib/studioWavQuality.ts';
import { projectKnowledge, ownsKnowledge } from '../memory/knowledgeAccess.ts';
import { MAX_RESEARCH_BATCH_REFS, RESEARCH_BATCH_HEADER, projectResearchBatchQuery, projectResearchQuery, researchProjectBatch, researchProjectMemory } from '../memory/lexicalSearch.ts';
import type { AutomationArtifact, MemoryEntry, StudioProject } from '../../types/zero.ts';

export interface StudioToolContext {
  principalId: string;
  project: StudioProject;
  memories: readonly MemoryEntry[];
  projects?: readonly StudioProject[];
  sharedProject?: StudioProject;
  query?: string;
  dependencies?: ReadonlyMap<string, AutomationArtifact>;
}

type ToolResult = { summary: string; artifact?: AutomationArtifact };
export class StudioToolFailure extends Error {
  constructor(readonly code: 'unavailable' | 'quality', message: string, cause?: unknown) {
    super(message, { cause });
  }
}
type Tool = {
  costEur: 0;
  execution: 'local-read';
  artifactFormat?: AutomationArtifact['format'];
  available(input: StudioToolContext): boolean;
  run(input: StudioToolContext): ToolResult | Promise<ToolResult>;
};

function localTool(
  run: Tool['run'], available: Tool['available'] = () => true, artifactFormat?: Tool['artifactFormat'],
): Tool {
  return { costEur: 0, execution: 'local-read', run, available, artifactFormat };
}

const MAX_ARTIFACT_BYTES = 48 * 1024;

/** The producer and the release gate use exactly the same subtitle clock. */
function projectSubtitleResult(project: StudioProject): ToolResult {
  const frames = createVideoFramePlan(project.scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
  const cues = buildVideoSubtitleCues(project.scenes, frames, VIDEO_EXPORT_FPS);
  let count = 0;
  for (const [index, scene] of cues.entries()) {
    const first = Math.round(frames[index].startSec * VIDEO_EXPORT_FPS);
    const end = first + frames[index].frameCount;
    let previousEnd = first;
    for (const cue of scene) {
      if (!Number.isSafeInteger(cue.startFrame) || !Number.isSafeInteger(cue.endFrame) ||
          cue.startFrame < previousEnd || cue.endFrame <= cue.startFrame || cue.endFrame > end) {
        throw new Error('Untertitel liegen außerhalb des bestätigten Szenenschnitts.');
      }
      previousEnd = cue.endFrame;
      count++;
    }
  }
  if (!count) return { summary: 'Keine Untertiteltexte in der Projektversion.' };
  return {
    summary: `${count} Untertitelabschnitte als SRT. Die Zeitmarken folgen dem Szenenschnitt und sind geschätzt.`,
    artifact: { format: 'srt', text: videoSubtitlesToSrt(cues, VIDEO_EXPORT_FPS) },
  };
}

// Only the finite built-in sound kinds are keys; no project data or user media
// is retained here. One bounded PCM rendering per cue kind per process, shared
// by the existing producer and subsequent exact legacy/checkpoint verification.
const sceneSoundBytes = new Map<SceneSound, string>();
function projectSceneSoundResult(project: StudioProject): ToolResult {
  for (const scene of project.scenes) {
    const cue = resolveSceneSounds(scene.soundCue ?? '').find(item => !isSceneAmbience(item.kind));
    if (!cue) continue;
    let text = sceneSoundBytes.get(cue.kind);
    if (text === undefined) {
      const samples = renderSceneSound(cue.kind);
      const bytes = new Uint8Array(audioBufferToWavBytes({
        length: samples.length, sampleRate: SCENE_SOUND_SAMPLE_RATE, numberOfChannels: 1,
        getChannelData: () => samples,
      }));
      text = btoa(String.fromCharCode(...bytes));
      sceneSoundBytes.set(cue.kind, text);
    }
    return { summary: `Erstes Einzelgeräusch „${cue.kind}“ als eigenständige WAV-Datei bereitgestellt.`,
      artifact: { format: 'wav', text } };
  }
  throw new StudioToolFailure('unavailable', 'Die bestätigte Projektversion enthält kein Einzelgeräusch.');
}

/** A valid checkpoint digest establishes stored bytes, not the current source
 * after a restore with repeated revision metadata. Compare actual output with
 * the deterministic current projection, including legacy v1 receipts. */
export function matchesCurrentStudioMediaArtifact(project: StudioProject, module: string, artifact: AutomationArtifact | undefined): boolean {
  if (!artifact || artifact.memoryRefs !== undefined) return false;
  try {
    const expected = module === 'audio.scene-sfx' ? projectSceneSoundResult(project).artifact :
      module === 'video.subtitles' ? projectSubtitleResult(project).artifact : undefined;
    return Boolean(expected && expected.format === artifact.format && expected.text === artifact.text);
  } catch { return false; }
}

const tools = {
  'video.timeline': localTool(({ project }) => {
    const mode = project.directorMode === 'ltx-full' ? 'full-clips'
      : project.directorMode === 'storyboard' ? 'storyboard' : 'archive-cut';
    const graph = compileProductionGraph(project.scenes, mode);
    return { summary: `Szenenplan gültig · ${graph.durationSec.toFixed(2)} s · ${graph.nodes.length} Produktionsschritte.` };
  }),
  'studio.media': localTool(({ project }) => {
    const counts = { image: 0, audio: 0, music: 0, video: 0 };
    for (const asset of project.assets) {
      if (Object.hasOwn(counts, asset.type)) counts[asset.type as keyof typeof counts]++;
    }
    return { summary: `Medieneinträge · Bilder ${counts.image} · Audio ${counts.audio} · Musik ${counts.music} · Video ${counts.video}.` };
  }),
  'memory.project': localTool(({ project, memories, principalId, projects = [project] }) =>
    ({ summary: `${memories.filter(entry => entry.projectId === project.id && !entry.revokedAt &&
      ownsKnowledge(entry, principalId, projects)).length} Wissenseinträge zu diesem Projekt.` })),
  'memory.shared': localTool(({ sharedProject, memories, principalId, projects = [] }) => {
    const approved = memories.filter(entry => entry.projectId === sharedProject?.id && !entry.revokedAt &&
      ownsKnowledge(entry, principalId, projects));
    const types = new Set(approved.map(entry => entry.type));
    return { summary: `Freigegebener Kontext · Wissenseinträge ${approved.length} · Wissensarten ${types.size}.` };
  }, ({ sharedProject }) => Boolean(sharedProject)),
  'audio.speech': localTool(({ project }) => {
    let scenes = 0;
    let takes = 0;
    let turns = 0;
    const actors = new Set<string>();
    for (const scene of project.scenes) {
      if (sceneSpeechText(scene)) {
        scenes++;
        if (scene.audioDataUrl) takes++;
      }
      for (const turn of readSpeechTurns(scene.speechTurns) ?? []) {
        turns++;
        if (turn.speakerId) actors.add(turn.speakerId);
      }
    }
    return { summary: `Sprachregie · ${scenes} Sprechszenen · ${takes} mit Tonreferenz · ${turns} Sprecherwechsel · ${actors.size} zugeordnete Rollen.` };
  }),
  'music.sound-cues': localTool(({ project }) => {
    const frames = createVideoFramePlan(project.scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
    const total = frames.reduce((sum, frame) => sum + frame.frameCount, 0) / VIDEO_EXPORT_FPS;
    let clips = 0;
    for (const [index, scene] of project.scenes.entries()) {
      const frame = frames[index];
      for (const cue of resolveSceneSounds(scene.soundCue ?? '')) {
        planSceneSound(cue.kind, SCENE_SOUND_DURATION_SEC, total,
          frame.startSec, frame.durationSec, cue.atSec, cue.untilSec);
        clips++;
      }
    }
    return { summary: `Geräuschregie · ${clips} erkannte Einsätze auf dem Szenenschnitt geprüft.` };
  }),
  'video.subtitles': localTool(({ project }) => projectSubtitleResult(project), undefined, 'srt'),
  'memory.research': localTool(({ project, principalId, projects = [project], memories, query }) => {
    const confirmed = projectResearchQuery(query);
    if (!confirmed) throw new Error('Suchbegriff für das Projekt fehlt.');
    const report = researchProjectMemory(projectKnowledge(memories, projects, principalId, project.id), confirmed);
    return { summary: 'Berechtigtes Projektwissen durchsucht. Der Bericht enthält belegte Ausschnitte.',
      artifact: { format: 'txt', ...report } };
  }, ({ query }) => Boolean(projectResearchQuery(query)), 'txt'),
  'memory.research-batch': localTool(({ project, principalId, projects = [project], memories, query }) => {
    const confirmed = projectResearchBatchQuery(query);
    if (!confirmed) throw new StudioToolFailure('unavailable', 'Kombinierter Suchauftrag fehlt.');
    const report = researchProjectBatch(projectKnowledge(memories, projects, principalId, project.id), confirmed);
    return { summary: 'Kombinierte Projektrecherche ausgeführt. Quellenprüfung folgt.', artifact: { format: 'txt', ...report } };
  }, ({ query }) => Boolean(projectResearchBatchQuery(query)), 'txt'),
  'evolution.research-check': localTool(({ project, principalId, projects = [project], memories, dependencies }) => {
    const artifact = dependencies?.get('research');
    const visible = new Map(projectKnowledge(memories, projects, principalId, project.id).map(entry => [entry.id, entry.version ?? 1]));
    if (!studioToolAcceptsArtifact('memory.research-batch', artifact) || !artifact.memoryRefs?.every(ref => visible.get(ref.id) === ref.version)) {
      throw new StudioToolFailure('quality', 'Recherchequellen konnten nicht bestätigt werden.');
    }
    return { summary: 'Versionierte Quellen und Freigaben geprüft. Keine externe Recherche oder KI-Inferenz.' };
  }),
  'image.archive-pin': localTool(async ({ project, query }) => {
    if (!query || projectImageCommand(query) !== query) throw new StudioToolFailure('unavailable', 'Explizites Archivbild fehlt.');
    const text = await executeProjectImagePin(project, query);
    return { summary: 'Archivbild: Rasterkopf und SHA-256 bestätigt. Browserdekodierung folgt bei Übernahme.', artifact: { format: 'json', text } };
  }, ({ query }) => Boolean(projectImageCommand(query)), 'json'),
  'evolution.image-pin-check': localTool(async ({ project, query, dependencies }) => {
    const artifact = dependencies?.get('creative');
    if (!query || !studioToolAcceptsArtifact('image.archive-pin', artifact) || artifact.text !== await executeProjectImagePin(project, query)) {
      throw new StudioToolFailure('quality', 'Archivbild oder Byte-Identität geändert.');
    }
    return { summary: 'Originalbytes erneut bestätigt. Keine Neugenerierung. Dekodierung vor lokaler Medienfreigabe erforderlich.' };
  }),
  'text.workbench': localTool(async ({ project, query }) => {
    if (!query || projectTextCommand(query) !== query) throw new StudioToolFailure('unavailable', 'Lokaler Textbefehl fehlt.');
    const text = await executeProjectText(project, query);
    return { summary: 'Lokale Text-Arbeitskopien erzeugt. Projekt unverändert.', artifact: { format: 'json', text } };
  }, ({ query }) => Boolean(projectTextCommand(query)), 'json'),
  'evolution.text-check': localTool(async ({ project, query, dependencies }) => {
    const artifact = dependencies?.get('creative');
    if (!query || !studioToolAcceptsArtifact('text.workbench', artifact) || artifact.text !== await executeProjectText(project, query)) {
      throw new StudioToolFailure('quality', 'Arbeitskopien stimmen nicht mit dem bestätigten Befehl und Quellenstand überein.');
    }
    return { summary: 'Arbeitskopien bytegleich bestätigt. Kein Code ausgeführt und keine Originalquelle geändert.' };
  }),
  'music.score': localTool(async ({ project }) => {
    const { params, style } = studioScorePlan(project);
    const blob = await renderStudioScore(params, style);
    return { summary: `Lokales instrumentales Musikmotiv · ${params.bpm} BPM · 4 s · Mono 24 kHz.`,
      artifact: { format: 'wav', text: scoreBytesToBase64(new Uint8Array(await blob.arrayBuffer())) } };
  }, undefined, 'wav'),
  'evolution.score-check': localTool(async ({ dependencies }) => {
    const artifact = dependencies?.get('score');
    if (!studioToolAcceptsArtifact('music.score', artifact)) throw new StudioToolFailure('quality', 'Musikmotiv fehlt.');
    try {
      const bytes = Uint8Array.from(atob(artifact.text), char => char.charCodeAt(0));
      if (scoreBytesToBase64(bytes) !== artifact.text) throw new Error('Nicht kanonische WAV-Kodierung.');
      await verifyStudioScore(new Blob([bytes], { type: 'audio/wav' }));
    } catch (error) { throw new StudioToolFailure('quality', 'Musikmotiv konnte nicht bestätigt werden.', error); }
    return { summary: 'PCM-Format, Länge, Signal und Pegelreserve geprüft. Keine neuronale Musikproduktion.' };
  }),
  'audio.scene-sfx': localTool(({ project }) => projectSceneSoundResult(project), undefined, 'wav'),
  'evolution.wav-check': localTool(async ({ project, dependencies }) => {
    const artifact = dependencies?.get('sfx');
    if (!artifact || artifact.format !== 'wav' || !studioToolAcceptsArtifact('audio.scene-sfx', artifact)) {
      throw new StudioToolFailure('quality', 'WAV-Ergebnis fehlt oder ist ungültig.');
    }
    const bytes = Uint8Array.from(atob(artifact.text), char => char.charCodeAt(0));
    try {
      if (btoa(String.fromCharCode(...bytes)) !== artifact.text) throw new Error('Nicht kanonische WAV-Kodierung.');
      await inspectGeneratedStudioWav(new Blob([bytes], { type: 'audio/wav' }), {
        frames: SCENE_SOUND_SAMPLE_RATE * SCENE_SOUND_DURATION_SEC, channels: 1, sampleRate: SCENE_SOUND_SAMPLE_RATE,
      });
      if (!matchesCurrentStudioMediaArtifact(project, 'audio.scene-sfx', artifact)) throw new Error('WAV gehört nicht zum aktuellen Einzelgeräusch.');
    } catch (error) {
      throw new StudioToolFailure('quality', 'WAV-Signal konnte nicht bestätigt werden.', error);
    }
    return { summary: 'WAV-Container, PCM-Zeitgrenze und hörbares Signal geprüft.' };
  }),
  'evolution.assets-check': localTool(async input => {
    const subtitles = input.dependencies?.get('subtitles');
    const expected = await executeStudioTool('video.subtitles', input);
    if (!studioToolAcceptsArtifact('video.subtitles', subtitles) || !expected.artifact ||
        subtitles.text !== expected.artifact.text) {
      throw new StudioToolFailure('quality', 'SRT stimmt nicht mit dem bestätigten Szenenplan überein.');
    }
    await executeStudioTool('evolution.wav-check', input);
    return { summary: 'SRT-Entwurf und WAV-Einzelgeräusch gemeinsam geprüft. Kein fertiger Film oder Sprachmix.' };
  }),
  'evolution.review': localTool(() =>
    ({ summary: 'Szenenplan, Medieneinträge und Projektwissen geprüft. Wiedergabe und Export brauchen eine eigene Abnahme.' })),
  'evolution.delivery': localTool(() =>
    ({ summary: 'Übergabeprüfung abgeschlossen. Bild- und Tonwiedergabe sowie fertigen Filmexport separat abnehmen.' })),
} satisfies Record<string, Tool>;

export type StudioToolId = keyof typeof tools;

export function isStudioTool(id: unknown): id is StudioToolId {
  return typeof id === 'string' && Object.hasOwn(tools, id);
}

export function validStudioArtifact(artifact: unknown): artifact is AutomationArtifact {
  if (!artifact || typeof artifact !== 'object') return false;
  const { text, format, memoryRefs } = artifact as Partial<AutomationArtifact>;
  if (typeof text !== 'string') return false;
  const batch = format === 'txt' && text.startsWith(RESEARCH_BATCH_HEADER);
  if (batch && !Array.isArray(memoryRefs)) return false;
  if (memoryRefs !== undefined && (format !== 'txt' || !Array.isArray(memoryRefs) || memoryRefs.length > (batch ? MAX_RESEARCH_BATCH_REFS : 5) ||
      Array.from(memoryRefs).some(ref => !ref || typeof ref.id !== 'string' || ref.id.length > 128 ||
        !Number.isSafeInteger(ref.version) || ref.version < 1))) return false;
  if (batch && (memoryRefs!.some(ref => !ref.id) || new Set(memoryRefs!.map(ref => ref.id)).size !== memoryRefs!.length)) return false;
  if (format === 'wav') return (text.length <= 72 * 1024 || text.length === STUDIO_SCORE_BASE64_LENGTH) && text.startsWith('UklGR') &&
    text.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/u.test(text);
  if (text.length > MAX_ARTIFACT_BYTES || new TextEncoder().encode(text).length > MAX_ARTIFACT_BYTES) return false;
  if (format === 'json') {
    if (memoryRefs !== undefined) return false;
    try { readProjectTextPackage(text); return true; } catch {
      try { readProjectImagePin(text); return true; } catch { return false; }
    }
  }
  if (format === 'txt') return batch || text.startsWith('Lokale Projektrecherche\n\nSuchbegriff: ');
  if (format !== 'srt') return false;
  try { inspectStudioSrt(text); return true; } catch { return false; }
}

export function studioToolAcceptsArtifact(id: StudioToolId, artifact: unknown): artifact is AutomationArtifact {
  if (!validStudioArtifact(artifact) || !isStudioTool(id)) return false;
  if (artifact.format === 'json') {
    try {
      if (id === 'text.workbench') { readProjectTextPackage(artifact.text); return true; }
      if (id === 'image.archive-pin') { readProjectImagePin(artifact.text); return true; }
    } catch { /* Wrong or damaged subtype. */ }
    return false;
  }
  return tools[id].artifactFormat === artifact.format &&
    (artifact.format !== 'wav' || (id === 'music.score' ? artifact.text.length === STUDIO_SCORE_BASE64_LENGTH : artifact.text.length <= 72 * 1024)) &&
    (artifact.format !== 'txt' || (id === 'memory.research-batch') === artifact.text.startsWith(RESEARCH_BATCH_HEADER));
}

/** Durable dispatch admits only known, replay-safe tools at zero cost. */
export async function executeStudioTool(id: StudioToolId, input: StudioToolContext): Promise<ToolResult> {
  const tool = isStudioTool(id) ? tools[id] : undefined;
  if (!tool || tool.costEur !== 0 || tool.execution !== 'local-read' || input.project.ownerId !== input.principalId ||
      (input.sharedProject && input.sharedProject.ownerId !== input.principalId) || !tool.available(input)) {
    throw new StudioToolFailure('unavailable', 'Das lokale Werkzeug ist für diesen Auftrag gesperrt.');
  }
  const result = await tool.run(input);
  if (!result.summary.trim() || result.summary.length > 500 || (result.artifact !== undefined && !studioToolAcceptsArtifact(id, result.artifact))) {
    throw new StudioToolFailure('quality', 'Werkzeugergebnis konnte nicht bestätigt werden.');
  }
  return result;
}
