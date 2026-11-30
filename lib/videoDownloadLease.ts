export interface DownloadLeaseLifecycle {
  now: () => number;
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (timerId: number) => void;
  document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

function defaultLifecycle(): DownloadLeaseLifecycle {
  return {
    now: () => Date.now(),
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (timerId) => window.clearTimeout(timerId),
    document,
    window,
  };
}

/**
 * Keeps a download Blob URL alive for a grace period of active, visible time.
 * Browsers expose no reliable event confirming that a download has finished.
 * Hidden/pagehide time is excluded; visibility/pageshow resumes the remaining
 * lease instead of consuming it while Safari is suspended or in the BFCache.
 */
export function scheduleDownloadUrlRevocation(
  url: string,
  delayMs = 60_000,
  lifecycle: DownloadLeaseLifecycle = defaultLifecycle(),
): void {
  let remainingMs = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
  let timerId: number | null = null;
  let timerStartedAt: number | null = null;
  let timerGeneration = 0;
  let revoked = false;
  let pageHidden = false;

  let listenerCleanupInProgress = false;
  let visibilityListenerRemoved = false;
  let pageshowListenerRemoved = false;
  let pagehideListenerRemoved = false;
  const removeListeners = () => {
    // removeEventListener is host code too: it may synchronously dispatch
    // lifecycle events. Do not recursively enter the same cleanup sequence.
    if (listenerCleanupInProgress) return;
    listenerCleanupInProgress = true;
    try {
      if (!visibilityListenerRemoved) {
        try {
          lifecycle.document?.removeEventListener('visibilitychange', onVisibilityChange);
          visibilityListenerRemoved = true;
        } catch { /* a later terminal lifecycle event retries */ }
      }
      if (!pageshowListenerRemoved) {
        try {
          lifecycle.window?.removeEventListener('pageshow', onPageShow);
          pageshowListenerRemoved = true;
        } catch { /* a later terminal lifecycle event retries */ }
      }
      if (!pagehideListenerRemoved) {
        try {
          lifecycle.window?.removeEventListener('pagehide', onPageHide);
          pagehideListenerRemoved = true;
        } catch { /* a later terminal lifecycle event retries */ }
      }
    } finally {
      listenerCleanupInProgress = false;
    }
  };

  const clearTimer = () => {
    timerGeneration += 1;
    if (timerId !== null) {
      try { lifecycle.clearTimeout(timerId); } catch { /* stale callback is invalidated by generation */ }
    }
    timerId = null;
    if (timerStartedAt !== null) {
      const elapsed = Math.max(0, lifecycle.now() - timerStartedAt);
      remainingMs = Math.max(0, remainingMs - elapsed);
    }
    timerStartedAt = null;
  };

  const revokeOnce = () => {
    if (revoked) return;
    revoked = true;
    clearTimer();
    removeListeners();
    try { URL.revokeObjectURL(url); } catch { /* browser may already have discarded it */ }
  };

  // Reserve ownership before calling the host: a scheduler may re-enter
  // lifecycle handlers or invoke the callback synchronously before returning.
  let timerSchedulingGeneration: number | null = null;
  const arm = () => {
    if (revoked || pageHidden || lifecycle.document?.visibilityState === 'hidden' ||
        timerId !== null || timerSchedulingGeneration !== null) return;
    if (remainingMs <= 0) { revokeOnce(); return; }
    const generation = ++timerGeneration;
    const startedAt = lifecycle.now();
    timerSchedulingGeneration = generation;
    timerStartedAt = startedAt;
    let scheduledId: number | null = null;
    let callbackRan = false;
    try {
      const returnedId = lifecycle.setTimeout(() => {
        const ownsReservation = scheduledId === null
          ? timerSchedulingGeneration === generation
          : timerId === scheduledId;
        if (revoked || generation !== timerGeneration || !ownsReservation) return;
        callbackRan = true;
        timerSchedulingGeneration = null;
        timerId = null;
        timerStartedAt = null;
        // Consume this generation before invoking any host-observable getter.
        // Re-entrant lifecycle handlers can now establish a newer owner, while
        // this callback is permanently unable to arm over it on return.
        const callbackGeneration = ++timerGeneration;
        const elapsed = Math.max(0, lifecycle.now() - startedAt);
        if (callbackGeneration !== timerGeneration || revoked) return;
        remainingMs = Math.max(0, remainingMs - elapsed);
        const hidden = lifecycle.document?.visibilityState === 'hidden';
        if (callbackGeneration !== timerGeneration || revoked) return;
        if (hidden) return;
        if (remainingMs <= 0) revokeOnce();
        else arm();
      }, remainingMs);
      scheduledId = returnedId;
      if (callbackRan || revoked || generation !== timerGeneration ||
          timerSchedulingGeneration !== generation) {
        try { lifecycle.clearTimeout(returnedId); } catch { /* generation stays invalid */ }
        return;
      }
      timerSchedulingGeneration = null;
      timerId = returnedId;
      timerStartedAt = startedAt;
    } catch {
      if (generation === timerGeneration && timerSchedulingGeneration === generation) {
        timerSchedulingGeneration = null;
        timerId = null;
        timerStartedAt = null;
        timerGeneration += 1;
      }
    }
  };

  function onVisibilityChange() {
    if (revoked) { removeListeners(); return; }
    if (lifecycle.document?.visibilityState === 'hidden') clearTimer();
    else arm();
  }

  function onPageShow() {
    if (revoked) { removeListeners(); return; }
    pageHidden = false;
    arm();
  }

  function onPageHide() {
    if (revoked) { removeListeners(); return; }
    pageHidden = true;
    clearTimer();
  }

  try { lifecycle.document?.addEventListener('visibilitychange', onVisibilityChange); } catch { /* timers still provide cleanup */ }
  try { lifecycle.window?.addEventListener('pageshow', onPageShow); } catch { /* visibility event may still resume */ }
  try { lifecycle.window?.addEventListener('pagehide', onPageHide); } catch { /* visibility event may still pause */ }
  arm();
}
