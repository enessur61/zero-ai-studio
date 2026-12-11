/** Existing approved route selection only. This does not authorize submission,
 * consume model quota, or certify availability. Signed lookup stays in the caller. */
type Input = { model: 'ltx23' | 'ltx25audio'; audio?: Blob };
type Located = { archive?: string };
export function createDirectorClipToolSelector(checkAudio: (signal?: AbortSignal) => Promise<'audio'|'separate-track'>) {
  let contract: Promise<'audio'|'separate-track'> | undefined;
  return async <T extends Input, R extends Located>(base: T, allowSeparateTrack: boolean,
    locate: (input:T) => Promise<R>, signal?: AbortSignal): Promise<{selected:R; downgraded:boolean}> => {
    signal?.throwIfAborted();
    const preferred = await locate(base);
    signal?.throwIfAborted();
    if (preferred.archive || base.model !== 'ltx25audio' || !allowSeparateTrack) return {selected:preferred,downgraded:false};
    const alternate = await locate({...base,model:'ltx23',audio:undefined});
    signal?.throwIfAborted();
    if (alternate.archive) return {selected:alternate,downgraded:true};
    // Deduplicate only metadata probes within this production. The real adapter
    // must still verify the provider contract immediately before submission.
    contract ??= Promise.resolve().then(() => { signal?.throwIfAborted(); return checkAudio(signal); });
    const result = await contract;
    signal?.throwIfAborted();
    if (result !== 'audio' && result !== 'separate-track') throw new Error('Unbekannter Modellstatus. Kein Auftrag gestartet.');
    return result === 'separate-track' ? {selected:alternate,downgraded:true} : {selected:preferred,downgraded:false};
  };
}
