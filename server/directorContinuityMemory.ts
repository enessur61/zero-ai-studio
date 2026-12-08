import { readSpeechTurns, sceneSpeechText } from '../lib/sceneSpeech.ts';
import { leadingFilmStyleDirections } from '../lib/filmStyleIntent.ts';
import { directorCastAnchors } from '../src/zero/memory/directorCastAnchors.mjs';

/** Request-local narrative memory. Only accepted model scenes enter this
 * handoff; records are data, not tool instructions or asset authorization. */
interface AcceptedShot {
  title: string;
  location: string;
  timeOfDay: string;
  videoPrompt: string;
  imagePrompt: string;
  characterIds?: unknown;
  speechTurns?: unknown;
  narrationText: string;
  dialogueText?: string;
}
const MAX_SCENES = 120;
const MAX_HISTORY = 8;

/** Bound the escaped representation, not just the input character count. */
function boundedText(value: string, limit: number): string {
  let end = Math.min(value.length, limit);
  while (JSON.stringify(value.slice(0, end)).length > limit + 2) end = Math.floor(end * .75);
  // Avoid splitting a UTF-16 surrogate pair when trimming narrative text.
  if (end > 0 && end < value.length && /[\uD800-\uDBFF]/u.test(value[end - 1])) end--;
  return value.slice(0, end);
}

function visibleCast(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 16 || Array.from(value).some(id => typeof id !== 'string' || id === 'narrator' || !/^[\w-]{1,100}$/u.test(id))) return [];
  return [...new Set<string>(value)];
}

function summarize(shot: AcceptedShot, index: number, compact: boolean) {
  const cast = visibleCast(shot.characterIds);
  const speechTurns = readSpeechTurns(shot.speechTurns);
  const spoken = sceneSpeechText({ narrationText: shot.narrationText, dialogueText: shot.dialogueText, speechTurns });
  return {
    scene: index + 1,
    title: boundedText(shot.title, compact ? 36 : 64),
    action: boundedText(leadingFilmStyleDirections(shot.videoPrompt).rest, compact ? 55 : 128),
    ...(!compact && {
      location: boundedText(shot.location, 48), timeOfDay: boundedText(shot.timeOfDay, 24),
      ...(cast.length > 0 && cast.length <= 6 && { characterIds: cast, appearance: boundedText(leadingFilmStyleDirections(shot.imagePrompt).rest, 100) }),
      ...(spoken && { spoken: boundedText(spoken, 100) }),
    }),
  };
}

/** Keep the opening and recent past first; then cover reappearing cast and
 * fill gaps between sampled shots. The immediate previous scene already has
 * a dedicated full record in the existing handoff and is never duplicated. */
function historyPriority(shots: readonly AcceptedShot[]): number[] {
  const last = shots.length - 1, eligible = last - 1;
  if (eligible < 0) return [];
  const order: number[] = [];
  const picked = new Set<number>();
  const add = (i: number) => { if (i >= 0 && i <= eligible && !picked.has(i)) { picked.add(i); order.push(i); } };
  add(0); add(eligible);
  const seenCast = new Set(visibleCast(shots[last].characterIds));
  for (let i = eligible; i >= 0; i--) {
    const cast = visibleCast(shots[i].characterIds);
    if (cast.some(id => !seenCast.has(id))) add(i);
    for (const id of cast) seenCast.add(id);
  }
  // Evenly cover the remaining timeline rather than repeatedly copying a
  // long recent tail. Deterministic maximum-distance sampling, <=120 shots.
  while (picked.size <= eligible && order.length < MAX_HISTORY * 2) {
    let next = -1, distance = -1;
    for (let i = 0; i <= eligible; i++) {
      if (picked.has(i)) continue;
      let nearest = Infinity;
      for (const p of picked) nearest = Math.min(nearest, Math.abs(i - p));
      if (nearest > distance) { next = i; distance = nearest; }
    }
    if (next < 0) break;
    add(next);
  }
  return order;
}

/** Preserve the existing previous-shot and film brief verbatim. Extend only
 * when the remaining escaped JSON budget permits. No model calls, history
 * persistence, invented plot facts or provider/scene changes occur here. */
export function serializeDirectorHandoff(base: object, accepted: readonly AcceptedShot[], budget: number): string {
  const original = JSON.stringify(base);
  if (!Number.isSafeInteger(budget) || budget <= original.length || accepted.length < 2 || accepted.length > MAX_SCENES) return original;
  type Entry = ReturnType<typeof summarize>;
  const rows: Entry[] = [];
  // Reserve at most a quarter of the remaining context for historical solo
  // descriptions. The original film brief and immediate previous shot win.
  const anchors = directorCastAnchors(accepted, Math.floor((budget - original.length) / 4) - 24,
    value => leadingFilmStyleDirections(value).rest);
  const extra = anchors.length && !Object.hasOwn(base, 'characterAnchors') ? { characterAnchors: anchors } : {};
  let result = Object.keys(extra).length ? JSON.stringify({ ...base, ...extra }) : original;
  for (const index of historyPriority(accepted)) {
    if (rows.length >= MAX_HISTORY) break;
    for (const compact of [false, true]) {
      const entry = summarize(accepted[index], index, compact);
      const next = [...rows, entry].sort((a,b) => a.scene - b.scene);
      const serialized = JSON.stringify({ ...base, ...extra, history: { acceptedScenes: accepted.length, earlierShots: next } });
      if (serialized.length <= budget) {
        rows.push(entry);
        result = serialized;
        break;
      }
    }
  }
  return result;
}

export interface DirectorToolProfile {
  styles: readonly string[];
  styleSource: string;
  excludedStyles: readonly string[];
  generateImages: boolean;
}

/** Target only an explicitly chosen new image-free storyboard aesthetic.
 * These are existing renderer capabilities, not claims of neural generation.
 * Ambiguous styles and all strict KI clips retain their original guidance. */
export function focusedStoryboardGuidance(profile?: DirectorToolProfile): string | undefined {
  if (!profile || profile.generateImages || profile.styleSource !== 'explicit' || profile.styles.length !== 1 || profile.excludedStyles.includes(profile.styles[0])) return;
  const style = profile.styles[0];
  if (style !== 'cartoon' && style !== '3d-cgi') return;
  const common = 'Storyboard: Lesbare Komposition, Bildtiefe, präzise Handlung und Kameraführung. Keine KI-Videogenerierung oder Bewegungsaufzeichnung behaupten. Benenne sichtbare Figuren nur aus der vorgegebenen Besetzung. Beschreibe konkrete Handlungen in videoPrompt (walks, speaks, reacts, opens the door, looks at the phone). Bei ausdrücklich passenden lokalen Figuren stehen „Figurenbewegung: Gelenke.“, „Gangart: vorsichtig.“ oder „Gangart: zielstrebig.“ sowie „Sprechgestik: dezent.“ oder „Sprechgestik: ausdrucksstark.“ zur Verfügung. Keine erfundenen Körper-, Mimik- oder Phonemspuren. ZERO kann geeignete Szenen selbst auf die vorhandenen Figurenwerkzeuge verteilen. Kameratempo: sanft, linear oder dramatisch. Überblendung: sanft oder dramatisch; bei passenden Einstellungen Bildwechsel: wischen links, wischen rechts oder Iris. Bildeffekt: Regen, Schnee, Funken oder Staub. Farblook: kühl, warm oder düster. Nachbearbeitung: Vignette oder Lichtsaum. Regie-Cues als eigene Sätze mit Punkt. Harte Schnitte und ausdrücklich gewünschte Vorgaben haben Vorrang. ';
  return common + (style === 'cartoon'
    ? 'Lokale 2D-Figurenregie; keine Raum-3D-Cues erfinden.'
    : 'Lokale Raum-3D-Figurenregie: Kameraperspektive: nah, halbnah, total oder seitlich. Raumausstattung: Industrie oder Labor. Lichtregie: Suchlicht, Notlicht oder Fensterlicht. Bei zwei sichtbaren Figuren mit zugeordneten Dialogrollen kann ZERO die vorhandene Ensemble-Regie wählen. Eine ausdrücklich gewünschte gegenseitige Annäherung als konkrete Handlung beschreiben (walk towards each other / gehen aufeinander zu); ZERO kann einen räumlichen Begegnungspfad wählen. Nur bei ausdrücklich gewünschter Handlung auch kurzzeitige Handberührung nach Annäherung (walk towards each other and touch hands) oder gegenseitiges Zurücktreten (step back from each other) beschreiben. Keine unbestätigten Kontakte oder Sprecher erfinden.');
}
