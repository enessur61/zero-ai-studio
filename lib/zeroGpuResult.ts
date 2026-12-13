import { createParser } from '../src/zero/vendor/eventsource-parser/parse.ts';
import type { EventSourceMessage } from '../src/zero/vendor/eventsource-parser/types.ts';
import { readProviderChunk } from '../src/zero/core/providerStream.ts';
import { providerStreamFailure, ZeroGpuProductionPausedError, type ZeroGpuProviderLabel } from './zeroGpuDiagnostics.ts';

const MAX_EVENT_CHARS = 256000;
const MAX_STREAM_BYTES = 8 * 1024 * 1024;

/** Shared Gradio terminal result reader for LTX and Qwen. The upstream SSE
 * parser decodes fields and multiline data; ZERO bounds the entire raw block
 * (including ignored fields), rejects ambiguous terminal headers and never
 * follows SSE retry/id directives or invents a completion at EOF. */
export async function readZeroGpuResult(events: Response, active: AbortSignal, provider: ZeroGpuProviderLabel = 'ZeroGPU', observer?: {
  /** Forward original bytes, with backpressure, after parsing each chunk. */
  onChunk: (bytes: Uint8Array) => Promise<void>;
  /** The terminal chunk must wait for the durable provider receipt. */
  onComplete: (result: unknown) => Promise<void>;
  /** Persist an explicit classified terminal rejection before forwarding it. */
  onTerminalRejection?: (error: ZeroGpuProductionPausedError) => Promise<void>;
}): Promise<unknown> {
  active.throwIfAborted();
  const reader = events.body?.getReader();
  if (!reader) throw new Error(provider + ': ZeroGPU-Ergebnisstream fehlt.');
  const tooLarge = () => new Error(provider + ': ZeroGPU-Ergebnisstream zu groß.');
  const invalid = () => new ZeroGpuProductionPausedError(provider + ': Ungültiges Auftragsergebnis. Kein automatischer Neuversuch.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let result: unknown, complete = false, parsed: EventSourceMessage | undefined;
  let fragments: string[] = [], length = 0, bytes = 0;
  let lineEmpty = true, skipLF = false;
  const parser = createParser({
    maxBufferSize: MAX_EVENT_CHARS,
    onEvent(event) { parsed = event; },
    onError(error) { if (error.type === 'max-buffer-size-exceeded') throw tooLarge(); },
  });
  function append(text: string) {
    length += text.length;
    if (length > MAX_EVENT_CHARS) throw tooLarge();
    if (text) fragments.push(text);
  }
  function dispatch() {
    const block = fragments.join('');
    fragments = [];
    length = 0;
    // SSE ignores data-less events. Gradio terminal messages are stronger:
    // an error without data still stops the job, and a complete without data
    // is invalid. No subsequent message may replace that terminal evidence.
    const headers = block.split('\n').filter(line => line === 'event' || line.startsWith('event:'));
    if (headers.length > 1) throw invalid();
    const kind = headers[0]?.slice(6).trim();
    parsed = undefined;
    parser.feed(block);
    const event = parsed as EventSourceMessage | undefined;
    if (kind === 'error') throw providerStreamFailure(event?.data ?? '', provider);
    if (kind !== 'complete') return;
    if (event?.event?.trim() !== 'complete') throw invalid();
    try { result = JSON.parse(event.data); } catch { throw invalid(); }
    complete = true;
  }
  function feed(text: string) {
    if (!text) return;
    // Normalize split CRLF and bare CR without growing a repeatedly concatenated
    // pending string. Every block is joined once, at its actual blank line.
    if (skipLF && text.startsWith('\n')) text = text.slice(1);
    skipLF = text.endsWith('\r');
    text = text.replace(/\r\n?/g, '\n');
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const newline = text.charCodeAt(i) === 10;
      if (newline && lineEmpty) {
        append(text.slice(start, i + 1));
        dispatch();
        if (complete) return;
        start = i + 1;
      }
      lineEmpty = newline;
    }
    append(text.slice(start));
  }
  try {
    while (!complete) {
      const { done, value } = await readProviderChunk(reader, active);
      active.throwIfAborted();
      bytes += value?.byteLength ?? 0;
      if (bytes > MAX_STREAM_BYTES) throw tooLarge();
      let decoded: string;
      try { decoded = done ? decoder.decode() : decoder.decode(value, { stream: true }); }
      catch { throw invalid(); }
      try { feed(decoded); }
      catch (error) {
        // Forward the original terminal error event, not an invented SSE result.
        if (observer?.onTerminalRejection && error instanceof ZeroGpuProductionPausedError && error.reason !== 'unknown') await observer.onTerminalRejection(error);
        if (observer && value) await observer.onChunk(value);
        throw error;
      }
      if (complete && observer) await observer.onComplete(result);
      if (observer && value) await observer.onChunk(value);
      if (done) break;
    }
    active.throwIfAborted();
    if (!complete) throw new ZeroGpuProductionPausedError(provider + ': Ergebnisstream endete ohne Abschlussbestätigung. Kein automatischer Neuversuch.');
    return result;
  } finally { void reader.cancel().catch(() => undefined); }
}
