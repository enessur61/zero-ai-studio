import { createServer, request } from 'node:http';
import { duplexPair, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pick, privateHeaders, requestHeaders } from './shared.mjs';

// Run the original Express router with real Node request/response semantics.
// One private duplex per request, no TCP listener or outbound HTTP connection.
export function studioHttp(listener, studio) {
  const server = createServer(listener);
  const host = new URL(studio).host;
  return function serve(input) {
    const url = new URL(input.url);
    const headers = pick(input.headers, requestHeaders);
    headers.set('host', host);
    headers.set('x-forwarded-proto', 'https');
    headers.set('connection', 'close');
    const size = input.headers.get('content-length');
    if (size && /^\d+$/.test(size) && input.body) headers.set('content-length',size);
    return new Promise((resolve, reject) => {
      const [inbound, outbound] = duplexPair();
      const close = () => { inbound.destroy(); outbound.destroy(); };
      const failed = error => { close(); reject(error); };
      inbound.on('error', failed);
      outbound.on('error', failed);
      const req = request({
        method: input.method, path: url.pathname + url.search,
        headers: Object.fromEntries(headers),
        signal: input.signal, createConnection: () => outbound,
      }, incoming => {
        incoming.once('close', close);
        incoming.once('error', failed);
        try {
          const status = incoming.statusCode;
          const values = new Headers();
          for (const [k,v] of Object.entries(incoming.headers)) {
            if (typeof v === 'string') values.set(k,v);
          }
          const result = privateHeaders(values);
          const length = values.get('content-length');
          if (length && /^\d+$/.test(length)) result.set('content-length',length);
          const none = input.method === 'HEAD' || [204,205,304].includes(status);
          if (none) incoming.resume();
          resolve(new Response(none ? null : Readable.toWeb(incoming), {status, headers:result}));
        } catch (error) { failed(error); }
      });
      req.once('error', failed);
      server.emit('connection', inbound);
      if (input.body) void pipeline(Readable.fromWeb(input.body), req).catch(failed);
      else req.end();
    });
  };
}
