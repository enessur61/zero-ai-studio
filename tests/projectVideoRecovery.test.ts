import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { once } from 'node:events';
import {
  classifyProjectVideoMediaError,
  probeProjectVideoAccess,
  watchProjectVideoRecovery,
  type ProjectVideoRecoveryState,
} from '../lib/projectVideoRecovery.ts';

// This fixture tests the client HTTP contract, not Express routing. Use the
// built-in HTTP server so it also runs in a dependency-free recovery checkout.
let authenticated = true;
let clipRequests = 0;
let mediaErrorCode = 2;
const server = createServer((req, res) => {
  if (req.url === '/api/auth/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ required: true, authenticated }));
    return;
  }
  if (req.url !== '/clip') { res.writeHead(404).end(); return; }
  clipRequests += 1;
  if (!authenticated) { res.writeHead(401).end(); return; }
  if (req.headers.range !== 'bytes=0-0') { res.writeHead(400).end(); return; }
  res.writeHead(206, {
    'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 0-0/4', 'Content-Length': '1', ETag: '"stable"',
  }).end('x');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Recovery HTTP test server did not bind.');
const base = `http://127.0.0.1:${address.port}`;
const url = `${base}/clip`;
const testFetch = (input: RequestInfo | URL, init?: RequestInit) => fetch(new URL(String(input), base), init);
const waitFor = async (condition: () => boolean, message: string) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(message);
};

try {
  assert.equal(await probeProjectVideoAccess(url, testFetch), 'ready');
  assert.ok(clipRequests > 0, 'probe must validate access with a one-byte HTTP range');

  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  const mediaEvents = new EventTarget();
  let visible = true;
  const states: ProjectVideoRecoveryState[] = [];
  let resumes = 0;
  const stop = watchProjectVideoRecovery({
    url,
    fetcher: testFetch,
    mediaTarget: mediaEvents,
    getMediaErrorCode: () => mediaErrorCode,
    onState: (state) => states.push(state),
    onResume: () => { resumes += 1; },
    windowTarget: windowEvents,
    documentTarget: documentEvents,
    isVisible: () => visible,
  });
  await waitFor(() => states.at(-1) === 'ready', 'initial authenticated range probe did not finish');

  visible = false;
  windowEvents.dispatchEvent(new Event('pagehide'));
  documentEvents.dispatchEvent(new Event('visibilitychange'));
  const requestsBeforeBackground = clipRequests;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(clipRequests, requestsBeforeBackground, 'backgrounding must not start polling or buffer media');

  visible = true;
  documentEvents.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() => resumes === 1, 'foreground recovery did not signal media resume');

  windowEvents.dispatchEvent(new Event('offline'));
  assert.equal(states.at(-1), 'offline', 'the browser offline event must be surfaced immediately');
  windowEvents.dispatchEvent(new Event('online'));
  await waitFor(() => resumes === 2, 'network restoration did not resume media');

  authenticated = false;
  mediaEvents.dispatchEvent(new Event('error'));
  await waitFor(() => states.at(-1) === 'session-expired', 'expired session was not detected');

  authenticated = true;
  windowEvents.dispatchEvent(new Event('pageshow'));
  await waitFor(() => states.at(-1) === 'ready' && resumes === 3, 're-login did not restore access and resume media');
  assert.equal(resumes, 3, 'successful re-login must signal one recovery');
  assert.equal(classifyProjectVideoMediaError(2), 'network');
  assert.equal(classifyProjectVideoMediaError(3), 'decode');
  assert.equal(classifyProjectVideoMediaError(4), 'unsupported');
  assert.equal(classifyProjectVideoMediaError(1), 'aborted');
  mediaErrorCode = 1;
  const requestsBeforeAbortedMedia = clipRequests;
  mediaEvents.dispatchEvent(new Event('error'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(states.at(-1), 'ready', 'Safari cancellation while replacing a source is not a decoder fault');
  assert.equal(clipRequests, requestsBeforeAbortedMedia, 'aborted media requests do not start recovery probes');

  mediaErrorCode = 3;
  const requestsBeforeDecoderFailure = clipRequests;
  mediaEvents.dispatchEvent(new Event('error'));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(states.at(-1), 'error');
  assert.equal(clipRequests, requestsBeforeDecoderFailure, 'decoder errors must not trigger network retries');

  stop();
  const requestsAfterStop = clipRequests;
  windowEvents.dispatchEvent(new Event('online'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(clipRequests, requestsAfterStop, 'disposed monitor must detach all lifecycle listeners');

  const offline = await probeProjectVideoAccess(url, async () => { throw new TypeError('network unavailable'); });
  assert.equal(offline, 'offline');
  const missing = await probeProjectVideoAccess(url, async (input) => {
    if (String(input) === '/api/auth/status') return new Response(JSON.stringify({ authenticated: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(null, { status: 404 });
  });
  assert.equal(missing, 'missing');

  const invalidRangeProbe = await probeProjectVideoAccess(url, async (input) => {
    if (String(input) === '/api/auth/status') {
      return new Response(JSON.stringify({ authenticated: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('two bytes', {
      status: 206,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 0-1/4', 'Content-Length': '2' },
    });
  });
  assert.equal(invalidRangeProbe, 'error', 'a probe must reject a malformed or oversized range response');

  const mediaUnauthorized = await probeProjectVideoAccess(url, async (input) => {
    if (String(input) === '/api/auth/status') {
      return new Response(JSON.stringify({ authenticated: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(null, { status: 401 });
  });
  assert.equal(mediaUnauthorized, 'session-expired', 'a session may expire between the auth probe and media request');

  let releaseFirstAuth!: (response: Response) => void;
  const firstAuth = new Promise<Response>((resolve) => { releaseFirstAuth = resolve; });
  let authCalls = 0;
  let overlapResumes = 0;
  const overlapFetcher = async (input: RequestInfo | URL) => {
    if (String(input) === '/api/auth/status') {
      authCalls += 1;
      if (authCalls === 1) return firstAuth;
      return new Response(JSON.stringify({ authenticated: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(new Uint8Array([0]), {
      status: 206,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 0-0/4', 'Content-Length': '1' },
    });
  };
  const overlapWindow = new EventTarget();
  const overlapDocument = new EventTarget();
  const stopOverlap = watchProjectVideoRecovery({
    url,
    fetcher: overlapFetcher,
    onState: () => undefined,
    onResume: () => { overlapResumes += 1; },
    windowTarget: overlapWindow,
    documentTarget: overlapDocument,
    isVisible: () => true,
  });
  overlapWindow.dispatchEvent(new Event('offline'));
  overlapWindow.dispatchEvent(new Event('online'));
  releaseFirstAuth(new Response(JSON.stringify({ authenticated: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }));
  await waitFor(() => authCalls >= 2, 'an online event received during a pending probe must schedule a follow-up check');
  await waitFor(() => overlapResumes === 1, 'overlapping lifecycle events must recover exactly once');
  stopOverlap();

  let timeoutAborted = false;
  const timeoutStates: ProjectVideoRecoveryState[] = [];
  const stopTimeout = watchProjectVideoRecovery({
    url,
    fetcher: (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        timeoutAborted = true;
        reject(new DOMException('aborted', 'AbortError'));
      }, { once: true });
    }),
    onState: (state) => timeoutStates.push(state),
    onResume: () => undefined,
    windowTarget: new EventTarget(),
    documentTarget: new EventTarget(),
    isVisible: () => true,
    probeTimeoutMs: 250,
    maxRetries: 0,
  });
  await waitFor(() => timeoutStates.includes('error'), 'stalled probe did not time out');
  assert.equal(timeoutAborted, true, 'probe timeout aborts the active request');
  stopTimeout();

  let retryCalls = 0;
  const retryStates: ProjectVideoRecoveryState[] = [];
  const stopRetries = watchProjectVideoRecovery({
    url,
    fetcher: async () => {
      retryCalls += 1;
      return new Response('unavailable', { status: 503 });
    },
    onState: (state) => retryStates.push(state),
    onResume: () => undefined,
    windowTarget: new EventTarget(),
    documentTarget: new EventTarget(),
    isVisible: () => true,
    probeTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 50,
  });
  await waitFor(() => retryCalls === 3, 'expected initial probe and two bounded retries');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(retryCalls, 3, 'recovery retry budget is enforced');
  assert.equal(retryStates.at(-1), 'error');
  stopRetries();
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
console.log('Project video recovery tests passed: local HTTP byte-range probe, background/foreground, session expiry/re-login, offline handling; browser lifecycle is simulated, no physical device or paid service is claimed.');

const authReady = () => Response.json({ authenticated: true });
const rangeHeaders = { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 0-0/4', 'Content-Length': '1' };
const rangeReady = () => new Response(new Uint8Array([0]), { status: 206, headers: rangeHeaders });
const settle = () => new Promise(resolve => setImmediate(resolve));

for (const interruption of ['offline', 'background', 'decode'] as const) {
  test(`late range reply cannot publish ready after ${interruption}`, async () => {
    const w = new EventTarget(), d = new EventTarget(), m = new EventTarget();
    let visible = true, resumes = 0, rangeCalls = 0, cancelled = false;
    let resolveRange!: (r: Response) => void;
    const pending = new Promise<Response>(resolve => { resolveRange = resolve; });
    const states: ProjectVideoRecoveryState[] = [];
    const stop = watchProjectVideoRecovery({ url: '/clip', windowTarget: w, documentTarget: d, mediaTarget: m,
      isVisible: () => visible, getMediaErrorCode: () => 3, maxRetries: 0,
      fetcher: async input => String(input) === '/api/auth/status' ? authReady() : (++rangeCalls === 1 ? pending : rangeReady()),
      onState: state => states.push(state), onResume: () => { resumes++; } });
    try {
      await waitFor(() => rangeCalls === 1, 'first range did not start');
      if (interruption === 'offline') w.dispatchEvent(new Event('offline'));
      if (interruption === 'background') { visible = false; d.dispatchEvent(new Event('visibilitychange')); }
      if (interruption === 'decode') m.dispatchEvent(new Event('error'));
      const prior = [...states];
      resolveRange(new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 206, headers: rangeHeaders }));
      await settle(); await settle();
      assert.deepEqual(states, prior, 'superseded probe published a new state');
      assert.equal(resumes, 0);
      assert.equal(cancelled, true, 'late unread response is released');
      if (interruption === 'offline') w.dispatchEvent(new Event('online'));
      if (interruption === 'background') { visible = true; d.dispatchEvent(new Event('visibilitychange')); }
      if (interruption === 'decode') {
        w.dispatchEvent(new Event('focus'));
        await settle(); await settle();
        assert.equal(states.at(-1), 'error');
        assert.equal(rangeCalls, 1, 'decoder failure is not a range-retry instruction');
        m.dispatchEvent(new Event('loadeddata'));
      }
      await waitFor(() => states.at(-1) === 'ready', 'fresh recovery did not complete');
      assert.equal(resumes, interruption === 'decode' ? 0 : 1);
    } finally { stop(); resolveRange(rangeReady()); }
  });
}

test('range readiness requires a real single byte and positive safe total', async () => {
  for (const [body, total] of [[new Uint8Array(), '4'], [new Uint8Array([1, 2]), '4'], [new Uint8Array([1]), '0'], [new Uint8Array([1]), '999999999999999999999999999999']] as const) {
    const result = await probeProjectVideoAccess('/clip', async input => String(input) === '/api/auth/status' ? authReady() : new Response(body, { status: 206, headers: { ...rangeHeaders, 'Content-Range': `bytes 0-0/${total}` } }));
    assert.equal(result, 'error');
  }
  assert.equal(await probeProjectVideoAccess('/clip', async input => String(input) === '/api/auth/status' ? authReady() : rangeReady()), 'ready');
});

test('an abort-ignoring fetch releases its watcher at timeout and discards late reply', async () => {
  const states: ProjectVideoRecoveryState[] = [];
  let release!: (response: Response) => void, cancelled = false;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const stop = watchProjectVideoRecovery({ url: '/clip', fetcher: () => pending,
    windowTarget: new EventTarget(), documentTarget: new EventTarget(), isVisible: () => true,
    maxRetries: 0, probeTimeoutMs: 250, onState: state => states.push(state), onResume: () => assert.fail('unexpected resume') });
  try {
    await new Promise(resolve => setTimeout(resolve, 320));
    assert.deepEqual(states, ['error']);
    release(new Response(new ReadableStream({cancel() { cancelled = true; }})));
    await settle(); await settle();
    assert.equal(cancelled, true);
    assert.deepEqual(states, ['error']);
  } finally { stop(); release(authReady()); }
});
