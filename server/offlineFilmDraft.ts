export interface OfflineFilmDraftInput {
  idea: string;
  genre: string;
  targetDurationSec: number;
  characterDescription?: string;
}
export interface OfflineFilmDraftScene {
  title: string; location: string; timeOfDay: string; durationSec: number;
  cameraMovement: string; narrationText: string; subtitleText: string; soundCue: string;
  imagePrompt: string; videoPrompt: string;
}
export interface OfflineFilmDraft {
  title: string; logline: string; concept: string; story: string; screenplay: string;
  scenes: OfflineFilmDraftScene[];
}
const STORY_BEATS = [
  { title: 'Das ungewöhnliche Signal', narration: 'Etwas stimmt nicht. Ein kleines Detail durchbricht die vertraute Ordnung.', camera: 'Langsamer Zoom-In', sound: 'Entferntes, pulsierendes Signal' },
  { title: 'Die erste Spur', narration: 'Die Hauptfigur folgt einer Spur, die zunächst keinen Sinn ergibt.', camera: 'Schwenk Rechts', sound: 'Leises rhythmisches Ticken' },
  { title: 'Widerstand', narration: 'Je näher die Wahrheit rückt, desto deutlicher wird der Widerstand.', camera: 'Sanfter Zoom-Out', sound: 'Tiefe, zurückhaltende Spannung' },
  { title: 'Ein verborgenes Muster', narration: 'Ein bislang übersehenes Muster verbindet die einzelnen Hinweise.', camera: 'Schwenk Links', sound: 'Aufsteigender, atmosphärischer Ton' },
  { title: 'Die Entscheidung', narration: 'Jetzt muss die Hauptfigur entscheiden, welchem Hinweis sie vertraut.', camera: 'Vertikaler Tilt', sound: 'Kurze Stille, dann ein tiefer Impuls' },
  { title: 'Die Konsequenz', narration: 'Die Entscheidung verändert den Blick auf alles, was zuvor geschehen ist.', camera: 'Langsamer Zoom-In', sound: 'Breiter filmischer Akzent' },
  { title: 'Die letzte Wendung', narration: 'Eine letzte Entdeckung stellt die vermeintliche Lösung infrage.', camera: 'Statisch', sound: 'Unerwarteter heller Klang' },
  { title: 'Ein neuer Anfang', narration: 'Die Antwort bleibt nicht ohne Folgen. Eine neue Geschichte beginnt.', camera: 'Sanfter Zoom-Out', sound: 'Ruhiger, offener Schlussakkord' },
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
export function buildOfflineFilmDraft(input: OfflineFilmDraftInput): OfflineFilmDraft {
  const idea = input.idea.trim();
  if (!idea) throw new Error('Für den Offline-Filmplan fehlt die Filmidee.');
  const requested = Number.isFinite(input.targetDurationSec) ? Math.round(input.targetDurationSec) : 80;
  const duration = Math.min(1200, Math.max(20, requested));
  const sceneCount = Math.max(4, Math.min(30, Math.ceil(duration / 40)));
  const baseDuration = Math.floor(duration / sceneCount);
  const remainder = duration % sceneCount;
  const location = inferLocation(`${idea} ${input.genre}`);
  const character = input.characterDescription?.trim();
  const scenes = Array.from({ length: sceneCount }, (_, index): OfflineFilmDraftScene => {
    const beatIndex = sceneCount <= STORY_BEATS.length
      ? Math.round(index * (STORY_BEATS.length - 1) / (sceneCount - 1))
      : index === sceneCount - 1 ? STORY_BEATS.length - 1 : index % STORY_BEATS.length;
    const beat = STORY_BEATS[beatIndex];
    const title = `${index + 1}. ${beat.title}`;
    const sceneIdea = `${idea} ${beat.narration}`;
    const sceneDuration = baseDuration + (index < remainder ? 1 : 0);
    // Keep visual/continuity prompts out of speech. Open with the actual idea
    // instead of reading the same generic line and character prompt in every scene.
    const ideaWords = idea.split(/\s+/);
    const openingWordLimit = Math.max(4, Math.floor(sceneDuration * 1.6));
    const opening = ideaWords.slice(0, openingWordLimit).join(' ');
    const narration = index === 0
      ? `${opening}${ideaWords.length > openingWordLimit ? '…' : /[.!?…]$/.test(opening) ? '' : '.'}`
      : beat.narration;
    return {
      title, location,
      timeOfDay: index % 3 === 0 ? 'Nacht' : index % 3 === 1 ? 'Dämmerung' : 'Früher Morgen',
      durationSec: sceneDuration,
      cameraMovement: beat.camera,
      narrationText: narration,
      subtitleText: narration, soundCue: beat.sound,
      imagePrompt: `Cinematic storyboard frame, ${sceneIdea}, ${location}, ${input.genre}, atmospheric lighting, coherent visual composition${character ? `, consistent character: ${character}` : ''}`,
      videoPrompt: `Slow cinematic ${beat.camera.toLowerCase()} movement, subtle environmental motion, ${location}, ${input.genre}, scene ${index + 1} of ${sceneCount}`,
    };
  });
  const title = idea.split(/[.!?]/)[0].slice(0, 72) || 'ZERO Offline Film';
  return {
    title, logline: idea,
    concept: `Offline erstellter ${input.genre || 'filmischer'} Storyboard-Entwurf mit ${sceneCount} Szenen.`,
    story: `${idea} Die Geschichte entwickelt sich in ${sceneCount} dramaturgischen Schritten von einem ungewöhnlichen Signal bis zu einer offenen Schlusswendung.`,
    screenplay: scenes.map((scene) => `${scene.title}\n${scene.narrationText}`).join('\n\n'),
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
