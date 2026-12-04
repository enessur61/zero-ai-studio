import { detectFilmStyleIntent, FILM_STYLES, type FilmStyleId } from './filmStyleIntent.ts';

export interface ProductionSpecification {
  version: 1;
  durationSec: number;
  aspectRatio: '9:16' | '16:9';
  language: 'de' | 'en' | 'tr' | 'fr' | 'es';
  quality: 'high-end';
  styles: FilmStyleId[];
  styleSource: 'explicit' | 'model' | 'unspecified';
  excludedStyles: FilmStyleId[];
}

const languages = { de: /deutsch|german/iu, en: /englisch|english/iu, tr: /türkisch|turkish/iu, fr: /französisch|french/iu, es: /spanisch|spanish/iu } as const;

export function resolveProductionSpecification(prompt: string, fallbackDuration = 80): ProductionSpecification {
  // Only numeric requests linked to a time unit; do not infer duration from
  // timestamps, episode numbers, or technical instructions.
  const durations = [...prompt.matchAll(/(?:^|[\s(])(\d+(?:[,.]\d+)?)\s*[- ]?\s*(sekunden?|seconds?|sec\b|s\b|minuten?|minutes?|min\b)/giu)];
  const seconds = durations.filter(m => !/\b(?:bei|nach|ab|vor|at|after|before)\s*$/iu.test(prompt.slice(Math.max(0, m.index! - 25), m.index! + 1))).map(m => Math.round(Number(m[1].replace(',', '.')) * (/^min/i.test(m[2]) ? 60 : 1)));
  const unique = [...new Set(seconds)];
  if (unique.length > 1) throw new Error('Mehrere unterschiedliche Filmlängen erkannt. Bitte eine eindeutige Gesamtdauer angeben.');
  const durationSec = unique[0] ?? Math.round(fallbackDuration);
  if (!Number.isFinite(durationSec) || durationSec < 20 || durationSec > 1200) throw new Error('Die Filmlänge muss zwischen 20 und 1200 Sekunden liegen.');
  const vertical = /\b9\s*:\s*16\b|\bhochformat\b|\bvertical\b/iu.test(prompt);
  const horizontal = /\b16\s*:\s*9\b|\bquerformat\b|\blandscape\b/iu.test(prompt);
  if (vertical && horizontal) throw new Error('Mehrere unterschiedliche Ausgabeformate erkannt.');
  if (/\b1\s*:\s*1\b|\b4\s*:\s*5\b|\b21\s*:\s*9\b/iu.test(prompt)) throw new Error('Der Film Director unterstützt derzeit 9:16 und 16:9 als Exportformat.');
  const explicitLanguages = Object.entries(languages).filter(([, pattern]) => {
    const source = pattern.source;
    return new RegExp('(?:\\bauf\\s+|\\bin\\s+|\\bsprache\\s*:\\s*|\\blanguage\\s*:\\s*)(?:' + source + ')\\b', 'iu').test(prompt);
  }).map(([language]) => language as ProductionSpecification['language']);
  if (explicitLanguages.length > 1) throw new Error('Mehrsprachige Filmproduktion ist noch nicht zuverlässig integriert.');
  const styles = detectFilmStyleIntent(prompt).styles;
  const excludedStyles = detectFilmStyleIntent(prompt.replace(/(?:\bkein(?:e|en|er|es|em)?|\bohne|\bnicht(?:\s+(?:als|im|wie))?|\bnot|\bno|\bwithout)\s*/giu, '')).styles.filter(id => !styles.includes(id));
  return { version: 1, durationSec, aspectRatio: horizontal ? '16:9' : '9:16', language: explicitLanguages[0] ?? 'de', quality: 'high-end', styles, excludedStyles, styleSource: styles.length ? 'explicit' : 'unspecified' };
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
