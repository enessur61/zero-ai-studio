import { isLocalResearch, parseLocalStudioCommand, LOCAL_PACKAGE_MAX_STEPS, type LocalStudioOperation } from '../intelligence/localStudioCommand.ts';
import { createLocalTextBlob, formatLocalJson, replaceExactText, researchLocalSources, researchLocalQuestions, createTextSource, TEXT_SOURCE_LIMIT, TEXT_BATCH_LIMIT, TEXT_RESULT_LIMIT, prepareLocalTextWorkflow, localTextWorkflowReceiptArtifact, type LocalTextWorkflowReceipt, type TextSource } from './localTextWorkbench.ts';
import { planLocalMusic, localMusicStyleLabel } from '../../../lib/localMusicPlan.ts';
import { renderMusicToWavUrl } from '../../../lib/localAudioSynth.ts';
import { defaultStudioAudioEdit, readStudioPcmWav, renderStudioAudioEdit, prepareStudioQualityAudio, MAX_STUDIO_AUDIO_BYTES } from '../../../lib/localAudioEditor.ts';
import { inspectGeneratedStudioWav } from '../../../lib/studioWavQuality.ts';
import { renderLocalImageVariants, verifyRasterImage } from '../../../lib/localImageExport.ts';
import { rasterArtifactDataUrl, rasterBlobFromDataUrl, MAX_LOCAL_ARTIFACT_BYTES } from './localArtifactShelf.ts';

export type LocalStudioInputs = Readonly<{ sources: readonly TextSource[]; audio?: Blob; image?: Blob }>;
export type LocalStudioFile = Readonly<{ fileName: string; blob: Blob; preview?: string }>;
export type LocalStudioOutcome = Readonly<{ summary: string; files: readonly LocalStudioFile[]; completed: readonly string[] }>;
const MAX_PACKAGE_FILES = 13;
const PACKAGE_MANIFEST_NAME = 'zero-paketnachweis.json';
const MAX_PACKAGE_MANIFEST_BYTES = 8192;
type PackageFileRecord = Readonly<{ name: string; bytes: number; type: string; sha256: string }>;
const packageDigestPattern = /^[a-f0-9]{64}$/u;
const packageNamePattern = /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,155}\.(?:txt|json|wav|png|jpg|webp)$/u;
const textMime = 'text/plain;charset=utf-8';
function packageFileLimit(name: string, type: string): number {
  if (type === textMime && /\.(?:txt|json)$/u.test(name)) return TEXT_RESULT_LIMIT;
  if (type === 'audio/wav' && name.endsWith('.wav')) return MAX_STUDIO_AUDIO_BYTES;
  if ((type === 'image/png' && name.endsWith('.png')) || (type === 'image/jpeg' && name.endsWith('.jpg')) ||
      (type === 'image/webp' && name.endsWith('.webp'))) return LOCAL_IMAGE_LIMIT;
  return -1;
}
async function sha256(data: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Das lokale Paket benötigt einen sicheren Browserkontext.');
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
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
  textWorkflowReceipt?: LocalTextWorkflowReceipt; onTextWorkflowCheckpoint?: (receipt: LocalTextWorkflowReceipt) => void;
} = {}): Promise<LocalStudioOutcome> {
  check(options.signal);
  const command = parseLocalStudioCommand(input);
  if (active) throw new Error('Ein lokales Werkzeug arbeitet noch. Warte auf seinen Abschluss.');
  active = true;
  const completed: string[] = [];
  let prefix = '';
  const stage = async <T>(label: string, work: () => T | Promise<T>): Promise<T> => {
    check(options.signal);
    label = prefix + label;
    options.onProgress?.({ current: label, completed: [...completed] });
    check(options.signal);
    const value = await work();
    check(options.signal);
    completed.push(label);
    return value;
  };
  const executeOperation = async (command: LocalStudioOperation, input: string, inputs: LocalStudioInputs,
    audioEdit?: Extract<LocalStudioOperation, { kind: 'audio' }>): Promise<LocalStudioOutcome> => {
    if (command.kind === 'workflow') {
      const job = await stage('Textworkflow und Originalquellen pruefen', () => prepareLocalTextWorkflow(input, inputs.sources, options.textWorkflowReceipt, options.signal));
      options.onTextWorkflowCheckpoint?.(job.checkpoint());
      await stage('Bestaetigte Textschritte ausfuehren', () => job.advance(command.steps.length, options.signal, event => {
        options.onProgress?.({ current: `${prefix}${event.receipt.completed.length}/${event.receipt.steps} | ${event.current}`, completed: [...completed] });
        options.onTextWorkflowCheckpoint?.(event.receipt);
      }));
      const receipt = job.checkpoint();
      const artifacts = [...job.results(), localTextWorkflowReceiptArtifact(receipt)];
      const files = await stage('Gepruefte Arbeitskopien und Auftragsstand bereitstellen', () => artifacts.map(artifact => ({
        fileName: artifact.fileName, blob: createLocalTextBlob(artifact), preview: artifact.text.slice(0, 6000),
      })));
      return { summary: `${receipt.steps} lokale Textschritte abgeschlossen. Originale unveraendert.`, files, completed };
    }
    if (isLocalResearch(command) || command.kind === 'json' || command.kind === 'replace') {
      const artifact = await stage(isLocalResearch(command) ? 'Lokale Quellen durchsuchen' : 'Quelldatei bearbeiten', () => {
        if (command.kind === 'research') return researchLocalSources(inputs.sources, command.query);
        if (command.kind === 'research-set') return researchLocalQuestions(inputs.sources, command.queries, options.signal);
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
      const edit = command.kind === 'audio' ? command : audioEdit;
      if (edit?.repair) {
        const result = await stage('WAV-Signal prüfen und nachgewiesene Format-/Pegelprobleme korrigieren', () => prepareStudioQualityAudio(blob,
          { mono: edit.mono, exportRate: edit.exportRate }, options.signal));
        const report = result.quality;
        return { summary: `${summary} · ${report.reused ? 'Bytegleich wiederverwendet' : 'Geprüfte Qualitätskopie'} · ${result.sampleRate} Hz · ${result.channels === 1 ? 'Mono' : 'Stereo'} · DC ${Math.max(...report.before.dc.map(Math.abs)).toFixed(4)} → ${Math.max(...report.after.dc.map(Math.abs)).toFixed(4)} · keine Sprachrekonstruktion.`,
          files: [{ fileName: command.kind === 'music' ? 'zero-musik.wav' : 'zero-qualitaetskopie.wav', blob: result.blob }], completed };
      }
      const pcm = await stage('PCM-Daten und Dauer lesen', () => readStudioPcmWav(blob));
      // Same target geometry plus a freshly verified canonical WAV already at
      // the requested peak needs no second normalization or quantization.
      if (command.kind === 'audio' && (!command.mono || pcm.channels.length === 1) &&
          (command.exportRate === undefined || command.exportRate === pcm.sampleRate)) {
        const matching = await stage('Vorhandene WAV auf unveränderte Wiederverwendung prüfen', async () => {
          try {
            const info = await inspectGeneratedStudioWav(blob, { frames: pcm.frames, channels: pcm.channels.length === 1 ? 1 : 2, sampleRate: pcm.sampleRate });
            // Signed PCM16 has a one-sample quantization tolerance.
            return Math.abs(info.peak - Math.pow(10, -1 / 20)) <= 1 / 32768 ? info : undefined;
          } catch { return undefined; }
        });
        if (matching) return { summary: `Vorhandene WAV bytegleich wiederverwendet · ${matching.durationSec.toFixed(2)} s · ${pcm.sampleRate} Hz · ${pcm.channels.length === 1 ? 'Mono' : 'Stereo'} · Zielpegel geprüft.`,
          files: [{ fileName: 'zero-normalisiert.wav', blob }], completed };
      }
      const result = await stage(audioEdit ? 'Komposition direkt im gewählten Zielformat normalisieren' : 'Spitzenpegel normalisieren', () => renderStudioAudioEdit(pcm, {
        ...defaultStudioAudioEdit(pcm), normalizePeak: true, mono: edit?.mono ?? false,
        ...(edit?.exportRate !== undefined ? { exportRate: edit.exportRate } : {}),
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
  };
  try {
    if (options.textWorkflowReceipt && command.kind !== 'workflow') throw new Error('Ein Auftragsstand darf nur mit einem Workflow verwendet werden.');
    if (command.kind !== 'package') return await executeOperation(command, input, inputs);

    // Validate the entire explicit plan before starting any expensive operation.
    // Inputs are captured once, never chosen implicitly from prior chat history.
    if (options.onTextWorkflowCheckpoint) throw new Error('Text-Prüfpunkte separat im Textworkflow verwenden.');
    if (!globalThis.crypto?.subtle) throw new Error('Das lokale Paket benötigt einen sicheren Browserkontext.');
    const selected = { sources: inputs.sources.map(source => ({ name: source.name, text: source.text, bytes: source.bytes })), audio: inputs.audio, image: inputs.image };
    const requiresText = command.steps.some(({ command: step }) => step.kind === 'workflow' || isLocalResearch(step) || step.kind === 'json' || step.kind === 'replace');
    const sources = requiresText ? await stage('Paket-Textquellen prüfen', () => {
      if (!selected.sources.length || selected.sources.length > TEXT_SOURCE_LIMIT) throw new Error('Wähle die lokalen Textquellen.');
      const captured = selected.sources.map(source => createTextSource(source.name, source.text));
      if (captured.some((source, i) => source.bytes !== selected.sources[i].bytes) || captured.reduce((n, source) => n + source.bytes, 0) > TEXT_BATCH_LIMIT) throw new Error('Ungültige Quellengröße.');
      for (const { command: step } of command.steps) {
        for (const text of step.kind === 'workflow' ? step.steps : [step]) {
          if ((text.kind === 'json' || text.kind === 'replace') && !captured[text.source]) throw new Error('Die angegebene lokale Quelle fehlt.');
        }
      }
      return Object.freeze(captured);
    }) : [];
    const captured: LocalStudioInputs = { sources, audio: selected.audio, image: selected.image };
    // Check required media presence and size before any rendering. Each actual
    // operation still applies its own decoder and output quality checks.
    for (const { command: step } of command.steps) {
      if (step.kind === 'audio' && !step.fromMusic && (!captured.audio || captured.audio.size < 44 || captured.audio.size > MAX_STUDIO_AUDIO_BYTES)) throw new Error('Wähle eine lokale PCM16-WAV-Datei.');
      if (step.kind === 'image') {
        if (!captured.image) throw new Error('Wähle zuerst ein lokales Bild.');
        assertImageFile(captured.image);
      }
      if (step.kind === 'music' && typeof OfflineAudioContext !== 'function') throw new Error('Lokale Musiksynthese ist in diesem Browser nicht verfügbar.');
    }
    const files: LocalStudioFile[] = [];
    const summaries: string[] = [];
    let total = 0;
    let fusedAudio = false;
    for (let index = 0; index < command.steps.length; index++) {
      const step = command.steps[index];
      const next = command.steps[index + 1]?.command;
      const fusion = step.command.kind === 'music' && next?.kind === 'audio' && next.fromMusic ? next : undefined;
      prefix = `${index + 1}${fusion ? '+' + (index + 2) : ''}/${command.steps.length} · `;
      const result = await executeOperation(step.command, step.input, captured, fusion);
      check(options.signal);
      for (const file of result.files) {
        if (files.length >= MAX_PACKAGE_FILES || files.some(saved => saved.fileName === file.fileName) || (total += file.blob.size) > MAX_LOCAL_ARTIFACT_BYTES) {
          throw new Error('Lokales Paket überschreitet das Dateilimit oder 24 MiB.');
        }
        files.push(Object.freeze(file));
      }
      summaries.push(result.summary);
      if (fusion) { fusedAudio = true; index++; }
    }
    prefix = '';
    const manifest = await stage('Vollständiges Paket und Dateihashes prüfen', async () => {
      const records: PackageFileRecord[] = [];
      for (const file of files) {
        check(options.signal);
        if (!packageNamePattern.test(file.fileName) || file.blob.size > packageFileLimit(file.fileName, file.blob.type)) throw new Error('Ungültiges Paketformat.');
        records.push({ name: file.fileName, bytes: file.blob.size, type: file.blob.type, sha256: await sha256(await file.blob.arrayBuffer()) });
      }
      check(options.signal);
      const text = JSON.stringify({ version: 1, kind: 'zero-local-studio-package', steps: command.steps.length,
        fusedMusicAudio: fusedAudio, files: records }, null, 2) + '\n';
      const blob = createLocalTextBlob({ fileName: PACKAGE_MANIFEST_NAME, text, summary: 'SHA-256-Dateinachweis' });
      if (blob.size > MAX_PACKAGE_MANIFEST_BYTES || total + blob.size > MAX_LOCAL_ARTIFACT_BYTES) throw new Error('Lokales Paket überschreitet 24 MiB.');
      return Object.freeze({ fileName: PACKAGE_MANIFEST_NAME, blob, preview: text });
    });
    return { summary: `${command.steps.length} freigegebene Schritte · ${files.length} geprüfte Dateien. ${fusedAudio ? 'Musik und Zielformat in einem Audio-Bearbeitungsschritt verbunden. ' : ''}${summaries.join(' | ')}`, files: Object.freeze([...files, manifest]), completed };
  } finally { active = false; }
}

/** Restore downloaded results, not execution authority. The unsigned manifest
 * only binds a selection to exact bytes; independently validate each media
 * format/signal and never execute instructions from imported text. */
export async function verifyLocalStudioPackage(selection: readonly (Blob & { name: string })[], options: {
  signal?: AbortSignal; onProgress?: (progress: LocalStudioProgress) => void;
} = {}): Promise<LocalStudioOutcome> {
  check(options.signal);
  if (active) throw new Error('Ein lokales Werkzeug arbeitet noch. Warte auf seinen Abschluss.');
  if (!Array.isArray(selection) || selection.length < 2 || selection.length > MAX_PACKAGE_FILES + 1) throw new Error('Wähle Paketnachweis und alle Paketdateien.');
  const selected = new Map<string, Blob>();
  let total = 0;
  for (const file of selection) {
    if (!(file instanceof Blob) || !('name' in file) || typeof file.name !== 'string' || !packageNamePattern.test(file.name) || selected.has(file.name) ||
        (total += file.size) > MAX_LOCAL_ARTIFACT_BYTES) throw new Error('Ungültige, doppelte oder zu große Paketdateien.');
    selected.set(file.name, file);
  }
  const manifestBlob = selected.get(PACKAGE_MANIFEST_NAME);
  if (!manifestBlob || manifestBlob.size < 2 || manifestBlob.size > MAX_PACKAGE_MANIFEST_BYTES) throw new Error('Paketnachweis fehlt oder ist zu groß.');
  if (!globalThis.crypto?.subtle) throw new Error('Das lokale Paket benötigt einen sicheren Browserkontext.');
  active = true;
  const completed: string[] = [];
  const stage = async <T>(label: string, work: () => T | Promise<T>): Promise<T> => {
    check(options.signal);
    options.onProgress?.({ current: label, completed: [...completed] });
    check(options.signal);
    const result = await work();
    check(options.signal);
    completed.push(label);
    return result;
  };
  try {
    const { text, records } = await stage('Paketnachweis und vollständige Dateiauswahl prüfen', async () => {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await manifestBlob.arrayBuffer());
      const manifest: unknown = JSON.parse(text);
      if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || Object.keys(manifest).sort().join(',') !== 'files,fusedMusicAudio,kind,steps,version') throw new Error('Ungültiger Paketnachweis.');
      const m = manifest as { version: unknown; kind: unknown; steps: number; fusedMusicAudio: unknown; files: unknown };
      if (m.version !== 1 || m.kind !== 'zero-local-studio-package' || !Number.isSafeInteger(m.steps) || m.steps < 2 ||
          m.steps > LOCAL_PACKAGE_MAX_STEPS || typeof m.fusedMusicAudio !== 'boolean' || !Array.isArray(m.files) ||
          m.files.length < 1 || m.files.length > MAX_PACKAGE_FILES || m.files.length !== selected.size - 1) throw new Error('Ungültiger oder unvollständiger Paketnachweis.');
      const seen = new Set<string>();
      const records: PackageFileRecord[] = [];
      for (const value of m.files) {
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'bytes,name,sha256,type') throw new Error('Ungültiger Dateinachweis.');
        const record = value as PackageFileRecord;
        if (typeof record.name !== 'string' || !packageNamePattern.test(record.name) || record.name === PACKAGE_MANIFEST_NAME || seen.has(record.name) ||
            typeof record.type !== 'string' || !Number.isSafeInteger(record.bytes) || record.bytes < 0 || record.bytes > packageFileLimit(record.name, record.type) ||
            typeof record.sha256 !== 'string' || !packageDigestPattern.test(record.sha256) || selected.get(record.name)?.size !== record.bytes) throw new Error('Paketdatei fehlt oder Dateinachweis ungültig.');
        seen.add(record.name);
        records.push(record);
      }
      createLocalTextBlob({ fileName: PACKAGE_MANIFEST_NAME, text, summary: 'Lokaler Dateinachweis' });
      return { text, records };
    });
    const files: LocalStudioFile[] = [];
    for (const record of records) {
      const file = await stage(`${record.name} · SHA-256 und Dateiformat prüfen`, async () => {
        const source = selected.get(record.name)!;
        if (await sha256(await source.arrayBuffer()) !== record.sha256) throw new Error(`Paketdatei verändert: ${record.name}`);
        check(options.signal);
        // Browser download MIME metadata can change; reconstruct only the
        // allowlisted type and then validate the actual bytes again.
        const blob = source.slice(0, source.size, record.type);
        let preview: string | undefined;
        if (record.type === textMime) {
          const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await blob.arrayBuffer());
          createLocalTextBlob({ fileName: record.name, text: decoded, summary: 'Inerte Textkopie' });
          if (record.name.endsWith('.json')) JSON.parse(decoded);
          preview = decoded.slice(0, 6000);
        } else if (record.type === 'audio/wav') {
          const pcm = await readStudioPcmWav(blob);
          check(options.signal);
          await inspectGeneratedStudioWav(blob, { frames: pcm.frames, channels: pcm.channels.length === 1 ? 1 : 2, sampleRate: pcm.sampleRate });
        } else {
          const url = await rasterArtifactDataUrl(blob);
          check(options.signal);
          await verifyRasterImage(url);
        }
        return Object.freeze({ fileName: record.name, blob, ...(preview === undefined ? {} : { preview }) });
      });
      files.push(file);
    }
    check(options.signal);
    files.push(Object.freeze({ fileName: PACKAGE_MANIFEST_NAME, blob: manifestBlob.slice(0, manifestBlob.size, textMime), preview: text }));
    return { summary: `${records.length} gespeicherte Dateien bytegleich bestätigt und erneut geprüft. Keine Neuproduktion. Der Nachweis bestätigt Dateiintegrität, nicht Herkunft oder ursprüngliche Ausführungsberechtigung.`, files: Object.freeze(files), completed };
  } finally { active = false; }
}
