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
 * Keeps a download Blob URL alive for a grace period after anchor.click().
 * Browsers expose no reliable event confirming that a download has finished.
 * Background/pagehide pauses cleanup; a visible/pageshow lifecycle resumes it.
 */
export function scheduleDownloadUrlRevocation(
  url: string,
  delayMs = 60_000,
  lifecycle: DownloadLeaseLifecycle = defaultLifecycle(),
): void {
  const deadline = lifecycle.now() + Math.max(0, delayMs);
  let timerId: number | null = null;
  let revoked = false;

  const removeListeners = () => {
    try { lifecycle.document?.removeEventListener('visibilitychange', onVisibilityChange); } catch { /* URL revocation must still proceed */ }
    try { lifecycle.window?.removeEventListener('pageshow', onPageShow); } catch { /* URL revocation must still proceed */ }
    try { lifecycle.window?.removeEventListener('pagehide', onPageHide); } catch { /* URL revocation must still proceed */ }
  };

  const revokeOnce = () => {
    if (revoked) return;
    revoked = true;
    if (timerId !== null) { try { lifecycle.clearTimeout(timerId); } catch { /* continue with URL release */ } }
    timerId = null;
    removeListeners();
    try { URL.revokeObjectURL(url); } catch { /* browser may already have discarded it */ }
  };

  const arm = () => {
    if (revoked || lifecycle.document?.visibilityState === 'hidden') return;
    const remaining = deadline - lifecycle.now();
    if (remaining <= 0) {
      revokeOnce();
      return;
    }
    if (timerId !== null) lifecycle.clearTimeout(timerId);
    try {
      timerId = lifecycle.setTimeout(() => {
        timerId = null;
        // Do not revoke while Safari is backgrounded: its download handling may
        // be suspended too. The next visible/pageshow event checks the deadline.
        if (lifecycle.document?.visibilityState === 'hidden') return;
        try { arm(); } catch { /* retain until the document is discarded if timers fail */ }
      }, remaining);
    } catch {
      // A timer failure must not revoke a possibly active download too early.
      // Keep lifecycle listeners so a later pageshow/visibility event can retry.
      timerId = null;
    }
  };

  function onVisibilityChange() {
    if (lifecycle.document?.visibilityState === 'visible') {
      try { arm(); } catch { /* keep the URL until a later lifecycle event */ }
    }
  }

  function onPageShow() {
    try { arm(); } catch { /* keep the URL until a later lifecycle event */ }
  }

  function onPageHide() {
    // A pagehide can enter the back/forward cache or precede a download handoff.
    // Keep the URL; pageshow resumes the remaining lease if this document returns.
    if (timerId !== null) lifecycle.clearTimeout(timerId);
    timerId = null;
  }

  lifecycle.document?.addEventListener('visibilitychange', onVisibilityChange);
  lifecycle.window?.addEventListener('pageshow', onPageShow);
  lifecycle.window?.addEventListener('pagehide', onPageHide);
  try { arm(); } catch { /* do not revoke a URL when the browser timer is unavailable */ }
}
