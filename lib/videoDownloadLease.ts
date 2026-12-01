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
  let listenerCleanupRetryInProgress = false;
  let listenerRegistrationDepth = 0;
  let listenerCleanupRequested = false;

  // visibilityState is a host getter: it may throw or synchronously dispatch
  // lifecycle events. Unknown visibility pauses progress until a later event
  // can provide a reliable state.
  let clockReadInProgress = false;
  let armRequestedWhileClockRead = false;
  let timerClearInProgress = false;
  const readClock = (): number => {
    if (clockReadInProgress) throw new Error('re-entrant lifecycle clock read');
    clockReadInProgress = true;
    try { return lifecycle.now(); }
    finally { clockReadInProgress = false; }
  };

  let visibilityReadInProgress = false;
  let armRequestedWhileVisibilityRead = false;
  let armRequestedByPageShowWhileVisibilityRead = false;
  const readVisibilityState = (): DocumentVisibilityState | null => {
    if (!lifecycle.document) return 'visible';
    // A getter may dispatch an event whose handler reads visibilityState again.
    // Treat that nested read as unknown instead of recursively entering host code.
    if (visibilityReadInProgress) return null;
    visibilityReadInProgress = true;
    try { return lifecycle.document.visibilityState; }
    catch { return null; }
    finally {
      visibilityReadInProgress = false;
      // A nested pageshow/visibility event can request a resume while the
      // host getter is still executing. Drain that request only after the
      // outer read has completed, otherwise a transient null observation
      // could strand the lease with no timer and no future lifecycle event.
      if (armRequestedWhileVisibilityRead) {
        armRequestedWhileVisibilityRead = false;
        const resumedByPageShow = armRequestedByPageShowWhileVisibilityRead;
        armRequestedByPageShowWhileVisibilityRead = false;
        // pageshow is itself a reliable resume signal. Avoid a second
        // visibilityState getter call here: hostile getters may re-enter on
        // every read, and the just-completed read may have thrown.
        if (resumedByPageShow && !revoked && !pageHidden &&
            timerId === null && timerSchedulingGeneration === null) arm(true);
      }
    }
  };
  let visibilityListenerRemoved = false;
  let pageshowListenerRemoved = false;
  let pagehideListenerRemoved = false;
  const removeListeners = () => {
    // addEventListener may synchronously dispatch an event which revokes the
    // URL before the host has finished attaching the listener. Defer cleanup
    // until that host call returns, otherwise the listener can be attached
    // after its only removal attempt.
    if (listenerRegistrationDepth > 0) {
      listenerCleanupRequested = true;
      return;
    }
    // removeEventListener is host code too: it may synchronously dispatch
    // lifecycle events. Do not recursively enter the same cleanup sequence.
    if (listenerCleanupInProgress) {
      listenerCleanupRequested = true;
      return;
    }
    // Consume a deferred retry when a fresh cleanup pass starts. A nested
    // lifecycle event during this pass may request one further attempt.
    listenerCleanupRequested = false;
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
      // If a terminal event arrived while host removal was in progress, retry
      // once after the host call unwinds. Bound this drain: a hostile host that
      // dispatches on every failed removal must wait for the next real event.
      if (listenerCleanupRequested && !listenerCleanupRetryInProgress) {
        listenerCleanupRequested = false;
        listenerCleanupRetryInProgress = true;
        try { removeListeners(); }
        finally { listenerCleanupRetryInProgress = false; }
      }
    }
  };

  const clearTimer = () => {
    if (timerClearInProgress) return;
    timerClearInProgress = true;
    const ownedTimerId = timerId;
    const ownedStartedAt = timerStartedAt;
    // Publish loss of the old owner before entering clearTimeout/now host code.
    timerGeneration += 1;
    // Invalidate a reservation whose setTimeout/now host call has not
    // returned yet; its caller will observe the generation mismatch.
    timerSchedulingGeneration = null;
    timerStartedAt = null;
    let hostTimerCleared = ownedTimerId === null;
    try {
      if (ownedTimerId !== null) {
        try {
          lifecycle.clearTimeout(ownedTimerId);
          hostTimerCleared = true;
        } catch {
          // Keep the old id as an ownership barrier. If the host failed to
          // cancel it, its eventual stale callback must retire that barrier
          // before a replacement timer can be scheduled.
        }
      }
      if (hostTimerCleared && timerId === ownedTimerId) timerId = null;
      if (ownedStartedAt !== null) {
        let currentTime: number;
        try { currentTime = readClock(); }
        catch { currentTime = ownedStartedAt; }
        remainingMs = Math.max(0, remainingMs - Math.max(0, currentTime - ownedStartedAt));
      }
    } finally {
      timerClearInProgress = false;
    }
    if (armRequestedWhileClockRead) {
      armRequestedWhileClockRead = false;
      if (!revoked && !pageHidden && timerId === null && timerSchedulingGeneration === null) arm();
    }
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
  const arm = (visibilityAlreadyConfirmed = false) => {
    if (visibilityReadInProgress) {
      armRequestedWhileVisibilityRead = true;
      return;
    }
    if (clockReadInProgress || timerClearInProgress) {
      armRequestedWhileClockRead = true;
      return;
    }
    if (revoked || pageHidden || timerId !== null || timerSchedulingGeneration !== null) return;
    if (!visibilityAlreadyConfirmed) {
      const visibilityState = readVisibilityState();
      // A nested getter callback may pause/resume the page. Only proceed when
      // the final observed state is visible and no nested callback owns a timer.
      if (revoked || pageHidden || visibilityState === null || visibilityState === 'hidden' ||
          timerId !== null || timerSchedulingGeneration !== null) return;
    }
    if (remainingMs <= 0) { revokeOnce(); return; }
    const generation = ++timerGeneration;
    // Reserve before now(): the injected host clock may synchronously dispatch
    // pagehide/pageshow. Nested arm requests are queued until this read returns.
    timerSchedulingGeneration = generation;
    let startedAt: number;
    try { startedAt = readClock(); }
    catch {
      if (timerSchedulingGeneration === generation) {
        timerSchedulingGeneration = null;
        timerGeneration += 1;
      }
      if (armRequestedWhileClockRead) {
        armRequestedWhileClockRead = false;
        if (!revoked && !pageHidden) arm();
      }
      return;
    }
    if (revoked || pageHidden || generation !== timerGeneration ||
        timerSchedulingGeneration !== generation) {
      if (armRequestedWhileClockRead) {
        armRequestedWhileClockRead = false;
        if (!revoked && !pageHidden) arm();
      }
      return;
    }
    timerStartedAt = startedAt;
    let scheduledId: number | null = null;
    let callbackRan = false;
    try {
      const returnedId = lifecycle.setTimeout(() => {
        const ownsReservation = scheduledId === null
          ? timerSchedulingGeneration === generation
          : timerId === scheduledId;
        if (revoked || !ownsReservation) return;
        if (generation !== timerGeneration) {
          // clearTimeout may fail, leaving the physical callback pending. It
          // is stale, but still owns the id barrier until it actually fires.
          // Retire that barrier once, then resume only if the page is active.
          if (scheduledId !== null && timerId === scheduledId) {
            timerId = null;
            timerStartedAt = null;
            if (!pageHidden) arm();
          }
          return;
        }
        callbackRan = true;
        timerSchedulingGeneration = null;
        timerId = null;
        timerStartedAt = null;
        // Consume this generation before invoking any host-observable getter.
        // Re-entrant lifecycle handlers can now establish a newer owner, while
        // this callback is permanently unable to arm over it on return.
        const callbackGeneration = ++timerGeneration;
        let callbackTime: number;
        try { callbackTime = readClock(); }
        catch { callbackTime = startedAt; }
        remainingMs = Math.max(0, remainingMs - Math.max(0, callbackTime - startedAt));
        if (callbackGeneration !== timerGeneration || revoked) {
          if (armRequestedWhileClockRead) {
            armRequestedWhileClockRead = false;
            if (!revoked && !pageHidden && timerId === null && timerSchedulingGeneration === null) arm();
          }
          return;
        }
        const visibilityState = readVisibilityState();
        if (callbackGeneration !== timerGeneration || revoked || visibilityState === null) return;
        if (visibilityState === 'hidden') return;
        if (remainingMs <= 0) revokeOnce();
        else arm();
      }, remainingMs);
      scheduledId = returnedId;
      if (callbackRan || revoked || generation !== timerGeneration ||
          timerSchedulingGeneration !== generation) {
        let hostTimerCleared = true;
        try { lifecycle.clearTimeout(returnedId); }
        catch { hostTimerCleared = false; }
        // pagehide may invalidate the scheduling reservation before the host
        // returns an id. If cancelling that late id also fails, retain it as
        // the same ownership barrier used by clearTimer().
        if (!hostTimerCleared && !revoked && timerId === null &&
            timerSchedulingGeneration === null) {
          timerId = returnedId;
          timerStartedAt = null;
        }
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
    const generationBeforeVisibilityRead = timerGeneration;
    const visibilityState = readVisibilityState();
    if (revoked) { removeListeners(); return; }
    // A nested lifecycle event supersedes this event's observation.
    if (generationBeforeVisibilityRead !== timerGeneration) {
      if (visibilityState === 'hidden') clearTimer();
      else if (visibilityState !== null && !pageHidden &&
          timerId === null && timerSchedulingGeneration === null) arm();
      return;
    }
    if (visibilityState === null || visibilityState === 'hidden') clearTimer();
    else arm();
  }

  function onPageShow() {
    if (revoked) { removeListeners(); return; }
    pageHidden = false;
    if (visibilityReadInProgress) {
      armRequestedWhileVisibilityRead = true;
      armRequestedByPageShowWhileVisibilityRead = true;
      return;
    }
    arm();
  }

  function onPageHide() {
    if (revoked) { removeListeners(); return; }
    pageHidden = true;
    clearTimer();
  }

  const addLifecycleListener = (
    target: Pick<EventTarget, 'addEventListener'> | undefined,
    type: string,
    listener: EventListener,
  ) => {
    if (revoked) return;
    listenerRegistrationDepth += 1;
    try {
      target?.addEventListener(type, listener);
    } catch { /* timers still provide cleanup; removal handles attach-then-throw hosts */ }
    finally {
      listenerRegistrationDepth -= 1;
      if (listenerRegistrationDepth === 0 && (listenerCleanupRequested || revoked)) {
        listenerCleanupRequested = false;
        removeListeners();
      }
    }
  };

  addLifecycleListener(lifecycle.document, 'visibilitychange', onVisibilityChange);
  if (!revoked) addLifecycleListener(lifecycle.window, 'pageshow', onPageShow);
  if (!revoked) addLifecycleListener(lifecycle.window, 'pagehide', onPageHide);
  arm();
}
