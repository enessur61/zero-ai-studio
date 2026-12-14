import type { CharacterProfile, FilmSpeechTurn, ProjectAsset, StudioProject } from '../../types/zero.ts';
import { isNarratorDirection, type NarratorDirection } from '../../../lib/narratorDirection.ts';
import { hasAudioDataUrl } from '../core/mediaContracts.ts';

// Only the variants shipped by the installed German eSpeak NG runtime.
// Keep the default voice separate so an actor never inherits the narrator.
export const LOCAL_ROLE_MODEL = 'eSpeak NG · deutsche Rollen v1';
const variants = ['f3','m3','f1','m1','f2','m2','f4','m4','f5','m5'] as const;
export type LocalVoice = 'de' | typeof variants[number];
export type LocalCast = { speakerId: string; voice: LocalVoice }[];
export function isLocalVoice(voice: unknown): voice is LocalVoice {
  return voice === 'de' || variants.some(item => item === voice);
}

export function readLocalCast(value: unknown): LocalCast {
  if (!Array.isArray(value) || !value.length || value.length > variants.length + 1) throw Error('Lokale Rollenbesetzung fehlt oder ist zu groß.');
  const used = new Set<string>(), speakers = new Set<string>();
  return value.map(item => {
    if (!item || typeof item.speakerId !== 'string' || !/^[\w-]{1,100}$/.test(item.speakerId) ||
        !isLocalVoice(item.voice) || (item.speakerId === 'narrator') !== (item.voice === 'de') ||
        used.has(item.voice) || speakers.has(item.speakerId)) throw Error('Widersprüchliche lokale Rollenbesetzung.');
    used.add(item.voice);
    speakers.add(item.speakerId);
    return { speakerId: item.speakerId, voice: item.voice };
  });
}

/** Only pass the authenticated series history, newest first. Even an absent
 * returning character reserves its voice. Never silently collapse the cast. */
export function planLocalCast(speakers: readonly string[], cast: readonly Pick<CharacterProfile,'id'|'voiceName'>[],
  history: readonly Pick<StudioProject,'directorInput'>[]): LocalCast {
  const active = new Set(speakers);
  if (!active.size || (active.size === 1 && active.has('narrator'))) throw Error('Lokale Figurenstimmen brauchen benannte Dialogzeilen.');
  const seats = new Map<string, LocalVoice>();
  const occupied = new Set<LocalVoice>();
  for (const project of history) {
    if (project.directorInput?.localCast === undefined) continue;
    for (const { speakerId, voice } of readLocalCast(project.directorInput.localCast)) {
      if (seats.has(speakerId) ? seats.get(speakerId) !== voice : occupied.has(voice)) {
        throw Error('Widersprüchliche Stimmen im Serienarchiv. Keine neue Besetzung gewählt.');
      }
      seats.set(speakerId, voice);
      occupied.add(voice);
    }
  }
  if (active.has('narrator')) seats.set('narrator','de');
  for (const {id, voiceName} of cast) {
    if (!active.has(id) || seats.has(id)) continue;
    const prefix = voiceName === 'Kore' || voiceName === 'Zephyr' ? 'f' : 'm';
    const voice = variants.find(v => v.startsWith(prefix) && !occupied.has(v)) ?? variants.find(v => !occupied.has(v));
    if (!voice) throw Error('Alle zehn lokalen Figurenstimmen sind belegt. Keine gemeinsame Ersatzstimme verwendet.');
    seats.set(id, voice);
    occupied.add(voice);
  }
  return readLocalCast([...active].map(speakerId => ({speakerId, voice: seats.get(speakerId)})));
}

type Turn = Pick<FilmSpeechTurn,'speakerId'|'text'|'performance'>;
export function localRoleLabel(turn: Turn, voice: LocalVoice): string {
  const label = ['eSpeak1', voice, turn.speakerId, turn.performance ?? 'neutral'].join(':');
  if (label.length > 100 || !/^[\w-]+$/.test(turn.speakerId) || !isLocalVoice(voice) ||
      (turn.speakerId === 'narrator') !== (voice === 'de') ||
      (turn.performance !== undefined && !isNarratorDirection(turn.performance))) throw Error('Ungültige lokale Rollenidentität.');
  return label;
}
type Take = Partial<Pick<ProjectAsset,'modelId'|'sourceText'|'voiceLabel'|'audioDigest'>> & {type: string; url: string};
export function isLocalRoleTake(asset: Pick<Take,'modelId'|'voiceLabel'>): boolean {
  return asset.modelId === LOCAL_ROLE_MODEL || Boolean(asset.voiceLabel?.startsWith('eSpeak1:'));
}
export function matchesLocalRoleTake(asset: Take, turn: Turn, voice?: LocalVoice): boolean {
  const actual = asset.voiceLabel?.split(':')[1];
  return asset.type === 'audio' && asset.modelId === LOCAL_ROLE_MODEL && asset.sourceText === turn.text &&
    isLocalVoice(actual) && (!voice || actual === voice) && (turn.speakerId === 'narrator') === (actual === 'de') &&
    asset.voiceLabel === localRoleLabel(turn, actual) && /^[a-f0-9]{64}$/.test(asset.audioDigest ?? '') &&
    hasAudioDataUrl(asset.url) && asset.url.startsWith('data:audio/wav;base64,');
}

/** Fixed, modest speech-rate and pitch changes. Loudness and dialogue
 * dynamics stay in the existing mixer and never alter the archived PCM. */
export function localSpeechSettings(voice: LocalVoice, direction?: NarratorDirection) {
  if (!isLocalVoice(voice) || (direction !== undefined && !isNarratorDirection(direction))) throw Error('Unbekannte eSpeak-Einstellung.');
  const [speed, pitch] = /urgent|escalating/.test(direction ?? '') ? [164,56]
    : /sad|release/.test(direction ?? '') ? [134,43]
    : /quiet|soft/.test(direction ?? '') ? [139,47]
    : /joyful/.test(direction ?? '') ? [156,58]
    : direction === 'restrained' ? [142,42] : [145,50];
  return { voice: voice === 'de' ? 'de' : 'de+' + voice, speed, pitch };
}
