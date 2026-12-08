/** Local intent suggestion. It never grants access to models or starts a job. */
export type GoalDestination = 'director' | 'image' | 'audio' | 'music' | 'brain';
export const GOAL_MAX_LENGTH = 30000;
export const GOAL_DESTINATIONS: ReadonlyArray<{ id: GoalDestination; label: string }> = [
  { id: 'director', label: 'Film & Serie' },
  { id: 'image', label: 'Bild' },
  { id: 'audio', label: 'Stimme & Audio' },
  { id: 'music', label: 'Musik & Sound' },
  { id: 'brain', label: 'Chat & Coding' },
];
export function suggestGoalDestination(text: string): GoalDestination {
  const value = text.normalize('NFKC').toLowerCase();
  // A coding or analysis request about media is not itself a media production.
  if (/\b(?:programmier\w*|debug\w*|typescript|javascript|python|repository|pull request|code|analysier\w*|recherchier\w*)\b/u.test(value)) return 'brain';
  const mediaTargets = (input: string): GoalDestination[] => {
    const matches: GoalDestination[] = [];
    if (/\b(?:bild\w*|foto\w*|illustration\w*|porträt\w*|poster\w*|plakat\w*|thumbnail\w*|vorschaubild\w*)\b/u.test(input)) matches.push('image');
    if (/\b(?:stimme\w*|sprachaufnahme\w*|voiceover\w*|sprecher\w*|vorlesen|tts|wav)\b/u.test(input)) matches.push('audio');
    if (/\b(?:musik\w*|soundtrack\w*|soundeffekt\w*|beat\w*|komponier\w*)\b/u.test(input)) matches.push('music');
    return matches;
  };
  const film = /\b(?:film\w*|drehbuch|serie\w*|episode\w*|kurzfilm\w*|video\w*)\b/u.exec(value);
  if (film) {
    // Distinguish an asset FOR a film from the complete film WITH assets.
    // Restrict overrides to an explicit compound or a preceding target with
    // a purpose relation; ambiguous independent targets remain in Brain.
    const compound = film[0].match(/^(?:kurzfilm|film|serie[n]?|episode[n]?|video)(plakat\w*|poster\w*|thumbnail\w*|vorschaubild\w*|musik\w*|soundtrack\w*|soundeffekt\w*|stimme\w*|sprecher\w*|sprachaufnahme\w*|voiceover\w*)$/u);
    const beforeFilm = value.slice(0, film.index);
    const targets = compound
      ? [...new Set([...mediaTargets(beforeFilm), ...mediaTargets(compound[1])])]
      : /\bfür\s+[^.!?;]{0,60}$/u.test(beforeFilm) ? mediaTargets(beforeFilm) : [];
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
