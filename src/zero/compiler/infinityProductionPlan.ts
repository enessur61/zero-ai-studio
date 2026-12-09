import { resolveProductionSpecification, assertSupportedProductionSpecification, productionExportResolution, type ProductionSpecification } from '../../../lib/productionSpecification.ts';
import { isDataFilmIdea, parseDataFilmIdea } from '../../../lib/dataFilm.mjs';
import { requiresFilmSpeech } from '../intelligence/filmMediaRouter.ts';
import { detectLocalFilmIntent } from '../intelligence/goalRouter.ts';
import { readSeriesTitle } from '../memory/seriesEpisode.ts';

export type InfinityMediaStage =
  | 'script'
  | 'characters'
  | 'images'
  | 'voice'
  | 'animation'
  | 'sound'
  | 'music'
  | 'subtitles'
  | 'quality'
  | 'export';

export interface InfinityCharacterIntent {
  id: string;
  name: string;
  speaking: boolean;
}

export interface InfinityProductionPlan {
  version: 1;
  prompt: string;
  specification: ProductionSpecification;
  language: ProductionSpecification['language'];
  durationSec: number;
  aspectRatio: '9:16' | '16:9';
  resolution: '720p' | '1080p';
  characters: InfinityCharacterIntent[];
  stages: readonly InfinityMediaStage[];
  offlineOnly: boolean;
  publicMediaConsentRequired: boolean;
  strictClips: boolean;
  seriesTitle: string | null;
  styles: ProductionSpecification['styles'];
  styleSource: ProductionSpecification['styleSource'];
  duplicateProviderRequestsBlocked: true;
}

function normalize(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');
}

function inferSpeakingCharacters(prompt: string, characters: readonly { id: string; name: string }[]): InfinityCharacterIntent[] {
  const source = normalize(prompt);
  return characters.map(character => {
    const name = normalize(character.name);
    if (!name) return { id: character.id, name: character.name, speaking: false };
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const mentioned = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'u').test(source);
    const speaking = mentioned && !new RegExp(`(?:${escaped}).{0,36}\\b(?:nicht sprech|stumm|keine? (?:sprache|rolle|dialog))\\b`, 'iu').test(source);
    return { id: character.id, name: character.name, speaking };
  }).filter(character => character.speaking);
}

/** Compiler-level plan only. It grants no provider authorization and starts no
 * media. Server ownership, cost guards and idempotency remain authoritative. */
export function buildInfinityProductionPlan(
  prompt: string,
  characters: readonly { id: string; name: string }[] = [],
  publicMediaConsent = false,
): InfinityProductionPlan {
  const text = prompt.trim();
  if (!text || text.length > 30000) throw new Error('Der vollständige Produktionsauftrag muss 1 bis 30000 Zeichen enthalten.');
  const specification = resolveProductionSpecification(text, 80);
  assertSupportedProductionSpecification(specification);
  const offlineOnly = isDataFilmIdea(text) || detectLocalFilmIntent(text) !== undefined;
  if (!offlineOnly && !publicMediaConsent) throw new Error('Die öffentliche oder freie Filmproduktion benötigt eine ausdrückliche Medienfreigabe.');
  const dataFilm = parseDataFilmIdea(text, specification.durationSec);
  const speechRequired = dataFilm
    ? dataFilm.shots.some(shot => Boolean(shot.narration.trim()))
    : requiresFilmSpeech(text);
  const resolution = productionExportResolution(specification) ?? '1080p';
  const language = specification.language;
  const speaking = inferSpeakingCharacters(text, characters);
  const stages: InfinityMediaStage[] = ['script', 'characters'];
  if (!offlineOnly) stages.push('images');
  if (speechRequired) stages.push('voice');
  if (!offlineOnly) stages.push('animation');
  stages.push('sound', 'music', 'subtitles', 'quality', 'export');
  return {
    version: 1,
    prompt: text,
    specification,
    language,
    durationSec: specification.durationSec,
    aspectRatio: specification.aspectRatio,
    resolution,
    characters: speaking,
    stages,
    offlineOnly,
    publicMediaConsentRequired: !offlineOnly,
    strictClips: !offlineOnly,
    seriesTitle: readSeriesTitle(text) ?? null,
    styles: specification.styles,
    styleSource: specification.styleSource,
    duplicateProviderRequestsBlocked: true,
  };
}
