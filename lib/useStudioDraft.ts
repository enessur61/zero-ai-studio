import { useState, useEffect } from 'react';
import { readStudioDraft, writeStudioDraft, sessionStorageOrUndefined } from './studioSession.ts';

export function useStudioDraft<T extends string | number | boolean>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => readStudioDraft(sessionStorageOrUndefined(), key, fallback));
  useEffect(() => { writeStudioDraft(sessionStorageOrUndefined(), key, value); }, [key, value]);
  return [value, setValue] as const;
}
