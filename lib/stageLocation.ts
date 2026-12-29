/** Only action and location fields describe the set. Dialogue, subtitles
 * and character metadata cannot move the scene into a different space. */
export type Exterior = 'harbor' | 'coast' | 'forest' | 'city' | 'mountains';
export type SignalRoom = 'departures' | 'radio' | 'harbor-window';

// Scope indoor locations to the actor's current position. Seeing a building
// from outside or mentioning one in the dialogue must not move the camera.
export function signalRoomForLocation(location: string): SignalRoom | undefined {
  const cue = location.slice(0,512).normalize('NFC').trim();
  if (/\b(?:nicht|kein(?:e|em|en)?|außerhalb|draußen|vor dem|hinter dem|von außen)\b/iu.test(cue)) return;
  if (/^(?:Hafenfenster|Fenster zum Hafen)$/iu.test(cue) ||
      /\b(?:am|ans|durch das|aus dem)\s+(?:\p{L}+\s+)?fenster\s+(?:der (?:alten )?hafenstation|zum hafen|mit blick (?:auf den|zum) hafen)\b/iu.test(cue)) return 'harbor-window';
  if (/^(?:Abfahrtshalle|Schalterhalle)$/iu.test(cue) ||
      /\b(?:im|ins|in der|in die)\s+(?:\p{L}+\s+)?(?:abfahrtshalle|wartehalle|schalterhalle|fährterminal)\b/iu.test(cue) ||
      (/\b(?:im|ins|in der)\s+(?:\p{L}+\s+)?(?:funkhaus|hafenstation|bahnhof|terminal)\b/iu.test(cue) &&
       /\b(?:abfahrt(?:en|stafel)?|anzeigetafel|fahrplan|schiffsabfahrten|zugabfahrten)\b/iu.test(cue))) return 'departures';
  if (/^(?:Funkraum|Funkhaus|Tonstudio|Sendestudio|Radiostudio|Regieraum)$/iu.test(cue) ||
      /\b(?:im|ins|in den)\s+(?:\p{L}+\s+)?(?:funkraum|funkhaus|radiostudio|sendestudio|tonstudio|regieraum)\b/iu.test(cue)) return 'radio';
}

const outdoorSets: ReadonlyArray<[Exterior, RegExp]> = [
  ['harbor', /\b(?:hafen|hafenbecken|kai|kaimauer|mole|pier|steg|holzsteg|anleger|werft|marina|harbou?r|docks?|dockside|portside)\b|(?:fischerei|see|jacht|yacht|sportboot|industrie|fähr)hafen\b|anlegesteg\b/giu],
  ['coast', /\b(?:meer|meeresufer|seeufer|ufer|ozean|küste|strand|klippen|wellen|ocean|seaside|coast|beach|shore|coastline)\b/giu],
  ['forest', /\b(?:(?:tannen|nadel|laub|regen)?wald|waldlichtung|waldweg|forst|bäume|forest|woods|woodland)\b/giu],
  ['mountains', /\b(?:berge?|gebirge|alpen|gebirgspass|gipfel|bergsee|mountains?|peaks?)\b/giu],
  ['city', /\b(?:stadt|innenstadt|straße|hochhaus|marktplatz|gasse|skyline|stadtzentrum|city|street|downtown)\b/giu],
];

export function exteriorForLocation(location: string): Exterior | undefined {
  const cue = location.slice(0, 512).normalize('NFC');
  if (signalRoomForLocation(cue)) return;
  if (/(?:\b(?:im|ins|in der|in die|aus dem)\s+(?:\p{L}+\s+)?(?:haus|zimmer|auto|büro|café|zug|bahnhof|laden|labor|flur|wohnung|küche|kabine|schiff|halle|hütte)\b)|\b(?:innenraum|wohnzimmer|schlafzimmer|apartment|interior|corridor|hallway|indoor|küche|labor|flur)\b/iu.test(cue)) return;
  // Prefer an explicit position over a background landmark or a direction
  // of view. Keep the old priority for bare set names and unqualified cues.
  let fallback: Exterior | undefined;
  let position: Exterior | undefined, first = Infinity;
  for (const [set, pattern] of outdoorSets) {
    for (const match of cue.matchAll(pattern)) {
      const before = cue.slice(0, match.index);
      if (/\b(?:nicht|weder|kein(?:e|em|en)?)\s+(?:(?:am|im|an der|auf dem|in der)\s+)?(?:\p{L}{1,32}en\s+)?$/iu.test(before)) continue;
      fallback ??= set;
      if (match.index < first && /\b(?:am|im|(?:auf|an|in)\s+(?:dem|der))\s+(?:\p{L}{1,32}en\s+)?$/iu.test(before)) {
        first = match.index;
        position = set;
      }
    }
  }
  return position ?? fallback;
}

export function authoredTimeOfDay(action: string): string | undefined {
  if (/\b(?:sonnenaufgang|morgengrauen|tagesanbruch|wird es hell|erste[nsmr]? (?:licht|sonnenstrahl(?:en)?)|am (?:nächsten |frühen )?morgen|morgens|frühen? morgen|sonne geht auf|dawn|sunrise)\b/iu.test(action)) return 'Früher Morgen';
  if (/\b(?:sonnenuntergang|abendrot|dämmerung|abend|abends|sunset|dusk)\b/iu.test(action)) return 'Dämmerung';
  if (/\b(?:nacht|nachts|mitternacht|mondlicht|night|midnight)\b/iu.test(action)) return 'Nacht';
  if (/\b(?:mittags?|vormittag|nachmittag|tageslicht|am tag|daylight|noon)\b/iu.test(action)) return 'Tag';
}
