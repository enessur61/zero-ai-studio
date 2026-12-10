import { readStudioPcmWav, MAX_STUDIO_AUDIO_BYTES } from '../../../lib/localAudioEditor.ts';
import { inspectGeneratedStudioWav } from '../../../lib/studioWavQuality.ts';
import { inspectRasterDataUrl, verifyRasterImage } from '../../../lib/localImageExport.ts';

export const MAX_LOCAL_ARTIFACTS = 8;
export const MAX_LOCAL_ARTIFACT_BYTES = 24 * 1024 * 1024;
export type LocalArtifactSource = 'brain' | 'music' | 'audio' | 'image';
export type LocalArtifactKind = 'audio' | 'image';
export type LocalArtifact = Readonly<{
  id: string; kind: LocalArtifactKind; source: LocalArtifactSource; name: string;
  blob: Blob; detail: string;
}>;
const rasterMime = /^image\/(?:png|jpeg|webp)$/u;
const maxImageBytes = 8 * 1024 * 1024;
const empty: readonly LocalArtifact[] = Object.freeze([]);

export function rasterBlobFromDataUrl(url: string): Blob {
  const { mime, bytes } = inspectRasterDataUrl(url);
  if (!rasterMime.test(mime)) throw new Error('Nur PNG, JPEG oder WebP können lokal übergeben werden.');
  const encoded = url.slice(url.indexOf(',') + 1), result = new Uint8Array(bytes);
  let offset = 0;
  for (let i = 0; i < encoded.length; i += 16384) {
    const chunk = atob(encoded.slice(i, i + 16384));
    for (let j = 0; j < chunk.length; j++) result[offset++] = chunk.charCodeAt(j);
  }
  return new Blob([result], { type: mime });
}
async function embedBlob(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 12288) chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 12288))));
  return `data:${blob.type};base64,${chunks.join('')}`;
}
export async function rasterArtifactDataUrl(blob: Blob): Promise<string> {
  if (!rasterMime.test(blob.type) || blob.size < 12 || blob.size > maxImageBytes) throw new Error('Nur lokale Rasterbilder bis 8 MiB sind zulässig.');
  const url = await embedBlob(blob);
  inspectRasterDataUrl(url);
  return url;
}
export async function localArtifactDataUrl(artifact: LocalArtifact): Promise<string> {
  if (artifact.kind === 'image') return rasterArtifactDataUrl(artifact.blob);
  if (artifact.blob.type !== 'audio/wav' || artifact.blob.size < 44 || artifact.blob.size > MAX_STUDIO_AUDIO_BYTES) throw new Error('Ungültige lokale WAV.');
  return embedBlob(artifact.blob);
}

/** A bounded, session-owned buffer of verified immutable media, never a project
 * archive or provider grant. Closing invalidates pending checks synchronously.
 * No automatic eviction: the user chooses which copies to remove. */
export class LocalArtifactShelf {
  private entries: readonly LocalArtifact[] = empty;
  private listeners = new Set<() => void>();
  private closed = false;
  private pending = false;
  private generation = 0;
  constructor(private readonly ownsSession: () => boolean = () => true) {}
  isOpen = (): boolean => !this.closed && this.ownsSession();
  snapshot = (): readonly LocalArtifact[] => this.isOpen() ? this.entries : empty;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(entries: readonly LocalArtifact[]) {
    this.entries = Object.freeze([...entries]);
    for (const listener of this.listeners) listener();
  }
  clear(): void { this.generation++; this.update(empty); }
  close(): void { this.closed = true; this.clear(); }
  remove(id: string): void {
    if (!this.isOpen()) return;
    if (this.entries.some(entry => entry.id === id)) this.update(this.entries.filter(entry => entry.id !== id));
  }
  read(id: string, kind: LocalArtifactKind): LocalArtifact | undefined {
    return this.snapshot().find(entry => entry.id === id && entry.kind === kind);
  }
  async publish(input: { source: LocalArtifactSource; name: string; blob: Blob }, signal?: AbortSignal): Promise<{ artifact: LocalArtifact; reused: boolean }> {
    const generation = this.generation;
    const check = () => {
      signal?.throwIfAborted();
      if (!this.isOpen() || generation !== this.generation) throw new Error('Die lokale Sitzung oder Medienfreigabe wurde beendet.');
    };
    check();
    if (this.pending) throw new Error('Eine Medienfreigabe wird bereits geprüft.');
    const { blob, source } = input;
    if (!(blob instanceof Blob) || !['brain', 'music', 'audio', 'image'].includes(source) || typeof input.name !== 'string') throw new Error('Ungültige lokale Medienfreigabe.');
    const kind = blob.type === 'audio/wav' ? 'audio' : rasterMime.test(blob.type) ? 'image' : undefined;
    if (!kind || blob.size < 12 || blob.size > (kind === 'audio' ? MAX_STUDIO_AUDIO_BYTES : maxImageBytes)) throw new Error('Nicht unterstütztes oder zu großes lokales Medium.');
    const name = input.name.replace(/[\u0000-\u001f\u007f/\\]/gu, '-').trim().slice(0, 100) || (kind === 'audio' ? 'Audio.wav' : 'Bild');
    this.pending = true;
    try {
      // SHA-256 binds exact bytes, independent of title, producing studio and URL.
      // No deduplication by user text, prompt or approximate media identity.
      if (!globalThis.crypto?.subtle) throw new Error('Lokale Integritätsprüfung benötigt einen sicheren Browserkontext.');
      const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      check();
      const id = `${blob.type}:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
      const existing = this.entries.find(entry => entry.id === id);
      if (existing) return { artifact: existing, reused: true };
      if (this.entries.length >= MAX_LOCAL_ARTIFACTS || this.entries.reduce((sum, entry) => sum + entry.blob.size, blob.size) > MAX_LOCAL_ARTIFACT_BYTES) {
        throw new Error('Lokale Medienablage voll (8 Dateien / 24 MiB). Entferne gezielt eine Kopie.');
      }
      let detail: string;
      if (kind === 'audio') {
        const pcm = await readStudioPcmWav(blob);
        check();
        const channels = pcm.channels.length === 1 ? 1 : 2;
        const verified = await inspectGeneratedStudioWav(blob, { frames: pcm.frames, channels, sampleRate: pcm.sampleRate });
        detail = `${verified.durationSec.toFixed(2)} s · ${pcm.sampleRate} Hz · ${channels === 1 ? 'Mono' : 'Stereo'}`;
      } else {
        const url = await rasterArtifactDataUrl(blob);
        check();
        const dimensions = await verifyRasterImage(url);
        detail = `${dimensions.width} × ${dimensions.height}`;
      }
      check();
      const artifact = Object.freeze({ id, source, kind, name, blob, detail });
      this.update([...this.entries, artifact]);
      return { artifact, reused: false };
    } finally { this.pending = false; }
  }
}
