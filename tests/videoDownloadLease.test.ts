import assert from 'node:assert/strict';
import { scheduleDownloadUrlRevocation, type DownloadLeaseLifecycle } from '../lib/videoDownloadLease.ts';

class FakeTarget {
  private listeners = new Map<string, Set<() => void>>();
  private removeFailures = new Map<string, number>();
  private removeAttempts = new Map<string, number>();
  private addAttempts = new Map<string, number>();
  private addFailures = new Map<string, { phase: 'before' | 'after'; count: number }>();
  beforeAdd?: (type: string) => void;
  beforeRemove?: (type: string) => void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | (() => void)) {
    this.addAttempts.set(type, (this.addAttempts.get(type) ?? 0) + 1);
    this.beforeAdd?.(type);
    const plan = this.addFailures.get(type);
    if (plan?.phase === 'before' && plan.count > 0) {
      plan.count -= 1;
      if (plan.count === 0) this.addFailures.delete(type);
      throw new Error('synthetic addEventListener before-attach failure');
    }
    const callback = typeof listener === 'function' ? listener as () => void : () => listener.handleEvent(new Event(type));
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(callback);
    this.listeners.set(type, set);
    if (plan?.phase === 'after' && plan.count > 0) {
      plan.count -= 1;
      if (plan.count === 0) this.addFailures.delete(type);
      throw new Error('synthetic addEventListener after-attach failure');
    }
  }
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | (() => void)) {
    this.removeAttempts.set(type, (this.removeAttempts.get(type) ?? 0) + 1);
    this.beforeRemove?.(type);
    const failures = this.removeFailures.get(type) ?? 0;
    if (failures > 0) { this.removeFailures.set(type, failures - 1); throw new Error('synthetic removeEventListener failure'); }
    const callback = typeof listener === 'function' ? listener as () => void : () => listener.handleEvent(new Event(type));
    this.listeners.get(type)?.delete(callback);
  }
  dispatch(type: string) { for (const listener of [...(this.listeners.get(type) ?? [])]) listener(); }
  listenerCount(type: string) { return this.listeners.get(type)?.size ?? 0; }
  failAdd(type: string, phase: 'before' | 'after', count = 1) { this.addFailures.set(type, { phase, count }); }
  failRemove(type: string, count = 1) { this.removeFailures.set(type, count); }
  removeAttemptCount(type: string) { return this.removeAttempts.get(type) ?? 0; }
  addAttemptCount(type: string) { return this.addAttempts.get(type) ?? 0; }
}

function makeLifecycle() {
  let now = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const documentTarget = new FakeTarget() as FakeTarget & { visibilityState: DocumentVisibilityState };
  documentTarget.visibilityState = 'visible';
  const windowTarget = new FakeTarget();
  let failClearRemaining = 0;
  let clearAttempts = 0;
  const failClearIds = new Set<number>();
  let beforeSetTimeoutReturn: ((id: number) => void) | null = null;
  const lifecycle: DownloadLeaseLifecycle = {
    now: () => now,
    setTimeout: (callback, delayMs) => {
      const id = ++nextId;
      timers.set(id, { at: now + delayMs, callback });
      return id;
    },
    clearTimeout: (id) => { clearAttempts += 1; if (failClearIds.has(id) || failClearRemaining > 0) { if (failClearRemaining > 0) failClearRemaining -= 1; throw new Error('synthetic clearTimeout failure'); } timers.delete(id); },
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
  let failSchedulesRemaining = 0;
  let scheduleAttempts = 0;
  lifecycle.setTimeout = (callback, delayMs) => {
    scheduleAttempts += 1;
    if (failSchedulesRemaining > 0) { failSchedulesRemaining -= 1; throw new Error('synthetic timer scheduling failure'); }
    const id = ++nextId;
    timers.set(id, { at: now + delayMs, callback });
    beforeSetTimeoutReturn?.(id);
    return id;
  };
  return { lifecycle, documentTarget, windowTarget, advance, timers, failClearFor: (id: number) => failClearIds.add(id), setBeforeSetTimeoutReturn: (callback: ((id: number) => void) | null) => { beforeSetTimeoutReturn = callback; }, failNextSchedule: (count = 1) => { failSchedulesRemaining += count; }, getScheduleAttempts: () => scheduleAttempts, failNextClear: (count = 1) => { failClearRemaining += count; }, getClearAttempts: () => clearAttempts };
}

const originalRevoke = URL.revokeObjectURL;
const revoked: string[] = [];
URL.revokeObjectURL = (url: string) => { revoked.push(url); };
try {
  // Hidden wall time is excluded: only active, visible lease time counts.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:hidden', 60_000, fake.lifecycle);
    fake.advance(20_000, false);
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    fake.advance(90_000);
    assert.equal(revoked.includes('blob:hidden'), false, 'hidden time must not consume the lease');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    fake.advance(39_999);
    assert.equal(revoked.includes('blob:hidden'), false, 'remaining active time must be preserved on resume');
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:hidden').length, 1, 'URL revokes after the remaining visible time');
  }

  // pagehide pauses the active-time clock; pageshow resumes the remaining lease.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:bfcache', 60_000, fake.lifecycle);
    fake.advance(15_000, false);
    fake.windowTarget.dispatch('pagehide');
    fake.advance(90_000);
    assert.equal(revoked.includes('blob:bfcache'), false, 'pagehide must not consume the remaining lease');
    fake.windowTarget.dispatch('pageshow');
    fake.advance(44_999);
    assert.equal(revoked.includes('blob:bfcache'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:bfcache').length, 1);
  }

  // A visibility event alone must not resume a page frozen by pagehide.
  // Only pageshow proves that Safari restored the document from BFCache.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:pagehide-visibility-race', 60_000, fake.lifecycle);
    fake.advance(12_000, false);
    fake.windowTarget.dispatch('pagehide');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    fake.advance(90_000);
    assert.equal(revoked.includes('blob:pagehide-visibility-race'), false,
      'visibilitychange cannot resume a page while pagehide is still active');
    fake.windowTarget.dispatch('pageshow');
    fake.advance(47_999);
    assert.equal(revoked.includes('blob:pagehide-visibility-race'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:pagehide-visibility-race').length, 1,
      'pageshow resumes exactly the remaining visible lease time');
  }

  // Timer throttling while visible is reconciled against actual active elapsed time.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:throttled', 60_000, fake.lifecycle);
    fake.advance(75_000, false);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(revoked.filter((url) => url === 'blob:throttled').length, 1);
  }

  // A stale timer callback cannot revoke after a pause and resume has re-armed.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:stale', 10_000, fake.lifecycle);
    const staleCallback = [...fake.timers.values()][0].callback;
    fake.advance(2_000, false);
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    fake.advance(50_000, false);
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    staleCallback();
    assert.equal(revoked.includes('blob:stale'), false, 'stale timer callback is ignored');
    fake.advance(7_999);
    assert.equal(revoked.includes('blob:stale'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:stale').length, 1);
  }

  // Repeated BFCache cycles preserve only active visible time, and stale
  // callbacks from every prior generation remain inert after each resume.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:multi-bfcache', 60_000, fake.lifecycle);
    const first = [...fake.timers.values()][0].callback;
    fake.advance(8_000, false);
    fake.windowTarget.dispatch('pagehide');
    fake.advance(100_000);
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 0, 'visibilitychange cannot resume the first pagehide');
    fake.windowTarget.dispatch('pageshow');
    const second = [...fake.timers.values()][0].callback;
    assert.equal([...fake.timers.values()][0].at - 108_000, 52_000);
    fake.advance(7_000, false);
    fake.windowTarget.dispatch('pagehide');
    second();
    fake.advance(200_000);
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 0, 'a second visibility event still cannot bypass pagehide');
    fake.windowTarget.dispatch('pageshow');
    const third = [...fake.timers.values()][0].callback;
    first();
    second();
    assert.equal(fake.timers.size, 1, 'old callbacks cannot replace the third generation');
    fake.advance(44_999);
    assert.equal(revoked.includes('blob:multi-bfcache'), false);
    fake.advance(1);
    third();
    assert.equal(revoked.filter((url) => url === 'blob:multi-bfcache').length, 1,
      'two BFCache cycles consume 15 seconds and the final 45 seconds revoke once');
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0,
      'successful revocation removes all lifecycle listeners');
    first();
    second();
    third();
    assert.equal(revoked.filter((url) => url === 'blob:multi-bfcache').length, 1,
      'duplicate callbacks after listener cleanup cannot revoke twice');
  }

  // A timer scheduling failure retains the URL and listeners; the next
  // lifecycle event retries without inventing a cleanup timeout.
  {
    const fake = makeLifecycle();
    fake.failNextSchedule();
    scheduleDownloadUrlRevocation('blob:schedule-retry', 30_000, fake.lifecycle);
    assert.equal(fake.timers.size, 0, 'failed scheduling does not create a phantom timer');
    assert.equal(revoked.includes('blob:schedule-retry'), false, 'failed scheduling never prematurely revokes');
    fake.advance(90_000);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 1, 'visibility event retries timer scheduling');
    fake.advance(29_999);
    assert.equal(revoked.includes('blob:schedule-retry'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:schedule-retry').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
  }

  // Repeated setTimeout failures across initial arm, visible change and
  // pageshow retain the URL; only a later allowed event schedules one timer.
  {
    const fake = makeLifecycle();
    fake.failNextSchedule(3);
    const beforeAdds = {
      visibility: fake.documentTarget.addAttemptCount('visibilitychange'),
      pageshow: fake.windowTarget.addAttemptCount('pageshow'),
      pagehide: fake.windowTarget.addAttemptCount('pagehide'),
    };
    scheduleDownloadUrlRevocation('blob:repeated-schedule-failures', 30_000, fake.lifecycle);
    assert.equal(fake.getScheduleAttempts(), 1, 'initial scheduling attempt fails');
    assert.equal(fake.timers.size, 0);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.getScheduleAttempts(), 2, 'visible change retries once and fails');
    assert.equal(fake.timers.size, 0);
    fake.windowTarget.dispatch('pagehide');
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.getScheduleAttempts(), 2,
      'visibilitychange cannot retry while pagehide is outstanding');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(fake.getScheduleAttempts(), 3, 'pageshow retries and fails');
    assert.equal(fake.timers.size, 0);
    assert.equal(revoked.includes('blob:repeated-schedule-failures'), false);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.getScheduleAttempts(), 4, 'later visible event successfully retries');
    assert.equal(fake.timers.size, 1, 'only one timer exists after successful retry');
    fake.windowTarget.dispatch('pageshow');
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 1, 'repeated events cannot duplicate an active timer');
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), beforeAdds.visibility + 1);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), beforeAdds.pageshow + 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), beforeAdds.pagehide + 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 1);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1);
    fake.advance(29_999);
    assert.equal(revoked.includes('blob:repeated-schedule-failures'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:repeated-schedule-failures').length, 1);
    assert.equal(fake.timers.size, 0);
  }

  // clearTimeout throwing must still invalidate the old generation, account
  // elapsed visible time, and allow pageshow to resume without early revoke.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:clear-throws', 60_000, fake.lifecycle);
    const old = [...fake.timers.values()][0].callback;
    fake.advance(10_000, false);
    fake.failNextClear();
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.timers.size, 1, 'failed clearTimeout leaves only a physically pending stale callback');
    old();
    assert.equal(revoked.includes('blob:clear-throws'), false, 'generation invalidation blocks stale callback after clearTimeout throws');
    fake.advance(120_000);
    fake.windowTarget.dispatch('pageshow');
    assert.equal([...fake.timers.values()][0].at - 130_000, 50_000,
      'pageshow resumes the remaining active time after failed clearTimeout');
    fake.advance(49_999);
    assert.equal(revoked.includes('blob:clear-throws'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:clear-throws').length, 1);
  }

  // The same clearTimeout failure path is exercised through visibilitychange,
  // where a visible transition may resume (unlike pagehide, which needs pageshow).
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:visibility-clear-throws', 60_000, fake.lifecycle);
    const old = [...fake.timers.values()][0].callback;
    fake.advance(20_000, false);
    fake.documentTarget.visibilityState = 'hidden';
    fake.failNextClear();
    fake.documentTarget.dispatch('visibilitychange');
    old();
    assert.equal(revoked.includes('blob:visibility-clear-throws'), false,
      'stale callback cannot revoke after visibilitychange clearTimeout throws');
    fake.advance(100_000);
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal([...fake.timers.values()][0].at - 120_000, 40_000,
      'visible transition resumes only the 40 seconds remaining after clear failure');
    fake.advance(39_999);
    assert.equal(revoked.includes('blob:visibility-clear-throws'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:visibility-clear-throws').length, 1);
  }

  // Every removeEventListener is attempted independently. Failed removals
  // remain harmless after revocation and retry on subsequent lifecycle events.
  {
    const fake = makeLifecycle();
    fake.documentTarget.failRemove('visibilitychange', 2);
    fake.windowTarget.failRemove('pageshow', 1);
    scheduleDownloadUrlRevocation('blob:remove-throws', 5_000, fake.lifecycle);
    fake.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:remove-throws').length, 1);
    assert.equal(fake.documentTarget.removeAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide'), 1,
      'pagehide removal is attempted despite failures removing other listeners');
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 1);
    fake.documentTarget.dispatch('visibilitychange');
    fake.windowTarget.dispatch('pageshow');
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.documentTarget.removeAttemptCount('visibilitychange'), 3,
      'repeated removal failures are retried by residual listener callbacks');
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.timers.size, 0, 'revoked callbacks cannot schedule another timer');
    assert.equal(revoked.filter((url) => url === 'blob:remove-throws').length, 1,
      'listener retries cannot double-revoke');
  }

  // Duplicate/late timer callbacks and repeated exports are independently idempotent.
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

  // Early timer delivery plus repeated failed re-arms must preserve visible time.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:early-callback-retry', 60_000, fake.lifecycle);
    const [firstId, firstTimer] = [...fake.timers.entries()][0];
    fake.failNextSchedule(2);
    fake.advance(10_000, false);
    fake.timers.delete(firstId);
    firstTimer.callback();
    assert.equal(fake.getScheduleAttempts(), 2, 'early callback attempts one 50-second re-arm, which fails');
    assert.equal(fake.timers.size, 0);
    assert.equal(revoked.includes('blob:early-callback-retry'), false, 'early callback never revokes before expiry');
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.getScheduleAttempts(), 3, 'first lifecycle retry also fails');
    assert.equal(fake.timers.size, 0);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.getScheduleAttempts(), 4, 'later lifecycle event successfully schedules remaining visible time');
    assert.equal(fake.timers.size, 1, 'exactly one active timer is installed');
    const [activeId, activeTimer] = [...fake.timers.entries()][0];
    assert.equal(activeTimer.at - 10_000, 50_000, 'remaining lease equals 60 seconds minus 10 visible seconds');
    fake.documentTarget.dispatch('visibilitychange');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(fake.timers.size, 1, 'repeated events cannot duplicate the timer');
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 1);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1);
    fake.advance(49_999, false);
    assert.equal(revoked.includes('blob:early-callback-retry'), false, 'URL remains live one millisecond before expiry');
    fake.timers.delete(activeId);
    fake.advance(5_001, false);
    activeTimer.callback();
    assert.equal(revoked.filter((url) => url === 'blob:early-callback-retry').length, 1,
      'strongly delayed visible callback revokes once after actual remaining time elapses');
    firstTimer.callback();
    activeTimer.callback();
    assert.equal(revoked.filter((url) => url === 'blob:early-callback-retry').length, 1,
      'late and duplicate callbacks after release are inert');
    assert.equal(fake.timers.size, 0);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
  }

  // A callback delivered late while still visible revokes immediately.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:late-visible-callback', 10_000, fake.lifecycle);
    const [id, timer] = [...fake.timers.entries()][0];
    fake.advance(15_000, false);
    fake.timers.delete(id);
    timer.callback();
    assert.equal(revoked.filter((url) => url === 'blob:late-visible-callback').length, 1,
      'late callback after the full visible lease revokes immediately');
    timer.callback();
    assert.equal(revoked.filter((url) => url === 'blob:late-visible-callback').length, 1,
      'duplicate callback after release cannot revoke twice');
  }

  // Callback just before visibility becomes hidden: charge visible time once,
  // then invalidate the re-armed generation from the lifecycle handler.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:before-hidden-race', 60_000, fake.lifecycle);
    const [firstId, first] = [...fake.timers.entries()][0];
    fake.advance(10_000, false);
    fake.timers.delete(firstId);
    first.callback();
    const rearmed = [...fake.timers.entries()][0];
    assert.equal(rearmed[1].at - 10_000, 50_000);
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 0, 'hidden transition cancels the just-rearmed generation');
    first.callback();
    fake.advance(90_000);
    assert.equal(revoked.includes('blob:before-hidden-race'), false, 'hidden wall time is excluded');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    const resumed = [...fake.timers.values()][0];
    assert.equal(resumed.at - 100_000, 50_000, 'resume preserves the remaining 50 visible seconds');
    fake.advance(49_999);
    assert.equal(revoked.includes('blob:before-hidden-race'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:before-hidden-race').length, 1);
    rearmed[1].callback();
    assert.equal(revoked.filter((url) => url === 'blob:before-hidden-race').length, 1);
  }

  // Callback runs re-entrantly during visibilitychange, before the lease's
  // listener. The already-hidden document prevents it from re-arming.
  {
    const fake = makeLifecycle();
    let callback: (() => void) | null = null;
    let timerId: number | null = null;
    fake.documentTarget.addEventListener('visibilitychange', () => {
      fake.documentTarget.visibilityState = 'hidden';
      if (timerId !== null) fake.timers.delete(timerId);
      callback?.();
    });
    scheduleDownloadUrlRevocation('blob:during-hidden-race', 60_000, fake.lifecycle);
    const first = [...fake.timers.entries()][0];
    timerId = first[0];
    callback = first[1].callback;
    fake.advance(12_000, false);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 0, 'pre-handler callback sees hidden and leaves no timer');
    callback();
    fake.advance(90_000);
    assert.equal(revoked.includes('blob:during-hidden-race'), false);
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    const resumed = [...fake.timers.values()][0];
    assert.equal(resumed.at - 102_000, 48_000, 'only 12 visible seconds were consumed');
    callback();
    fake.advance(47_999);
    assert.equal(revoked.includes('blob:during-hidden-race'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:during-hidden-race').length, 1);
  }

  // A pagehide listener registered before the lease invokes the timer callback
  // before onPageHide. Each early callback re-arms, then pagehide invalidates
  // that generation. Two BFCache cycles retain only visible elapsed time.
  {
    const fake = makeLifecycle();
    let callback: (() => void) | null = null;
    let callbackId: number | null = null;
    const displacedCallbacks: Array<() => void> = [];
    fake.windowTarget.addEventListener('pagehide', () => {
      if (callbackId !== null) fake.timers.delete(callbackId);
      callback?.();
      const rearmed = [...fake.timers.entries()][0];
      if (rearmed) displacedCallbacks.push(rearmed[1].callback);
    });
    scheduleDownloadUrlRevocation('blob:pagehide-handler-race', 60_000, fake.lifecycle);
    let active = [...fake.timers.entries()][0];
    callbackId = active[0];
    callback = active[1].callback;
    fake.advance(15_000, false);
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.timers.size, 0, 'pagehide clears the timer re-armed by the earlier listener');
    fake.advance(120_000);
    fake.windowTarget.dispatch('pageshow');
    active = [...fake.timers.entries()][0];
    assert.equal(active[1].at - 135_000, 45_000, 'first pageshow resumes 45 seconds');
    const firstResume = active[1].callback;
    callbackId = active[0];
    callback = firstResume;
    fake.advance(5_000, false);
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.timers.size, 0, 'second pagehide also invalidates its re-armed generation');
    fake.advance(180_000);
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 0, 'visibilitychange cannot bypass either pagehide');
    fake.windowTarget.dispatch('pageshow');
    active = [...fake.timers.entries()][0];
    assert.equal(active[1].at - 320_000, 40_000, 'second pageshow resumes exactly 40 seconds');
    for (const stale of displacedCallbacks) stale();
    firstResume();
    callback?.();
    assert.equal(fake.timers.size, 1, 'earlier generations cannot replace the resumed timer');
    fake.advance(39_999);
    assert.equal(revoked.includes('blob:pagehide-handler-race'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:pagehide-handler-race').length, 1);
    for (const stale of displacedCallbacks) stale();
    assert.equal(revoked.filter((url) => url === 'blob:pagehide-handler-race').length, 1);
  }

  // A strongly delayed callback that has already exceeded its visible lease
  // may revoke immediately even when pagehide dispatches before its handler.
  {
    const fake = makeLifecycle();
    let callback: (() => void) | null = null;
    fake.windowTarget.addEventListener('pagehide', () => callback?.());
    scheduleDownloadUrlRevocation('blob:expired-before-pagehide', 5_000, fake.lifecycle);
    const [id, timer] = [...fake.timers.entries()][0];
    callback = timer.callback;
    fake.advance(8_000, false);
    fake.timers.delete(id);
    fake.windowTarget.dispatch('pagehide');
    assert.equal(revoked.filter((url) => url === 'blob:expired-before-pagehide').length, 1);
    timer.callback();
    assert.equal(revoked.filter((url) => url === 'blob:expired-before-pagehide').length, 1);
  }

  // Repeated same-turn visibility/pagehide/pageshow events with clearTimeout
  // failures: stale physical timers cannot consume time twice or own the new generation.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:concurrent-clear-races', 60_000, fake.lifecycle);
    const [firstId, first] = [...fake.timers.entries()][0];
    fake.advance(8_000, false);
    fake.failNextClear();
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.getClearAttempts(), 1);
    assert.equal(fake.timers.has(firstId), true, 'failed clear leaves a physically pending stale timer');
    first.callback();
    first.callback();
    assert.equal(revoked.includes('blob:concurrent-clear-races'), false);
    fake.windowTarget.dispatch('pagehide');
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    fake.advance(90_000);
    assert.equal(fake.timers.size, 0, 'pagehide prevents a hidden-page retry');
    fake.windowTarget.dispatch('pageshow');
    const resumed1 = [...fake.timers.entries()][0];
    assert.ok(resumed1);
    assert.equal(resumed1[1].at - 98_000, 52_000, 'only eight visible seconds were consumed');
    fake.advance(3_000, false);
    fake.failNextClear();
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.getClearAttempts(), 2, 'second generation also experiences clearTimeout failure');
    fake.documentTarget.visibilityState = 'hidden';
    fake.advance(120_000);
    fake.documentTarget.visibilityState = 'visible';
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 0, 'visibilitychange cannot bypass pagehide after stale callbacks elapse');
    fake.windowTarget.dispatch('pageshow');
    const resumed2 = [...fake.timers.entries()][0];
    assert.ok(resumed2);
    assert.equal(resumed2[1].at - 221_000, 49_000, 'remaining time is 60s minus 8s minus 3s, not double-subtracted');
    first.callback();
    first.callback();
    resumed1[1].callback();
    resumed1[1].callback();
    assert.equal(fake.timers.get(resumed2[0]), resumed2[1],
      'stale callbacks cannot clear or replace the current timer owner');
    assert.equal(revoked.includes('blob:concurrent-clear-races'), false);
    fake.advance(48_999);
    assert.equal(revoked.includes('blob:concurrent-clear-races'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:concurrent-clear-races').length, 1);
    first.callback();
    resumed1[1].callback();
    resumed2[1].callback();
    assert.equal(revoked.filter((url) => url === 'blob:concurrent-clear-races').length, 1);
  }

  // clearTimeout can fail immediately before the final visible-time release.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:clear-fails-before-revoke', 5_000, fake.lifecycle);
    const [id, timer] = [...fake.timers.entries()][0];
    fake.advance(6_000, false);
    fake.failNextClear();
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.getClearAttempts(), 1);
    assert.equal(fake.timers.has(id), true, 'failed clear leaves a physical callback pending');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(revoked.filter((url) => url === 'blob:clear-fails-before-revoke').length, 1,
      'visible restoration releases the already-expired lease immediately');
    timer.callback();
    timer.callback();
    assert.equal(revoked.filter((url) => url === 'blob:clear-fails-before-revoke').length, 1);
  }

  // Listener removal can fail repeatedly during final revoke. The URL and
  // timer ownership are terminal immediately; later lifecycle events only
  // retry removal and must never schedule another timer or revoke twice.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:listener-removal-retries-after-revoke', 5_000, fake.lifecycle);
    const stale = [...fake.timers.values()][0].callback;
    fake.documentTarget.failRemove('visibilitychange', 2);
    fake.windowTarget.failRemove('pageshow', 2);
    fake.windowTarget.failRemove('pagehide', 2);
    const schedulesBefore = fake.getScheduleAttempts();
    fake.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:listener-removal-retries-after-revoke').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 1);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1);
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1);
    stale();
    stale();
    fake.documentTarget.visibilityState = 'hidden';
    fake.documentTarget.dispatch('visibilitychange');
    fake.documentTarget.dispatch('visibilitychange');
    fake.windowTarget.dispatch('pagehide');
    fake.windowTarget.dispatch('pageshow');
    fake.windowTarget.dispatch('pagehide');
    fake.windowTarget.dispatch('pageshow');
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1);
    assert.equal(fake.getScheduleAttempts(), schedulesBefore);
    stale();
    fake.documentTarget.dispatch('visibilitychange');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(revoked.filter((url) => url === 'blob:listener-removal-retries-after-revoke').length, 1);
  }


  // Combined failure: pagehide clearTimeout throws, the stale physical callback
  // remains queued, and final listener removal also throws. A later pageshow
  // owns one fresh generation; stale callbacks cannot consume its time.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:combined-cleanup-failures', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.advance(2_000, false);
    fake.failNextClear(1);
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.getClearAttempts(), 1);
    assert.equal(fake.timers.has(oldId), true, 'clear failure leaves only a physically queued stale callback');
    fake.advance(30_000, false);
    fake.documentTarget.visibilityState = 'visible';
    fake.windowTarget.dispatch('pageshow');
    const current = [...fake.timers.entries()].find(([id]) => id !== oldId);
    assert.ok(current, 'pageshow creates the current timer generation');
    oldTimer.callback();
    oldTimer.callback();
    assert.equal(fake.timers.get(current[0]), current[1], 'stale callback cannot remove current timer ownership');
    assert.equal(revoked.includes('blob:combined-cleanup-failures'), false);
    fake.documentTarget.failRemove('visibilitychange', 2);
    fake.windowTarget.failRemove('pageshow', 2);
    fake.windowTarget.failRemove('pagehide', 2);
    fake.advance(7_999);
    assert.equal(revoked.includes('blob:combined-cleanup-failures'), false,
      'remaining 8 seconds of visible time are not double-subtracted');
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:combined-cleanup-failures').length, 1);
    oldTimer.callback();
    current[1].callback();
    fake.documentTarget.dispatch('visibilitychange');
    fake.windowTarget.dispatch('pagehide');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(fake.getScheduleAttempts(), 2, 'post-revoke retries never schedule another timer');
    assert.equal(revoked.filter((url) => url === 'blob:combined-cleanup-failures').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
  }


  // Synchronous callback before setTimeout returns: nested re-arm remains owner.
  {
    const fake = makeLifecycle();
    const hostSetTimeout = fake.lifecycle.setTimeout;
    let first = true;
    fake.lifecycle.setTimeout = (callback, delayMs) => {
      if (first) { first = false; callback(); }
      return hostSetTimeout(callback, delayMs);
    };
    scheduleDownloadUrlRevocation('blob:sync-callback-before-return', 5_000, fake.lifecycle);
    assert.equal(fake.timers.size, 1);
    const [currentId, current] = [...fake.timers.entries()][0];
    current.callback();
    assert.equal(fake.timers.has(currentId), false);
    assert.equal(revoked.filter((url) => url === 'blob:sync-callback-before-return').length, 1);
  }
  // Re-entrant pagehide invalidates the reservation before its ID returns.
  {
    const fake = makeLifecycle();
    const hostSetTimeout = fake.lifecycle.setTimeout;
    let first = true;
    fake.lifecycle.setTimeout = (callback, delayMs) => {
      if (first) { first = false; fake.windowTarget.dispatch('pagehide'); }
      return hostSetTimeout(callback, delayMs);
    };
    scheduleDownloadUrlRevocation('blob:reentrant-pagehide-before-return', 5_000, fake.lifecycle);
    assert.equal(fake.timers.size, 0);
    fake.windowTarget.dispatch('pageshow');
    assert.equal(fake.timers.size, 1);
    fake.advance(4_999);
    assert.equal(revoked.includes('blob:reentrant-pagehide-before-return'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:reentrant-pagehide-before-return').length, 1);
  }
  // A scheduler callback followed by a throw cannot resurrect its reservation.
  {
    const fake = makeLifecycle();
    const hostSetTimeout = fake.lifecycle.setTimeout;
    let first = true;
    fake.lifecycle.setTimeout = (callback, delayMs) => {
      if (first) { first = false; callback(); throw new Error('throw after synchronous callback'); }
      return hostSetTimeout(callback, delayMs);
    };
    scheduleDownloadUrlRevocation('blob:sync-callback-then-throw', 5_000, fake.lifecycle);
    assert.equal(fake.timers.size, 1);
    fake.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:sync-callback-then-throw').length, 1);
  }



  // revokeObjectURL and removeEventListener are hostile/re-entrant host calls.
  // Terminal state is published before either call; nested lifecycle dispatch,
  // nested stale callbacks and post-throw retries cannot schedule or revoke twice.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:reentrant-revoke-cleanup', 5_000, fake.lifecycle);
    const stale = [...fake.timers.values()][0].callback;
    fake.advance(5_000, false);
    fake.documentTarget.failRemove('visibilitychange', 2);
    fake.windowTarget.failRemove('pageshow', 2);
    fake.windowTarget.failRemove('pagehide', 2);
    const original = URL.revokeObjectURL;
    let revokeCalls = 0;
    URL.revokeObjectURL = (url: string) => {
      revokeCalls += 1;
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pagehide');
      fake.windowTarget.dispatch('pageshow');
      stale();
      assert.equal(fake.getScheduleAttempts(), 1, 'terminal re-entry cannot schedule another timer');
      original(url);
      throw new Error('synthetic revoke failure after internal release');
    };
    try {
      stale();
      stale();
      assert.equal(revokeCalls, 1, 'revoking remains exactly once even when the host throws');
      assert.equal(revoked.filter((url) => url === 'blob:reentrant-revoke-cleanup').length, 1);
      assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 1,
        'failed removal remains registered for a later terminal retry');
      assert.equal(fake.windowTarget.listenerCount('pageshow'), 1);
      assert.equal(fake.windowTarget.listenerCount('pagehide'), 1);
      const schedules = fake.getScheduleAttempts();
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pagehide');
      fake.windowTarget.dispatch('pageshow');
      fake.documentTarget.dispatch('visibilitychange');
      assert.equal(fake.getScheduleAttempts(), schedules, 'listener retries after revoke never arm a timer');
      assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
      assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
      assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
      assert.equal(revokeCalls, 1, 'cleanup retries never call revokeObjectURL again');
    } finally {
      URL.revokeObjectURL = original;
    }
  }


  // removeEventListener itself dispatches nested lifecycle events while
  // cleanup is in progress. Successful removals are never repeated; failures
  // remain retryable and the terminal lease never schedules or revokes twice.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:remove-reentrant-partial-success', 4_000, fake.lifecycle);
    fake.documentTarget.failRemove('visibilitychange', 2);
    fake.windowTarget.failRemove('pagehide', 1);
    let nested = false;
    fake.documentTarget.beforeRemove = (type) => {
      if (type !== 'visibilitychange' || nested) return;
      nested = true;
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pagehide');
      fake.windowTarget.dispatch('pageshow');
      fake.documentTarget.dispatch('visibilitychange');
    };
    fake.advance(4_000);
    assert.equal(revoked.filter((url) => url === 'blob:remove-reentrant-partial-success').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 1,
      'failed visibility listener remains registered');
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0,
      'successful pageshow listener is removed exactly once');
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1,
      'failed pagehide listener remains registered');
    assert.equal(fake.windowTarget.removeAttemptCount('pageshow'), 1);
    assert.equal(fake.documentTarget.removeAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide'), 1);
    const schedules = fake.getScheduleAttempts();
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.documentTarget.removeAttemptCount('visibilitychange'), 2,
      'first retry may still fail without repeating successful removals');
    assert.equal(fake.windowTarget.removeAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide'), 2,
      'failed pagehide removal is retried');
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.documentTarget.removeAttemptCount('visibilitychange'), 3,
      'visibility removal succeeds on a later retry');
    assert.equal(fake.windowTarget.removeAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide'), 2);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(fake.getScheduleAttempts(), schedules, 'terminal retries never arm timers');
    assert.equal(revoked.filter((url) => url === 'blob:remove-reentrant-partial-success').length, 1);
  }


  // addEventListener can synchronously re-enter the lease and throw either
  // before or after the native listener is attached. Cleanup is deferred until
  // the host call returns, so an attach-after-revoke cannot leak a listener.
  {
    const fake = makeLifecycle();
    fake.windowTarget.beforeAdd = (type) => {
      if (type !== 'pagehide') return;
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pagehide');
      fake.windowTarget.dispatch('pageshow');
      fake.advance(5_000);
    };
    fake.windowTarget.failAdd('pagehide', 'after');
    fake.windowTarget.failRemove('pagehide', 1);
    scheduleDownloadUrlRevocation('blob:add-reentrant-after-attach', 5_000, fake.lifecycle);
    assert.equal(revoked.filter((url) => url === 'blob:add-reentrant-after-attach').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0,
      'existing listener is removed during deferred terminal cleanup');
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1,
      'failed deferred removal leaves the attached listener available for retry');
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1);
    assert.equal(fake.documentTarget.removeAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide'), 1);
    assert.equal(fake.getScheduleAttempts(), 1);
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide'), 2,
      'later terminal event retries the listener whose deferred removal failed');
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    fake.documentTarget.dispatch('visibilitychange');
    fake.windowTarget.dispatch('pageshow');
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1,
      'nested and later lifecycle events never duplicate listener registration');
    assert.equal(fake.getScheduleAttempts(), 1, 'terminal add retries cannot re-arm');
    assert.equal(revoked.filter((url) => url === 'blob:add-reentrant-after-attach').length, 1);
  }

  // Pre-attach and post-attach failures across a partial listener set are
  // tolerated; a later terminal timer removes every listener actually attached.
  {
    const fake = makeLifecycle();
    fake.documentTarget.failAdd('visibilitychange', 'before');
    fake.windowTarget.failAdd('pageshow', 'after');
    scheduleDownloadUrlRevocation('blob:add-partial-registration', 3_000, fake.lifecycle);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 1);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1);
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1);
    fake.advance(3_000);
    assert.equal(revoked.filter((url) => url === 'blob:add-partial-registration').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(fake.getScheduleAttempts(), 1);
  }

  // A lifecycle listener re-enters synchronously from the callback's
  // visibilityState read. The callback generation is already consumed, so
  // pageshow's new timer remains the sole owner when the old callback returns.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:callback-reentrant-bfcache', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.timers.delete(oldId); // invoke the captured callback as a physically fired timer
    const old = oldTimer.callback;
    fake.advance(2_000, false);
    let reentered = false;
    Object.defineProperty(fake.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        if (!reentered) {
          reentered = true;
          fake.windowTarget.dispatch('pagehide');
          fake.documentTarget.visibilityState = 'visible';
          fake.windowTarget.dispatch('pageshow');
        }
        return 'visible';
      },
      set(value) { Object.defineProperty(this, 'visibilityState', { configurable: true, writable: true, value }); },
    });
    old();
    assert.equal(fake.timers.size, 1, 'pageshow timer is the only active owner');
    const [currentId, current] = [...fake.timers.entries()][0];
    old();
    assert.equal(fake.timers.get(currentId), current, 'nested duplicate callback cannot replace current owner');
    fake.advance(7_999);
    assert.equal(revoked.includes('blob:callback-reentrant-bfcache'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:callback-reentrant-bfcache').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
  }


  // visibilityState is an untrusted host getter: a throw pauses the lease
  // without aborting listener registration; a later reliable event resumes.
  {
    const fake = makeLifecycle();
    const descriptor = Object.getOwnPropertyDescriptor(fake.documentTarget, 'visibilityState');
    let reads = 0;
    Object.defineProperty(fake.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        reads += 1;
        if (reads === 1) throw new Error('synthetic visibilityState getter failure');
        return 'visible';
      },
    });
    const addsBefore = {
      visibility: fake.documentTarget.addAttemptCount('visibilitychange'),
      show: fake.windowTarget.addAttemptCount('pageshow'),
      hide: fake.windowTarget.addAttemptCount('pagehide'),
    };
    scheduleDownloadUrlRevocation('blob:visibility-getter-throws', 5_000, fake.lifecycle);
    assert.equal(fake.timers.size, 0, 'unknown initial visibility must not arm a timer');
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), addsBefore.visibility + 1);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), addsBefore.show + 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), addsBefore.hide + 1);
    fake.documentTarget.dispatch('visibilitychange');
    assert.equal(fake.timers.size, 1, 'a later successful visibility read resumes exactly one timer');
    assert.equal(fake.getScheduleAttempts(), 1);
    fake.advance(4_999);
    assert.equal(revoked.includes('blob:visibility-getter-throws'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:visibility-getter-throws').length, 1);
    if (descriptor) Object.defineProperty(fake.documentTarget, 'visibilityState', descriptor);
    else delete (fake.documentTarget as { visibilityState?: DocumentVisibilityState }).visibilityState;
  }

  // A visibility getter re-enters pagehide/pageshow while an addEventListener
  // host callback is still on the stack. The nested pageshow owns the sole
  // timer; the outer observation cannot install a duplicate generation.
  {
    const fake = makeLifecycle();
    let nested = false;
    Object.defineProperty(fake.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        nested = true;
        // Every getter access re-enters pagehide/pageshow. The nested read
        // must be bounded and the outer visible observation may own one timer.
        fake.windowTarget.dispatch('pagehide');
        fake.windowTarget.dispatch('pageshow');
        return 'visible';
      },
    });
    fake.windowTarget.beforeAdd = (type) => {
      if (type !== 'pagehide') return;
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pageshow');
    };
    scheduleDownloadUrlRevocation('blob:nested-visibility-getter', 5_000, fake.lifecycle);
    assert.equal(nested, true);
    assert.equal(fake.windowTarget.addAttemptCount('pageshow'), 1);
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1);
    assert.equal(fake.documentTarget.addAttemptCount('visibilitychange'), 1);
    assert.equal(fake.timers.size, 1, 'nested and outer callbacks leave one timer owner');
    assert.equal(fake.getScheduleAttempts(), 1, 'nested visibility observations never duplicate scheduling');
    fake.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:nested-visibility-getter').length, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
  }

  // Deep add/remove re-entry on the final registration: the getter first
  // throws, then dispatches nested lifecycle transitions. Expiry happens
  // before the host returns and attaches the final listener; repeated removal
  // failures remain retryable without recursion or timer resurrection.
  {
    const fake = makeLifecycle();
    let reads = 0;
    let getterReentered = false;
    Object.defineProperty(fake.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        reads += 1;
        if (reads === 1) throw new Error('first visibility read fails');
        if (!getterReentered) {
          getterReentered = true;
          fake.windowTarget.dispatch('pagehide');
          fake.windowTarget.dispatch('pageshow');
        }
        return 'visible';
      },
    });
    const hostSetTimeout = fake.lifecycle.setTimeout;
    let expireDuringNestedArm = true;
    fake.lifecycle.setTimeout = (callback, delayMs) => {
      const id = hostSetTimeout(callback, delayMs);
      if (expireDuringNestedArm) {
        expireDuringNestedArm = false;
        fake.advance(5_000, false);
        callback();
      }
      return id;
    };
    fake.windowTarget.beforeAdd = (type) => {
      if (type !== 'pagehide') return;
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pageshow');
    };
    fake.windowTarget.failAdd('pagehide', 'after');
    fake.windowTarget.failRemove('pagehide', 2);
    const schedulesBefore = fake.getScheduleAttempts();
    scheduleDownloadUrlRevocation('blob:deep-host-reentry', 5_000, fake.lifecycle);
    assert.equal(revoked.filter((url) => url === 'blob:deep-host-reentry').length, 1,
      'synchronous expiry while registering the final listener revokes once');
    assert.equal(fake.getScheduleAttempts() - schedulesBefore, 1);
    assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(fake.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1,
      'late attach after host return is retained only while removal keeps failing');
    assert.equal(fake.windowTarget.addAttemptCount('pagehide'), 1,
      'terminal re-entry cannot register the final listener twice');
    const removeAttemptsBeforeRetry = fake.windowTarget.removeAttemptCount('pagehide');
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 1,
      'first later cleanup retry may still fail');
    fake.windowTarget.dispatch('pagehide');
    assert.equal(fake.windowTarget.listenerCount('pagehide'), 0,
      'second later cleanup retry removes the late attachment');
    assert.equal(fake.windowTarget.removeAttemptCount('pagehide') - removeAttemptsBeforeRetry, 2);
    assert.equal(fake.getScheduleAttempts() - schedulesBefore, 1,
      'terminal callbacks never re-arm');
    assert.equal(revoked.filter((url) => url === 'blob:deep-host-reentry').length, 1);
  }


  // clearTimeout re-enters pagehide/pageshow and throws. The old timer owner
  // is invalidated before host entry; nested resume is queued until elapsed
  // visible time has been charged, then exactly one fresh timer is installed.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:clear-timeout-reentrant-clock', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.advance(2_000, false);
    let nested = false;
    const originalClear = fake.lifecycle.clearTimeout;
    fake.lifecycle.clearTimeout = (id) => {
      if (!nested) {
        nested = true;
        fake.windowTarget.dispatch('pagehide');
        fake.windowTarget.dispatch('pageshow');
        throw new Error('synthetic reentrant clearTimeout failure');
      }
      originalClear(id);
    };
    fake.windowTarget.dispatch('pagehide');
    assert.equal(nested, true);
    assert.equal(fake.timers.has(oldId), true, 'failed host clear may leave the stale physical timer');
    assert.equal(fake.timers.size, 1, 'queued pageshow resumes with one timer owner');
    const current = [...fake.timers.entries()].find(([id]) => id !== oldId);
    assert.ok(current);
    oldTimer.callback();
    assert.equal(fake.timers.get(current[0]), current[1], 'stale callback cannot replace current owner');
    assert.equal(revoked.includes('blob:clear-timeout-reentrant-clock'), false);
    fake.advance(7_999);
    assert.equal(revoked.includes('blob:clear-timeout-reentrant-clock'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:clear-timeout-reentrant-clock').length, 1);
  }

  // now() re-enters pagehide/pageshow while arm is reserving a timer. The
  // outer reservation must be invalidated and the nested resume queued rather
  // than creating two physical timers or losing the visible-time budget.
  {
    const fake = makeLifecycle();
    let reentered = false;
    fake.lifecycle.now = () => {
      if (!reentered) {
        reentered = true;
        fake.windowTarget.dispatch('pagehide');
        fake.windowTarget.dispatch('pageshow');
      }
      return 0;
    };
    scheduleDownloadUrlRevocation('blob:clock-reentrant-arm', 5_000, fake.lifecycle);
    assert.equal(reentered, true);
    assert.equal(fake.timers.size, 1, 'clock re-entry leaves one active timer');
    assert.equal(fake.getScheduleAttempts(), 1, 'clock re-entry cannot schedule twice');
    fake.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:clock-reentrant-arm').length, 1);
  }


  // A callback clock read may re-enter pagehide/pageshow and then throw.
  // The queued resume must be drained after the read unwinds; otherwise the
  // lease would have no timer despite the page being visible again.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:callback-clock-reentrant-throw', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.timers.delete(oldId); // invoke the captured callback as a physically fired timer
    const old = oldTimer.callback;
    fake.advance(1_000, false);
    const originalNow = fake.lifecycle.now;
    let reentered = false;
    fake.lifecycle.now = () => {
      if (!reentered) {
        reentered = true;
        fake.windowTarget.dispatch('pagehide');
        fake.windowTarget.dispatch('pageshow');
        throw new Error('synthetic callback clock failure');
      }
      return originalNow();
    };
    old();
    fake.lifecycle.now = originalNow;
    assert.equal(reentered, true);
    assert.equal(fake.timers.size, 1, 'clock failure after nested resume leaves one timer owner');
    const [currentId, current] = [...fake.timers.entries()][0];
    old();
    assert.equal(fake.timers.get(currentId), current, 'stale callback cannot replace resumed timer');
    fake.advance(8_999);
    assert.equal(revoked.includes('blob:callback-clock-reentrant-throw'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:callback-clock-reentrant-throw').length, 1);
  }

  // A visibilityState getter can dispatch pageshow while its own read is in
  // progress and then throw. The nested resume is deferred until the getter
  // unwinds, preventing a visible lease from becoming permanently untimed.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:callback-visibility-reentrant-throw', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.timers.delete(oldId); // invoke the captured callback as a physically fired timer
    const old = oldTimer.callback;
    fake.advance(2_000, false);
    let getterReentered = false;
    let getterReads = 0;
    Object.defineProperty(fake.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        getterReads += 1;
        if (!getterReentered) {
          getterReentered = true;
          fake.windowTarget.dispatch('pagehide');
          fake.windowTarget.dispatch('pageshow');
          throw new Error('synthetic reentrant visibilityState failure');
        }
        return 'visible';
      },
    });
    old();
    assert.equal(getterReentered, true);
    assert.equal(getterReads, 1, 'pageshow safely resumes without re-entering the failing visibility getter');
    assert.equal(fake.timers.size, 1, 'nested pageshow leaves exactly one resumed timer');
    const [currentId, current] = [...fake.timers.entries()][0];
    old();
    assert.equal(fake.timers.get(currentId), current, 'completed callback cannot replace resumed owner');
    fake.advance(7_999);
    assert.equal(revoked.includes('blob:callback-visibility-reentrant-throw'), false);
    fake.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:callback-visibility-reentrant-throw').length, 1);
  }


  // The real Date.now-backed clock may dispatch lifecycle transitions and
  // then throw from inside a timer callback. A final pageshow must drain the
  // queued resume only after the clock read unwinds; stale callback stays dead.
  {
    const fake = makeLifecycle();
    fake.lifecycle.now = () => Date.now();
    const initialNow = Date.now();
    scheduleDownloadUrlRevocation('blob:date-now-callback-reentry-throw', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.timers.delete(oldId); // invoke the captured callback as a physically fired timer
    const old = oldTimer.callback;
    let clockNow = initialNow;
    let reentered = false;
    const originalDateNow = Date.now;
    Date.now = () => {
      if (!reentered) {
        reentered = true;
        fake.windowTarget.dispatch('pagehide');
        fake.windowTarget.dispatch('pageshow');
        throw new Error('synthetic Date.now callback failure');
      }
      return clockNow;
    };
    try {
      old();
      assert.equal(reentered, true);
      assert.equal(fake.timers.size, 1, 'Date.now throw after pageshow leaves one resumed timer');
      const [currentId, current] = [...fake.timers.entries()][0];
      old();
      assert.equal(fake.timers.get(currentId), current, 'stale Date.now callback cannot replace resumed timer');
      clockNow += 10_000;
      current.callback();
      assert.equal(revoked.filter((url) => url === 'blob:date-now-callback-reentry-throw').length, 1,
        'Date.now-backed lease revokes exactly once after resumed visible time');
    } finally {
      Date.now = originalDateNow;
    }
  }

  // While visibilityState is being read, enforce pagehide → pageshow →
  // pagehide and repeated visibilitychange. The final hidden transition wins:
  // no timer may remain reserved until a later pageshow explicitly resumes.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:getter-hide-show-hide-visibility-storm', 10_000, fake.lifecycle);
    const [oldId, oldTimer] = [...fake.timers.entries()][0];
    fake.timers.delete(oldId); // invoke the captured callback as a physically fired timer
    const old = oldTimer.callback;
    let getterEntered = false;
    Object.defineProperty(fake.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        if (!getterEntered) {
          getterEntered = true;
          fake.windowTarget.dispatch('pagehide');
          fake.windowTarget.dispatch('pageshow');
          fake.windowTarget.dispatch('pagehide');
          fake.documentTarget.dispatch('visibilitychange');
          fake.documentTarget.dispatch('visibilitychange');
        }
        return 'visible';
      },
      set(value) {
        Object.defineProperty(this, 'visibilityState', {
          configurable: true, enumerable: true, writable: true, value,
        });
      },
    });
    old();
    assert.equal(getterEntered, true);
    assert.equal(fake.timers.size, 0,
      'final pagehide during visibility getter prevents a queued timer reservation');
    assert.equal(revoked.includes('blob:getter-hide-show-hide-visibility-storm'), false);
    fake.documentTarget.visibilityState = 'visible';
    fake.windowTarget.dispatch('pageshow');
    assert.equal(fake.timers.size, 1, 'later pageshow resumes exactly one timer');
    const [currentId, current] = [...fake.timers.entries()][0];
    old();
    assert.equal(fake.timers.get(currentId), current, 'pre-hide callback cannot replace resumed timer');
    fake.advance(10_000);
    assert.equal(revoked.filter((url) => url === 'blob:getter-hide-show-hide-visibility-storm').length, 1);
  }

  // Two simultaneous leases own disjoint timer generations and URLs.
  // Lifecycle storms and stale callbacks in one lease must never affect the other.
  {
    const first = makeLifecycle();
    const second = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:parallel-first', 8_000, first.lifecycle);
    scheduleDownloadUrlRevocation('blob:parallel-second', 12_000, second.lifecycle);
    const [firstOldId, firstOld] = [...first.timers.entries()][0];
    const [secondOldId, secondOld] = [...second.timers.entries()][0];
    first.advance(2_000, false);
    second.advance(3_000, false);
    first.windowTarget.dispatch('pagehide');
    first.windowTarget.dispatch('pageshow');
    assert.equal(first.timers.size, 1, 'first lease resumes with one timer');
    assert.equal(second.timers.size, 1, 'second lease retains its independent timer');
    const [firstCurrentId, firstCurrent] = [...first.timers.entries()][0];
    const [secondCurrentId, secondCurrent] = [...second.timers.entries()][0];
    assert.notEqual(firstCurrentId, firstOldId);
    assert.equal(secondCurrentId, secondOldId, 'first lifecycle cannot replace second timer');
    firstOld.callback();
    secondOld.callback();
    assert.equal(first.timers.get(firstCurrentId), firstCurrent, 'stale first callback cannot replace its resumed owner');
    assert.equal(second.timers.get(secondCurrentId), secondCurrent, 'stale second callback cannot replace its owner');
    first.advance(5_999);
    assert.equal(revoked.includes('blob:parallel-first'), false);
    second.advance(8_999);
    assert.equal(revoked.includes('blob:parallel-second'), false);
    first.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:parallel-first').length, 1,
      'first lease revokes only its own URL once');
    assert.equal(revoked.filter((url) => url === 'blob:parallel-second').length, 0,
      'first lease expiry cannot revoke the second URL');
    second.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:parallel-second').length, 1,
      'second lease independently revokes its own URL once');
    firstCurrent.callback();
    secondCurrent.callback();
    assert.equal(revoked.filter((url) => url === 'blob:parallel-first').length, 1);
    assert.equal(revoked.filter((url) => url === 'blob:parallel-second').length, 1);
  }

  // Lease A expires synchronously while lease B is inside its own
  // visibilitychange getter. The leases share window lifecycle events but
  // retain independent documents, clocks, timers and URL ownership.
  {
    const first = makeLifecycle();
    const second = makeLifecycle();
    second.lifecycle.window = first.windowTarget as unknown as DownloadLeaseLifecycle['window'];
    scheduleDownloadUrlRevocation('blob:interleaved-first', 5_000, first.lifecycle);
    scheduleDownloadUrlRevocation('blob:interleaved-second', 8_000, second.lifecycle);
    const firstTimer = [...first.timers.values()][0];
    const secondTimerBefore = [...second.timers.entries()][0];
    first.advance(5_000, false);
    first.documentTarget.failRemove('visibilitychange', 1);
    first.windowTarget.failRemove('pageshow', 1);
    let firstFiredInsideSecondGetter = false;
    Object.defineProperty(second.documentTarget, 'visibilityState', {
      configurable: true,
      get() {
        if (!firstFiredInsideSecondGetter) {
          firstFiredInsideSecondGetter = true;
          first.timers.clear();
          firstTimer.callback();
        }
        return 'visible';
      },
    });
    second.documentTarget.dispatch('visibilitychange');
    assert.equal(firstFiredInsideSecondGetter, true);
    assert.equal(revoked.filter((url) => url === 'blob:interleaved-first').length, 1,
      'first URL expires while second lease handles visibilitychange');
    assert.equal(revoked.includes('blob:interleaved-second'), false,
      'first expiry cannot revoke the second URL');
    assert.equal(first.documentTarget.listenerCount('visibilitychange'), 1,
      'failed removal remains retryable after first lease expiry');
    first.documentTarget.dispatch('visibilitychange');
    first.windowTarget.dispatch('pageshow');
    assert.equal(first.documentTarget.listenerCount('visibilitychange'), 0,
      'later lifecycle dispatch retries failed document listener removal');
    assert.equal(first.windowTarget.listenerCount('pageshow'), 0,
      'later lifecycle dispatch retries failed window listener removal');
    assert.equal(second.timers.size, 1, 'second lease keeps its own timer during first expiry');
    assert.equal([...second.timers.entries()][0][0], secondTimerBefore[0],
      'first expiry does not replace second timer');

    // A failed clearTimeout leaves only a physically stale timer. The second
    // lease must still resume once and ignore the stale and duplicate callback.
    const [secondOldId, secondOld] = [...second.timers.entries()][0];
    second.advance(2_000, false);
    second.failNextClear();
    first.windowTarget.dispatch('pagehide');
    assert.equal(second.timers.has(secondOldId), true);
    first.windowTarget.dispatch('pageshow');
    assert.equal(second.timers.size, 1);
    const secondCurrent = [...second.timers.entries()].find(([id]) => id !== secondOldId);
    assert.ok(secondCurrent);
    secondOld.callback();
    secondOld.callback();
    assert.equal(second.timers.get(secondCurrent[0]), secondCurrent[1],
      'stale and duplicate callbacks cannot disturb the resumed second lease');
    second.advance(5_999);
    assert.equal(revoked.includes('blob:interleaved-second'), false);
    second.advance(1);
    assert.equal(revoked.filter((url) => url === 'blob:interleaved-second').length, 1);
    secondCurrent[1].callback();
    assert.equal(revoked.filter((url) => url === 'blob:interleaved-second').length, 1);
  }

  // A failed listener removal can synchronously dispatch another terminal
  // event while cleanup is active. That nested event must request one bounded
  // retry after the host call unwinds; URL revocation may itself re-enter and
  // throw, but it is attempted exactly once and stale callbacks stay inert.
  {
    const fake = makeLifecycle();
    scheduleDownloadUrlRevocation('blob:reentrant-revoke-throws', 1_000, fake.lifecycle);
    const timer = [...fake.timers.values()][0];
    let nestedVisibilityRemoval = false;
    let nestedPageShowRemoval = false;
    fake.documentTarget.failRemove('visibilitychange', 2);
    fake.documentTarget.beforeRemove = (type) => {
      if (type === 'visibilitychange' && !nestedVisibilityRemoval) {
        nestedVisibilityRemoval = true;
        fake.documentTarget.dispatch('visibilitychange');
      }
    };
    fake.windowTarget.failRemove('pageshow', 1);
    fake.windowTarget.beforeRemove = (type) => {
      if (type === 'pageshow' && !nestedPageShowRemoval) {
        nestedPageShowRemoval = true;
        fake.windowTarget.dispatch('pageshow');
      }
    };
    const previousRevoke = URL.revokeObjectURL;
    let revokeAttempts = 0;
    URL.revokeObjectURL = (url: string) => {
      assert.equal(url, 'blob:reentrant-revoke-throws');
      revokeAttempts += 1;
      fake.windowTarget.dispatch('pagehide');
      fake.windowTarget.dispatch('pageshow');
      fake.documentTarget.dispatch('visibilitychange');
      throw new Error('synthetic revokeObjectURL failure after lifecycle re-entry');
    };
    try {
      fake.advance(1_000);
      assert.equal(nestedVisibilityRemoval, true);
      assert.equal(nestedPageShowRemoval, true);
      assert.equal(revokeAttempts, 1, 'throwing revokeObjectURL is still attempted exactly once');
      assert.equal(fake.documentTarget.listenerCount('visibilitychange'), 0,
        're-entrant terminal event retries failed visibility listener removal');
      assert.equal(fake.windowTarget.listenerCount('pageshow'), 0,
        'bounded retry removes pageshow listener after synchronous re-entry');
      assert.equal(fake.windowTarget.listenerCount('pagehide'), 0);
      assert.equal(fake.timers.size, 0, 'revocation leaves no active timer');
      const schedules = fake.getScheduleAttempts();
      timer.callback();
      timer.callback();
      fake.documentTarget.dispatch('visibilitychange');
      fake.windowTarget.dispatch('pageshow');
      assert.equal(fake.getScheduleAttempts(), schedules,
        'late callbacks and post-revoke events cannot create another timer');
      assert.equal(revokeAttempts, 1, 'late callbacks cannot retry URL revocation');
    } finally {
      URL.revokeObjectURL = previousRevoke;
    }
  }

  // Lease A's revoke host call synchronously pauses/resumes lease B and
  // causes B to expire while A is still inside URL.revokeObjectURL. A's host
  // failure must not prevent B's independent exactly-once release.
  {
    const first = makeLifecycle();
    const second = makeLifecycle();
    second.lifecycle.window = first.windowTarget as unknown as DownloadLeaseLifecycle['window'];
    scheduleDownloadUrlRevocation('blob:nested-owner-a', 5_000, first.lifecycle);
    scheduleDownloadUrlRevocation('blob:nested-owner-b', 8_000, second.lifecycle);
    const firstTimer = [...first.timers.values()][0];
    const secondTimer = [...second.timers.values()][0];
    second.advance(8_000, false);
    const attempts: string[] = [];
    const previousRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url: string) => {
      attempts.push(url);
      if (url === 'blob:nested-owner-a') {
        first.windowTarget.dispatch('pagehide');
        first.windowTarget.dispatch('pageshow');
        second.documentTarget.dispatch('visibilitychange');
        throw new Error('synthetic owner A revoke failure after nested lifecycle events');
      }
    };
    try {
      first.advance(5_000);
      firstTimer.callback();
      assert.equal(attempts.filter((url) => url === 'blob:nested-owner-a').length, 1,
        'owner A URL release is attempted exactly once even when the host throws');
      assert.equal(attempts.filter((url) => url === 'blob:nested-owner-b').length, 1,
        'owner B expires reentrantly and its independent URL release is attempted once');
      assert.deepEqual(attempts, ['blob:nested-owner-a', 'blob:nested-owner-b']);
      assert.equal(first.timers.size, 0, 'owner A leaves no active timer');
      assert.equal(second.timers.size, 0, 'owner B leaves no active or replacement timer');
      assert.equal(first.documentTarget.listenerCount('visibilitychange'), 0);
      assert.equal(second.documentTarget.listenerCount('visibilitychange'), 0);
      assert.equal(first.windowTarget.listenerCount('pageshow'), 0);
      assert.equal(first.windowTarget.listenerCount('pagehide'), 0);
      assert.equal(secondTimer.callback instanceof Function, true);
      const scheduleCounts = [first.getScheduleAttempts(), second.getScheduleAttempts()];
      firstTimer.callback();
      firstTimer.callback();
      secondTimer.callback();
      secondTimer.callback();
      first.windowTarget.dispatch('pageshow');
      first.windowTarget.dispatch('pagehide');
      second.documentTarget.dispatch('visibilitychange');
      assert.deepEqual([first.getScheduleAttempts(), second.getScheduleAttempts()], scheduleCounts,
        'late callbacks and shared lifecycle events cannot create timers after either release');
      assert.equal(attempts.length, 2, 'duplicate callbacks cannot retry either URL release');
    } finally {
      URL.revokeObjectURL = previousRevoke;
    }
  }

  // A permanently failing clearTimeout for lease A must not cause repeated
  // replacement timers. Its stale physical callback retains the id barrier
  // until it fires; lease B continues through the shared window lifecycle.
  {
    const a = makeLifecycle();
    const b = makeLifecycle();
    const sharedWindow = a.windowTarget;
    let aRemoveAttempts = 0;
    const aWindow = {
      addEventListener: sharedWindow.addEventListener.bind(sharedWindow),
      removeEventListener: () => { aRemoveAttempts += 1; throw new Error('persistent lease A removeEventListener failure'); },
    };
    const bWindow = {
      addEventListener: sharedWindow.addEventListener.bind(sharedWindow),
      removeEventListener: sharedWindow.removeEventListener.bind(sharedWindow),
    };
    const aDocument = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: a.documentTarget.addEventListener.bind(a.documentTarget),
      removeEventListener: () => { throw new Error('persistent lease A document listener removal failure'); },
    };
    const bDocument = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: b.documentTarget.addEventListener.bind(b.documentTarget),
      removeEventListener: b.documentTarget.removeEventListener.bind(b.documentTarget),
    };
    a.lifecycle.window = aWindow as unknown as DownloadLeaseLifecycle['window'];
    a.lifecycle.document = aDocument as unknown as DownloadLeaseLifecycle['document'];
    b.lifecycle.window = bWindow as unknown as DownloadLeaseLifecycle['window'];
    b.lifecycle.document = bDocument as unknown as DownloadLeaseLifecycle['document'];
    a.lifecycle.clearTimeout = () => { throw new Error('persistent lease A clearTimeout failure'); };
    const beforeA = revoked.filter((url) => url === 'blob:persistent-host-a').length;
    const beforeB = revoked.filter((url) => url === 'blob:persistent-host-b').length;
    scheduleDownloadUrlRevocation('blob:persistent-host-a', 5_000, a.lifecycle);
    scheduleDownloadUrlRevocation('blob:persistent-host-b', 5_000, b.lifecycle);
    const staleA = [...a.timers.values()][0];
    const originalAIds = [...a.timers.keys()];
    sharedWindow.dispatch('pagehide');
    assert.equal(a.timers.size, 1, 'failed clearTimeout keeps the old physical A timer');
    assert.equal(b.timers.size, 0, 'B successfully cancels its own timer');
    sharedWindow.dispatch('pageshow');
    assert.equal(a.timers.size, 1, 'A does not schedule a replacement while old timer is pending');
    assert.equal(b.timers.size, 1, 'B resumes independently despite A host failures');
    const bResumeTimer = [...b.timers.values()][0];
    b.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:persistent-host-b').length - beforeB, 1,
      'B reaches exact-once revocation while A retains a stale timer');
    assert.equal(b.timers.size, 0);
    a.advance(5_000);
    assert.equal(a.timers.size, 1,
      'A schedules exactly one replacement only after its stale callback retires the barrier');
    assert.equal(a.timers.has(originalAIds[0]), false);
    const aReplacement = [...a.timers.values()][0];
    assert.notEqual(aReplacement, staleA);
    const aScheduleCount = a.getScheduleAttempts();
    sharedWindow.dispatch('pageshow');
    sharedWindow.dispatch('visibilitychange');
    sharedWindow.dispatch('pageshow');
    assert.equal(a.getScheduleAttempts(), aScheduleCount,
      'repeated visible events cannot create timers while A replacement is already owned');
    a.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:persistent-host-a').length - beforeA, 1,
      'A eventually releases its own URL after the replacement active-time interval');
    assert.equal(a.timers.size, 0);
    assert.equal(b.timers.size, 0);
    const aRemoveAttemptsBeforeRetry = aRemoveAttempts;
    sharedWindow.dispatch('pageshow');
    sharedWindow.dispatch('pagehide');
    sharedWindow.dispatch('visibilitychange');
    assert.ok(aRemoveAttempts > aRemoveAttemptsBeforeRetry,
      'later lifecycle events retry A listener removal after permanent failures');
    assert.equal(sharedWindow.listenerCount('pageshow'), 1,
      'only A listener remains after B independently removes its own listener');
    const aAttempts = a.getScheduleAttempts();
    const bAttempts = b.getScheduleAttempts();
    staleA.callback();
    bResumeTimer.callback();
    assert.equal(a.getScheduleAttempts(), aAttempts);
    assert.equal(b.getScheduleAttempts(), bAttempts);
    assert.equal(revoked.filter((url) => url === 'blob:persistent-host-a').length - beforeA, 1);
    assert.equal(revoked.filter((url) => url === 'blob:persistent-host-b').length - beforeB, 1);
  }

  // setTimeout dispatches pagehide/pageshow/visibilitychange synchronously
  // before returning its id. A's late clearTimeout always fails; its returned
  // id remains the only owner until the stale callback retires it. B is
  // paused/resumed independently and must never be starved or double-armed.
  {
    const a = makeLifecycle();
    const b = makeLifecycle();
    b.lifecycle.window = a.windowTarget as unknown as DownloadLeaseLifecycle['window'];
    scheduleDownloadUrlRevocation('blob:late-id-b', 5_000, b.lifecycle);
    let lateAId = 0;
    a.setBeforeSetTimeoutReturn((id) => {
      lateAId = id;
      a.failClearFor(id);
      a.windowTarget.dispatch('pagehide');
      a.windowTarget.dispatch('pageshow');
      a.documentTarget.dispatch('visibilitychange');
      b.documentTarget.dispatch('visibilitychange');
    });
    const beforeA = revoked.filter((url) => url === 'blob:late-id-a').length;
    const beforeB = revoked.filter((url) => url === 'blob:late-id-b').length;
    scheduleDownloadUrlRevocation('blob:late-id-a', 5_000, a.lifecycle);
    a.setBeforeSetTimeoutReturn(null);
    assert.ok(lateAId > 0);
    assert.equal(a.timers.size, 1, 'A keeps exactly the physical timer whose id arrived late');
    assert.equal(a.timers.has(lateAId), true);
    assert.equal(a.getScheduleAttempts(), 1,
      'nested pagehide/pageshow/visibilitychange cannot schedule a competing A timer');
    assert.equal(a.getClearAttempts(), 1,
      'A attempts to clear its returned id exactly once after the host call unwinds');
    assert.equal(b.getScheduleAttempts(), 2,
      'B schedules once initially and once on the independent pageshow resume');
    assert.equal(b.timers.size, 1,
      'B resumes exactly one independent timer through the shared lifecycle');
    const staleA = a.timers.get(lateAId)!;
    const bTimer = [...b.timers.values()][0];
    a.advance(5_000);
    assert.equal(a.timers.size, 1,
      'A creates one replacement only after the stale late-id callback fires');
    const replacementA = [...a.timers.values()][0];
    assert.notEqual(replacementA, staleA);
    staleA.callback();
    assert.equal(a.timers.size, 1, 'duplicate stale callback cannot create another timer');
    assert.equal(a.getScheduleAttempts(), 2);
    b.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:late-id-b').length - beforeB, 1,
      'B reaches exactly-once revocation independently');
    a.advance(5_000);
    assert.equal(revoked.filter((url) => url === 'blob:late-id-a').length - beforeA, 1,
      'A reaches exactly-once revocation after its replacement interval');
    const counts = [a.getScheduleAttempts(), b.getScheduleAttempts()];
    staleA.callback();
    replacementA.callback();
    bTimer.callback();
    a.windowTarget.dispatch('pagehide');
    a.windowTarget.dispatch('pageshow');
    a.documentTarget.dispatch('visibilitychange');
    assert.deepEqual([a.getScheduleAttempts(), b.getScheduleAttempts()], counts,
      'late and duplicate callbacks/events cannot re-arm released leases');
    assert.equal(a.timers.size, 0);
    assert.equal(b.timers.size, 0);
    assert.equal(a.windowTarget.listenerCount('pageshow'), 0);
    assert.equal(a.windowTarget.listenerCount('pagehide'), 0);
    assert.equal(a.documentTarget.listenerCount('visibilitychange'), 0);
    assert.equal(b.documentTarget.listenerCount('visibilitychange'), 0);
  }

  console.log('videoDownloadLease: visible-time lease, hidden/pagehide pause, pageshow resume, stale timer and exact-once cleanup fixtures passed');
} finally {
  URL.revokeObjectURL = originalRevoke;
}
