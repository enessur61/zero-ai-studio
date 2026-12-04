import assert from 'node:assert/strict';
import { apiRequest } from '../lib/api.ts';

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  })) as typeof fetch;

  const controller = new AbortController();
  const request = apiRequest<{ ok: boolean }>('/api/video-export-abort-test', { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, (error: Error) => error.name === 'AbortError');
  console.log('apiRequest abort contract: caller cancellation remains an AbortError');
} finally {
  globalThis.fetch = originalFetch;
}
