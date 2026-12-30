import { isDirectorDraftInput, isExampleContinuation, type DraftReply } from '../memory/directorDrafts.ts';
import type { StoryArc } from '../memory/seriesPlan.ts';

// Only the private test studio offers these original, editable sample scripts.
// A click fills the planning editor. It grants no production or transmission consent.
export function harborSeries(reply:DraftReply):StoryArc {
  const opening=reply?.neonExample;
  const second=reply?.continuation;
  if (reply?.location!=='test' || !isDirectorDraftInput(opening) || opening.narration!=='local-cast' ||
      opening.seriesId || opening.characterId || opening.durationSec!==80 || !isExampleContinuation(second) ||
      second.draft.durationSec!==80 || opening.idea===second.draft.idea) throw Error('Die beiden Testvorlagen fehlen.');
  return {title:'Das Licht im Hafen',beats:[
    {season:1,episode:1,text:opening.idea.trim()},
    {season:1,episode:2,text:second.draft.idea.trim()},
    {season:2,episode:1,text:[
      'Ein Jahr später stehen Mara und Leif nachts im alten Funkhaus am Hafen. Draußen schlägt Regen gegen das Glas.',
      'Besetzung: [Mara, Leif]',
      'Erzähler: Jede Nacht lassen sie das Licht am Steg brennen. Heute blinkt zum ersten Mal jemand zurück.',
      'Dialog [Mara]: Drei kurze Blitze. Und dann?',
      'Dialog [Leif]: Nichts. Genau wie damals.',
      'Ton: Regen bis 5 Sekunden.',
      'Im Funkraum dreht Mara am Regler. Leif hebt die Hand und lauscht.',
      'Besetzung: [Mara, Leif]',
      'Erzähler: Unter dem Rauschen hören sie eine Glocke. Sie läutet zweimal, ganz dicht am Ufer.',
      'Dialog [Leif]: Da draußen ist ein Boot.',
      'Dialog [Mara]: Dann zeigen wir ihnen die Einfahrt.',
      'Am Hafenfenster richtet Leif eine Taschenlampe auf die schmale Lücke zwischen den Wellenbrechern.',
      'Besetzung: [Mara, Leif]',
      'Erzähler: Der lange Lichtstrahl streicht über das Wasser. Ein rotes Ruder taucht aus dem Nebel auf.',
      'Dialog [Mara]: Sie haben uns gesehen.',
      'Dialog [Leif]: Halt das Licht. Ich nehme das Seil.',
      'Am Morgen legen Mara und Leif am Steg das nasse Seil neben die Laterne.',
      'Besetzung: [Mara, Leif]',
      'Erzähler: Das Boot ist fest. Auf dem Hafenbuch trocknet ein frischer Eintrag. Zwei Menschen, beide an Land.',
      'Dialog [Leif]: Jetzt weiß ich, wer uns damals abgeholt hat.',
      'Dialog [Mara]: Jemand, der das Licht angelassen hat.',
    ].join('\n')},
  ]};
}
