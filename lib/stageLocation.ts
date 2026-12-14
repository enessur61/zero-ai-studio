/** Only action and location fields describe the set. Dialogue, subtitles
 * and character metadata cannot move the scene into a different space. */
export type Exterior = 'harbor' | 'coast' | 'forest' | 'city' | 'mountains';
export function exteriorForLocation(location: string): Exterior | undefined {
  const cue = location.slice(0, 512).normalize('NFC');
  if (/(?:\b(?:im|ins|in der|in die|aus dem)\s+(?:\p{L}+\s+)?(?:haus|zimmer|auto|büro|café|zug|bahnhof|laden|labor|flur|wohnung|küche|kabine|schiff|halle|hütte)\b)|\b(?:innenraum|wohnzimmer|schlafzimmer|apartment|interior|corridor|hallway|indoor|küche|labor|flur)\b/iu.test(cue)) return;
  if (/(?:\b(?:hafen|hafenbecken|kai|kaimauer|mole|pier|steg|holzsteg|anleger|werft|marina|harbou?r|docks?|dockside|portside)\b|(?:fischerei|see|jacht|yacht|sportboot|industrie|fähr)hafen\b|anlegesteg\b)/iu.test(cue)) return 'harbor';
  if (/\b(?:meer|meeresufer|seeufer|ufer|ozean|küste|strand|klippen|wellen|ocean|seaside|coast|beach|shore|coastline)\b/iu.test(cue)) return 'coast';
  if (/\b(?:(?:tannen|nadel|laub|regen)?wald|waldlichtung|waldweg|forst|bäume|forest|woods|woodland)\b/iu.test(cue)) return 'forest';
  if (/\b(?:berge?|gebirge|alpen|gebirgspass|gipfel|bergsee|mountains?|peaks?)\b/iu.test(cue)) return 'mountains';
  if (/\b(?:stadt|innenstadt|straße|hochhaus|marktplatz|gasse|skyline|stadtzentrum|city|street|downtown)\b/iu.test(cue)) return 'city';
}

export function authoredTimeOfDay(action: string): string | undefined {
  if (/\b(?:sonnenaufgang|morgengrauen|tagesanbruch|wird es hell|erste[nsmr]? licht|früh am morgen|frühen? morgen|sonne geht auf|dawn|sunrise)\b/iu.test(action)) return 'Früher Morgen';
  if (/\b(?:sonnenuntergang|abendrot|dämmerung|abend|abends|sunset|dusk)\b/iu.test(action)) return 'Dämmerung';
  if (/\b(?:nacht|nachts|mitternacht|mondlicht|night|midnight)\b/iu.test(action)) return 'Nacht';
  if (/\b(?:mittags?|vormittag|nachmittag|tageslicht|am tag|daylight|noon)\b/iu.test(action)) return 'Tag';
}
