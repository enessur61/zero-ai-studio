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

export function exteriorForLocation(location: string): Exterior | undefined {
  const cue = location.slice(0, 512).normalize('NFC');
  if (signalRoomForLocation(cue)) return;
  if (/(?:\b(?:im|ins|in der|in die|aus dem)\s+(?:\p{L}+\s+)?(?:haus|zimmer|auto|büro|café|zug|bahnhof|laden|labor|flur|wohnung|küche|kabine|schiff|halle|hütte)\b)|\b(?:innenraum|wohnzimmer|schlafzimmer|apartment|interior|corridor|hallway|indoor|küche|labor|flur)\b/iu.test(cue)) return;
  if (/(?:\b(?:hafen|hafenbecken|kai|kaimauer|mole|pier|steg|holzsteg|anleger|werft|marina|harbou?r|docks?|dockside|portside)\b|(?:fischerei|see|jacht|yacht|sportboot|industrie|fähr)hafen\b|anlegesteg\b)/iu.test(cue)) return 'harbor';
  if (/\b(?:meer|meeresufer|seeufer|ufer|ozean|küste|strand|klippen|wellen|ocean|seaside|coast|beach|shore|coastline)\b/iu.test(cue)) return 'coast';
  if (/\b(?:(?:tannen|nadel|laub|regen)?wald|waldlichtung|waldweg|forst|bäume|forest|woods|woodland)\b/iu.test(cue)) return 'forest';
  if (/\b(?:berge?|gebirge|alpen|gebirgspass|gipfel|bergsee|mountains?|peaks?)\b/iu.test(cue)) return 'mountains';
  if (/\b(?:stadt|innenstadt|straße|hochhaus|marktplatz|gasse|skyline|stadtzentrum|city|street|downtown)\b/iu.test(cue)) return 'city';
}

export function authoredTimeOfDay(action: string): string | undefined {
  if (/\b(?:sonnenaufgang|morgengrauen|tagesanbruch|wird es hell|erste[nsmr]? (?:licht|sonnenstrahl(?:en)?)|am (?:nächsten |frühen )?morgen|morgens|frühen? morgen|sonne geht auf|dawn|sunrise)\b/iu.test(action)) return 'Früher Morgen';
  if (/\b(?:sonnenuntergang|abendrot|dämmerung|abend|abends|sunset|dusk)\b/iu.test(action)) return 'Dämmerung';
  if (/\b(?:nacht|nachts|mitternacht|mondlicht|night|midnight)\b/iu.test(action)) return 'Nacht';
  if (/\b(?:mittags?|vormittag|nachmittag|tageslicht|am tag|daylight|noon)\b/iu.test(action)) return 'Tag';
}
