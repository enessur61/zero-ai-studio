import { readSpeechTurns } from '../lib/sceneSpeech.ts';
import type { NarratorDirection } from '../lib/narratorDirection.ts';

export interface OfflineCastMember { id: string; name: string }
interface Turn { speakerId: string | null; text: string; performance?:NarratorDirection }
const actorNotes=new Map<string,NarratorDirection>([
  ['leise','actor-quiet'],['traurig','actor-sad'],['dringend','actor-urgent'],
  ['freudig','actor-joyful'],['aufbauend','actor-escalating'],['nachlassend','actor-release'],
]);

/** Strip only the exact leading actor direction. Ordinary parentheses and
 * the original written brief are preserved. Never feed an acting note to TTS. */
function performed(text:string) {
  const cue=/^\(([^()\n]{1,24})\)(?:\s+|$)/u.exec(text);
  const performance=cue && actorNotes.get(cue[1].toLocaleLowerCase('de-DE'));
  if(!cue || !performance)return {text};
  const line=text.slice(cue[0].length).trim();
  if(!line || /^\((?:leise|traurig|dringend|freudig|aufbauend|nachlassend)\)(?:\s|$)/iu.test(line)) {
    throw Error('Bitte je Dialogzeile eine Spielanweisung und einen gesprochenen Satz angeben.');
  }
  return {text:line,performance};
}
export interface OfflineRoleBeat {
  visible?: string[];
  named: boolean;
  ordered: Turn[];
}
export function emptyOfflineRoleBeat(): OfflineRoleBeat { return { named: false, ordered: [] }; }

/** Resolve only explicit role directives against the existing allowed cast.
 * No guessing by first name, partial match or model-generated speaker ID. */
export function createOfflineRoleDirection(cast: readonly OfflineCastMember[] | undefined, enabled: boolean) {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('de-DE');
  const resolve = (label: string): string => {
    if (!enabled || !cast?.length || cast.length > 16) throw new Error('Lokale Rollenregie benötigt Rollen-Dialoge und eine gespeicherte Besetzung.');
    const normalized = normalize(label);
    const matches = new Set(cast.filter(person => person && /^[\w-]{1,100}$/u.test(person.id) && person.id !== 'narrator' &&
      typeof person.name === 'string' && normalized && (normalize(person.name) === normalized || person.id === label.trim())).map(person => person.id));
    if (matches.size !== 1) throw new Error(`Rolle „${label.slice(0,100)}“ ist in der gespeicherten Besetzung nicht eindeutig.`);
    return [...matches][0];
  };
  return (clause: string, beat: OfflineRoleBeat): boolean => {
    // Bracketed syntax is explicit, so ordinary prose and legacy Dialog:
    // lines keep their existing meaning. Do not silently drop malformed cues.
    if (/^Besetzung:\s*\[/iu.test(clause)) {
      const match = /^Besetzung:\s*\[([^\[\]]{0,1800})\]\s*$/iu.exec(clause);
      if (!match || !enabled || !cast?.length || beat.visible !== undefined) throw new Error('Ungültige oder doppelte lokale Besetzungsregie.');
      const labels = match[1].trim() ? match[1].split(',').map(value => value.trim()) : [];
      if (labels.length > 16 || labels.some(label => !label || label.length > 100)) throw new Error('Ungültige lokale Besetzungsregie.');
      const ids = labels.map(resolve);
      if (new Set(ids).size !== ids.length) throw new Error('Doppelte Figuren in der lokalen Besetzungsregie.');
      beat.visible = ids;
      return true;
    }
    if (/^Dialog\s+\[/iu.test(clause)) {
      const match = /^Dialog\s+\[([^\[\]]{1,100})\]:\s*(.+)$/iu.exec(clause);
      if (!match || !match[2].trim()) throw new Error('Ungültige benannte Dialogzeile.');
      beat.ordered.push({speakerId:resolve(match[1]),...performed(match[2].trim())});
      beat.named = true;
      return true;
    }
    return false;
  };
}

/** Resolve the assigned shot only. Explicit role changes within one merged
 * shot must not be silently turned into a simultaneous cast. */
export function resolveOfflineRoleScene(beats: readonly OfflineRoleBeat[]) {
  const explicit = beats.filter(beat => beat.visible !== undefined).map(beat => beat.visible!);
  const characterIds = explicit[0];
  if (characterIds && explicit.some(ids => JSON.stringify(ids) !== JSON.stringify(characterIds))) {
    throw new Error('Unterschiedliche lokale Besetzungen wurden zu einer Szene zusammengefasst. Filmidee in getrennte Einstellungen aufteilen.');
  }
  if (!beats.some(beat => beat.named)) {
    if (characterIds === undefined) return undefined;
    if (beats.some(beat => beat.ordered.some(turn => turn.speakerId === null))) throw new Error('Bei ausdrücklicher Besetzung Dialogzeilen mit dem Namen der Rolle versehen.');
    return { kind: 'cast' as const, characterIds: [...characterIds] };
  }
  // Every named-dialogue beat needs explicit visible cast; named speakers may
  // intentionally be off-screen. Do not infer visibility from their speech.
  if (beats.some(beat => beat.named && beat.visible === undefined) || characterIds === undefined) throw new Error('Benannte Dialoge benötigen pro Einstellung eine ausdrückliche Besetzung: [Figur, Figur].');
  const ordered = beats.flatMap(beat => beat.ordered);
  if (ordered.some(turn => turn.speakerId === null)) throw new Error('Benannte und unbenannte Dialogzeilen nicht in derselben Einstellung mischen.');
  const turns = readSpeechTurns(ordered);
  if (!turns) throw new Error('Lokale Rollen-Dialoge überschreiten das bestehende Szenen- oder Zeichenlimit.');
  return {
    kind: 'dialogue' as const, characterIds: [...characterIds], speechTurns: turns,
    narrationText: turns.filter(turn => turn.speakerId === 'narrator').map(turn => turn.text).join(' '),
    dialogueText: turns.filter(turn => turn.speakerId !== 'narrator').map(turn => turn.text).join(' '),
    visibleSpeech: turns.some(turn => characterIds.includes(turn.speakerId)),
  };
}
