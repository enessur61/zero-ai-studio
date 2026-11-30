export type BorrowedAudioUrlKind = 'data' | 'blob' | 'remote' | 'other';
export interface BorrowedAudioSource { url: string; kind: BorrowedAudioUrlKind; ownedByVideoStudio: false; }
export function describeBorrowedAudioSource(url: string): BorrowedAudioSource {
  const kind: BorrowedAudioUrlKind = url.startsWith('data:') ? 'data' : url.startsWith('blob:') ? 'blob' : /^https?:\/\//i.test(url) ? 'remote' : 'other';
  return { url, kind, ownedByVideoStudio: false };
}
