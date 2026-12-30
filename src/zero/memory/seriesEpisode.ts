export interface SeriesEpisodeNumber {
  season: number;
  episode: number;
}

export const SERIES_TITLE_LIMIT = 240;

const seasonLine = /^(?:staffel|season)\s+(\d+)(?:\s*[,;·:–—-])?$/iu;
const seasonHeading = /^(?:staffel|season)\s+\d+(?=$|[\s:,.·–—-])/iu;
const episodeLine = /^(?:folge|episode)\s+(\d+)(?=$|[\s:,.·–—-])/iu;
const combinedLine = /^(?:staffel|season)\s+(\d+)\s*[,;·:–—-]?\s*(?:folge|episode)\s+(\d+)(?=$|[\s:,.·–—-])/iu;
const compactLine = /^s(\d+)e(\d+)(?=$|[\s:,.·–—-])/iu;

const linesOf = (idea: string) => idea.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);

export function isEpisodeHeader(line: string): boolean {
  const header = line.normalize('NFKC');
  return seasonHeading.test(header) || episodeLine.test(header) || compactLine.test(header);
}

export function readSeriesTitle(idea: string): string | undefined {
  const lines = linesOf(idea);
  const named = lines.find(line => /^(?:serie|series)\s*:/iu.test(line))?.replace(/^(?:serie|series)\s*:\s*/iu, '').trim();
  const heading = lines.length > 1 && isEpisodeHeader(lines[1]) &&
    !isEpisodeHeader(lines[0]) && !/^(?:erstelle|produziere|generiere|mach)\b/iu.test(lines[0]) ? lines[0] : undefined;
  const title = named || heading;
  // Only an explicit label can opt a longer line into series metadata.
  return title && title.length <= (named ? SERIES_TITLE_LIMIT : 160) ? title : undefined;
}

/** Remove standalone series metadata from a production prompt's narrative input. */
export function withoutSeriesEpisodeHeaders(idea: string): string {
  const title = readSeriesTitle(idea);
  if (!title) return idea;
  const lines = linesOf(idea);
  const titleHeading = lines[0] === title && isEpisodeHeader(lines[1] ?? '');
  const metadataOnly = (line: string, marker: RegExp): boolean => {
    const match = marker.exec(line);
    return Boolean(match && /^[\s,;:.·–—-]*$/u.test(line.slice(match[0].length)));
  };
  return lines.filter((line, index) => {
    if (index >= 4) return true;
    if ((index === 0 && titleHeading) || /^(?:serie|series)\s*:/iu.test(line)) return false;
    return ![combinedLine, compactLine, seasonLine, episodeLine].some(marker => metadataOnly(line, marker));
  }).join('\n');
}

/** Read structured numbering from the prompt header. Dialogue and plot
 * references to other episodes do not identify the episode being produced. */
export function inspectSeriesEpisodeNumber(idea: string): SeriesEpisodeNumber | null | undefined {
  const header = linesOf(idea).slice(0, 4).map(line => line.normalize('NFKC'));
  let number: SeriesEpisodeNumber | undefined;
  for (const [index, line] of header.entries()) {
    const inline = combinedLine.exec(line) ?? compactLine.exec(line);
    const season = seasonLine.exec(line);
    const episode = season && episodeLine.exec(header[index + 1] ?? '');
    const pair = inline ? [inline[1], inline[2]] : season && episode ? [season[1], episode[1]] : undefined;
    if (!pair) continue;
    const next = { season: Number(pair[0]), episode: Number(pair[1]) };
    if (![next.season, next.episode].every(value => Number.isSafeInteger(value) && value > 0) ||
      (number && compareSeriesEpisodes(number, next) !== 0)) return null;
    number = next;
  }
  return number;
}

export function readSeriesEpisodeNumber(idea: string): SeriesEpisodeNumber | undefined {
  return inspectSeriesEpisodeNumber(idea) ?? undefined;
}

export function compareSeriesEpisodes(a: SeriesEpisodeNumber, b: SeriesEpisodeNumber): number {
  return a.season - b.season || a.episode - b.episode;
}

export function numberedSeriesEpisodeKey(idea: string): string | undefined {
  const title = readSeriesTitle(idea);
  const number = readSeriesEpisodeNumber(idea);
  return title && number ? JSON.stringify([title.normalize('NFKC').replace(/\s+/gu, ' ').toLocaleLowerCase('de'), number.season, number.episode]) : undefined;
}
