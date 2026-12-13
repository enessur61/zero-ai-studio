import { projectImageCommand } from './projectImageDelivery.ts';
import type { StudioProject, StudioWorkflowKind } from '../../types/zero.ts';
import { parseLocalStudioCommand, LOCAL_COMMAND_LIMIT } from '../intelligence/localStudioCommand.ts';
import { createTextSource, createLocalTextBlob, formatLocalJson, replaceExactText, researchLocalSources,
  researchLocalQuestions, prepareLocalTextWorkflow, type LocalTextArtifact } from './localTextWorkbench.ts';
import { readSpeechTurns } from '../../../lib/sceneSpeech.ts';

export const PROJECT_TEXT_PACKAGE_LIMIT = 48 * 1024;
export const PROJECT_TEXT_PACKAGE_VERSION = 'zero-project-text/v1';

/** A closed, explicit command, never an LLM instruction or an imported script. */
export function projectTextCommand(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > LOCAL_COMMAND_LIMIT) return undefined;
  try {
    const text = value.trim(), command = parseLocalStudioCommand(text);
    const steps = command.kind === 'workflow' ? command.steps : [command];
    if (!steps.every(step => step.kind === 'research' || step.kind === 'research-set' ||
      ((step.kind === 'json' || step.kind === 'replace') && step.source < 4))) return undefined;
    return text;
  } catch { return undefined; }
}

/** Explicit projection, not an export of project assets, URLs, credentials,
 * snapshots, chat history or globally shared memory. Stable source numbering. */
export function projectTextSources(project: StudioProject) {
  if (!Array.isArray(project.scenes) || project.scenes.length > 120 || !Array.isArray(project.characterIds)) throw new Error('Ungültiger Szenenplan.');
  const sceneData = { title: project.title, genre: project.genre, targetDurationSec: project.targetDurationSec,
    characterIds: project.characterIds, scenes: project.scenes.map(scene => {
      if (scene.speechTurns !== undefined && (!Array.isArray(scene.speechTurns) || (scene.speechTurns.length > 0 && !readSpeechTurns(scene.speechTurns)))) throw new Error('Ungültige Rollenfolge.');
      return {
      id: scene.id, index: scene.index, title: scene.title, location: scene.location, timeOfDay: scene.timeOfDay,
      durationSec: scene.durationSec, cameraMovement: scene.cameraMovement, characterIds: scene.characterIds,
      narrationText: scene.narrationText, dialogueText: scene.dialogueText,
      speechTurns: (scene.speechTurns ?? []).map(turn => ({ speakerId: turn.speakerId, text: turn.text, geminiVoice: turn.geminiVoice, performance: turn.performance })),
      subtitleText: scene.subtitleText, soundCue: scene.soundCue, imagePrompt: scene.imagePrompt, videoPrompt: scene.videoPrompt,
    }; }) };
  // The text workbench has a separate per-source cap. Do not silently truncate.
  return [createTextSource('drehbuch.txt', project.screenplay), createTextSource('szenenplan.json', JSON.stringify(sceneData)),
    createTextSource('handlung.txt', project.story), createTextSource('konzept.txt', project.concept)];
}

export type ProjectTextPackage = { schema: typeof PROJECT_TEXT_PACKAGE_VERSION; files: LocalTextArtifact[] };

/** The entire bundle is validated before any file is offered. The file names
 * are restricted to inert text/JSON, and each working copy is independent. */
export function readProjectTextPackage(text: string): ProjectTextPackage {
  if (typeof text !== 'string' || text.length > PROJECT_TEXT_PACKAGE_LIMIT) throw new Error('Textpaket zu groß oder ungültig.');
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > PROJECT_TEXT_PACKAGE_LIMIT || !bytes.length) throw new Error('Textpaket zu groß oder leer.');
  const value = JSON.parse(text) as ProjectTextPackage;
  if (!value || value.schema !== PROJECT_TEXT_PACKAGE_VERSION || Object.keys(value).sort().join(',') !== 'files,schema' ||
      !Array.isArray(value.files) || value.files.length < 1 || value.files.length > 5) throw new Error('Ungültiges Textpaket.');
  const names = new Set<string>();
  for (const file of value.files) {
    if (!file || Object.keys(file).sort().join(',') !== 'fileName,summary,text' || typeof file.fileName !== 'string' ||
      typeof file.text !== 'string' || typeof file.summary !== 'string' || file.summary.length > 500 || !file.summary.trim() ||
      names.has(file.fileName)) throw new Error('Ungültige Textdatei.');
    createLocalTextBlob(file);
    if (file.fileName.endsWith('.json')) JSON.parse(file.text);
    names.add(file.fileName);
  }
  return value;
}

export async function executeProjectText(project: StudioProject, input: string): Promise<string> {
  if (projectTextCommand(input) !== input) throw new Error('Ungültiger lokaler Textbefehl.');
  const command = parseLocalStudioCommand(input), sources = projectTextSources(project);
  let files: readonly LocalTextArtifact[];
  switch (command.kind) {
    case 'workflow': {
      const workflow = await prepareLocalTextWorkflow(input, sources);
      await workflow.advance(command.steps.length);
      files = workflow.results();
      break;
    }
    case 'research': files = [researchLocalSources(sources, command.query)]; break;
    case 'research-set': files = [researchLocalQuestions(sources, command.queries)]; break;
    case 'json': files = [formatLocalJson(sources[command.source])]; break;
    case 'replace': files = [replaceExactText(sources[command.source], command.find, command.replacement)]; break;
    default: throw new Error('Kein lokales Textwerkzeug.');
  }
  const text = JSON.stringify({ schema: PROJECT_TEXT_PACKAGE_VERSION, files });
  readProjectTextPackage(text);
  return text;
}

export function isCreativeDeliveryKind(kind: unknown): kind is Extract<StudioWorkflowKind, 'studio-text-v1' | 'studio-image-reuse-v1'> {
  return kind === 'studio-text-v1' || kind === 'studio-image-reuse-v1';
}
export function projectCreativeCommand(kind: unknown, value: unknown): string | undefined {
  return kind === 'studio-text-v1' ? projectTextCommand(value) : kind === 'studio-image-reuse-v1' ? projectImageCommand(value) : undefined;
}
