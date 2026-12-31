import { allowed, pick, requestHeaders } from './shared.mjs';

// HTTP on Neon accepts 10 MiB. Use the supported binary WebSocket transport
// for larger assets, keeping the real HTTP validators and idempotency keys.
// Unfinished transfers never reach Express or permanent storage.
const MiB = 1024 * 1024;
const frame = 512 * 1024;
let reserved = 0;
function limit(path, method, headers) {
  const type = headers.get('content-type')?.split(';')[0].trim();
  if (method === 'POST' && /^\/api\/system\/zip-import\/(preview|restore)$/.test(path) && type === 'application/zip') return 160 * MiB;
  if (method === 'PUT' && /^\/api\/projects\/[^/]+\/scenes\/[^/]+\/video$/.test(path) && type === 'application/octet-stream') return 100 * MiB;
  if (method === 'POST' && path === '/api/video/export/cpu' && type === 'application/octet-stream') return 32 * MiB;
  if (['PUT','POST','PATCH'].includes(method) && type === 'application/json') return 26 * MiB;
  return 0;
}
export function attachUpload(socket, handshake, studio, handler) {
  const url = new URL(handshake.url);
  const controller = new AbortController();
  let payload, headers, method, busy = false, offset = 0, held = 0, closed = false;
  const timer = setTimeout(() => stop(1008), 10 * 60 * 1000);
  const origin = handshake.headers.get('origin');
  function stop(code) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    controller.abort();
    reserved -= held;
    held = 0;
    payload = undefined;
    if (socket.readyState === 1) socket.close(code);
  }
  async function submit() {
    try {
      headers.set('content-length',String(offset));
      headers.set('origin',studio);
      const input = new Request(url, {method,headers,body:payload,signal:controller.signal});
      payload = undefined;
      const result = await handler(input);
      if (closed) return;
      socket.send(JSON.stringify({status:result.status,headers:Object.fromEntries(result.headers)}));
      if (result.body) for await (const bytes of result.body) {
        for (let i=0;i<bytes.length;i+=frame) {
          while (!closed && socket.bufferedAmount > 4 * MiB) await new Promise(resolve=>setTimeout(resolve,10));
          if (closed) return;
          socket.send(bytes.subarray(i,i+frame));
        }
      }
      socket.send('done');
      stop(1000);
    } catch { stop(1011); }
  }
  socket.binaryType = 'arraybuffer';
  socket.addEventListener('error', () => stop(1011));
  socket.addEventListener('close', () => stop(1000));
  socket.addEventListener('message', ({data}) => {
    try {
      if (closed || busy || origin !== studio || !allowed(handshake,url,studio)) return stop(1008);
      if (!payload) {
        if (typeof data !== 'string' || data.length > 8192) return stop(1008);
        const info = JSON.parse(data);
        method = info.method;
        headers = pick(new Headers(info.headers),requestHeaders);
        const size = info.size;
        if (!Number.isSafeInteger(size) || size <= 0 || size > limit(url.pathname,method,headers) ||
            reserved + size > 200 * MiB) return stop(1008);
        payload = new Uint8Array(size);
        held = size;
        reserved += size;
      } else if (data === 'submit') {
        if (payload.length !== offset) return stop(1008);
        busy = true;
        void submit();
        return;
      } else {
        if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength>frame ||
            offset+data.byteLength>payload.length) return stop(1008);
        payload.set(new Uint8Array(data),offset);
        offset += data.byteLength;
      }
      socket.send(String(offset));
    } catch { stop(1008); }
  });
}
