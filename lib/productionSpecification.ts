import { authoredSceneTotal, maskNumberedSceneHeaders } from './authoredScenePlan.ts';
import { parseDataFilmIdea } from './dataFilm.mjs';
import { readFilmStyleChoices, FILM_STYLES, type FilmStyleId } from './filmStyleIntent.ts';

export interface ProductionSpecification {
  version: 1;
  durationSec: number;
  aspectRatio: '9:16' | '16:9';
  /** Issued by the Director for a NEW wide production only. Older films
   * requested portrait clips even when the final edit was landscape. */
  clipLayout?: 'wide-v1';
  language: 'de' | 'en' | 'tr' | 'fr' | 'es' | 'ja';
  quality: 'high-end';
  qualityExplicit: boolean;
  requestedResolution: '720p' | '1080p' | '2160p' | null;
  styles: FilmStyleId[];
  styleSource: 'explicit' | 'model' | 'unspecified';
  excludedStyles: FilmStyleId[];
}

const languages = { de: /deutsch|german/iu, en: /englisch|english/iu, tr: /türkisch|turkish/iu, fr: /französisch|french/iu, es: /spanisch|spanish/iu,
  ja: /japanisch|japanese(?![ -]+(?:(?:2d|hand[- ]drawn|traditional|classic)[ -]+)*(?:anime|animation|manga|style|art|cartoon|aesthetics)\b)/iu } as const;

// Keep a contiguous minutes-and-seconds phrase together before classifying it as runtime or a cue.
const durationPattern = /(?<![\p{L}\p{N}:.,])(?<value>\d+(?:[,.]\d+)?)\s*[- ]?\s*(?:(?<minutes>minuten?|minutes?|min)(?:(?:[ \t]+(?:(?:und|and)[ \t]+)?|[ \t]*-[ \t]*)(?<extraSeconds>\d+(?:[,.]\d+)?)\s*[- ]?\s*(?:sekunden?|seconds?|sec|s))?|sekunden?|seconds?|sec|s)(?![\p{L}\p{N}])/giu;

const compactDurationPattern = /(?<![\p{L}\p{N}:.,])(?<minutes>\d+)m[ \t]*(?<seconds>\d+)s(?![\p{L}\p{N}])/giu;
const clockDurationPattern = /\b(?:gesamtdauer|filmlänge|laufzeit|dauer|runtime|duration)(?:[ \t]*[:=][ \t]*|[ \t]+)(?:(?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d{2})(?![\p{L}\p{N}:])/giu;

// Uniform shot lists are one explicit timeline, not a series of independent runtime cues.
const uniformScenePlanPattern = /(?<![\p{L}\p{N}:.,])(?<count>[+-]?\d+)\s+(?:szenen?|einstellungen?|clips?|shots?|scenes?)\s*(?:à|á|(?:zu|mit)\s+je(?:weils)?|je(?:weils)?|of|at)\s*(?<shotSec>[+-]?\d+(?:[,.]\d+)?)\s*[- ]?\s*(?:sekunden?|seconds?|sec|s)(?:\s+each)?(?![\p{L}\p{N}])/giu;

function isFilmRuntime(instructions: string, match: RegExpMatchArray): boolean {
  const offset = match.index ?? 0;
  const before = instructions.slice(Math.max(0, offset - 60), offset);
  const end = offset + match[0].length;
  const after = instructions.slice(end, end + 60);
  return !/\b(?:bei|nach|ab|vor|at|after|before|noch|seit|in|innerhalb\s+von|remaining|another)\s*$/iu.test(before) &&
    !/\b(?:szenen?|clip|shot)[- ]$/iu.test(before) &&
    !/\b(?:szenen?|einstellungen?|clips?|shots?|scenes?)\s*(?:à|á|(?:zu|mit)\s+je(?:weils)?|je(?:weils)?|of|at)\s*$/iu.test(before) &&
    !/^\s*(?:(?:pro|je(?:weils)?)\s+(?:szene|clip|einstellung)|per\s+(?:scene|shot|clip)|each\s+(?:scene|shot|clip)|verbleiben|übrig|zeit\s+bleiben)\b/iu.test(after);
}

export function resolveProductionSpecification(prompt: string, fallbackDuration = 80): ProductionSpecification {
  // Structured data/narrator lines are not natural-language export instructions.
  const dataFilm = parseDataFilmIdea(prompt, Math.round(fallbackDuration));
  if (dataFilm) return {
    version: 1, durationSec: Math.round(fallbackDuration), aspectRatio: dataFilm.format,
    language: 'de', quality: 'high-end', qualityExplicit: dataFilm.resolution !== null,
    requestedResolution: dataFilm.resolution, styles: [], excludedStyles: [], styleSource: 'unspecified',
  };
  // Match the offline director's clause boundaries. Spoken text and sound
  // timings belong to the scene. Keep separators and indices intact so an
  // actual export directive in the next clause remains authoritative.
  const unquoted = prompt
    .replace(/„[^“]*“|“[^”]*”|"[^"\n]*"|»[^«]*«|«[^»]*»/gu, quote => ' '.repeat(quote.length))
    .replace(/(^|[;\n])[ \t]*(?:Erzähler|Dialog(?:[ \t]+\[[^\[\];\r\n]{1,100}\])?|Geräusch|Ton):[^;\r\n]*/giu,
      (clause, separator:string) => separator + ' '.repeat(clause.length - separator.length));
  const numberedTotal = authoredSceneTotal(unquoted);
  const withoutScenePlans = maskNumberedSceneHeaders(unquoted).replace(uniformScenePlanPattern, plan => ' '.repeat(plan.length));
  const separatedDurations = withoutScenePlans.replace(compactDurationPattern, compact => ' '.repeat(compact.length));
  const seconds = [...separatedDurations.matchAll(durationPattern)].filter(match => isFilmRuntime(unquoted, match)).map(match => {
    const { value, minutes, extraSeconds = '0' } = match.groups!;
    return Math.round(Number(value.replace(',', '.')) * (minutes ? 60 : 1) + Number(extraSeconds.replace(',', '.')));
  });
  if (numberedTotal !== undefined) seconds.push(numberedTotal);
  for (const match of unquoted.matchAll(uniformScenePlanPattern)) {
    const offset = match.index ?? 0;
    const before = unquoted.slice(Math.max(0, offset - 60), offset);
    const after = unquoted.slice(offset + match[0].length, offset + match[0].length + 60);
    // Partial scene groups and story cues must not redefine the full runtime.
    if (/\b(?:davon|darunter|including|nach|vor|after|before)\s*$/iu.test(before) ||
        /\b(?:intro|outro|vorspann|abspann)\s*[:=]\s*$/iu.test(before) ||
        /^\s*(?:im|für\s+den|in\s+the)\s+(?:intro|outro|vorspann|abspann)\b/iu.test(after)) continue;
    const count = Number(match.groups!.count);
    const shotSec = Number(match.groups!.shotSec.replace(',', '.'));
    if (!Number.isSafeInteger(count) || count <= 0 || !Number.isFinite(shotSec) || shotSec <= 0) {
      throw new Error('Ungültiger Szenenplan: Szenenzahl und Szenenlänge müssen positiv sein.');
    }
    seconds.push(Math.round(count * shotSec));
  }
  for (const match of withoutScenePlans.matchAll(compactDurationPattern)) {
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
  // Mask explicitly excluded export formats before checking positive requirements.
  const excludedFormats: string[] = [];
  const exportInstructions = instructions.replace(
    /\b(?:kein(?:e|en|er|es|em)?|nicht(?:\s+in)?|statt|ohne|no|not(?:\s+in)?|without|instead\s+of)\s+(hochformat|querformat|portrait|vertical|landscape|9\s*:\s*16|16\s*:\s*9|1\s*:\s*1|4\s*:\s*5|21\s*:\s*9|720p|1080p|2160p|4k|uhd|full[- ]?hd)\b/giu,
    (match, format: string) => {
      excludedFormats.push(format);
      return ' '.repeat(match.length);
    },
  );
  const excludedExport = excludedFormats.join(' ');
  // Labeled nonstandard sizes are an explicit unsupported request, not permission to use 1080p.
  for (const [, width, height] of exportInstructions.matchAll(/\b(?:ausgabeauflösung|auflösung|output\s+resolution|resolution)\s*[:=]?\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\b/giu)) {
    const short = Math.min(Number(width), Number(height));
    const long = Math.max(Number(width), Number(height));
    if (!([720, 1080, 2160].includes(short) && long * 9 === short * 16)) {
      throw new Error('Die angeforderte Ausgabeauflösung wird nicht unterstützt. Keine automatische Änderung.');
    }
  }
  const dimensions = [...exportInstructions.matchAll(/\b(720|1080|1280|1920|2160|3840)\s*[x×]\s*(720|1080|1280|1920|2160|3840)\b/giu)]
    .flatMap(([, width, height]) => {
      const pair = [Number(width), Number(height)];
      const shortEdge = Math.min(...pair);
      if (Math.max(...pair) * 9 !== shortEdge * 16) return [];
      return [{
        aspectRatio: pair[0] > pair[1] ? '16:9' : '9:16',
        resolution: shortEdge === 720 ? '720p' : shortEdge === 1080 ? '1080p' : '2160p',
      }] as const;
    });
  const verticalFormat = /\b9\s*:\s*16\b|\b(?:hochformat|vertical|portrait)\b/iu;
  const horizontalFormat = /\b16\s*:\s*9\b|\b(?:querformat|landscape)\b/iu;
  const vertical = verticalFormat.test(exportInstructions) || dimensions.some(size => size.aspectRatio === '9:16');
  const horizontal = horizontalFormat.test(exportInstructions) || dimensions.some(size => size.aspectRatio === '16:9');
  const excludesVertical = verticalFormat.test(excludedExport);
  const excludesHorizontal = horizontalFormat.test(excludedExport);
  if ((vertical && horizontal) || (vertical && excludesVertical) || (horizontal && excludesHorizontal) || (excludesVertical && excludesHorizontal)) {
    throw new Error('Widersprüchliche Ausgabeformate erkannt.');
  }
  if (/\b1\s*:\s*1\b|\b4\s*:\s*5\b|\b21\s*:\s*9\b/iu.test(exportInstructions)) throw new Error('Der Film Director unterstützt derzeit 9:16 und 16:9 als Exportformat.');
  const explicitLanguages = Object.entries(languages).filter(([id, pattern]) => {
    if(id==='ja'&&/\b(?:japanisch(?:e|en|er)\s+(?:stimmen?|synchronisation|tonspur|dialoge?|sprachausgabe)|japanese[- ](?:dub|voices?|dialogue|audio))\b/iu.test(instructions))return true;
    const source = pattern.source;
    return new RegExp('(?:\\bauf\\s+|\\bin\\s+|\\bsprache\\s*:\\s*|\\blanguage\\s*:\\s*)(?:' + source + ')\\b', 'iu').test(instructions);
  }).map(([language]) => language as ProductionSpecification['language']);
  if (explicitLanguages.length > 1) throw new Error('Mehrsprachige Filmproduktion ist noch nicht zuverlässig integriert.');
  const resolutionOptions = [['720p', /\b720p\b/iu], ['1080p', /\b1080p\b|\bfull[- ]?hd\b/iu], ['2160p', /\b(?:4k|uhd|2160p)\b/iu]] as const;
  const resolutions = resolutionOptions.filter(([resolution, pattern]) => pattern.test(exportInstructions) || dimensions.some(size => size.resolution === resolution));
  if (resolutions.length > 1 || resolutions.some(([, pattern]) => pattern.test(excludedExport))) {
    throw new Error('Widersprüchliche Zielauflösungen erkannt.');
  }
  const excludes720 = resolutionOptions[0][1].test(excludedExport);
  const excludes1080 = resolutionOptions[1][1].test(excludedExport);
  if (!resolutions.length && excludes1080 && excludes720) throw new Error('Keine unterstützte Zielauflösung verfügbar.');
  const requestedResolution = resolutions[0]?.[0] ?? (excludes1080 ? '720p' : excludes720 ? '1080p' : null);
  const qualityExplicit = requestsCinematicQuality(instructions) || requestedResolution !== null;
  const {styles,excludedStyles} = readFilmStyleChoices(instructions);
  return { version: 1, durationSec, aspectRatio: horizontal || excludesVertical ? '16:9' : '9:16', language: explicitLanguages[0] ?? 'de', quality: 'high-end', qualityExplicit, requestedResolution, styles, excludedStyles, styleSource: styles.length ? 'explicit' : 'unspecified' };
}

export function requestsCinematicQuality(text: string) {
  const requests = /\b(?:high[- ](?:end|quality)|(?:professionell|hochwertig|kinoreif)(?:e|er|es|en|em)?|kinoqualität|studioqualität|cinematic quality|premium)\b/giu;
  return [...text.matchAll(requests)].some(m=>!/\b(?:kein\p{L}*|nicht|ohne|no|not|without)\s*$/iu.test(text.slice(Math.max(0,m.index-24),m.index)));
}

/** Reuse the already authorized director text response: no second inference.
 * A model cannot override an explicit style, nor introduce an unknown ID. */
export function resolveModelProductionStyles(spec: ProductionSpecification, value: unknown): ProductionSpecification {
  if (spec.styleSource === 'explicit' || !Array.isArray(value) || !value.length || value.length > FILM_STYLES.length) return spec;
  const ids = new Set<string>(FILM_STYLES.map(style => style.id));
  if (!Array.from(value).every(id => typeof id === 'string' && ids.has(id) && !spec.excludedStyles.includes(id as FilmStyleId))) return spec;
  return { ...spec, styles: [...new Set(value)] as FilmStyleId[], styleSource: 'model' };
}

export function productionExportAspect(value: unknown): ProductionSpecification['aspectRatio'] {
  return value && typeof value === 'object' && 'version' in value && value.version === 1 && 'aspectRatio' in value && value.aspectRatio === '16:9' ? '16:9' : '9:16';
}

export function directorClipLayout(spec: ProductionSpecification | undefined) {
  if (spec?.clipLayout === undefined) return;
  if (spec.version !== 1 || spec.aspectRatio !== '16:9' || spec.clipLayout !== 'wide-v1') {
    throw new Error('Das gespeicherte Bildformat der KI-Szenen ist widersprüchlich. Kein Videoauftrag gestartet.');
  }
  return spec.clipLayout;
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
