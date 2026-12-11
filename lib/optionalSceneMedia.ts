/** Only optional source loading may degrade to a missing asset; cancellation stays terminal. */
export async function loadOptionalSceneMedia<T>(
  load: () => Promise<T>,
  signal: AbortSignal,
  onMissing: () => void,
): Promise<T | null> {
  const checkAbort = () => {
    if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Videoexport wurde abgebrochen.', 'AbortError');
  };
  checkAbort();
  let value: T;
  try {
    value = await load();
  } catch (error) {
    checkAbort();
    if (error instanceof Error && error.name === 'AbortError') throw error;
    onMissing();
    checkAbort();
    return null;
  }
  checkAbort();
  return value;
}
