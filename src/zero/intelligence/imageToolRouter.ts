import type { ImageFilterPreset } from '../../../lib/localImageProcessor.ts';

// Exact commands only: descriptive generation prompts must not become edits.
const localCommands: Readonly<Record<string, ImageFilterPreset>> = Object.freeze({
  'bild technisch korrigieren': 'technical_grade',
  'ausgewähltes bild automatisch korrigieren': 'technical_grade',
  'bild 2x hochskalieren': 'upscale_2x',
  'bild in noir umwandeln': 'noir',
  'bild wärmer gestalten': 'warm_tungsten',
  'bild kühler gestalten': 'cold_berlin',
});
export function selectLocalImageTool(command: string): ImageFilterPreset | undefined {
  if (command.length > 1600) return undefined;
  const key = command.normalize('NFKC').trim().toLocaleLowerCase('de-DE').replace(/\s+/g, ' ').replace(/[.!?]+$/, '').trim();
  return Object.hasOwn(localCommands, key) ? localCommands[key] : undefined;
}
