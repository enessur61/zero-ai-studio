export interface SceneSpeech { narrationText?: string; dialogueText?: string; }

/** Speak the authored lines in order, preserving both parts without repeating identical text. */
export function sceneSpeechText(scene: SceneSpeech): string {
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
export function spokenGermanText(text: string): string {
  const expanded = text.replace(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)\s+Uhr\b/gu, (_match, hours: string, minutes: string) => {
    const h = Number(hours), m = Number(minutes);
    return (h === 1 ? 'ein' : numberWord(h)) + ' Uhr' + (m ? ' ' + numberWord(m) : '');
  });
  // Preserve inputs accepted by the existing local TTS length limit.
  return text.length <= 1600 && expanded.length > 1600 ? text : expanded;
}
