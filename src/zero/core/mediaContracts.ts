/** Existing adapter input contracts, not live availability or permission. */
export const LTX_SCENE_MAX_SECONDS = 10;
export const MAX_VOICE_PLAYBACK_RATE = 1.15;
export const LTX_MAX_SCENES = 120;
export const LTX_SCENE_MIN_SECONDS = 1;
export const LTX_PROMPT_MAX_CHARS = 2000;
export const QWEN_ROLE_MAX_CHARS = 420;
export const PIPER_DEVICE_MAX_CHARS = 1600;
export const PIPER_WORKER_MAX_CHARS = 5000;
export function piperTextFits(text: string, runtime: 'device' | 'piper'): boolean {
  const length = text.trim().length;
  return length > 0 && length <= (runtime === 'device' ? PIPER_DEVICE_MAX_CHARS : PIPER_WORKER_MAX_CHARS);
}
export function assertPiperText(text: string, runtime: 'device' | 'piper'): void {
  if (!piperTextFits(text, runtime)) throw new Error('Thorsten benötigt zwischen 1 und ' + (runtime === 'device' ? '1.600' : '5.000') + ' Zeichen pro Aufnahme. Keine automatische Kürzung.');
}

/** Durable provider result paths are relative, canonical and credential-free.
 * This validates only path syntax, not the result bytes or provider authority. */
export function validZeroGpuResultPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096 || !/^\/(?:gradio_api\/)?file=/.test(value) || /[?#\\\x00-\x20]/u.test(value)) return false;
  // Validate the file component after one decoding step as well. Encoded
  // spaces in real filenames remain supported; empty paths, malformed escapes
  // and decoded control/backslash or traversal segments are not file identities.
  let file: string;
  try { file = decodeURIComponent(value.slice(value.indexOf('file=') + 5)); }
  catch { return false; }
  if (!file.trim() || /[\\\x00-\x1f\x7f]/u.test(file) || file.split('/').some(part => part === '.' || part === '..')) return false;
  const url = new URL(value, 'https://example.invalid');
  return url.origin === 'https://example.invalid' && url.pathname === value;
}
