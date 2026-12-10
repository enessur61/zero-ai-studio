/** Local intent suggestion. It never grants access to models or starts a job. */
export type GoalDestination = 'director' | 'image' | 'audio' | 'music' | 'brain' | 'automation';
export const GOAL_MAX_LENGTH = 30000;
export const GOAL_DESTINATIONS: ReadonlyArray<{ id: GoalDestination; label: string }> = [
  { id: 'director', label: 'Film & Serie' },
  { id: 'image', label: 'Bild' },
  { id: 'audio', label: 'Stimme & Audio' },
  { id: 'music', label: 'Musik & Sound' },
  { id: 'brain', label: 'Chat & Coding' },
  { id: 'automation', label: 'ZERO Agents' },
];

const storyboardWord = String.raw`storyboard(?:[- ]?(?:film|schnitt))?`;
const localStoryboard = new RegExp(String.raw`\b(?:(?:lokal\p{L}*|offline)[ -]+${storyboardWord}|${storyboardWord}\s+(?:rein\s+)?(?:lokal|offline))\b`, 'giu');
const storyboard = new RegExp(String.raw`\b${storyboardWord}\b`, 'giu');
const localOnly = /\b(?:(?:nur|ausschließlich|rein)\s+(?:lokal|offline)|(?:ohne|kein\p{L}*)\s+(?:externe\p{L}*\s+(?:KI|Modelle|Dienste)|Cloud(?:[- ](?:KI|Dienste|Modelle))?)|(?:only|strictly|exclusively)\s+(?:local(?:ly)?|offline)|(?:local(?:ly)?|offline)[ -]only|(?:without|no)\s+(?:any\s+)?(?:cloud(?:[- ](?:AI|services?|models?))?|external\s+(?:AI|models?|services?)))\b/iu;
const filmInstructionExclusion = /\b(?:ohne|kein\p{L}*|nicht|without|no|not)\s+(?:(?:ein\p{L}*|echt\p{L}*|lokal\p{L}*|offline|any|real|a|an)\s+){0,2}$/iu;

/** Match explicit wording unless the immediately preceding phrase excludes it. */
export function hasPositiveFilmInstruction(text: string, wording: RegExp): boolean {
  return firstPositiveMatch(text, wording) !== undefined;
}

export function detectLocalFilmIntent(prompt: string): 'storyboard' | 'local-only' | undefined {
  const text = prompt.normalize('NFKC');
  const englishLocalStoryboard = /\blocal[ -]+storyboard\b/giu;
  const requiresLocal = localOnly.test(text);
  if (hasPositiveFilmInstruction(text, englishLocalStoryboard)) return 'local-only';
  if (hasPositiveFilmInstruction(text, localStoryboard) || (requiresLocal && hasPositiveFilmInstruction(text, storyboard))) return 'storyboard';
  return requiresLocal ? 'local-only' : undefined;
}

const imageWords = /\b(?:bild\w*|foto\w*|illustration\w*|porträt\w*|poster\w*|plakat\w*|thumbnail\w*|vorschaubild\w*|logo\w*|grafik\w*|image[s]?|picture[s]?|photo[s]?|portrait[s]?)\b/giu;
const audioWords = /\b(?:stimme\w*|sprachaufnahme\w*|voice[- ]?over\w*|sprecher\w*|vorlesen|tts|wav|voice[s]?|text[- ]to[- ]speech)\b/giu;
const musicWords = /\b(?:musik\w*|soundtrack\w*|soundeffekt\w*|beat\w*|komponier\w*|music|sound effects?|compose)\b/giu;
const filmWords = /\b(?:film\w*|drehbuch|serie\w*|episode\w*|kurzfilm\w*|video\w*|movie[s]?|screenplay[s]?|series)\b/giu;

function firstPositiveMatch(text: string, wording: RegExp): RegExpExecArray | undefined {
  for (const match of text.matchAll(wording)) {
    if (!filmInstructionExclusion.test(text.slice(Math.max(0, match.index - 80), match.index))) return match;
  }
  return undefined;
}

export function suggestGoalDestination(text: string): GoalDestination {
  const value = text.normalize('NFKC').toLowerCase();
  // Questions and requests to analyze or implement software about media must
  // not be interpreted as a request to start a media production.
  if (/\b(?:programmier\w*|debug\w*|typescript|javascript|python|repository|pull request|code|analysier\w*|recherchier\w*|analy[sz]e|research)\b/u.test(value) ||
      /^(?:(?:bitte|please)\s+)?(?:wie\s|was\s+ist\b|warum\s|erklär\p{L}*\b|erlaeuter\p{L}*\b|erläuter\p{L}*\b|how\s|what\s+is\b|why\s|explain\b|compare\b|vergleiche\b|bewerte\b)/u.test(value.trim())) return 'brain';
  if (/^(?:(?:bitte|please)\s+)?(?:automatisiere|automate)\s|^(?:(?:bitte|please)\s+)?(?:plane|plan|erstelle|create)\s+(?:(?:mir|einen?|den|an?|the)\s+){0,2}(?:workflow|arbeitsablauf|automatisierungsplan|automation plan)\b/u.test(value.trim())) return 'automation';
  if (detectLocalFilmIntent(value) === 'storyboard') return 'director';
  const mediaTargets = (input: string): GoalDestination[] => {
    const matches: GoalDestination[] = [];
    if (firstPositiveMatch(input, imageWords)) matches.push('image');
    if (firstPositiveMatch(input, audioWords)) matches.push('audio');
    if (firstPositiveMatch(input, musicWords)) matches.push('music');
    return matches;
  };
  const film = firstPositiveMatch(value, filmWords);
  if (film) {
    // Distinguish an asset FOR a film from the complete film WITH assets.
    const compound = film[0].match(/^(?:kurzfilm|film|serie[n]?|episode[n]?|video)(plakat\w*|poster\w*|thumbnail\w*|vorschaubild\w*|musik\w*|soundtrack\w*|soundeffekt\w*|stimme\w*|sprecher\w*|sprachaufnahme\w*|voiceover\w*)$/u);
    const beforeFilm = value.slice(0, film.index);
    const afterFilm = value.slice(film.index + film[0].length);
    const followingAsset = afterFilm.match(/^\s+(poster\w*|thumbnail\w*|soundtrack\w*|voice[- ]?over\w*|sound effects?)\b/u);
    const asset = compound?.[1] ?? followingAsset?.[1];
    const targets = asset
      ? [...new Set([...mediaTargets(beforeFilm), ...mediaTargets(asset)])]
      : /\b(?:für|for)\s+[^.!?;]{0,60}$/u.test(beforeFilm) ? mediaTargets(beforeFilm) : [];
    if (targets.length) return targets.length === 1 ? targets[0] : 'brain';
    return 'director';
  }
  const matches = mediaTargets(value);
  return matches.length === 1 ? matches[0] : 'brain';
}
export function prepareWorkspaceGoal(text: string, destination: GoalDestination | 'auto'): { text: string; destination: GoalDestination } | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > GOAL_MAX_LENGTH) return null;
  if (destination !== 'auto' && !GOAL_DESTINATIONS.some(item => item.id === destination)) return null;
  return { text: trimmed, destination: destination === 'auto' ? suggestGoalDestination(trimmed) : destination };
}
