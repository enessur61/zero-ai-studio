import { sceneSpeechText } from './sceneSpeech.ts';

// A numbered heading owns its duration; it is not a second film runtime.
// This deliberately recognizes complete line-oriented headings, not incidental
// mentions such as "in Szene 2" or numbers in dialogue.
const heading = /^[\t ]*(?:szene|scene|shot|einstellung)[\t ]+(\d+)[\t ]*(?:[-\u2013\u2014][\t ]*(\d+(?:[,.]\d+)?)[\t ]*(?:sekunden?|seconds?|sec|s)[\t ]*)?:[\t ]*/gimu;
const quoted = /\u201e([^\u201c\n]+)\u201c|\u201c([^\u201d\n]+)\u201d|"([^"\n]+)"|\u00bb([^\u00ab\n]+)\u00ab|\u00ab([^\u00bb\n]+)\u00bb/gu;
const fold = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de');

export interface AuthoredSceneHeading {
  number: number;
  durationSec?: number;
  start: number;
  end: number;
  body: string;
}
export function readNumberedFilmScenes(prompt: string): AuthoredSceneHeading[] {
  const result = [...prompt.matchAll(heading)].map(match => {
    const start = match.index!, end = start + match[0].length;
    const lineEnd = prompt.indexOf('\n', end);
    const durationSec = match[2] === undefined ? undefined : Number(match[2].replace(',', '.'));
    return { number: Number(match[1]), durationSec, start, end, body: prompt.slice(end, lineEnd < 0 ? prompt.length : lineEnd).trim() };
  });
  if (result.some((item, index) => item.number !== index + 1) || result.length > 120) {
    throw new Error('Nummerierte Szenen m\u00fcssen eindeutig und fortlaufend ab 1 sein (maximal 120).');
  }
  if (result.some(item => item.durationSec !== undefined && (!Number.isSafeInteger(item.durationSec) || item.durationSec < 5 || item.durationSec > 1200))) {
    throw new Error('Eine ausdr\u00fcckliche Szenendauer muss eine ganze Sekundenzahl zwischen 5 und 1200 sein.');
  }
  return result;
}

/** Mask the same complete inline dialogue quotes used by the authored parser. */
export function maskAuthoredDialogueQuotes(prompt: string): string {
  return prompt.replace(quoted, value => ' '.repeat(value.length));
}

export function maskNumberedSceneHeaders(prompt: string): string {
  return prompt.replace(heading, value => ' '.repeat(value.length));
}

/** A complete numbered timeline is itself an explicit runtime. Incomplete
 * headings leave the separately supplied film runtime authoritative. */
export function authoredSceneTotal(prompt: string): number | undefined {
  const scenes = readNumberedFilmScenes(prompt);
  return scenes.length && scenes.every(item => item.durationSec !== undefined)
    ? scenes.reduce((sum, item) => sum + item.durationSec!, 0) : undefined;
}

export function resolveAuthoredSceneTimings(prompt: string, durationSec: number, maxSceneSec: number): number[] | undefined {
  const scenes = readNumberedFilmScenes(prompt);
  if (!scenes.length) return undefined;
  const fixed = scenes.reduce((sum, item) => sum + (item.durationSec ?? 0), 0);
  const missing = scenes.filter(item => item.durationSec === undefined).length;
  const rest = durationSec - fixed;
  if (scenes.some(item => (item.durationSec ?? 0) > maxSceneSec) ||
      (missing ? rest < missing * 5 || rest > missing * maxSceneSec : rest !== 0)) {
    throw new Error('Ausdr\u00fcckliche Szenenanzahl oder Szenendauern passen nicht zur Gesamtdauer und zum Clip-Limit. Kein Medienauftrag gestartet.');
  }
  const base = missing ? Math.floor(rest / missing) : 0;
  let extra = missing ? rest % missing : 0;
  return scenes.map(item => item.durationSec ?? base + Number(extra-- > 0));
}

export interface AuthoredDialogue { speaker: string; text: string; action: string }
/** One explicitly attributed quoted line per authored shot. Other layouts
 * stay on the model-planning path; no inferred attribution from mere quotes. */
export function readAuthoredDialogue(scene: AuthoredSceneHeading): AuthoredDialogue | undefined {
  const quotes = [...scene.body.matchAll(quoted)];
  if (quotes.length !== 1) return undefined;
  const match = quotes[0];
  const before = scene.body.slice(0, match.index).trim();
  const role = /^(?:(?:Der|Die|Ein|Eine)[\t ]+([\p{L}][\p{L}-]*)|([A-Z\u00c4\u00d6\u00dc][\p{L}-]*(?:[\t ]+[A-Z\u00c4\u00d6\u00dc][\p{L}-]*)?))\b/u.exec(before);
  if (!role || !/(?:sagt|antwortet|fl\u00fcstert|ruft|fragt|spricht|erwidert|murmelt|erkl\u00e4rt|erz\u00e4hlt|says|asks|replies|whispers)[\t ]*:[\t ]*$/iu.test(before)) return undefined;
  const text = match.slice(1).find(Boolean)?.trim();
  if (!text || text.length > 1000) throw new Error('Ausdr\u00fcckliche Dialogzeile ist leer oder zu lang.');
  return { speaker: (role[1] ?? role[2]).trim(), text, action: (before.replace(/:\s*$/u, '') + '. ' + scene.body.slice(match.index! + match[0].length).trim()).trim() };
}

/** Control clauses cannot become speech just because a model or the legacy
 * fallback returned them. Quoted authored dialogue remains authoritative. */
export function isProductionControlLine(line: string): boolean {
  return /^(?:filmmusik\s*:|erstelle|erzeuge|produziere|create|generate|gesamtdauer|filml\u00e4nge|laufzeit|dauer\s*:|runtime|verteile|hochformat|querformat|ausgabeformat|aufl\u00f6sung|full[ -]?hd|mp4\b|ausschlie\u00dflich|nutze\b|verwende\b|keine?\s+(?:kostenpflichtig|modellgewichts|standbild)|bei fehlenden ressourcen|nat\u00fcrliche?\s+(?:emotionale?|deutsche?|stimmen)|realistische?\s+mimik|szene\s+\d+\s*[:\-\u2013\u2014])/iu.test(line.trim());
}

type SpeechScene = { durationSec: number; narrationText?: string; dialogueText?: string; speechTurns?: { speakerId: string; text: string }[]; characterIds?: readonly string[] };
/** Gate all new media, including resume of an invalid old draft. No mutation
 * or removal of legacy checkpoints. Exact named lines and role visibility are
 * checked on the actual plan, not on model claims or flattened metadata. */
export function assertAuthoredFilmPlan(prompt: string, scenes: readonly SpeechScene[], durationSec: number, maxSceneSec: number, roleIds?: ReadonlyMap<string, string>): void {
  const authored = readNumberedFilmScenes(prompt);
  const timings = resolveAuthoredSceneTimings(prompt, durationSec, maxSceneSec);
  if (timings && (scenes.length !== timings.length || scenes.some((scene, i) => scene.durationSec !== timings[i]))) {
    throw new Error('Gespeicherter Szenenplan weicht von ausdr\u00fccklichen Szenen und Laufzeiten ab. Kein neuer Medienauftrag.');
  }
  const roles = new Map<string, string>();
  const controls = prompt.split(/\r?\n/u).map(line => line.trim()).filter(isProductionControlLine).map(fold);
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const dialogue = authored[i] && readAuthoredDialogue(authored[i]);
    const speech = sceneSpeechText(scene);
    if (dialogue) {
      if (speech !== dialogue.text || (scene.narrationText ?? '').trim() && scene.narrationText !== dialogue.text) {
        throw new Error(`Szene ${i + 1}: Ausdr\u00fccklicher Dialog wurde nicht wortgetreu von der Regie getrennt. Kein neuer Medienauftrag.`);
      }
      if (scene.speechTurns?.length) {
        const expected = roleIds?.get(fold(dialogue.speaker));
        const turn = scene.speechTurns[0];
        if (scene.speechTurns.length !== 1 || turn.speakerId === 'narrator' || (roleIds && (!expected || turn.speakerId !== expected)) ||
            !scene.characterIds?.includes(turn.speakerId)) {
          throw new Error(`Szene ${i + 1}: Ausdr\u00fcckliche Sprecherrolle wurde nicht best\u00e4tigt. Kein neuer Medienauftrag.`);
        }
        const key = fold(dialogue.speaker);
        if ((roles.has(key) && roles.get(key) !== turn.speakerId) || [...roles].some(([name, id]) => name !== key && id === turn.speakerId)) {
          throw new Error(`Szene ${i + 1}: Figurenrollen sind nicht konsistent getrennt.`);
        }
        roles.set(key, turn.speakerId);
      } else if (roleIds || maxSceneSec <= 10) throw new Error(`Szene ${i + 1}: Rollenaufnahme fehlt im Drehbuch.`);
      continue;
    }
    const spoken = fold(speech).replace(/[.\u2026]+$/u, '');
    if (spoken.length >= 12 && controls.some(control => control.startsWith(spoken) || spoken.startsWith(control))) {
      throw new Error(`Szene ${i + 1}: Produktionsanweisung als Sprechertext erkannt. Kein neuer Medienauftrag.`);
    }
  }
}

export function authoredSpeakerKey(speaker: string): string { return fold(speaker); }
