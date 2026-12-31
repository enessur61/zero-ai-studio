import { timingSafeEqual } from 'node:crypto';
import { cloudflareBranch } from '../../server/databaseTargetGuard.ts';
import { allowed, errorResponse, isOriginKey } from './shared.mjs';
import { studioHttp } from './node-http.mjs';
import { upgradeWebSocket } from '@neon/functions';
import { attachUpload } from './uploads.mjs';

export function originAuthorized(request, key) {
  const given = request.headers.get('x-zero-origin');
  return isOriginKey(key) && isOriginKey(given) && timingSafeEqual(Buffer.from(key), Buffer.from(given));
}

let initialized;
async function prepare(env) {
  if (!cloudflareBranch(env) || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(env.ZERO_STUDIO_ORIGIN) ||
      env.ZERO_OPENCODE_ENABLED !== 'false' || env.ZERO_COST_GUARD_FREE_ONLY_CONFIRMED !== 'false' ||
      env.ZERO_COST_RESOURCE_GUARD_FREE_ONLY_CONFIRMED !== 'false' ||
      ['HF_TOKEN','HUGGINGFACE_TOKEN','GEMINI_API_KEY','CLOUDFLARE_API_TOKEN','ZERO_TTS_WORKER_TOKEN',
        'ZERO_VIDEO_ENGINE_TOKEN','ZERO_WEB_SEARCH_TOKEN','OPENAI_API_KEY'].some(key => env[key])) {
    throw new Error('Unconfirmed runtime');
  }
  const { cloudflareStudioListener } = await import('../../server.ts');
  return studioHttp(await cloudflareStudioListener(), env.ZERO_STUDIO_ORIGIN);
}

export default {
  async fetch(request) {
    const env = process.env;
    if (!originAuthorized(request, env.ZERO_ORIGIN_KEY)) return new Response(null, {status:401});
    const url = new URL(request.url);
    if (!allowed(request, url, env.ZERO_STUDIO_ORIGIN)) return errorResponse(403,'Anfrage abgelehnt.');
    try {
      // Retry a failed cold start on the next request, never retry a write.
      initialized ??= prepare(env).catch(error => { initialized = undefined; throw error; });
      const handler = await initialized;
      if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        if (request.method !== 'GET' || request.headers.get('origin') !== env.ZERO_STUDIO_ORIGIN) {
          return errorResponse(403,'Anfrage abgelehnt.');
        }
        const {socket,response} = upgradeWebSocket(request);
        attachUpload(socket,request,env.ZERO_STUDIO_ORIGIN,handler);
        return response;
      }
      return await handler(request);
    } catch (error) {
      // Expose neither SQL nor connection details on failure.
      const reply = errorResponse(503,'Das Hauptstudio konnte nicht sicher geladen werden. Bitte erneut versuchen.');
      const code = String(error?.code || '');
      if (/^(?:[0-9]{2}[0-9A-Z]{3}|E[A-Z_]{3,30})$/.test(code)) reply.headers.set('x-zero-stage',code);
      return reply;
    }
  },
};
