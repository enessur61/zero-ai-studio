import { awaitProviderResponse, discardProviderResponse, readProviderMedia } from '../src/zero/core/providerStream.ts';

export type ProjectVideoRecoveryState = 'ready' | 'offline' | 'session-expired' | 'missing' | 'error';

export type RecoveryFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export type ProjectVideoMediaFailure = 'network' | 'decode' | 'unsupported' | 'aborted' | 'unknown';

export function classifyProjectVideoMediaError(code: number | null | undefined): ProjectVideoMediaFailure {
  if (code === 2) return 'network';
  if (code === 3) return 'decode';
  if (code === 4) return 'unsupported';
  if (code === 1) return 'aborted';
  return 'unknown';
}

export async function probeProjectVideoAccess(
  url: string,
  fetcher: RecoveryFetch = fetch,
  signal?: AbortSignal,
  verifyRange = true,
): Promise<ProjectVideoRecoveryState> {
  const active = signal ?? AbortSignal.timeout(8000);
  try {
    const auth = await awaitProviderResponse(() => fetcher('/api/auth/status', {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json' }, signal: active,
    }), active);
    if (!auth.ok) {
      discardProviderResponse(auth);
      return auth.status === 401 || auth.status === 403 ? 'session-expired' : 'error';
    }
    const authBody = await readProviderMedia(auth, active, {
      maxBytes: 64 * 1024, mimeType: 'application/json',
      missingMessage: 'Missing authentication status', oversizeMessage: 'Oversized authentication status',
    });
    const authPayload = JSON.parse(await authBody.text()) as { authenticated?: unknown } | null;
    active.throwIfAborted();
    if (authPayload?.authenticated !== true) return 'session-expired';
    if (!verifyRange) return 'ready';

    const response = await awaitProviderResponse(() => fetcher(url, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { Range: 'bytes=0-0' }, signal: active,
    }), active);
    const total = Number(/^bytes 0-0\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1]);
    const validRange = response.status === 206 && Number.isSafeInteger(total) && total > 0 &&
      response.headers.get('content-length') === '1' && response.headers.get('accept-ranges')?.toLowerCase() === 'bytes';
    if (!validRange) {
      discardProviderResponse(response);
      if (response.status === 401 || response.status === 403) return 'session-expired';
      if (response.status === 404 || response.status === 410) return 'missing';
      return 'error';
    }
    const byte = await readProviderMedia(response, active, {
      maxBytes: 1, mimeType: 'application/octet-stream',
      missingMessage: 'Missing range byte', oversizeMessage: 'Oversized range response',
    });
    active.throwIfAborted();
    return byte.size === 1 ? 'ready' : 'error';
  } catch (error) {
    return !active.aborted && error instanceof TypeError ? 'offline' : 'error';
  }
}

export interface ProjectVideoRecoveryOptions {
  url: string;
  onState: (state: ProjectVideoRecoveryState) => void;
  onResume: () => void;
  onMediaFailure?: (failure: ProjectVideoMediaFailure) => void;
  getMediaErrorCode?: () => number | null | undefined;
  fetcher?: RecoveryFetch;
  windowTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  documentTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  mediaTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  isVisible?: () => boolean;
  /** Already downloaded immutable media does not depend on range requests. */
  localSource?: boolean;
  probeTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

export function watchProjectVideoRecovery(options: ProjectVideoRecoveryOptions): () => void {
  const windowTarget = options.windowTarget ?? window;
  const documentTarget = options.documentTarget ?? document;
  const mediaTarget = options.mediaTarget;
  const isVisible = options.isVisible ?? (() => document.visibilityState !== 'hidden');
  const timeoutMs = Math.max(250, options.probeTimeoutMs ?? 8000);
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const retryBaseDelayMs = Math.max(50, options.retryBaseDelayMs ?? 500);
  let disposed = false;
  let offline = false;
  let pageHidden = false;
  let decoderBlocked = false;
  let generation = 0;
  let interrupted = false;
  let checking = false;
  let retryRequested = false;
  let retryAttempts = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let activeController: AbortController | undefined;

  const canCheck = () => !disposed && !offline && !pageHidden && isVisible();
  const clearRetry = () => {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
  };
  // Lifecycle invalidation differs from a timeout: an invalidated response must
  // never publish, even if an embedded browser ignores AbortSignal.
  const invalidateCheck = () => {
    generation++;
    retryRequested = false;
    clearRetry();
    retryAttempts = 0;
    activeController?.abort();
  };
  const scheduleRetry = () => {
    if (!canCheck() || decoderBlocked || retryTimer !== undefined || retryAttempts >= maxRetries) return;
    const delay = Math.min(4000, retryBaseDelayMs * (2 ** retryAttempts));
    retryAttempts += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void check();
    }, delay);
  };

  const check = async () => {
    if (!canCheck()) return;
    if (checking) {
      retryRequested = true;
      return;
    }
    checking = true;
    const ownGeneration = generation;
    const controller = new AbortController();
    activeController = controller;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const state = await probeProjectVideoAccess(options.url, options.fetcher, controller.signal, !options.localSource && !decoderBlocked);
      if (ownGeneration !== generation || !canCheck()) return;
      // A healthy auth response is not proof that a failed decoder recovered.
      options.onState(state === 'ready' && decoderBlocked ? 'error' : state);
      if (ownGeneration !== generation || !canCheck()) return;
      if (state === 'offline' || state === 'error') {
        interrupted = true;
        scheduleRetry();
      } else if (state === 'session-expired' || state === 'missing') {
        interrupted = state === 'session-expired';
        clearRetry();
        retryAttempts = 0;
      } else if (state === 'ready') {
        clearRetry();
        retryAttempts = 0;
        if (interrupted && !decoderBlocked) {
          interrupted = false;
          options.onResume();
        }
      }
    } finally {
      clearTimeout(timeout);
      if (activeController === controller) activeController = undefined;
      checking = false;
      if (retryRequested && canCheck()) {
        retryRequested = false;
        clearRetry();
        retryAttempts = 0;
        void check();
      }
    }
  };

  const markBackgrounded = () => {
    interrupted = true;
    invalidateCheck();
  };
  const markOffline = () => {
    offline = true;
    interrupted = true;
    invalidateCheck();
    options.onState('offline');
  };
  const onMediaError = () => {
    const failure = classifyProjectVideoMediaError(options.getMediaErrorCode?.());
    options.onMediaFailure?.(failure);
    if (disposed || failure === 'aborted') return;
    if (failure === 'network' && !decoderBlocked) {
      interrupted = true;
      void check();
    } else {
      decoderBlocked = true;
      interrupted = false;
      invalidateCheck();
      options.onState('error');
    }
  };
  const resumeIfVisible = () => {
    if (!canCheck()) return;
    clearRetry();
    retryAttempts = 0;
    void check();
  };
  const onOnline = () => { offline = false; resumeIfVisible(); };
  const onPageShow = () => { pageHidden = false; resumeIfVisible(); };
  const onPageHide = () => { pageHidden = true; markBackgrounded(); };
  const onVisibilityChange = () => {
    if (isVisible()) { pageHidden = false; resumeIfVisible(); }
    else markBackgrounded();
  };
  const onMediaLoaded = () => {
    if (!decoderBlocked) return;
    decoderBlocked = false;
    interrupted = false;
    invalidateCheck();
    resumeIfVisible();
  };

  windowTarget.addEventListener('online', onOnline);
  windowTarget.addEventListener('offline', markOffline);
  windowTarget.addEventListener('focus', resumeIfVisible);
  windowTarget.addEventListener('pageshow', onPageShow);
  windowTarget.addEventListener('pagehide', onPageHide);
  documentTarget.addEventListener('visibilitychange', onVisibilityChange);
  mediaTarget?.addEventListener('error', onMediaError);
  mediaTarget?.addEventListener('loadeddata', onMediaLoaded);
  void check();

  return () => {
    disposed = true;
    clearRetry();
    activeController?.abort();
    windowTarget.removeEventListener('online', onOnline);
    windowTarget.removeEventListener('offline', markOffline);
    windowTarget.removeEventListener('focus', resumeIfVisible);
    windowTarget.removeEventListener('pageshow', onPageShow);
    windowTarget.removeEventListener('pagehide', onPageHide);
    documentTarget.removeEventListener('visibilitychange', onVisibilityChange);
    mediaTarget?.removeEventListener('error', onMediaError);
    mediaTarget?.removeEventListener('loadeddata', onMediaLoaded);
  };
}
