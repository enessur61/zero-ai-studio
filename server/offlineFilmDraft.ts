import { authoredTimeOfDay, exteriorForLocation, signalRoomForLocation } from '../lib/stageLocation.ts';
import { isProductionControlLine, resolveAuthoredSceneTimings, assertAuthoredFilmPlan } from '../lib/authoredScenePlan.ts';
import { isDataFilmIdea, parseDataFilmIdea, graphicCue } from '../lib/dataFilm.mjs';
import { directorSceneCount, splitDirectorShotTiming } from './filmDirectorProduction.ts';
import { sceneSpeechText } from '../lib/sceneSpeech.ts';
import { withoutSeriesEpisodeHeaders } from '../src/zero/memory/seriesEpisode.ts';
import { createOfflineRoleDirection, emptyOfflineRoleBeat, resolveOfflineRoleScene, type OfflineCastMember } from './offlineRoleDirection.ts';

export interface OfflineFilmDraftInput {
  idea: string;
  genre: string;
  targetDurationSec: number;
  fullClipMode?: boolean;
  roleDialogue?: boolean;
  /** New local two-role dialogue may use the existing ensemble stage. */
  localDialogueStage?: boolean;
  /** Explicit local storyboard cast; no provider/model-derived identities. */
  roleCast?: readonly OfflineCastMember[];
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
const sentences = new Intl.Segmenter('de', { granularity: 'sentence' });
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
const neutralLocation = 'Atmosphärischer, filmischer Schauplatz';
function inferLocation(text: string): string {
  const value = text.toLowerCase();
  switch (signalRoomForLocation(value)) {
    case 'departures': return 'Abfahrtshalle';
    case 'radio': return 'Funkraum';
    case 'harbor-window': return 'Fenster zum Hafen';
  }
  if (/berlin|u-bahn|metro/.test(value)) return 'Berlin – U-Bahn-Station';
  if (/bahnhof/.test(value)) return /reg(?:e|n)/.test(value) ? 'Regnerischer Bahnhof' : 'Bahnhof';
  if (/\b(?:wohnzimmer|wohnung|küche|zimmer|hütte|apartment)\b/iu.test(value)) return 'Wohnung';
  if (/\b(?:flur|korridor|gang|treppenhaus)\b/iu.test(value)) return 'Flur';
  if (/labor|experiment|forschung/.test(value)) return 'Modernes Forschungslabor';
  if (/\b(?:raumstation|raumschiff|planet|galaxie|orbit|weltraum|weltall)\b/iu.test(value)) return 'Orbit einer fernen Welt';
  switch (exteriorForLocation(value)) {
    case 'harbor': return 'Hafen am Wasser';
    case 'coast': return 'Küste am offenen Meer';
    case 'forest': return 'Dichter Wald';
    case 'mountains': return 'Berge im Hochgebirge';
    case 'city': return 'Innenstadt';
    default: return neutralLocation;
  }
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
  const dataFilm = parseDataFilmIdea(idea, duration);
  if (dataFilm) {
    if (input.fullClipMode) throw new Error('ZERO Datenfilm benötigt den lokalen Storyboard-Modus; keine KI-Clips gestartet.');
    const scenes = dataFilm.shots.map(({ graphic, narration, durationSec }, index): OfflineFilmDraftScene => ({
      title: graphic.kind === 'route' ? graphic.items[0].label + ' → ' + graphic.items.at(-1)!.label : 'Datendiagramm ' + (index + 1),
      location: graphic.kind === 'route' ? 'Kartenansicht' : 'Datengrafik',
      timeOfDay: 'Neutral', durationSec, cameraMovement: 'Statisch',
      narrationText: narration, dialogueText: '', subtitleText: narration,
      characterIds: [], speechTurns: narration ? [{ speakerId: 'narrator', text: narration }] : [],
      soundCue: '', imagePrompt: '', videoPrompt: graphicCue(graphic),
    }));
    return {
      title: dataFilm.title, logline: idea,
      concept: 'Lokaler Datenfilm aus ausdrücklich vorgegebenen geografischen und numerischen Daten. Keine automatisch erfundenen Daten.',
      story: scenes.map(scene => scene.narrationText || scene.title).join('\n'),
      screenplay: scenes.map(scene => scene.title + '\n' + scene.videoPrompt + (scene.narrationText ? '\nErzähler: ' + scene.narrationText : '')).join('\n\n'),
      scenes,
    };
  }
  if (!input.previousEpisode && duration <= (input.fullClipMode ? 80 : 120) && isProjectZeroPilot(idea)) return buildProjectZeroPilot(idea, duration, input.characterDescription?.trim(), input.roleDialogue);
  const sceneCount = directorSceneCount(duration, Boolean(input.fullClipMode), idea);
  const authoredTiming = resolveAuthoredSceneTimings(idea, duration, input.fullClipMode ? 10 : 1200);
  const shotTiming = authoredTiming ?? (input.fullClipMode && duration >= 40 ? splitDirectorShotTiming(duration) : undefined);
  const baseDuration = Math.floor(duration / sceneCount);
  const remainder = duration % sceneCount;
  const instructions = withoutSeriesEpisodeHeaders(idea).split(/[;\n]+/u).flatMap(raw => {
    const clause = raw.trim();
    if (!clause) return [];
    const control = (text: string) => isProductionControlLine(text.replace(/^bitte\s+/iu, ''));
    if (!control(clause)) return [clause];
    // An introductory production request can share a line with the actual story.
    const parts = [...sentences.segment(clause)];
    const firstStory = parts.findIndex(({ segment }) => !control(segment));
    return firstStory < 0 ? [] : [clause.slice(parts[firstStory].index).trim()];
  });
  const ambience = instructions.filter(clause =>
    /^(?:durchgehend|die ganze Zeit|im ganzen Film) (?:leise[rsn]?[ ]+)?(?:Regen|Wind)[.!]?$/iu.test(clause),
  );
  const creative = instructions.filter(clause => !ambience.includes(clause));
  const narrativeIdea = creative.join('; ') || 'Filmische Handlung';
  const location = inferLocation(`${narrativeIdea} ${input.genre}`);
  const character = input.characterDescription?.trim();
  const createBeat = (action = '') => ({ action, narration: [] as string[], dialogue: [] as string[], sounds: [] as string[], roles: emptyOfflineRoleBeat() });
  const authoredBeats: ReturnType<typeof createBeat>[] = [];
  const parseRoleDirective = input.roleCast === undefined ? undefined : createOfflineRoleDirection(input.roleCast, input.roleDialogue === true && !input.fullClipMode);
  for (const clause of creative) {
    const current = authoredBeats.at(-1) ?? createBeat();
    if (parseRoleDirective?.(clause, current.roles)) {
      if (!authoredBeats.length) authoredBeats.push(current);
      continue;
    }
    const directive = /^(Erzähler|Dialog|Geräusch|Ton):\s*(.+)$/iu.exec(clause);
    if (!directive) {
      authoredBeats.push(createBeat(clause));
    } else {
      if (!authoredBeats.length) authoredBeats.push(current);
      switch (directive[1].toLowerCase()) {
        case 'erzähler': current.narration.push(directive[2]); current.roles.ordered.push({speakerId:'narrator',text:directive[2]}); break;
        case 'dialog': current.dialogue.push(directive[2]); current.roles.ordered.push({speakerId:null,text:directive[2]}); break;
        default: current.sounds.push(directive[2]);
      }
    }
  }
  const structuredPrompt = authoredBeats.length > 1 || authoredBeats.some(beat => beat.narration.length || beat.dialogue.length || beat.sounds.length || beat.roles.named || beat.roles.visible !== undefined);
  // Carry only an established set forward. Never borrow a later location
  // or words from a dialogue turn for an earlier shot.
  let establishedLocation = neutralLocation;
  let establishedTime: string | undefined;
  const scenes = Array.from({ length: sceneCount }, (_, index): OfflineFilmDraftScene => {
    const beatIndex = sceneCount <= STORY_BEATS.length
      ? Math.round(index * (STORY_BEATS.length - 1) / Math.max(1, sceneCount - 1))
      : index === sceneCount - 1 ? STORY_BEATS.length - 1 : index % STORY_BEATS.length;
    const beat = STORY_BEATS[beatIndex];
    const title = `${index + 1}. ${beat.title}`;
    // Assign each authored event once in chronological order. Group adjacent
    // events when the requested runtime has fewer shots than events.
    const from = Math.ceil(index * authoredBeats.length / sceneCount);
    const to = Math.ceil((index + 1) * authoredBeats.length / sceneCount);
    const assigned = structuredPrompt ? authoredBeats.slice(from, to) : [];
    const action = assigned.map(part => part.action).filter(Boolean).join(' ');
    const contextAction = structuredPrompt ? authoredBeats[Math.max(0, to - 1)]?.action : undefined;
    const stageAction = action || contextAction || (structuredPrompt ? '' : narrativeIdea);
    const specified = inferLocation(stageAction);
    if (specified !== neutralLocation) establishedLocation = specified;
    const sceneLocation = establishedLocation;
    establishedTime = authoredTimeOfDay(stageAction) ?? establishedTime;
    const sceneIdea = (action || contextAction || narrativeIdea) + ' ' + beat.narration;
    const sceneDuration = shotTiming?.[index] ?? (baseDuration + (index < remainder ? 1 : 0));
    // Keep visual/continuity prompts out of speech. Open with the actual idea
    // instead of reading the same generic line and character prompt in every scene.
    const ideaWords = (structuredPrompt ? action : narrativeIdea).split(/\s+/);
    const openingWordLimit = Math.max(4, Math.floor(sceneDuration * 1.6));
    const opening = ideaWords.slice(0, openingWordLimit).join(' ');
    const narration = (structuredPrompt ? Boolean(action) : index === 0)
      ? `${opening}${ideaWords.length > openingWordLimit ? '…' : /[.!?…]$/.test(opening) ? '' : '.'}`
      : beat.narration;
    const authoredDialogue = assigned.flatMap(part => part.dialogue).join(' ');
    const authoredNarration = assigned.flatMap(part => part.narration).join(' ');
    const dialogue = authoredDialogue || (!structuredPrompt && index > 0 && 'dialogue' in beat ? beat.dialogue : '');
    const roleScene = resolveOfflineRoleScene(assigned.map(part => part.roles));
    const speech = roleScene?.kind === 'dialogue'
      ? { narrationText: roleScene.narrationText, dialogueText: roleScene.dialogueText, speechTurns: roleScene.speechTurns }
      : { narrationText: authoredNarration || (dialogue ? '' : narration), dialogueText: dialogue };
    const sounds = assigned.flatMap(part => part.sounds);
    const ensemble = input.localDialogueStage && roleScene?.kind === 'dialogue' &&
      roleScene.characterIds.length === 2 && roleScene.visibleSpeech;
    const actionText = action ? action + (/[.!?]$/u.test(action) ? ' ' : '. ') : '';
    return {
      title, location: structuredPrompt ? sceneLocation : location,
      timeOfDay: establishedTime ?? (index === 0 ? 'Nacht' : index === 1 ? 'Dämmerung' : 'Früher Morgen'),
      durationSec: sceneDuration,
      cameraMovement: beat.camera,
      ...(roleScene && { characterIds: roleScene.characterIds }),
      ...speech,
      subtitleText: sceneSpeechText(speech), soundCue: [...ambience, ...(sounds.length ? sounds : [beat.sound])].join('; '),
      imagePrompt: `Cinematic storyboard frame, ${sceneIdea}, ${structuredPrompt ? sceneLocation : location}, ${input.genre}, atmospheric lighting, coherent visual composition${character ? `, consistent character: ${character}` : ''}`,
      videoPrompt: roleScene?.kind === 'dialogue'
        ? actionText + (roleScene.visibleSpeech ? 'Eine sichtbare Figur spricht. ' : '') + beat.camera + (ensemble ? '.' : '. Renderstil: Figur 2D.')
        : `${action ? action + '. ' : ''}${beat.action}. ${beat.camera}. Renderstil: Figur 2D.`,
    };
  });
  const opening = narrativeIdea.split(/[.!?]/)[0].trim();
  const titleStart = opening.slice(0,71).replace(/[\uD800-\uDBFF]$/u,'');
  const title = opening.length > 72
    ? (titleStart.replace(/\s+\S*$/u,'').trimEnd() || titleStart) + '…'
    : opening || 'ZERO Offline Film';
  const previous = input.previousEpisode;
  const recap = previous ? `Anschluss an „${previous.title}“: ${previous.ending}\n\n` : '';
  return {
    title, logline: idea,
    concept: `Offline erstellter ${input.genre || 'filmischer'} Storyboard-Entwurf mit ${sceneCount} Szenen.`,
    story: `${recap}${narrativeIdea} Die Geschichte entwickelt sich in ${sceneCount} dramaturgischen Schritten von einem ungewöhnlichen Signal bis zu einer offenen Schlusswendung.`,
    screenplay: recap + scenes.map((scene) => `${scene.title}\n${structuredPrompt ? scene.videoPrompt + '\n' : ''}${scene.subtitleText}`).join('\n\n'),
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
  if (isDataFilmIdea(input.idea) && (!offlineOnly || input.fullClipMode)) {
    throw new Error('ZERO Datenfilm benötigt den lokalen Storyboard-Modus ohne externe Text-, Bild- oder Video-KI.');
  }
  if (offlineOnly) {
    return {
      draft: buildOfflineFilmDraft(input),
      warning: 'Schnellstart: lokaler Storyboard-Entwurf ohne externes Textmodell und ohne KI-Bildaufrufe.',
    };
  }
  try {
    const draft = await generateModelDraft();
    assertAuthoredFilmPlan(input.idea, draft.scenes as Parameters<typeof assertAuthoredFilmPlan>[1], input.targetDurationSec, input.fullClipMode ? 10 : 1200);
    return { draft, warning: '' };
  } catch (error) {
    if (input.fullClipMode && !isProjectZeroPilot(input.idea.trim())) {
      throw new Error(`KI-Drehbuch nicht best\u00e4tigt: ${error instanceof Error ? error.message : 'Textmodell nicht verf\u00fcgbar'}. Kein Offline-Ersatzdrehbuch f\u00fcr echte KI-Produktion; keine Medienauftr\u00e4ge gestartet.`);
    }
    return {
      draft: buildOfflineFilmDraft(input),
      warning: `Offline-Filmplan verwendet: ${error instanceof Error ? error.message : 'Das kostenlose Textmodell lieferte keine gültige Antwort.'} Es wurden keine kostenpflichtigen Dienste aufgerufen.`,
    };
  }
}
