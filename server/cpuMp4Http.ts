import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { CPU_MP4_MAX_INPUT_BYTES, cpuMp4Duration } from '../lib/cpuMp4ExportPolicy.ts';
import { cpuMp4Available, withCpuMp4Export, CpuMp4Unavailable } from './cpuMp4Export.ts';

function json(res: ServerResponse, status: number, body: object) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Called behind ZERO's authentication and exact same-origin gate. */
export async function handleCpuMp4Upload(req: IncomingMessage, res: ServerResponse, authorized: boolean): Promise<void> {
  if (!authorized) { json(res, 403, { error: 'CPU-Konverter: Anmeldung und gleicher Origin erforderlich.' }); return; }
  if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-encoding']) {
    json(res, 415, { error: 'Unkomprimierter WebM-Upload erforderlich.' }); return;
  }
  const length = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(length) || length <= 0 || length > CPU_MP4_MAX_INPUT_BYTES) {
    json(res, 413, { error: 'CPU-Konverter: maximal 32 MiB WebM.' }); return;
  }
  const duration = Number(req.headers['x-zero-duration']);
  const audio = req.headers['x-zero-audio'];
  try { cpuMp4Duration(duration); }
  catch { json(res, 400, { error: 'CPU-Konverter: maximal 120 Sekunden.' }); return; }
  if (audio !== '0' && audio !== '1') { json(res, 400, { error: 'Audio-Angabe fehlt.' }); return; }
  if (!(await cpuMp4Available())) { json(res, 503, { error: 'Eigener CPU-Konverter nicht freigegeben oder nicht verfügbar.' }); return; }
  if (req.aborted || res.destroyed) return;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const close = () => { if (!res.writableFinished) abort(); };
  req.once('aborted', abort);
  res.once('close', close);
  const timeout = setTimeout(abort, 240_000);
  try {
    await withCpuMp4Export(req, duration, audio === '1', controller.signal, async (file, size) => {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': size, 'Cache-Control': 'no-store' });
      await pipeline(createReadStream(file), res, { signal: controller.signal });
    });
  } catch (error) {
    if (!res.headersSent && !res.destroyed) {
      json(res, error instanceof CpuMp4Unavailable ? 503 : error instanceof RangeError ? 413 : 422,
        { error: 'CPU-Konvertierung fehlgeschlagen oder Zeitlimit erreicht; kein MP4 freigegeben.' });
    } else if (!res.writableFinished) res.destroy();
  } finally {
    clearTimeout(timeout);
    req.removeListener('aborted', abort);
    res.removeListener('close', close);
  }
}
