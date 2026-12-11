import { createVideoFramePlan, VIDEO_EXPORT_FPS } from './videoFramePlan.ts';
import { LTX_SCENE_MAX_SECONDS, LTX_MAX_SCENES } from '../src/zero/core/mediaContracts.ts';
/** Offline compiler for the existing film pipeline. A plan describes potential
 * dependencies only: it is not permission to call a provider or reuse a clip. */
export const MAX_PRODUCTION_SECONDS = 1200;
export const MAX_FULL_CLIP_SCENES = LTX_MAX_SCENES;
export const MAX_FULL_CLIP_SECONDS = LTX_SCENE_MAX_SECONDS;
export type ProductionMode = 'full-clips' | 'archive-cut' | 'storyboard';
export type ProductionNodeKind = 'image' | 'voice' | 'timing' | 'visual' | 'mix' | 'export';
export interface ProductionNode {
  readonly id: string;
  readonly kind: ProductionNodeKind;
  readonly sceneId?: string;
  readonly dependsOn: readonly string[];
}
export interface ProductionGraph {
  readonly version: 1;
  readonly mode: ProductionMode;
  readonly durationSec: number;
  readonly nodes: readonly ProductionNode[];
}
type SceneInput = { id: string; title: string; durationSec: number };
const idFor = (scene: SceneInput, kind: 'image' | 'voice' | 'visual') => `scene:${kind}:${scene.id}`;

/** Compile in dependency order, preserving authored scene order. Image and voice
 * nodes resolve existing assets as well as missing work; they make no promise
 * that any particular model is available. The shared timing node conservatively
 * represents the current pipeline's global speech-duration allocation. */
export function compileProductionGraph(scenes: readonly SceneInput[], mode: ProductionMode): ProductionGraph {
  if (mode !== 'full-clips' && mode !== 'archive-cut' && mode !== 'storyboard') throw new Error('Unbekannter Produktionsmodus.');
  if (!Array.isArray(scenes) || !scenes.length) throw new Error('ZERO hat keinen gültigen Szenenplan geliefert.');
  if (Array.from(scenes).some(scene => !scene || typeof scene.id !== 'string' || !scene.id.trim()) || new Set(scenes.map(scene => scene.id)).size !== scenes.length) {
    throw new Error('Der Szenenplan enthält ungültige oder doppelte Szenen-IDs.');
  }
  const durationSec = scenes.reduce((sum, scene) => {
    if (!Number.isFinite(scene.durationSec) || scene.durationSec <= 0) throw new Error(`Ungültige Szenendauer in „${scene.title}“.`);
    return sum + scene.durationSec;
  }, 0);
  if (durationSec > MAX_PRODUCTION_SECONDS) throw new Error(`Produktion gestoppt: ${durationSec}s überschreiten das harte 20-Minuten-Limit.`);
  if (mode === 'full-clips') {
    if (scenes.length > MAX_FULL_CLIP_SCENES) throw new Error('Vollständiger LTX-Clip-Modus: höchstens 120 Szenen und 1200 Sekunden.');
    if (scenes.some(scene => scene.durationSec > MAX_FULL_CLIP_SECONDS)) throw new Error('LTX 2.3 unterstützt hier höchstens 10 Sekunden pro Szene. Längere Szenen müssen vor der KI-Produktion geteilt werden.');
  }
  const framePlan = createVideoFramePlan(scenes.map(scene => scene.durationSec), VIDEO_EXPORT_FPS);
  const missingFrame = framePlan.findIndex(entry => entry.frameCount <= 0);
  if (missingFrame !== -1) throw new Error(`Szene „${scenes[missingFrame].title}“ erhält bei ${VIDEO_EXPORT_FPS} fps kein Videobild. Bitte Szenendauer verlängern.`);
  const nodes: ProductionNode[] = [];
  for (const scene of scenes) {
    nodes.push({ id: idFor(scene, 'image'), kind: 'image', sceneId: scene.id, dependsOn: [] },
      { id: idFor(scene, 'voice'), kind: 'voice', sceneId: scene.id, dependsOn: [] });
  }
  nodes.push({ id: 'timing', kind: 'timing', dependsOn: scenes.map(scene => idFor(scene, 'voice')) });
  for (const [index, scene] of scenes.entries()) {
    nodes.push({ id: idFor(scene, 'visual'), kind: 'visual', sceneId: scene.id,
      dependsOn: ['timing', idFor(scene, 'image'), ...(mode === 'full-clips' && index > 0 ? [idFor(scenes[index - 1], 'visual')] : [])] });
  }
  nodes.push({ id: 'mix', kind: 'mix', dependsOn: ['timing', ...scenes.map(scene => idFor(scene, 'voice'))] });
  nodes.push({ id: 'export', kind: 'export', dependsOn: ['mix', ...scenes.map(scene => idFor(scene, 'visual'))] });
  return { version: 1, mode, durationSec, nodes };
}

/** Return potential downstream impact in graph order, not an instruction to
 * invalidate archives. Exact media signatures still decide safe reuse. */
export function affectedProductionNodes(graph: ProductionGraph, changedIds: readonly string[]): string[] {
  const known = new Set(graph.nodes.map(node => node.id));
  if (changedIds.some(id => !known.has(id))) throw new Error('Unbekannter Produktionsknoten.');
  const affected = new Set(changedIds);
  for (const node of graph.nodes) {
    if (node.dependsOn.some(id => affected.has(id))) affected.add(node.id);
  }
  return graph.nodes.filter(node => affected.has(node.id)).map(node => node.id);
}

/** Read-only editor preview. Speech edits can alter the shared timeline and
 * audio-driven shots. Subtitle edits review export and the target visual path;
 * downstream continuity is conservative. Actual signatures remain authoritative. */
export function previewSceneTextImpact(
  scenes: readonly SceneInput[], mode: ProductionMode, sceneId: string,
  field: 'narrationText' | 'dialogueText' | 'subtitleText',
  previous: string, replacement: string,
): readonly ProductionNode[] {
  const graph = compileProductionGraph(scenes, mode);
  if (!scenes.some(scene => scene.id === sceneId)) throw new Error('Unbekannte Szene.');
  if (previous === replacement) return [];
  const roots = field === 'subtitleText' ? [`scene:visual:${sceneId}`] : [`scene:voice:${sceneId}`];
  const affected = new Set(affectedProductionNodes(graph, roots));
  return graph.nodes.filter(node => affected.has(node.id));
}

/** Compile the actual visual inputs in authored graph order. The caller has
 * already checked persistence and archive signatures; this is composition,
 * not a new decoder, authorization or permission to regenerate missing clips. */
export function resolveProductionVisuals(graph: ProductionGraph, projectId: string,
  clips: ReadonlyMap<string, string | undefined>): { clips: Map<string, string>; localCount: number } {
  const visual = graph.nodes.filter(node => node.kind === 'visual');
  const prefix = `/api/projects/${encodeURIComponent(projectId)}/videos/`;
  const isArchive = (url: string | undefined): url is string => typeof url === 'string' &&
    url.startsWith(prefix) && /^[a-zA-Z0-9_-]+$/.test(url.slice(prefix.length));
  const selected = new Map<string, string>();
  const occurrences = new Map<string, number>();
  for (const node of visual) {
    const url = clips.get(node.sceneId!);
    if (isArchive(url)) occurrences.set(url, (occurrences.get(url) ?? 0) + 1);
  }
  for (const node of visual) {
    const id = node.sceneId!;
    const url = clips.get(id);
    if (graph.mode === 'storyboard' ? typeof url === 'string' && Boolean(url) : isArchive(url) && occurrences.get(url) === 1) {
      selected.set(id, url!);
    }
  }
  const localCount = visual.length - selected.size;
  if (graph.mode === 'full-clips' && (localCount || clips.size !== visual.length)) {
    throw new Error('KI-Clip-Abdeckung unvollständig. Kein Storyboard-Ersatzexport im vollständigen Clip-Modus.');
  }
  return { clips: selected, localCount };
}
