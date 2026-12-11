import { PIPER_DEVICE_MAX_CHARS, QWEN_ROLE_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
import type { CharacterProfile, FilmSpeechTurn } from '../src/types/zero.ts';
import { isNarratorDirection } from './narratorDirection.ts';

export const GEMINI_CAST_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_CAST_VOICES = ['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr'] as const;
export type GeminiCastVoice = CharacterProfile['voiceName'];

export function isGeminiCastVoice(value: unknown): value is GeminiCastVoice {
  return typeof value === 'string' && (GEMINI_CAST_VOICES as readonly string[]).includes(value);
}

export const CAST_VOICE_MODEL = 'ZERO Rollenmix';
export interface SceneSpeech { narrationText?: string; dialogueText?: string; speechTurns?: FilmSpeechTurn[]; }

export function readSpeechTurns(value: unknown): FilmSpeechTurn[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 12) return;
  const turns: FilmSpeechTurn[] = [];
  for (const turn of value) {
    if (!turn || typeof turn.speakerId !== 'string' || !/^[\w-]{1,100}$/u.test(turn.speakerId)
        || typeof turn.text !== 'string' || !turn.text.trim() || turn.text.trim().length > QWEN_ROLE_MAX_CHARS
        || (turn.geminiVoice !== undefined && !isGeminiCastVoice(turn.geminiVoice))
        || (turn.performance !== undefined && !isNarratorDirection(turn.performance))
        || (turn.audioAssetId !== undefined && (typeof turn.audioAssetId !== 'string' || !/^[\w-]{1,100}$/u.test(turn.audioAssetId)))) return;
    turns.push({ speakerId: turn.speakerId, text: turn.text.trim(), ...(turn.audioAssetId && { audioAssetId: turn.audioAssetId }), ...(turn.geminiVoice && { geminiVoice: turn.geminiVoice }), ...(turn.performance && { performance: turn.performance }) });
  }
  return castSpeechSignature(turns.map(({ speakerId, text }) => ({ speakerId, text }))).length <= 3700 ? turns : undefined;
}

export function castSpeechSignature(turns: readonly FilmSpeechTurn[]): string {
  return JSON.stringify(turns.map(turn => [
    turn.speakerId, turn.text, turn.audioAssetId ?? '', ...(turn.geminiVoice ? [turn.geminiVoice] : []),
    ...(turn.performance ? [`performance:${turn.performance}`] : []),
  ]));
}

/** Speak the authored lines in order, preserving both parts without repeating identical text. */
export function sceneSpeechText(scene: SceneSpeech): string {
  if (scene.speechTurns?.length) return scene.speechTurns.map(turn => turn.text).join(' ');
  const narration = scene.narrationText?.trim() ?? '';
  const dialogue = scene.dialogueText?.trim() ?? '';
  if (!narration || !dialogue || narration === dialogue) return narration || dialogue;
  const boundary = /[.!?…][»”’"]?$/u.test(narration) ? ' ' : '. ';
  return narration + boundary + dialogue;
}

const units = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
const tens = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig'];
function numberWord(value: number): string {
  if (value < 20) return units[value];
  const rest = value % 10;
  return (rest ? (rest === 1 ? 'ein' : units[rest]) + 'und' : '') + tens[Math.floor(value / 10)];
}

/** Only explicit German clock readings are expanded; saved script/captions stay unchanged. */
export function spokenGermanText(text: string, limit = PIPER_DEVICE_MAX_CHARS): string {
  const expanded = text.replace(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)\s+Uhr\b/gu, (_match, hours: string, minutes: string) => {
    const h = Number(hours), m = Number(minutes);
    return (h === 1 ? 'ein' : numberWord(h)) + ' Uhr' + (m ? ' ' + numberWord(m) : '');
  });
  // Do not turn a valid authored line into an invalid adapter request.
  return text.length <= limit && expanded.length > limit ? text : expanded;
}

export function spokenQwenText(text: string): string {
  return spokenGermanText(text, QWEN_ROLE_MAX_CHARS);
}

/** Confirm role identity, linked recordings and spoken order after saving a scene.
 * Flattened text alone cannot distinguish a reassigned speaker or recording. */
export function sceneSpeechIdentity(scene: SceneSpeech): string {
  if (scene.speechTurns?.length) return 'cast:' + castSpeechSignature(scene.speechTurns);
  return 'legacy:' + JSON.stringify([scene.narrationText?.trim() ?? '', scene.dialogueText?.trim() ?? '']);
}
