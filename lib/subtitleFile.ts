/** Build a small standalone UTF-8 SRT artifact, independent of the video Blob. */
export function createSubtitleFile(srt: string, projectTitle: string): { blob: Blob; fileName: string } {
  if (!srt.trim()) throw new Error('Keine Untertitel zum Speichern vorhanden.');
  const base = projectTitle.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'zero-film';
  return {
    blob: new Blob([srt], { type: 'application/x-subrip;charset=utf-8' }),
    fileName: `${base}-untertitel.srt`,
  };
}
