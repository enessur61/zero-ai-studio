import { LocalArtifactPicker, ShareLocalArtifact } from '../src/zero/workspace/StudioFusion.tsx';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { apiRequest } from '../lib/api.ts';
import { audioFileDataUrl } from '../lib/filmCastAudio.ts';
import { triggerBrowserDownload } from '../lib/videoExport.ts';
import { PCM_EDITOR, readStudioEditReceipt, type StudioEdit } from '../lib/studioEditReceipt.ts';
import { StudioOperationLease } from '../src/zero/kernel/studioOperationLease.ts';
import {
  analyzeStudioAudio, defaultStudioAudioEdit, embeddedStudioWav, isEmbeddedStudioWav,
  readStudioPcmWav, renderStudioAudioEdit, prepareStudioQualityAudio, type StudioAudioEdit, type StudioAudioResult,
  STUDIO_AUDIO_EXPORT_RATES, type StudioAudioExportRate, type StudioAudioStats, type StudioPcmAudio,
} from '../lib/localAudioEditor.ts';
import type { StudioProject } from '../types/zero.ts';

type Source = { name: string; blob: Blob; pcm: StudioPcmAudio; stats: StudioAudioStats };
const field = 'zero-field min-h-[44px] w-full px-3 text-base';
const button = 'zero-action min-h-[44px] rounded-xl border border-white/10 bg-white/[0.06] px-3 text-sm text-slate-100 disabled:opacity-50';
const dbfs = (value: number) => value > 0 ? `${(20 * Math.log10(value)).toFixed(1)} dBFS` : '−∞ dBFS';

// Own only the URLs created by this preview; never revoke a borrowed studio URL.
function AudioPreview({ blob, label }: { blob: Blob; label: string }) {
  const [preview, setPreview] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setPreview({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <audio aria-label={label} controls preload="metadata" src={preview?.blob === blob ? preview.url : undefined} className="w-full" />;
}

function Waveform({ stats, edit, label }: { stats: StudioAudioStats; edit?: StudioAudioEdit; label: string }) {
  const width = stats.waveform.length * 3;
  const start = edit && Number.isFinite(edit.startSec) ? Math.min(width, Math.max(0, edit.startSec / stats.durationSec * width)) : 0;
  const end = edit && Number.isFinite(edit.endSec) ? Math.min(width, Math.max(start, edit.endSec / stats.durationSec * width)) : width;
  return <svg viewBox={`0 0 ${width} 84`} role="img" aria-label={label} className="h-24 w-full rounded-lg bg-[#090B10]">
    <rect x={start} y="0" width={end - start} height="84" fill="#2563eb" opacity="0.16" />
    <line x1="0" x2={width} y1="42" y2="42" stroke="#475569" strokeWidth="1" />
    {stats.waveform.map((bin, index) => <line key={index} x1={index * 3 + 1.5} x2={index * 3 + 1.5}
      y1={42 - bin.high * 38} y2={42 - bin.low * 38} stroke="#7dd3fc" strokeWidth="1.7" />)}
  </svg>;
}

export function LocalAudioEditor({ currentAudio, currentVoice, projects, onProjectUpdated }: {
  currentAudio: string | null;
  currentVoice: string;
  projects: readonly StudioProject[];
  onProjectUpdated: (project: StudioProject) => void;
}) {
  const operation = useRef(new StudioOperationLease()).current;
  const [source, setSource] = useState<Source | null>(null);
  const [edit, setEdit] = useState<StudioAudioEdit | null>(null);
  const [result, setResult] = useState<StudioAudioResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  // No automatic repeat of a project write when its response was lost.
  const [submitted, setSubmitted] = useState<string[]>([]);
  useEffect(() => { operation.mount(); return () => operation.dispose(); }, [operation]);
  const destination = projects.find(project => project.id === target);
  const validTarget = destination?.id ?? '';

  function updateEdit(next: Partial<StudioAudioEdit>) {
    setEdit(previous => previous ? { ...previous, ...next } : previous);
    setResult(null); setSubmitted([]); setMessage(null); setError(null);
  }
  async function loadSource(name: string, getBlob: () => Blob) {
    const token = operation.beginForeground();
    if (!token) return;
    setBusy('WAV wird lokal geprüft'); setError(null); setMessage(null);
    try {
      const blob = getBlob();
      const pcm = await readStudioPcmWav(blob);
      if (!operation.owns(token)) return;
      const stats = analyzeStudioAudio(pcm);
      setSource({ name: name.slice(0, 100), blob: blob.slice(0, blob.size, 'audio/wav'), pcm, stats });
      setEdit(defaultStudioAudioEdit(pcm)); setResult(null); setSubmitted([]);
    } catch (problem) {
      if (operation.owns(token)) setError(problem instanceof Error ? problem.message : 'Die WAV-Datei konnte nicht gelesen werden.');
    } finally { if (operation.finish(token)) setBusy(null); }
  }
  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void loadSource(file.name, () => file);
  }
  async function render(quality = false) {
    if (!source || !edit) return;
    const token = operation.beginForeground();
    if (!token) return;
    setBusy(quality ? 'Qualitätskopie wird lokal geprüft' : 'Audio wird lokal bearbeitet und geprüft'); setError(null); setMessage(null);
    setResult(null); setSubmitted([]);
    try {
      const rendered = quality ? await prepareStudioQualityAudio(source.blob, { mono: edit.mono, exportRate: edit.exportRate }, token.signal)
        : await renderStudioAudioEdit(source.pcm, edit, token.signal);
      if (operation.owns(token)) setResult(rendered);
    } catch (problem) {
      if (operation.owns(token)) setError(problem instanceof Error ? problem.message : 'Audio konnte nicht bearbeitet werden.');
    } finally {
      if (operation.finish(token)) {
        setBusy(null);
        if (token.signal.aborted) setMessage('Audiobearbeitung unterbrochen. Original bleibt erhalten.');
      }
    }
  }
  async function save() {
    if (!result || !source || !validTarget || !destination || submitted.includes(validTarget)) return;
    const token = operation.beginForeground();
    if (!token) return;
    const projectId = validTarget;
    setBusy('Audio wird als neues Projekt-Asset gespeichert'); setMessage(null); setError(null);
    let dispatched = false;
    try {
      const url = await audioFileDataUrl(result.blob, token.signal);
      if (!operation.owns(token)) return;
      // A trimmed or downmixed recording is not an unchanged TTS take. Do not
      // attach the original transcript/voiceover identity to the derivative.
      setSubmitted(previous => [...previous, projectId]);
      dispatched = true;
      const copy: StudioEdit = { type: 'audio', title: `Lokal bearbeitet · ${source.name}`.trim().slice(0, 120),
        url, modelId: PCM_EDITOR, durationSec: result.stats.durationSec };
      const response = await apiRequest<unknown>(`/api/projects/${encodeURIComponent(projectId)}/assets`, {
        method: 'POST', signal: token.signal,
        body: JSON.stringify({ ...copy, expectedVersion: destination.version, expectedUpdatedAt: destination.updatedAt }),
      });
      if (operation.owns(token)) {
        const saved = readStudioEditReceipt(response, destination, copy);
        if (!saved) throw new Error('Das gespeicherte Projekt-Asset konnte nicht bestätigt werden.');
        onProjectUpdated(saved.project);
        setMessage(saved.reused ? 'Vorhandene Audiodatei im Projekt bestätigt.' : `Neue Audiodatei in „${saved.project.title}“ gespeichert.`);
      }
    } catch (problem) {
      if (operation.owns(token)) setError((problem instanceof Error ? problem.message : 'Speichern fehlgeschlagen.') +
        (dispatched ? ' Speicherstatus im Projekt prüfen, bevor du denselben Export erneut speicherst.' : ''));
    } finally {
      if (operation.finish(token)) {
        setBusy(null);
        if (token.signal.aborted) setMessage(dispatched ? 'Antwort unterbrochen. Bitte das Projekt vor dem nächsten Speichern prüfen.' : 'Speichern unterbrochen.');
      }
    }
  }
  function download() {
    if (!result) return;
    try {
      const name = source?.name.replace(/\.wav$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 60) || 'audio';
      const action = triggerBrowserDownload(result.blob, `zero-${name}-edit.wav`);
      setMessage(action === 'opened' ? 'WAV zur Browserübergabe geöffnet.' : 'WAV-Download angefordert.');
      setError(null);
    } catch { setError('Der WAV-Download konnte nicht gestartet werden.'); }
  }

  return <section aria-label="Lokaler Audio-Editor" className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4">
    <div>
      <h2 className="text-base font-semibold text-white">Lokaler Audio-Editor</h2>
      <p className="mt-1 text-xs text-slate-400">PCM16-WAV · 8–48 kHz · Mono/Stereo · bis 60 Sekunden. Bearbeitung und Export auf dem Gerät, ohne Modellaufruf. Nur „In Projekt speichern“ überträgt das Ergebnis an ZERO.</p>
    </div>
    <div className="flex flex-wrap gap-2">
      <label className={`${button} inline-flex items-center gap-2 cursor-pointer`}>
        Lokale WAV öffnen
        <input aria-label="WAV lokal importieren" type="file" accept=".wav,audio/wav,audio/x-wav,audio/wave" className="sr-only" disabled={Boolean(busy)} onChange={selectFile} />
      </label>
      <button type="button" className={button} disabled={Boolean(busy) || !isEmbeddedStudioWav(currentAudio)}
        onClick={() => { if (currentAudio) void loadSource(`Voiceover ${currentVoice}`, () => embeddedStudioWav(currentAudio)); }}>
        Aktuelles Voiceover übernehmen
      </button>
      {source && <button type="button" className={button} disabled={Boolean(busy)} onClick={() => {
        setSource(null); setEdit(null); setResult(null); setSubmitted([]); setError(null); setMessage(null);
      }}>Lokalen Entwurf schließen</button>}
    </div>
    <LocalArtifactPicker kind="audio" disabled={Boolean(busy)} onSelect={entry => void loadSource(entry.name, () => entry.blob)} />
    {busy && <p role="status" className="text-sm text-sky-300">{busy}…</p>}
    {source && edit && <>
      <div className="space-y-2">
        <p className="text-sm text-white break-all">Original · {source.name}</p>
        <Waveform stats={source.stats} edit={edit} label="Originalsignal mit markiertem Schnittbereich" />
        <p className="text-xs text-slate-400">{source.stats.durationSec.toFixed(3)} s · {source.pcm.sampleRate} Hz · {source.pcm.channels.length === 2 ? 'Stereo' : 'Mono'} · Spitze {dbfs(source.stats.peak)} · RMS {dbfs(source.stats.rms)}</p>
        {source.stats.clippedSamples > 0 && <p className="text-xs text-amber-300">Original enthält {source.stats.clippedSamples} Vollpegel-Samples. Pegelkorrektur kann bereits abgeschnittene Signalspitzen nicht rekonstruieren.</p>}
        <AudioPreview blob={source.blob} label="Unverändertes Original" />
      </div>
      <fieldset disabled={Boolean(busy)} className="space-y-3">
        <legend className="text-sm font-medium text-slate-200">Schnitt & Pegel</legend>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {([
            ['startSec', 'Start (s)', source.stats.durationSec], ['endSec', 'Ende (s)', source.stats.durationSec],
            ['fadeInSec', 'Einblenden (s)', 10], ['fadeOutSec', 'Ausblenden (s)', 10],
          ] as const).map(([key, title, max]) => <label key={key} className="block text-xs text-slate-400">{title}
            <input type="number" min="0" max={max} step="any" value={edit[key]} onChange={event => updateEdit({ [key]: Number(event.target.value) })} className={field} />
          </label>)}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-xs text-slate-400">Pegelkorrektur (dB)
            <input type="number" min="-24" max="12" step="0.5" disabled={edit.normalizePeak} value={edit.gainDb} onChange={event => updateEdit({ gainDb: Number(event.target.value) })} className={field} />
          </label>
          <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-200">
            <input type="checkbox" checked={edit.normalizePeak} onChange={event => updateEdit({ normalizePeak: event.target.checked })} /> Spitzenpegel auf −1 dBFS (max. +24 dB)
          </label>
          <label className="block text-xs text-slate-400">Export-Abtastrate
            <select className={field} value={edit.exportRate ?? ''} onChange={event => updateEdit({ exportRate: event.target.value ? Number(event.target.value) as StudioAudioExportRate : undefined })}>
              <option value="">Original ({source.pcm.sampleRate} Hz)</option>
              {STUDIO_AUDIO_EXPORT_RATES.filter(rate => rate !== source.pcm.sampleRate).map(rate => <option key={rate} value={rate}>{rate} Hz</option>)}
            </select>
          </label>
          <label className="block text-xs text-slate-400">Mit Stille verlängern auf (s)
            <input type="number" min={2} max={60} step={1} placeholder="Ohne Verlängerung" value={edit.padToSec ?? ''}
              onChange={event => updateEdit({ padToSec: event.target.value === '' ? undefined : Number(event.target.value) })} className={field} />
          </label>
          {source.pcm.channels.length === 2 && <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-200">
            <input type="checkbox" checked={edit.mono} onChange={event => updateEdit({ mono: event.target.checked })} /> Stereo zu Mono mischen
          </label>}
        </div>
        <p className="text-xs text-slate-400">Für die Montage kannst du nach dem Ausschnitt Stille bis zur gewählten Gesamtdauer ergänzen. Das Original bleibt unverändert. Die Qualitätskopie nutzt immer die ursprüngliche Dauer.</p>
        <p className="text-xs text-slate-400">Sicherheitsreserve begrenzt Sample-Spitzen auf −1 dBFS. Keine LUFS-Normalisierung oder Rekonstruktion beschädigter Sprache. Änderungen verwerfen nur den letzten lokalen Exportentwurf, nicht das Original.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${button} bg-blue-700`} onClick={() => void render()}>WAV bearbeiten & prüfen</button>
          <button type="button" className={button} onClick={() => updateEdit({ ...defaultStudioAudioEdit(source.pcm), exportRate: undefined, padToSec: undefined })}>Schnitt zurücksetzen</button>
          <button type="button" className={button} onClick={() => void render(true)}>Qualitätskopie des gesamten Originals</button>
        </div>
        <p className="text-xs text-slate-400">Qualitätskopie: prüft das gesamte Original im gewählten Mono-/Abtastratenformat, ohne Schnitt, Fades oder manuelle Verstärkung. Korrigiert messbare Gleichspannungsanteile und zu hohe Spitzen; abgeschnittene Spitzen und starke Mono-Auslöschung werden nicht als repariert ausgegeben.</p>
      </fieldset>
    </>}
    {result && <div className="space-y-3 border-t border-white/10 pt-3">
      <p className="text-sm text-emerald-300">WAV technisch geprüft · {result.stats.durationSec.toFixed(3)} s · {result.channels === 2 ? 'Stereo' : 'Mono'} · {result.sampleRate} Hz</p>
      {result.quality && <div role="status" className="text-xs text-slate-300 space-y-1">
        <p>{result.quality.reused ? 'Originalbytes erneut geprüft und wiederverwendet.' : `Qualitätskopie · ${result.quality.repairs.map(fix => ({ dc: 'DC-Mittelwert', headroom: 'Spitzenpegelreserve', container: 'PCM-Container', rate: 'Abtastrate', mono: 'Mono-Mix' }[fix])).join(' · ')}`}</p>
        <p>Max. absoluter DC-Mittelwert: {Math.max(...result.quality.before.dc.map(Math.abs)).toFixed(4)} → {Math.max(...result.quality.after.dc.map(Math.abs)).toFixed(4)} · Keine Rekonstruktion beschädigter Sprache.</p>
      </div>}
      <Waveform stats={result.stats} label="Bearbeitetes Signal" />
      <p className="text-xs text-slate-400">Spitze {dbfs(result.stats.peak)} · RMS {dbfs(result.stats.rms)} · Angewandter Pegel {result.appliedGainDb.toFixed(1)} dB{result.gainLimited ? ' (Sicherheitsgrenze aktiv)' : ''}</p>
      <AudioPreview blob={result.blob} label="Bearbeitete WAV" />
      <ShareLocalArtifact source="audio" name="zero-audio-bearbeitet.wav" blob={result.blob} disabled={Boolean(busy)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={Boolean(busy)} onClick={download}>WAV herunterladen</button>
        {projects.length > 0 && <>
          <select aria-label="Zielprojekt für bearbeitetes Audio" className="zero-field min-h-[44px] min-w-0 px-3 text-base" disabled={Boolean(busy)} value={validTarget} onChange={event => { setTarget(event.target.value); setMessage(null); }}>
            <option value="">Projekt auswählen</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select>
          <button type="button" className={`${button} bg-blue-700`} disabled={Boolean(busy) || !validTarget || submitted.includes(validTarget)} onClick={() => void save()}>In Projekt speichern (neu)</button>
        </>}
      </div>
      {validTarget && submitted.includes(validTarget) && <p className="text-xs text-slate-400">Speicherauftrag für dieses Projekt bereits gesendet; keine automatische Wiederholung.</p>}
    </div>}
    {message && <p role="status" className="text-xs text-emerald-300">{message}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300">{error}</p>}
  </section>;
}
