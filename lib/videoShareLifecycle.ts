// A native Web Share promise can outlive a React component instance. Keep a
// module-level single-flight lease so unmount/remount cannot start a second
// handoff while the browser still owns the first pending share operation.
let activeShareLease: object | null = null;
const shareLeaseListeners = new Set<() => void>();

function notifyShareLeaseListeners(): void {
  for (const listener of shareLeaseListeners) {
    try { listener(); } catch { /* one subscriber must not block other lease observers */ }
  }
}

export function isVideoShareLeaseActive(): boolean {
  return activeShareLease !== null;
}

export function subscribeVideoShareLease(listener: () => void): () => void {
  shareLeaseListeners.add(listener);
  return () => { shareLeaseListeners.delete(listener); };
}

export interface VideoShareOperation<T extends object> {
  readonly id: number;
  readonly video: T;
  readonly productionProjectId: string;
  readonly activeProjectId: string;
}

/** Guards asynchronous share/download completions against project and component lifecycle changes. */
export class VideoShareOperationGate<T extends object> {
  private mounted = false;
  private currentVideo: T | null = null;
  private productionProjectId = '';
  private activeProjectId = '';
  private nextId = 0;
  private activeOperation: VideoShareOperation<T> | null = null;

  get isMounted(): boolean { return this.mounted; }

  setMounted(mounted: boolean): void {
    this.mounted = mounted;
    if (!mounted) {
      this.currentVideo = null;
      this.productionProjectId = '';
      this.activeProjectId = '';
      // Do not release an in-flight operation here. The native share Promise
      // may still be pending in Safari; only its eventual finally/finish may
      // release the module-level lease. This also survives StrictMode remounts.
    }
  }

  updateCurrent(video: T | null, productionProjectId: string, activeProjectId: string): void {
    this.currentVideo = video;
    this.productionProjectId = productionProjectId;
    this.activeProjectId = activeProjectId;
  }

  begin(video: T, productionProjectId: string, activeProjectId: string): VideoShareOperation<T> | null {
    if (!this.mounted || this.activeOperation || activeShareLease) return null;
    if (this.currentVideo !== video || this.productionProjectId !== productionProjectId || this.activeProjectId !== activeProjectId) return null;
    const operation = Object.freeze({ id: ++this.nextId, video, productionProjectId, activeProjectId });
    this.activeOperation = operation;
    activeShareLease = operation;
    notifyShareLeaseListeners();
    return operation;
  }

  isCurrent(operation: VideoShareOperation<T>): boolean {
    return this.mounted && this.activeOperation === operation
      && this.currentVideo === operation.video
      && this.productionProjectId === operation.productionProjectId
      && this.activeProjectId === operation.activeProjectId;
  }

  /** Returns true only when this exact operation released the active single-flight slot. */
  finish(operation: VideoShareOperation<T>): boolean {
    if (this.activeOperation !== operation) return false;
    this.activeOperation = null;
    if (activeShareLease === operation) {
      activeShareLease = null;
      notifyShareLeaseListeners();
    }
    return true;
  }
}

/** DOMException is not guaranteed to inherit from Error in every WebKit wrapper. */
export function isVideoShareAbort(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError');
}

/** Abort an in-flight Film Director render when the user explicitly switches projects. */
export function abortProductionOnProjectSwitch(
  currentProjectId: string,
  nextProjectId: string,
  controller: AbortController | null,
): boolean {
  if (currentProjectId === nextProjectId || !controller || controller.signal.aborted) return false;
  controller.abort(new DOMException('Projekt wurde während der ZERO-Produktion gewechselt.', 'AbortError'));
  return true;
}

/** A new render may replace only an absent or already-aborted production owner. */
export function canStartVideoProduction(active: AbortController | null): boolean {
  return active === null || active.signal.aborted;
}

/** A stale finally block may clear only the controller instance it created. */
export function clearVideoProductionController(
  current: AbortController | null,
  completed: AbortController,
): AbortController | null {
  return current === completed ? null : current;
}
/** A browser anchor click or new-tab request cannot prove the OS received a
 * file. Retain the original validated Blob until explicit release or native
 * share handoff. This does not claim that native share saved the file. */
export function shouldReleaseVideoAfterHandoff(action: 'shared' | 'download-requested' | 'opened' | 'share-unavailable'): boolean {
  return action === 'shared';
}
