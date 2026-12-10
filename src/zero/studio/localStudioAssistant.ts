import { parseLocalStudioCommand } from '../intelligence/localStudioCommand.ts';
import { createLocalTextBlob, formatLocalJson, replaceExactText, researchLocalSources, type TextSource } from './localTextWorkbench.ts';
import { planLocalMusic, localMusicStyleLabel } from '../../../lib/localMusicPlan.ts';
import { renderMusicToWavUrl } from '../../../lib/localAudioSynth.ts';
import { defaultStudioAudioEdit, readStudioPcmWav, renderStudioAudioEdit, MAX_STUDIO_AUDIO_BYTES } from '../../../lib/localAudioEditor.ts';
import { inspectGeneratedStudioWav } from '../../../lib/studioWavQuality.ts';
import { renderLocalImageVariants } from '../../../lib/localImageExport.ts';
import { rasterArtifactDataUrl, rasterBlobFromDataUrl } from './localArtifactShelf.ts';

export type LocalStudioInputs = Readonly<{ sources: readonly TextSource[]; audio?: Blob; image?: Blob }>;
export type LocalStudioFile = Readonly<{ fileName: string; blob: Blob; preview?: string }>;
export type LocalStudioOutcome = Readonly<{ summary: string; files: readonly LocalStudioFile[]; completed: readonly string[] }>;
export type LocalStudioProgress = Readonly<{ current: string; completed: readonly string[] }>;
export const LOCAL_IMAGE_LIMIT = 8 * 1024 * 1024;
let active = false; // Also covers a remounted assistant until an unabortable browser operation drains.

function check(signal?: AbortSignal) { signal?.throwIfAborted(); }
function assertImageFile(blob: Blob) {
  if (blob.size < 12 || blob.size > LOCAL_IMAGE_LIMIT || !/^image\/(?:png|jpeg|webp)$/u.test(blob.type)) {
    throw new Error('Wähle ein lokales PNG-, JPEG- oder WebP-Bild bis 8 MiB.');
  }
}
async function imageDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
  assertImageFile(blob);
  check(signal);
  const url = await rasterArtifactDataUrl(blob);
  check(signal);
  return url;
}

/** Compile only a user's explicit command and execute the closed, local tool chain.
 * No provider adapter, project mutation, imported instruction, storage or remote fallback.
 * Publish only complete, validated results. Cancellation discards late results; it
 * cannot interrupt OfflineAudioContext or an already-running image decode. */
export async function executeLocalStudioCommand(input: string, inputs: LocalStudioInputs, options: {
  signal?: AbortSignal; onProgress?: (progress: LocalStudioProgress) => void;
} = {}): Promise<LocalStudioOutcome> {
  check(options.signal);
  const command = parseLocalStudioCommand(input);
  if (active) throw new Error('Ein lokales Werkzeug arbeitet noch. Warte auf seinen Abschluss.');
  active = true;
  const completed: string[] = [];
  const stage = async <T>(label: string, work: () => T | Promise<T>): Promise<T> => {
    check(options.signal);
    options.onProgress?.({ current: label, completed: [...completed] });
    check(options.signal);
    const value = await work();
    check(options.signal);
    completed.push(label);
    return value;
  };
  try {
    if (command.kind === 'research' || command.kind === 'json' || command.kind === 'replace') {
      const artifact = await stage(command.kind === 'research' ? 'Lokale Quellen durchsuchen' : 'Quelldatei bearbeiten', () => {
        if (command.kind === 'research') return researchLocalSources(inputs.sources, command.query);
        const source = inputs.sources[command.source];
        if (!source) throw new Error('Die angegebene lokale Quelle fehlt.');
        return command.kind === 'json' ? formatLocalJson(source) : replaceExactText(source, command.find, command.replacement);
      });
      const blob = await stage('Textausgabe und Dateiname prüfen', () => createLocalTextBlob(artifact));
      return { summary: artifact.summary, files: [{ fileName: artifact.fileName, blob, preview: artifact.text.slice(0, 6000) }], completed };
    }
    if (command.kind === 'music' || command.kind === 'audio') {
      let blob: Blob;
      let summary: string;
      if (command.kind === 'music') {
        if (typeof OfflineAudioContext !== 'function') throw new Error('Lokale Musiksynthese ist in diesem Browser nicht verfügbar.');
        const plan = await stage('Musikstil und Arrangement bestimmen', () => planLocalMusic(command.description, command.durationSec));
        blob = await stage('Instrumentalmusik lokal rendern', async () => {
          const generated = await renderMusicToWavUrl(plan.params, plan.style);
          // The existing synthesizer creates a preview URL; this chain owns only the Blob.
          URL.revokeObjectURL(generated.url);
          return generated.blob;
        });
        summary = `Regelbasierte Instrumentalmusik · ${localMusicStyleLabel(plan.style)} · ${plan.params.bpm} BPM`;
      } else {
        if (!inputs.audio || inputs.audio.size > MAX_STUDIO_AUDIO_BYTES) throw new Error('Wähle eine lokale PCM16-WAV-Datei.');
        blob = inputs.audio;
        summary = 'Lokale WAV-Bearbeitung';
      }
      const pcm = await stage('PCM-Daten und Dauer lesen', () => readStudioPcmWav(blob));
      const result = await stage('Spitzenpegel normalisieren', () => renderStudioAudioEdit(pcm, {
        ...defaultStudioAudioEdit(pcm), normalizePeak: true, mono: command.kind === 'audio' && command.mono,
        ...(command.kind === 'audio' && command.exportRate !== undefined ? { exportRate: command.exportRate } : {}),
      }, options.signal));
      const verified = await stage('Fertige WAV und Signal prüfen', () => inspectGeneratedStudioWav(result.blob, result));
      if (verified.peak > Math.pow(10, -1 / 20) + 1 / 32768) throw new Error('Die vorgesehene Spitzenpegelreserve wurde überschritten.');
      return { summary: `${summary} · ${verified.durationSec.toFixed(2)} s · ${result.channels === 1 ? 'Mono' : 'Stereo'} · ${result.sampleRate} Hz · Spitzenpegel ${Math.round(20 * Math.log10(verified.peak) * 10) / 10} dBFS${result.gainLimited ? ' · Verstärkung begrenzt' : ''}. Keine neuronale Erzeugung.`,
        files: [{ fileName: command.kind === 'music' ? 'zero-lokale-musik.wav' : 'zero-normalisiert.wav', blob: result.blob }], completed };
    }
    if (!inputs.image) throw new Error('Wähle zuerst ein lokales Bild.');
    const url = await stage('Lokales Rasterbild prüfen', () => imageDataUrl(inputs.image!, options.signal));
    const variants = await stage('Bildformate rendern und dekodieren', () => renderLocalImageVariants(url, command.ratios.map(ratio => ({
      ratio, mime: command.mime, horizontal: command.horizontal, vertical: .5, maxEdge: 1920, look: command.look,
    }))));
    const files = await stage('Geprüfte Bilddateien bereitstellen', () => variants.map(variant => ({
      fileName: `zero-bild-${variant.ratio.replace(':', 'x')}.${variant.mime === 'image/png' ? 'png' : 'jpg'}`,
      blob: rasterBlobFromDataUrl(variant.dataUrl),
    })));
    return { summary: `Lokale Bildvarianten · ${variants.map(item => `${item.ratio}: ${item.width} × ${item.height}`).join(' · ')}${command.look ? ` · Farbkurve ${command.look}` : ''}. Original unverändert.`, files, completed };
  } finally { active = false; }
}
