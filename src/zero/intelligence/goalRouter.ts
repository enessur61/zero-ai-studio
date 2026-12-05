/** Local intent suggestion. It never grants access to models or starts a job. */
export type GoalDestination = 'director' | 'image' | 'audio' | 'music' | 'brain';
export const GOAL_MAX_LENGTH = 1600;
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
  // Prefer the complete production when it is explicitly requested.
  if (/\b(?:film\w*|drehbuch|serie\w*|episode\w*|kurzfilm\w*|video\w*)\b/u.test(value)) return 'director';
  const matches: GoalDestination[] = [];
  if (/\b(?:bild\w*|foto\w*|illustration\w*|porträt\w*|poster\w*|thumbnail\w*)\b/u.test(value)) matches.push('image');
  if (/\b(?:stimme\w*|sprachaufnahme\w*|voiceover\w*|sprecher\w*|vorlesen|tts|wav)\b/u.test(value)) matches.push('audio');
  if (/\b(?:musik\w*|soundtrack\w*|soundeffekt\w*|beat\w*|komponier\w*)\b/u.test(value)) matches.push('music');
  return matches.length === 1 ? matches[0] : 'brain';
}
export function prepareWorkspaceGoal(text: string, destination: GoalDestination | 'auto'): { text: string; destination: GoalDestination } | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > GOAL_MAX_LENGTH) return null;
  if (destination !== 'auto' && !GOAL_DESTINATIONS.some(item => item.id === destination)) return null;
  return { text: trimmed, destination: destination === 'auto' ? suggestGoalDestination(trimmed) : destination };
}
