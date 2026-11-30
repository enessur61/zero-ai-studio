import assert from 'node:assert/strict';
import { scheduleDownloadUrlRevocation, type DownloadLeaseLifecycle } from '../lib/videoDownloadLease.ts';

class FakeTarget {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | (() => void)) {
    const callback = typeof listener === 'function' ? listener as () => void : () => listener.handleEvent(new Event(type));
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(callback);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | (() => void)) {
    const callback = typeof listener === 'function' ? listener as () => void : () => listener.handleEvent(new Event(type));
    this.listeners.get(type)?.delete(callback);
  }
  dispatch(type: string) { for (const listener of [...(this.listeners.get(type) ?? [])]) listener(); }
}

function makeLifecycle() {
  let now = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const documentTarget = new FakeTarget() as FakeTarget & { visibilityState: DocumentVisibilityState };
  documentTarget.visibilityState = 'visible';
  const windowTarget = new FakeTarget();
  const lifecycle: DownloadLeaseLifecycle = {
    now: () => now,
    setTimeout: (callback, delayMs) => {
      const id = ++nextId;
      timers.set(id, { at: now + delayMs, callback });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    document: documentTarget as unknown as DownloadLeaseLifecycle['document'],
    window: windowTarget as unknown as DownloadLeaseLifecycle['window'],
  };
  const advance = (ms: number, runTimers = true) => {
    now += ms;
    if (!runTimers) return;
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
          progressed = true;
        }
      }
    }
  };
  return { lifecycle, documentTarget, windowTarget, advance, timers };
}

const originalRevoke = URL.revokeObjectURL;
const revoked: string[] = [];
URL.revokeObjectURL = (url: string) => { revoked.push(url); };
try {
  // A backgrounded Safari tab may not run its 60-second timer. Do not revoke
  // while hidden; revoke on return once the absolute grace deadline elapsed.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:hidden', 60_000, fake.lifecycle);
    fake.documentTarget.visibilityState = 'hidden';
    fake.advance(60_000);
    assert.equal(revoked.includes('blob:hidden'), false, 'hidden timer callback must retain the download URL');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(revoked.filter((url) => url === 'blob:hidden').length, 1, 'visible transition reaps an expired URL');
  }

  // pagehide may enter the back/forward cache. Preserve the URL until pageshow,
  // then apply the elapsed deadline instead of revoking during pagehide.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:bfcache', 60_000, fake.lifecycle);
    fake.windowTarget.dispatch('pagehide');
    fake.advance(90_000);
    assert.equal(revoked.includes('blob:bfcache'), false, 'pagehide alone must not revoke a download URL');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(revoked.filter((url) => url === 'blob:bfcache').length, 1);
  }

  // Simulate timer throttling: wall time passes but callback is delayed. A
  // visibility event checks the absolute deadline and avoids an extra 60s wait.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:throttled', 60_000, fake.lifecycle);
    fake.advance(75_000, false);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(revoked.filter((url) => url === 'blob:throttled').length, 1);
  }

  // Duplicate/late timer callbacks and repeated exports are independently
  // idempotent; one export cannot revoke another export's URL.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:one', 60_000, fake.lifecycle);
    const firstTimer = [...fake.timers.values()][0].callback;
    fake.advance(10_000);
    scheduleDownloadUrlRevocation('blob:two', 60_000, fake.lifecycle);
    fake.advance(50_000);
    assert.equal(revoked.filter((url) => url === 'blob:one').length, 1);
    assert.equal(revoked.includes('blob:two'), false);
    firstTimer();
    assert.equal(revoked.filter((url) => url === 'blob:one').length, 1, 'duplicate callback cannot double-revoke');
    fake.advance(10_000);
    assert.equal(revoked.filter((url) => url === 'blob:two').length, 1);
  }

  console.log('videoDownloadLease: background timer throttling, pagehide/pageshow, visibility resume, duplicate callbacks and repeated exports passed');
} finally {
  URL.revokeObjectURL = originalRevoke;
}
