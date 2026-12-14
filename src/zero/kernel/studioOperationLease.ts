/** A single in-memory operation owner. No persistence or background guarantee.
 * Invalidating a view aborts abortable work and rejects late local results. */
export class StudioOperationLease {
  private active: AbortController | undefined;
  private mounted = false;
  private stopWatching?: () => void;
  mount(): void { this.mounted = true; }
  begin(): AbortController | undefined {
    if (!this.mounted || this.active) return undefined;
    this.active = new AbortController();
    return this.active;
  }
  /** Only operations with a visible foreground confirmation use this path. */
  beginForeground(): AbortController | undefined {
    if (document.visibilityState === 'hidden') return;
    const token = this.begin();
    if (token) this.stopWatching = watchStudioBackground(() => token.abort());
    return token;
  }
  owns(token: AbortController): boolean {
    return this.mounted && this.active === token && !token.signal.aborted;
  }
  finish(token: AbortController): boolean {
    if (this.active !== token) return false;
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.active = undefined;
    return this.mounted;
  }
  dispose(): void {
    this.mounted = false;
    const token = this.active;
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.active = undefined;
    token?.abort();
  }
}

export function watchStudioBackground(interrupt: () => void): () => void {
  const onVisibilityChange = () => { if (document.visibilityState === 'hidden') interrupt(); };
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', interrupt);
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', interrupt);
  };
}
