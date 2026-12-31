import { createRemoteJWKSet, jwtVerify } from 'jose';
import { allowed, errorResponse, isOriginKey, pick, privateHeaders, requestHeaders } from './shared.mjs';

let accessKeys;
function resolver(issuer) {
  if (accessKeys?.issuer !== issuer) {
    const keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs',issuer), {timeoutDuration:5000});
    accessKeys = {issuer, keys};
  }
  return accessKeys.keys;
}

// Access protects both static assets and the Worker. Recheck the signed
// identity on every API call, including an upload's WebSocket handshake.
async function owner(request, env) {
  const token = request.headers.get('cf-access-jwt-assertion');
  const issuer = env.ACCESS_ISSUER;
  if (!token || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
      !/^[0-9a-f]{64}$/.test(env.ACCESS_AUDIENCE) || !env.OWNER_EMAIL) return false;
  try {
    const {payload} = await jwtVerify(token, resolver(issuer), {
      issuer, audience:env.ACCESS_AUDIENCE, algorithms:['RS256'],
      requiredClaims:['exp','iat','sub','email'],
    });
    return payload.type === 'app' && typeof payload.email === 'string' &&
      payload.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase();
  } catch { return false; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const site = env.STUDIO_ORIGIN;
    if (url.origin !== site || !url.pathname.startsWith('/api/')) return errorResponse(404,'Nicht gefunden.');
    const upgrade = request.headers.get('upgrade')?.toLowerCase();
    const socket = upgrade === 'websocket';
    if (!allowed(request,url,site) || (upgrade && !socket) ||
        (socket && (request.method !== 'GET' || request.headers.get('origin') !== site))) {
      return errorResponse(403,'Nur Anfragen aus dem Hauptstudio sind erlaubt.');
    }
    if (!await owner(request,env)) return errorResponse(401,'Anmeldung erforderlich.');
    if (!isOriginKey(env.ZERO_ORIGIN_KEY) ||
        !/^https:\/\/br-[a-z0-9-]+-zerostudio\.compute\.c-\d+\.eu-central-1\.aws\.neon\.tech$/.test(env.STUDIO_BACKEND)) {
      return errorResponse(503,'Die Studio-Verbindung ist nicht eingerichtet.');
    }
    const headers = pick(request.headers,requestHeaders);
    headers.set('x-zero-origin',env.ZERO_ORIGIN_KEY);
    if (socket) headers.set('upgrade','websocket');
    try {
      const response = await fetch(env.STUDIO_BACKEND + url.pathname + url.search, {
        method:request.method, headers, body:request.body, redirect:'manual',
        signal:request.signal, cache:'no-store',
      });
      if (socket && response.status === 101 && response.webSocket) return response;
      if (socket || response.status >= 300 && response.status < 400 && response.status !== 304) {
        return errorResponse(502,'Die Studio-Verbindung wurde abgelehnt.');
      }
      const result = privateHeaders(response.headers);
      const size = response.headers.get('content-length');
      if (size && /^\d+$/.test(size) && !response.headers.has('content-encoding')) result.set('content-length',size);
      return new Response(response.body,{status:response.status,headers:result});
    } catch { return errorResponse(503,'Das Hauptstudio ist vorübergehend nicht erreichbar.'); }
  },
};
