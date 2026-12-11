import type { ImageFilterPreset } from '../../../lib/localImageProcessor.ts';
import type { ImageExportRatio } from '../../../lib/localImageExport.ts';
import { detectLocalFilmIntent } from './goalRouter.ts';

// Exact commands only: descriptive generation prompts must not become edits.
const localCommands: Readonly<Record<string, ImageFilterPreset>> = Object.freeze({
  'bild technisch korrigieren': 'technical_grade',
  'ausgewähltes bild automatisch korrigieren': 'technical_grade',
  'bild 2x hochskalieren': 'upscale_2x',
  'bild in noir umwandeln': 'noir',
  'bild wärmer gestalten': 'warm_tungsten',
  'bild kühler gestalten': 'cold_berlin',
  'correct image colors': 'technical_grade',
  'upscale image 2x': 'upscale_2x',
  'convert image to noir': 'noir',
  'warm up image': 'warm_tungsten',
  'cool down image': 'cold_berlin',
});
function normalizeCommand(command: string): string {
  return command.normalize('NFKC').trim().toLocaleLowerCase('de-DE').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').trim();
}
export function selectLocalImageTool(command: string): ImageFilterPreset | undefined {
  if (command.length > 1600) return undefined;
  const key = normalizeCommand(command);
  return Object.hasOwn(localCommands, key) ? localCommands[key] : undefined;
}

export type ImageRequestAction = { kind: 'filter'; preset: ImageFilterPreset } |
  { kind: 'quality' } | { kind: 'crop'; ratio: ImageExportRatio } | { kind: 'variants' } | { kind: 'blocked' } | { kind: 'generate' };

/** A local instruction is never permission to submit a remote generation. */
export function decideImageRequest(command: string, localOnly: boolean): ImageRequestAction {
  const preset = selectLocalImageTool(command);
  if (preset) return { kind: 'filter', preset };
  if (command.length <= 1600) {
    const key = normalizeCommand(command);
    if (['bild technisch prüfen', 'bildqualität prüfen', 'inspect image quality'].includes(key)) return { kind: 'quality' };
    const crop = /^(?:bild auf (16:9|9:16|1:1|4:3) zuschneiden|crop image to (16:9|9:16|1:1|4:3))$/.exec(key);
    if (crop) return { kind: 'crop', ratio: (crop[1] ?? crop[2]) as ImageExportRatio };
    if (key === 'bild in drei formaten exportieren' || key === 'export image variants') return { kind: 'variants' };
  }
  if (localOnly || detectLocalFilmIntent(command) || /\b(?:offline|lokal(?:e[snmr]?)?)\b/iu.test(command)) return { kind: 'blocked' };
  return { kind: 'generate' };
}
