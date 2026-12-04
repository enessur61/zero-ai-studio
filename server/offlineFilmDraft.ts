import { MAX_VIDEO_SCENES } from './filmLimits.ts';
import { splitDirectorShotTiming } from './filmDirectorProduction.ts';

export interface OfflineFilmDraftInput {
  idea: string;
  genre: string;
  targetDurationSec: number;
  fullClipMode?: boolean;
  roleDialogue?: boolean;
  characterDescription?: string;
  previousEpisode?: { title: string; ending: string };
}
export interface OfflineFilmDraftScene {
  title: string; location: string; timeOfDay: string; durationSec: number;
  cameraMovement: string; narrationText: string; dialogueText?: string; speechTurns?: unknown; characterIds?: unknown; subtitleText: string; soundCue: string;
  imagePrompt: string; videoPrompt: string;
}
export interface OfflineFilmDraft {
  title: string; logline: string; concept: string; story: string; screenplay: string;
  scenes: OfflineFilmDraftScene[];
}
const STORY_BEATS = [
  { title: 'Das ungewöhnliche Signal', narration: 'Etwas stimmt nicht. Ein kleines Detail durchbricht die vertraute Ordnung.', action: 'Die Hauptfigur blickt sich um', camera: 'Langsamer Zoom-In', sound: 'Entferntes, pulsierendes Signal' },
  { title: 'Die erste Spur', narration: 'Die Hauptfigur folgt einer Spur, die zunächst keinen Sinn ergibt.', action: 'Die Hauptfigur geht der Spur nach', camera: 'Schwenk Rechts', sound: 'Leises rhythmisches Ticken' },
  { title: 'Widerstand', narration: 'Je näher die Wahrheit rückt, desto deutlicher wird der Widerstand.', dialogue: 'Jemand will, dass ich umkehre. Jetzt erst recht nicht.', action: 'Die Hauptfigur reagiert auf das Hindernis', camera: 'Sanfter Zoom-Out', sound: 'Tiefe, zurückhaltende Spannung' },
  { title: 'Ein verborgenes Muster', narration: 'Ein bislang übersehenes Muster verbindet die einzelnen Hinweise.', action: 'Die Hauptfigur spricht über ihre Entdeckung', camera: 'Schwenk Links', sound: 'Aufsteigender, atmosphärischer Ton' },
  { title: 'Die Entscheidung', narration: 'Jetzt muss die Hauptfigur entscheiden, welchem Hinweis sie vertraut.', action: 'Die Hauptfigur antwortet auf den Vorschlag', camera: 'Vertikaler Tilt', sound: 'Kurze Stille, dann ein tiefer Impuls' },
  { title: 'Die Konsequenz', narration: 'Die Entscheidung verändert den Blick auf alles, was zuvor geschehen ist.', action: 'Die Hauptfigur geht weiter', camera: 'Langsamer Zoom-In', sound: 'Breiter filmischer Akzent' },
  { title: 'Die letzte Wendung', narration: 'Eine letzte Entdeckung stellt die vermeintliche Lösung infrage.', action: 'Die Hauptfigur erschrickt über die Entdeckung', camera: 'Statisch', sound: 'Unerwarteter heller Klang' },
  { title: 'Ein neuer Anfang', narration: 'Die Antwort bleibt nicht ohne Folgen. Eine neue Geschichte beginnt.', action: 'Die Hauptfigur blickt nach vorn', camera: 'Sanfter Zoom-Out', sound: 'Ruhiger, offener Schlussakkord' },
] as const;
function inferLocation(text: string): string {
  const value = text.toLowerCase();
  if (/berlin|u-bahn|metro|bahnhof/.test(value)) return 'Berlin – U-Bahn-Station';
  if (/wald|forst|bäume/.test(value)) return 'Dichter Wald';
  if (/meer|ozean|küste|strand/.test(value)) return 'Küste am offenen Meer';
  if (/raum|planet|galax|orbit|weltraum/.test(value)) return 'Orbit einer fernen Welt';
  if (/labor|experiment|forschung/.test(value)) return 'Modernes Forschungslabor';
  if (/stadt|straße|hochhaus/.test(value)) return 'Nächtliche Innenstadt';
  return 'Atmosphärischer, filmischer Schauplatz';
}
/** Explicit title opt-in only: never replace an arbitrary authored film idea. */
function isProjectZeroPilot(idea: string): boolean {
  return /^PROJECT ZERO\s*[-–—:]\s*(?:STAFFEL 1\s*[-–—:]\s*)?DIE NACHRICHT[.!]?$/iu.test(idea);
}

const PILOT_SHOTS = [
  { title: '02:13 Uhr', action: 'Elias hebt sein Handy und liest', narration: '02:13 Uhr. Elias erhält eine Nachricht: Du hast mich gestern getötet.', location: 'Dunkle Wohnung', camera: 'Langsamer Zoom-In', sound: 'Handy vibriert' },
  { title: 'Der Absender', action: 'Elias starrt erschrocken', narration: 'Er überprüft den Absender. Die Nummer ist seine eigene.', location: 'Dunkle Wohnung', camera: 'Statisch', sound: 'Leiser Regen am Fenster' },
  { title: 'Die Erinnerung', action: 'Elias schaut angespannt', narration: 'Er versucht sich an gestern zu erinnern. Doch die Erinnerung bricht ab.', location: 'Dunkle Wohnung', camera: 'Sanfter Zoom-Out', sound: 'Leiser Wind' },
  { title: 'Im Flur', action: 'Elias schleicht', narration: 'Ein Geräusch kommt aus dem Flur. Elias folgt ihm, obwohl er allein sein sollte.', location: 'Dunkler Flur', camera: 'Schwenk Rechts', sound: 'Leises Klopfen' },
  { title: 'Die Tür', action: 'Elias öffnet die Tür', narration: 'Vor der Tür hält er inne. Dann drückt er die Klinke herunter.', location: 'Dunkler Flur', camera: 'Langsamer Zoom-In', sound: 'Zweimal klopfen' },
  { title: 'Niemand', action: 'Elias erschrickt', narration: 'Hinter der Tür ist niemand. Trotzdem hört er wieder das Geräusch.', location: 'Dunkler Flur', camera: 'Sanfter Zoom-Out', sound: 'Leiser Wind' },
  { title: 'Der zweite Impuls', action: 'Elias hebt sein Handy und liest', narration: 'Das Handy vibriert erneut. Eine neue Nachricht erscheint auf dem Display.', location: 'Dunkler Flur', camera: 'Vertikaler Tilt', sound: 'Handy vibriert' },
  { title: '02:14 Uhr', action: 'Elias starrt erschrocken', narration: '02:14 Uhr. Der Absender kennt ihn. Nichts ist zufällig.', location: 'Dunkler Flur', camera: 'Langsamer Zoom-In', sound: 'Stille' },
] as const;

/** Authored, deterministic pilot storyboard; no generative footage or provider calls. */
function buildProjectZeroPilot(idea: string, duration: number, character?: string, roleDialogue = false): OfflineFilmDraft {
  const shots = duration < 40 ? [PILOT_SHOTS[0], PILOT_SHOTS[1], PILOT_SHOTS[4], PILOT_SHOTS[7]] : [...PILOT_SHOTS];
  const base = Math.floor(duration / shots.length);
  const remainder = duration % shots.length;
  const scenes = shots.map((shot, index): OfflineFilmDraftScene => ({
    title: `${index + 1}. ${shot.title}`, location: shot.location, timeOfDay: 'Nacht',
    durationSec: base + (index < remainder ? 1 : 0), cameraMovement: shot.camera,
    narrationText: shot.narration,
    ...(roleDialogue && shot === PILOT_SHOTS[4] && { dialogueText: 'Hallo? Ist da jemand?' }),
    subtitleText: shot.narration, soundCue: shot.sound,
    imagePrompt: `${shot.action}, ${shot.location}, Nacht, dunkle blau-graue Beleuchtung, Elias im schwarzen Hoodie${character ? `, consistent character: ${character}` : ''}`,
    videoPrompt: `${shot.action}. ${shot.camera}. Renderstil: Figur 2D.${shot === PILOT_SHOTS[5] || shot === PILOT_SHOTS[6] || shot === PILOT_SHOTS[7] ? ' Tür bleibt offen.' : ''}`,
  }));
  return {
    title: 'PROJECT ZERO – DIE NACHRICHT', logline: idea,
    concept: 'Vordefinierter Offline-Mystery-Pilot mit konkreten Figurenhandlungen und Sound-Cues.',
    story: scenes.map(scene => scene.narrationText).join(' '),
    screenplay: scenes.map(scene => `${scene.title}\n${scene.narrationText}`).join('\n\n'),
    scenes,
  };
}

export function buildOfflineFilmDraft(input: OfflineFilmDraftInput): OfflineFilmDraft {
  const idea = input.idea.trim();
  if (!idea) throw new Error('Für den Offline-Filmplan fehlt die Filmidee.');
  const requested = Number.isFinite(input.targetDurationSec) ? Math.round(input.targetDurationSec) : 80;
  const duration = Math.min(1200, Math.max(20, requested));
  if (!input.previousEpisode && duration <= (input.fullClipMode ? 80 : 120) && isProjectZeroPilot(idea)) return buildProjectZeroPilot(idea, duration, input.characterDescription?.trim(), input.roleDialogue);
  const sceneCount = Math.max(4, Math.min(input.fullClipMode ? MAX_VIDEO_SCENES : 30, Math.ceil(duration / (input.fullClipMode ? 10 : 40))));
  const shotTiming = input.fullClipMode && duration >= 40 ? splitDirectorShotTiming(duration) : undefined;
  const baseDuration = Math.floor(duration / sceneCount);
  const remainder = duration % sceneCount;
  const instructions = idea.split(/[;\n]+/u).map(clause => clause.trim()).filter(Boolean);
  const ambience = instructions.filter(clause =>
    /^(?:durchgehend|die ganze Zeit|im ganzen Film) (?:leise[rsn]?[ ]+)?(?:Regen|Wind)[.!]?$/iu.test(clause),
  );
  const narrativeIdea = instructions.filter(clause => !ambience.includes(clause)).join('; ') || idea;
  const location = inferLocation(`${narrativeIdea} ${input.genre}`);
  const character = input.characterDescription?.trim();
  const scenes = Array.from({ length: sceneCount }, (_, index): OfflineFilmDraftScene => {
    const beatIndex = sceneCount <= STORY_BEATS.length
      ? Math.round(index * (STORY_BEATS.length - 1) / (sceneCount - 1))
      : index === sceneCount - 1 ? STORY_BEATS.length - 1 : index % STORY_BEATS.length;
    const beat = STORY_BEATS[beatIndex];
    const title = `${index + 1}. ${beat.title}`;
    const sceneIdea = `${narrativeIdea} ${beat.narration}`;
    const sceneDuration = shotTiming?.[index] ?? (baseDuration + (index < remainder ? 1 : 0));
    // Keep visual/continuity prompts out of speech. Open with the actual idea
    // instead of reading the same generic line and character prompt in every scene.
    const ideaWords = narrativeIdea.split(/\s+/);
    const openingWordLimit = Math.max(4, Math.floor(sceneDuration * 1.6));
    const opening = ideaWords.slice(0, openingWordLimit).join(' ');
    const narration = index === 0
      ? `${opening}${ideaWords.length > openingWordLimit ? '…' : /[.!?…]$/.test(opening) ? '' : '.'}`
      : beat.narration;
    const dialogue = index > 0 && 'dialogue' in beat ? beat.dialogue : '';
    return {
      title, location,
      timeOfDay: index % 3 === 0 ? 'Nacht' : index % 3 === 1 ? 'Dämmerung' : 'Früher Morgen',
      durationSec: sceneDuration,
      cameraMovement: beat.camera,
      narrationText: dialogue ? '' : narration,
      dialogueText: dialogue,
      subtitleText: dialogue || narration, soundCue: [...ambience, beat.sound].join('; '),
      imagePrompt: `Cinematic storyboard frame, ${sceneIdea}, ${location}, ${input.genre}, atmospheric lighting, coherent visual composition${character ? `, consistent character: ${character}` : ''}`,
      videoPrompt: `${beat.action}. ${beat.camera}. Renderstil: Figur 2D.`,
    };
  });
  const title = idea.split(/[.!?]/)[0].slice(0, 72) || 'ZERO Offline Film';
  const previous = input.previousEpisode;
  const recap = previous ? `Anschluss an „${previous.title}“: ${previous.ending}\n\n` : '';
  return {
    title, logline: idea,
    concept: `Offline erstellter ${input.genre || 'filmischer'} Storyboard-Entwurf mit ${sceneCount} Szenen.`,
    story: `${recap}${idea} Die Geschichte entwickelt sich in ${sceneCount} dramaturgischen Schritten von einem ungewöhnlichen Signal bis zu einer offenen Schlusswendung.`,
    screenplay: recap + scenes.map((scene) => `${scene.title}\n${scene.subtitleText}`).join('\n\n'),
    scenes,
  };
}

/** A deliberate quick start skips both external draft and image generation. */
export function resolveFilmDirectorMode(body: { offlineOnly?: unknown; generateImages?: unknown } | null | undefined) {
  const offlineOnly = body?.offlineOnly === true;
  return { offlineOnly, generateImages: !offlineOnly && body?.generateImages === true };
}

/** Keep the existing free-model fallback, with a deterministic no-provider path. */
export async function resolveFilmDirectorDraft(
  input: OfflineFilmDraftInput,
  offlineOnly: boolean,
  generateModelDraft: () => Promise<OfflineFilmDraft>,
): Promise<{ draft: OfflineFilmDraft; warning: string }> {
  if (offlineOnly) {
    return {
      draft: buildOfflineFilmDraft(input),
      warning: 'Schnellstart: lokaler Storyboard-Entwurf ohne externes Textmodell und ohne KI-Bildaufrufe.',
    };
  }
  try {
    return { draft: await generateModelDraft(), warning: '' };
  } catch (error) {
    return {
      draft: buildOfflineFilmDraft(input),
      warning: `Offline-Filmplan verwendet: ${error instanceof Error ? error.message : 'Das kostenlose Textmodell lieferte keine gültige Antwort.'} Es wurden keine kostenpflichtigen Dienste aufgerufen.`,
    };
  }
}
