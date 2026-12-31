const CACHE_PREFIX = 'zero-ai-studio-';
const CACHE_NAME = CACHE_PREFIX + 'shell-v2';
const CORE_ASSETS = ['/', '/manifest.webmanifest', '/icons/zero-icon.svg', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const response = await fetch('/', { cache: 'reload' });
    if (!response.ok || response.redirected) throw new Error('ZERO app shell could not be cached');
    const html = await response.clone().text();
    if (!html.includes('<div id="root">')) throw new Error('Missing ZERO app shell');
    await cache.put('/', response);
    const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
      .map((match) => match[1])
      .filter((url) => url.startsWith('/') && !url.startsWith('//'));
    for (const asset of [...CORE_ASSETS.slice(1), ...assets]) {
      const file = await fetch(asset, { cache: 'reload', redirect: 'error' });
      if (!file.ok || file.headers.get('content-type')?.includes('text/html')) throw new Error('Missing ZERO asset');
      await cache.put(asset,file);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Never cache private API responses or take over the standalone film PWA.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/film/') ||
      url.pathname.startsWith('/cdn-cgi/')) return;

  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        if (fresh.ok && !fresh.redirected && (await fresh.clone().text()).includes('<div id="root">')) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put('/', fresh.clone());
        }
        return fresh;
      } catch {
        return (await (await caches.open(CACHE_NAME)).match('/')) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/') && !request.headers.has('Range')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      const fresh = await fetch(request);
      if (fresh.status === 200 && !fresh.redirected && !fresh.headers.get('content-type')?.includes('text/html')) {
        await cache.put(request, fresh.clone()).catch(() => undefined);
      }
      return fresh;
    })());
  }
});
