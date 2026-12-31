// Shared by the Worker and the private Node origin. Accept only the studio's
// protocol, never forward cookies, client-supplied identity or routing headers.
export const requestHeaders = [
  'accept', 'content-type', 'range', 'if-range', 'if-none-match', 'if-match',
  'idempotency-key', 'origin', 'x-zero-zip-confirmation', 'x-zero-drafts',
  'x-zero-duration', 'x-zero-audio', 'x-zero-video-type', 'x-zero-wan-job-id',
  'x-zero-production-signature', 'x-zero-repair-sha256', 'x-zero-video-source',
];
export const responseHeaders = [
  'content-type', 'content-disposition', 'content-range', 'accept-ranges',
  'etag', 'retry-after', 'last-modified', 'content-language',
];
export function pick(source, keys) {
  const headers = new Headers();
  for (const key of keys) {
    const value = source.get(key);
    if (value !== null) headers.set(key, value);
  }
  return headers;
}
export function privateHeaders(source) {
  const headers = pick(source, responseHeaders);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return headers;
}
export function errorResponse(status, error) {
  return Response.json({ error }, { status, headers: privateHeaders(new Headers()) });
}
export function allowed(request, url, studio, method = request.method) {
  if (!url.pathname.startsWith('/api/') || url.pathname.includes('//') ||
      /%(?:2f|5c|00|0d|0a)/i.test(url.pathname) ||
      !['HEAD','GET','POST','PUT','PATCH','DELETE'].includes(method) ||
      request.headers.has('content-encoding')) return false;
  const origin = request.headers.get('origin');
  if (origin && origin !== studio) return false;
  if (method !== 'GET' && method !== 'HEAD' && origin !== studio) return false;
  return true;
}
export const isOriginKey = value => typeof value === 'string' && /^[a-f0-9]{80}$/.test(value);
