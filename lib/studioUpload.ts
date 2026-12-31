// Only the packaged Cloudflare client opts into Neon's binary upload transport.
// Local, native, small and third-party requests retain their original fetch.
const partSize = 512 * 1024;
const httpThreshold = 9 * 1024 * 1024;

// A build marker for client behavior only. Access is always verified server-side.
export function cloudflareClient() {
  return typeof document !== 'undefined' && Boolean(document.querySelector?.('meta[name="zero-deployment"][content="cloudflare"]'));
}

export async function studioFetch(path: string, init: RequestInit, fetcher: typeof fetch = fetch): Promise<Response> {
  const { body, signal } = init;
  if (!path.startsWith('/api/') || !['PUT','POST','PATCH'].includes(init.method?.toUpperCase() ?? '') ||
      !cloudflareClient() ||
      !(typeof body === 'string' || body instanceof Blob) ||
      (typeof body === 'string' ? body.length * 3 : body.size) <= httpThreshold) return fetcher(path,init);
  const bytes = typeof body === 'string' ? new Blob([body]) : body;
  if (bytes.size <= httpThreshold) return fetcher(path,init);
  signal?.throwIfAborted();
  const url = new URL(path,location.origin);
  if (url.protocol !== 'https:' || url.origin !== location.origin) throw new Error('Kein geschützter Studio-Zugang.');
  url.protocol='wss:';
  return new Promise<Response>((resolve,reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    let sent = 0, submitted = false, finished = false, length = 0;
    let result: ResponseInit | undefined;
    const chunks: ArrayBuffer[] = [];
    const timeout = setTimeout(()=>fail(), 10 * 60 * 1000);
    const cleanup = () => {
      finished = true;
      signal?.removeEventListener('abort',cancel);
      clearTimeout(timeout);
      if (socket.readyState < 2) socket.close();
    };
    function fail() {
      if (finished) return;
      cleanup();
      reject(new Error(submitted
        ? 'Übertragung unterbrochen. Bitte vor einem erneuten Versuch den Projektstand prüfen.'
        : 'Upload unterbrochen. Die Datei wurde nicht zur Verarbeitung freigegeben.'));
    }
    function cancel() {
      if (finished) return;
      cleanup();
      reject(signal?.reason || new DOMException('Abgebrochen','AbortError'));
    }
    signal?.addEventListener('abort',cancel,{once:true});
    socket.onclose = socket.onerror = fail;
    socket.onopen = () => {
      if (finished) return;
      const headers = new Headers(init.headers);
      const values: Record<string,string> = {};
      headers.forEach((value,key) => {
        if (key === 'content-type' || key === 'idempotency-key' || key.startsWith('x-zero-')) values[key] = value;
      });
      try { socket.send(JSON.stringify({method:init.method?.toUpperCase(),headers:values,size:bytes.size})); }
      catch { fail(); }
    };
    socket.onmessage = ({ data }) => {
      if (finished) return;
      try {
        if (!submitted) {
          if (data !== String(sent)) return fail();
          if (sent === bytes.size) {
            submitted = true;
            socket.send('submit');
            return;
          }
          const next = bytes.slice(sent,sent+partSize);
          sent += next.size;
          socket.send(next);
        } else if (!result) {
          const info = JSON.parse(data);
          if (!Number.isInteger(info.status) || info.status < 200 || info.status > 599) return fail();
          result = {status:info.status, headers:new Headers(info.headers)};
        } else if (data === 'done') {
          const declared = new Headers(result.headers).get('content-length');
          if (declared !== null && Number(declared) !== length) return fail();
          const response = new Response(length ? new Blob(chunks) : null,result);
          cleanup();
          resolve(response);
        } else if (data instanceof ArrayBuffer && (length += data.byteLength) <= 160 * 1024 * 1024) {
          chunks.push(data);
        } else fail();
      } catch { fail(); }
    };
  });
}
