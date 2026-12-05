import { detectFilmStyleIntent, FILM_STYLES, type FilmStyleId } from './filmStyleIntent.ts';

export interface ProductionSpecification {
  version: 1;
  durationSec: number;
  aspectRatio: '9:16' | '16:9';
  language: 'de' | 'en' | 'tr' | 'fr' | 'es';
  quality: 'high-end';
  qualityExplicit: boolean;
  requestedResolution: '720p' | '1080p' | '2160p' | null;
  styles: FilmStyleId[];
  styleSource: 'explicit' | 'model' | 'unspecified';
  excludedStyles: FilmStyleId[];
}

const languages = { de: /deutsch|german/iu, en: /englisch|english/iu, tr: /türkisch|turkish/iu, fr: /französisch|french/iu, es: /spanisch|spanish/iu } as const;

// Keep a contiguous minutes-and-seconds phrase together before classifying it as runtime or a cue.
const durationPattern = /(?<![\p{L}\p{N}:.,])(?<value>\d+(?:[,.]\d+)?)\s*[- ]?\s*(?:(?<minutes>minuten?|minutes?|min)(?:(?:[ \t]+(?:(?:und|and)[ \t]+)?|[ \t]*-[ \t]*)(?<extraSeconds>\d+(?:[,.]\d+)?)\s*[- ]?\s*(?:sekunden?|seconds?|sec|s))?|sekunden?|seconds?|sec|s)(?![\p{L}\p{N}])/giu;

const compactDurationPattern = /(?<![\p{L}\p{N}:.,])(?<minutes>\d+)m[ \t]*(?<seconds>\d+)s(?![\p{L}\p{N}])/giu;
const clockDurationPattern = /\b(?:gesamtdauer|filmlänge|laufzeit|dauer|runtime|duration)(?:[ \t]*[:=][ \t]*|[ \t]+)(?:(?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d{2})(?![\p{L}\p{N}:])/giu;

function isFilmRuntime(instructions: string, match: RegExpMatchArray): boolean {
  const offset = match.index ?? 0;
  const before = instructions.slice(Math.max(0, offset - 60), offset);
  const end = offset + match[0].length;
  const after = instructions.slice(end, end + 60);
  return !/\b(?:bei|nach|ab|vor|at|after|before|noch|seit|in|innerhalb\s+von|remaining|another)\s*$/iu.test(before) &&
    !/\b(?:szenen?|clip|shot)[- ]$/iu.test(before) &&
    !/^\s*(?:pro\s+(?:szene|clip|einstellung)|je\s+(?:szene|clip)|per\s+(?:scene|shot|clip)|verbleiben|übrig|zeit\s+bleiben)\b/iu.test(after);
}

export function resolveProductionSpecification(prompt: string, fallbackDuration = 80): ProductionSpecification {
  const unquoted = prompt.replace(/„[^“]*“|“[^”]*”|"[^"\n]*"|»[^«]*«|«[^»]*»/gu, quote => ' '.repeat(quote.length));
  const separatedDurations = unquoted.replace(compactDurationPattern, compact => ' '.repeat(compact.length));
  const seconds = [...separatedDurations.matchAll(durationPattern)].filter(match => isFilmRuntime(unquoted, match)).map(match => {
    const { value, minutes, extraSeconds = '0' } = match.groups!;
    return Math.round(Number(value.replace(',', '.')) * (minutes ? 60 : 1) + Number(extraSeconds.replace(',', '.')));
  });
  for (const match of unquoted.matchAll(compactDurationPattern)) {
    if (isFilmRuntime(unquoted, match)) seconds.push(Number(match.groups!.minutes) * 60 + Number(match.groups!.seconds));
  }
  for (const match of unquoted.matchAll(clockDurationPattern)) {
    if (!isFilmRuntime(unquoted, match)) continue;
    const { hours, minutes, seconds: clockSeconds } = match.groups!;
    if (Number(clockSeconds) >= 60 || (hours !== undefined && Number(minutes) >= 60)) {
      throw new Error('Die Filmlänge im Zeitformat muss als MM:SS oder HH:MM:SS angegeben werden.');
    }
    seconds.push(Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(clockSeconds));
  }
  // An explicitly labeled timestamp such as "Dauer: 09:16" is never an aspect ratio.
  const instructions = unquoted
    .replace(clockDurationPattern, clock => ' '.repeat(clock.length))
    .replace(/\b(?:(?:um|at)\s+(?:[01]?\d|2[0-3]):[0-5]\d|(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:uhr|am|pm))\b/giu, clock => ' '.repeat(clock.length));
  const unique = [...new Set(seconds)];
  if (unique.length > 1) throw new Error('Mehrere unterschiedliche Filmlängen erkannt. Bitte eine eindeutige Gesamtdauer angeben.');
  const durationSec = unique[0] ?? Math.round(fallbackDuration);
  if (!Number.isFinite(durationSec) || durationSec < 20 || durationSec > 1200) throw new Error('Die Filmlänge muss zwischen 20 und 1200 Sekunden liegen.');
  const dimensions = [...instructions.matchAll(/\b(720|1080|1280|1920|2160|3840)\s*[x×]\s*(720|1080|1280|1920|2160|3840)\b/giu)]
    .flatMap(([, width, height]) => {
      const pair = [Number(width), Number(height)];
      const shortEdge = Math.min(...pair);
      if (Math.max(...pair) * 9 !== shortEdge * 16) return [];
      return [{
        aspectRatio: pair[0] > pair[1] ? '16:9' : '9:16',
        resolution: shortEdge === 720 ? '720p' : shortEdge === 1080 ? '1080p' : '2160p',
      }] as const;
    });
  const vertical = /\b9\s*:\s*16\b|\bhochformat\b|\bvertical\b/iu.test(instructions) || dimensions.some(size => size.aspectRatio === '9:16');
  const horizontal = /\b16\s*:\s*9\b|\bquerformat\b|\blandscape\b/iu.test(instructions) || dimensions.some(size => size.aspectRatio === '16:9');
  if (vertical && horizontal) throw new Error('Mehrere unterschiedliche Ausgabeformate erkannt.');
  if (/\b1\s*:\s*1\b|\b4\s*:\s*5\b|\b21\s*:\s*9\b/iu.test(instructions)) throw new Error('Der Film Director unterstützt derzeit 9:16 und 16:9 als Exportformat.');
  const explicitLanguages = Object.entries(languages).filter(([, pattern]) => {
    const source = pattern.source;
    return new RegExp('(?:\\bauf\\s+|\\bin\\s+|\\bsprache\\s*:\\s*|\\blanguage\\s*:\\s*)(?:' + source + ')\\b', 'iu').test(instructions);
  }).map(([language]) => language as ProductionSpecification['language']);
  if (explicitLanguages.length > 1) throw new Error('Mehrsprachige Filmproduktion ist noch nicht zuverlässig integriert.');
  const resolutions = ([['720p', /\b720p\b/iu], ['1080p', /\b1080p\b|\bfull[- ]?hd\b/iu], ['2160p', /\b(?:4k|uhd|2160p)\b/iu]] as const)
    .filter(([resolution, pattern]) => pattern.test(instructions) || dimensions.some(size => size.resolution === resolution));
  if (resolutions.length > 1) throw new Error('Mehrere unterschiedliche Zielauflösungen erkannt.');
  const requestedResolution = resolutions[0]?.[0] ?? null;
  const qualityExplicit = /\b(?:high[- ]end|professionell(?:e|er|es|en)?|kinoqualität|cinematic quality|premium)\b/iu.test(instructions) || requestedResolution !== null;
  const styles = detectFilmStyleIntent(instructions).styles;
  const excludedStyles = detectFilmStyleIntent(instructions.replace(/(?:\bkein(?:e|en|er|es|em)?|\bohne|\bnicht(?:\s+(?:als|im|wie))?|\bnot|\bno|\bwithout)\s*/giu, '')).styles.filter(id => !styles.includes(id));
  return { version: 1, durationSec, aspectRatio: horizontal ? '16:9' : '9:16', language: explicitLanguages[0] ?? 'de', quality: 'high-end', qualityExplicit, requestedResolution, styles, excludedStyles, styleSource: styles.length ? 'explicit' : 'unspecified' };
}

/** Reuse the already authorized director text response: no second inference.
 * A model cannot override an explicit style, nor introduce an unknown ID. */
export function resolveModelProductionStyles(spec: ProductionSpecification, value: unknown): ProductionSpecification {
  if (spec.styleSource === 'explicit' || !Array.isArray(value) || !value.length || value.length > FILM_STYLES.length) return spec;
  const ids = new Set<string>(FILM_STYLES.map(style => style.id));
  if (!value.every(id => typeof id === 'string' && ids.has(id) && !spec.excludedStyles.includes(id as FilmStyleId))) return spec;
  return { ...spec, styles: [...new Set(value)] as FilmStyleId[], styleSource: 'model' };
}

export function productionExportAspect(value: unknown): ProductionSpecification['aspectRatio'] {
  return value && typeof value === 'object' && 'version' in value && value.version === 1 && 'aspectRatio' in value && value.aspectRatio === '16:9' ? '16:9' : '9:16';
}

export function assertSupportedProductionLanguage(spec: ProductionSpecification): void {
  if (spec.language !== 'de') throw new Error('Die gewünschte Sprache wurde erkannt, aber die durchgängige Film- und Sprachproduktion unterstützt derzeit nur Deutsch.');
}

/** Legacy projects retain the existing adaptive export resolution. */
export function productionExportResolution(value: unknown): '720p' | '1080p' | undefined {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('requestedResolution' in value)) return undefined;
  return value.requestedResolution === '720p' || value.requestedResolution === '1080p' ? value.requestedResolution : undefined;
}

export function assertSupportedProductionSpecification(spec: ProductionSpecification): void {
  assertSupportedProductionLanguage(spec);
  if (spec.requestedResolution === '2160p') throw new Error('4K wurde erkannt. Der bestehende MP4-Export unterstützt derzeit maximal 1080p. Keine unbemerkte Qualitätsreduzierung.');
}
