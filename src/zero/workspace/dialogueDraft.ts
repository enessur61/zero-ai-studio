import type { DirectorDraftInput } from '../memory/directorDrafts.ts';

// An original editable 80-second test screenplay, independent of all projects.
// Loading the brief grants no recording, provider, draft or series permission.
export const dialogueTitle='Die letzte Schicht';
export const dialogueRole='Jaro';
export const dialogueDraft:Readonly<DirectorDraftInput>=Object.freeze({
  idea:`Am Hafen ziehen nachts Wolken über den Steg. Ida reicht Jaro die Laterne.
Besetzung: [Ida, Jaro]
Erzähler: Seit dreißig Jahren brennt hier jede Nacht ein Licht. Heute hat Ida ihren letzten Dienst.
Dialog [Jaro]: (traurig) Mama hat genau hier gestanden. Weißt du noch?
Dialog [Ida]: (leise) Bis die letzte Fähre drüben war.
Dialog [Jaro]: (leise) Bitte, lass das Licht noch an.
Geräusch: Wind
Im Funkraum dreht sich das Band des alten Empfängers.
Besetzung: [Ida, Jaro]
Erzähler: Mitten in der Nacht kommt ein Hilferuf. Ein kleines Boot findet im Nebel die Einfahrt nicht.
Dialog [Ida]: (dringend) Unser Sender ist schon abgebaut!
Dialog [Jaro]: (dringend) Dann müssen wir raus! Die sehen unsere Lampe.
Dialog [Ida]: (traurig) Eine einzige reicht nicht.
Geräusch: Knacken
Am Fenster der Hafenstation gehen nach dem ersten Ruf die Lichter am Kai an.
Besetzung: [Ida, Jaro]
Erzähler: Jaro öffnet das Fenster. Er holt Luft und ruft hinüber zu den Häusern.
Dialog [Jaro]: (aufbauend) Macht eure Fenster hell! Zeigt uns den Weg nach Hause!
Dialog [Ida]: (freudig) Eins. Zwei. Jaro, schau doch! Das ganze Ufer!
Dialog [Jaro]: (leise) Mama hätte das geliebt.
Geräusch: Wind
Am frühen Morgen ziehen Wolken über den Strand.
Besetzung: [Ida, Jaro]
Erzähler: Im ersten Morgenlicht liegt das Boot sicher am Steg. Ida kann nach Hause.
Dialog [Ida]: (freudig) Wir haben es geschafft, kleiner Bruder.
Dialog [Jaro]: (leise) Bitte, lass das Licht noch an.
Dialog [Ida]: (leise) Wie lange denn?
Dialog [Jaro]: (freudig) Bis die nächste Fähre drüben ist.
Geräusch: Wind`,
  durationSec:80,seriesId:'',characterId:'',genre:'Küstendrama',narration:'local-cast',
});
export const dialogueFolder='/assets/zero-dialog-301226/';
export const dialogueMovie=dialogueFolder+'Die-letzte-Schicht.mp4';

/** Only select a bundled local edition. A metadata string can never
 * supply a URL or redirect film downloads to a different origin. */
export function dialogueEdition(edition:string|null|undefined,series:boolean) {
  const extended=series && edition==='sprechprobe-1';
  const updated=extended || (series && edition==='schnitt-2');
  const folder=extended?'/assets/zero-sprechprobe-301226/':updated?'/assets/zero-schnitt-301226/':dialogueFolder;
  return {folder,movie:updated?folder+'Die-letzte-Schicht.mp4':dialogueMovie,updated};
}
