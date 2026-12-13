import { PersistentStudioOrder } from '../src/zero/workspace/PersistentStudioOrder.tsx';
import type { LocalArtifact } from '../src/zero/studio/localArtifactShelf.ts';
import { LocalArtifactPicker, ShareLocalArtifact } from '../src/zero/workspace/StudioFusion.tsx';
import { StudioOperationLease } from '../src/zero/kernel/studioOperationLease.ts';
import type { StudioTask } from '../lib/studioSession.ts';
import { useGoalHandoff, type GoalHandoff } from '../src/zero/workspace/useGoalHandoff.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { useEffect, useRef, useState } from 'react';
import { Check, Download, Film, FolderPlus, Loader2, Music, Sparkles, Volume2 } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { ObjectUrlLease } from '../lib/objectUrlLease.ts';
import { arrangeLocalMusic, localMusicStyleLabel, planLocalMusic, type LocalMusicStyle } from '../lib/localMusicPlan.ts';
import {
  type MusicParams,
  renderMusicToWavUrl,
  renderSfxToWavUrl,
  type SfxKind,
} from '../lib/localAudioSynth.ts';
import type { StudioProject } from '../types/zero.ts';

interface MusicStudioViewProps {
  goalHandoff?: GoalHandoff;
  visible?: boolean;
  onTaskChange?: (task: StudioTask | null) => void;
  projects: StudioProject[];
  onProjectUpdated: (p: StudioProject) => void;
  onUseInVideoStudio: (url: string, title: string, projectId: string) => void;
}

async function blobUrlToDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  const blob = await res.blob();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

export function MusicStudioView({
  projects,
  onProjectUpdated,
  onUseInVideoStudio,
  goalHandoff,
  visible = true,
  onTaskChange,
}: MusicStudioViewProps) {
  const [prompt, setPrompt] = useStudioDraft<string>('music-prompt',
    'Dunkler Berliner Neo-Noir Thriller Soundtrack, tiefer Sub-Bass, analoger Puls, geheimnisvolle Spannung'
  );
  const [durationSec, setDurationSec] = useStudioDraft<number>('music-duration', 25, value => Number.isInteger(value) && value >= 10 && value <= 60);
  const [params, setParams] = useState<MusicParams>({
    title: 'Berlin 432 Hz Spannung',
    mood: 'Thriller / Atmosphärisch',
    bpm: 84,
    rootMidi: 40,
    scaleIntervals: [0, 2, 3, 7, 8, 10],
    padBrightness: 0.42,
    pulseIntensity: 0.65,
    subBassLevel: 0.78,
    durationSec: 25,
  });

  const [composing, setComposing] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  const [trackBlob, setTrackBlob] = useState<Blob>();
  const [importedTrack, setImportedTrack] = useState<{ entry: LocalArtifact; url: string }>();
  const importedUrlRef = useRef<string | null>(null);
  const [importTargetId, setImportTargetId] = useState('');
  const [sfxBlob, setSfxBlob] = useState<Blob>();
  const [trackParams, setTrackParams] = useState<MusicParams | null>(null);
  const [draftStyle, setDraftStyle] = useState<LocalMusicStyle | null>(null);
  const [trackStyle, setTrackStyle] = useState<LocalMusicStyle | null>(null);
  const [renderingSfx, setRenderingSfx] = useState(false);
  const operationRef = useRef(new StudioOperationLease());
  const rootRef = useRef<HTMLDivElement>(null);
  const [sfxUrl, setSfxUrl] = useState<{ label: string; url: string; durationSec: number; kind: SfxKind } | null>(null);
  const objectUrlLeaseRef = useRef(new ObjectUrlLease());
  const trackUrlRef = useRef<string | null>(null);
  const sfxUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const operation = operationRef.current;
    operation.mount();
    return () => {
      operation.dispose();
      objectUrlLeaseRef.current.releaseAll();
    };
  }, []);
  useEffect(() => () => onTaskChange?.(null), [onTaskChange]);
  useEffect(() => {
    if (!visible) rootRef.current?.querySelectorAll('audio').forEach(audio => audio.pause());
  }, [visible]);

  function replaceTrackUrl(url: string, renderedParams: MusicParams, style?: LocalMusicStyle) {
    objectUrlLeaseRef.current.replace(trackUrlRef.current, url);
    trackUrlRef.current = url;
    setTrackUrl(url);
    setTrackParams(renderedParams);
    setTrackStyle(style ?? null);
    setSavedMusicMsg(null);
  }

  function replaceSfxUrl(next: { label: string; url: string; durationSec: number; kind: SfxKind }) {
    objectUrlLeaseRef.current.replace(sfxUrlRef.current, next.url);
    sfxUrlRef.current = next.url;
    setSfxUrl(next);
  }

  const [error, setError] = useState<string | null>(null);
  const [targetProjectId, setTargetProjectId] = useState(projects[0]?.id ?? '');
  const [savingMusic, setSavingMusic] = useState(false);
  const [savedMusicMsg, setSavedMusicMsg] = useState<string | null>(null);

  const busy = composing || rendering || renderingSfx || savingMusic;
  useGoalHandoff(goalHandoff, setPrompt, !busy);
  useEffect(() => {
    onTaskChange?.(busy ? {
      state: 'running', label: savingMusic ? 'Soundtrack wird gespeichert' : composing ? 'Komposition wird vorbereitet' : renderingSfx ? 'Soundeffekt wird gerendert' : 'WAV wird lokal gerendert', percent: 0,
    } : trackUrl || sfxUrl || importedTrack ? { state: 'ready', label: 'Audio im Music Studio verfügbar · bei Bedarf im Projekt speichern', percent: 100 } : null);
  }, [onTaskChange, busy, savingMusic, composing, renderingSfx, trackUrl, sfxUrl, importedTrack]);

  function acceptImportedAudio(entry: LocalArtifact) {
    if (busy || entry.kind !== 'audio' || entry.blob.type !== 'audio/wav') return;
    // The shelf owns verified immutable bytes; this studio owns a separate
    // preview URL and never relabels it as a newly synthesized soundtrack.
    const url = URL.createObjectURL(entry.blob);
    objectUrlLeaseRef.current.replace(importedUrlRef.current, url);
    importedUrlRef.current = url;
    setImportedTrack({ entry, url });
    setImportTargetId('');
  }

  async function renderTrack(token: AbortController, source: MusicParams, style?: LocalMusicStyle) {
    const operation = operationRef.current;
    if (!operation.owns(token)) return;
    const renderedParams = { ...source, scaleIntervals: [...source.scaleIntervals],
      durationSec: Math.min(60, Math.max(4, source.durationSec)), bpm: Math.max(55, Math.min(160, source.bpm || 84)) };
    const rendered = await renderMusicToWavUrl(renderedParams, style);
    if (!operation.owns(token)) { URL.revokeObjectURL(rendered.url); return; }
    replaceTrackUrl(rendered.url, renderedParams, style);
    setTrackBlob(rendered.blob);
  }

  async function handleComposeAndRender(e: React.FormEvent) {
    e.preventDefault();
    const operation = operationRef.current;
    const token = operation.begin();
    if (!token) return;
    setError(null);
    setComposing(true);
    try {
      const data = await apiRequest<{ composition: MusicParams }>('/api/music/compose', {
        method: 'POST',
        body: JSON.stringify({ prompt, durationSec }),
        signal: token.signal,
      });
      if (!operation.owns(token)) return;
      setParams(data.composition);
      setDraftStyle(null);
      setComposing(false);
      setRendering(true);
      await renderTrack(token, data.composition);
    } catch (err) {
      if (operation.owns(token)) setError(err instanceof Error ? err.message : 'Musikproduktion fehlgeschlagen');
    } finally {
      if (operation.finish(token)) { setComposing(false); setRendering(false); }
    }
  }

  async function handleLocalCompose() {
    const operation = operationRef.current;
    const token = operation.begin();
    if (!token) return;
    setRendering(true);
    setError(null);
    try {
      const plan = planLocalMusic(prompt, durationSec);
      await renderTrack(token, plan.params, plan.style);
      if (!operation.owns(token)) return;
      setParams(plan.params);
      setDraftStyle(plan.style);
    } catch (err) {
      if (operation.owns(token)) setError(err instanceof Error ? err.message : 'Lokale Komposition fehlgeschlagen');
    } finally {
      if (operation.finish(token)) setRendering(false);
    }
  }

  async function handleRenderCurrentParams() {
    const operation = operationRef.current;
    const token = operation.begin();
    if (!token) return;
    setRendering(true);
    setError(null);
    try {
      await renderTrack(token, { ...params, durationSec }, draftStyle ?? undefined);
    } catch (err) {
      if (operation.owns(token)) setError(err instanceof Error ? err.message : 'Synthese fehlgeschlagen');
    } finally {
      if (operation.finish(token)) setRendering(false);
    }
  }

  async function handleSfx(kind: SfxKind, label: string) {
    const operation = operationRef.current;
    const token = operation.begin();
    if (!token) return;
    setRenderingSfx(true);
    setError(null);
    try {
      const res = await renderSfxToWavUrl(kind);
      if (!operation.owns(token)) { URL.revokeObjectURL(res.url); return; }
      replaceSfxUrl({ label, url: res.url, durationSec: res.durationSec, kind });
      setSfxBlob(res.blob);
    } catch (err) {
      if (operation.owns(token)) setError(err instanceof Error ? err.message : 'Soundeffekt fehlgeschlagen');
    } finally {
      if (operation.finish(token)) setRenderingSfx(false);
    }
  }

  return (
    <div ref={rootRef} className="space-y-4 sm:space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">ZERO MUSIC STUDIO</h1>
        <p className="text-xs text-slate-400 mt-1">
          Rechtefreie Thriller-, Atmosphären- & Spannungsmusik + Soundeffekte über lokale Web-Audio-Synthese (100% lizenzfrei · 0 €)
        </p>
      </div>

      {visible && <PersistentStudioOrder projects={projects} modes={['score','sfx']} disabled={busy} />}

      <section className="zero-surface space-y-2 p-3" aria-label="Vorhandene Studio-WAVs">
        <h2 className="text-sm font-semibold text-slate-200">Vorhandene Studio-WAV übernehmen</h2>
        <LocalArtifactPicker kind="audio" disabled={busy} onSelect={acceptImportedAudio} />
        {importedTrack && <div className="space-y-2">
          <p className="break-words text-xs text-slate-300">{importedTrack.entry.name} · {importedTrack.entry.detail}{importedTrack.entry.deliveryOrigin ? ` · Quellprojekt ${importedTrack.entry.deliveryOrigin.projectTitle} (v${importedTrack.entry.deliveryOrigin.projectVersion})` : ''}</p>
          <audio src={importedTrack.url} controls className="w-full" />
          <label className="block text-xs text-slate-300">Zielprojekt für Video Studio
            <select className="zero-field min-h-[44px] w-full px-2" disabled={busy} value={projects.some(project => project.id === importTargetId) ? importTargetId : ''} onChange={event => setImportTargetId(event.target.value)}>
              <option value="">Projekt auswählen</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
          <button type="button" className="zero-action min-h-[44px] rounded-lg border border-sky-400/40 px-3 text-xs text-sky-200" disabled={busy || !projects.some(project => project.id === importTargetId)} onClick={() => onUseInVideoStudio(importedTrack.url, importedTrack.entry.name, importTargetId)}>Original-WAV im Video Studio verwenden</button>
          <button type="button" className="zero-action min-h-[44px] px-3 text-xs text-slate-400" onClick={() => { objectUrlLeaseRef.current.release(importedUrlRef.current); importedUrlRef.current = null; setImportedTrack(undefined); }}>Vorschau schließen</button>
        </div>}
        <p className="text-xs text-slate-400">Lokale Kopie aus der Medienablage; kein neuer Renderauftrag. Dauerhafte Übernahme bestätigter Produktionsresultate über das Task Center.</p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-6">
        <form
          onSubmit={handleComposeAndRender}
          className="lg:col-span-6 bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4"
        >
          <div className="flex items-center gap-3">
            <img
              src="/assets/images/scene_studio_synth_1794745338615.jpg"
              alt="Analoges Mastering Studio"
              referrerPolicy="no-referrer"
              className="w-16 h-12 rounded-xl object-cover border border-white/[0.08]"
            />
            <div>
              <h2 className="text-base font-semibold text-white">KI-Komposition & Synthesizer</h2>
              <p className="text-xs text-slate-400">
                Komposition per freigegebenem KI-Provider oder lokal nach festen Musikregeln. WebAudio rendert und prüft das WAV-Ergebnis.
              </p>
            </div>
          </div>

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="w-full bg-[#090B10] border border-white/[0.1] rounded-xl p-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-[#2563EB]"
          />

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-slate-400 block mb-1">Dauer (max 60s)</label>
              <input
                type="number"
                min={10}
                max={60}
                value={durationSec}
                onChange={(e) => setDurationSec(Math.min(60, Math.max(10, Number(e.target.value))))}
                className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-sm font-mono text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Tempo (BPM)</label>
              <input
                type="number"
                min={55}
                max={160}
                value={params.bpm}
                onChange={(e) => setParams({ ...params, bpm: Number(e.target.value) })}
                className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-sm font-mono text-white"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Puls-Intensität</label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={params.pulseIntensity}
                onChange={(e) => setParams({ ...params, pulseIntensity: Number(e.target.value) })}
                className="w-full mt-3"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              {composing || rendering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              KI komponieren & rendern
            </button>

            <button
              type="button"
              onClick={handleLocalCompose}
              disabled={busy || !prompt.trim() || prompt.length > 1200}
              className="min-h-[44px] px-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-sm font-medium text-emerald-200 disabled:opacity-50"
            >
              Lokal komponieren & rendern
            </button>
            <button
              type="button"
              onClick={handleRenderCurrentParams}
              disabled={busy}
              className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white whitespace-nowrap"
            >
              Einstellungen neu rendern
            </button>
          </div>
          <p className="text-xs text-slate-400">Lokal: instrumentale, regelbasierte Synthese ohne Modellaufruf. Stimmung und Tempo (z. B. 96 BPM) werden aus dem Text abgeleitet. Keine Gesangserzeugung.</p>
        </form>

        {/* Output & SFX */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-400">{(trackParams ?? params).mood} · {(trackParams ?? params).bpm} BPM</p>
                <h3 className="text-base font-semibold text-white">{(trackParams ?? params).title}</h3>
              </div>
              <Music className="w-5 h-5 text-slate-400" />
            </div>

            {trackUrl && trackParams ? (
              <div className="space-y-3 pt-2">
                <p className="text-xs text-emerald-300">WAV technisch geprüft · Stereo · 24 kHz · 16 Bit</p>
                {trackStyle && <p className="text-xs text-slate-300">Lokale Komposition · {localMusicStyleLabel(trackStyle)} · {arrangeLocalMusic(trackParams, trackStyle).length} Takte</p>}
                <audio src={trackUrl} controls className="w-full" />
                {trackBlob && <ShareLocalArtifact source="music" name={`zero-soundtrack-${trackParams.bpm}bpm.wav`} blob={trackBlob} disabled={busy} />}
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={trackUrl}
                    download={`zero-soundtrack-${trackParams.bpm}bpm.wav`}
                    className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    WAV exportieren
                  </a>
                  <button
                    type="button"
                    disabled={!projects.some(project => project.id === targetProjectId)}
                    onClick={() => {
                      if (!projects.some(project => project.id === targetProjectId)) return;
                      // App adopts a separate lease; the retained Music Studio keeps its own preview.
                      onUseInVideoStudio(trackUrl, `${trackParams.title} (${trackParams.bpm} BPM)`, targetProjectId);
                    }}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-medium text-white inline-flex items-center gap-2"
                  >
                    <Film className="w-4 h-4" />
                    Für Video Studio übernehmen
                  </button>
                </div>

                {projects.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                    <select
                      value={(projects.some((p) => p.id === targetProjectId) ? targetProjectId : '') || ''}
                      onChange={(e) => setTargetProjectId(e.target.value)}
                      className="min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-2.5 text-xs text-slate-200"
                    >
                      <option value="">Projekt auswählen</option>
                    {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const pid = (projects.some((p) => p.id === targetProjectId) ? targetProjectId : '');
                        if (!pid || !trackUrl || !trackParams) return;
                        const operation = operationRef.current;
                        const token = operation.begin();
                        if (!token) return;
                        setSavingMusic(true);
                        setSavedMusicMsg(null);
                        try {
                          const dataUrl = await blobUrlToDataUrl(trackUrl);
                          if (!operation.owns(token)) return;
                          const res = await apiRequest<{ project: StudioProject }>(
                            `/api/projects/${pid}/assets`,
                            {
                              method: 'POST',
                              signal: token.signal,
                              body: JSON.stringify({
                                type: 'music',
                                title: `${trackParams.title} (${trackParams.durationSec}s · ${trackParams.bpm} BPM)`,
                                url: dataUrl,
                                durationSec: trackParams.durationSec,
                                modelId: 'webaudio-procedural-synth',
                              }),
                            }
                          );
                          if (!operation.owns(token)) return;
                          onProjectUpdated(res.project);
                          setSavedMusicMsg(`Soundtrack in "${res.project.title}" gespeichert.`);
                        } catch (err) {
                          if (operation.owns(token)) setError(err instanceof Error ? err.message : 'Soundtrack konnte nicht gespeichert werden.');
                        } finally {
                          if (operation.finish(token)) setSavingMusic(false);
                        }
                      }}
                      className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center gap-1.5"
                    >
                      {savingMusic ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : savedMusicMsg ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <FolderPlus className="w-3.5 h-3.5" />
                      )}
                      In Projekt speichern
                    </button>
                  </div>
                )}
                {savedMusicMsg && <p className="text-xs text-emerald-400">{savedMusicMsg}</p>}
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-4">
                Wähle die KI-Komposition oder die kostenlose lokale Komposition, um eine instrumentale WAV-Audiospur zu erzeugen.
              </p>
            )}
          </div>

          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Soundeffekte (On-Device SFX)</h3>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  ['impact', 'Sub-Bass Impact'],
                  ['riser', 'Spannungs-Riser (4s)'],
                  ['heartbeat', 'Herzschlag-Puls'],
                  ['metallic', 'Metallischer Hall'],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  onClick={() => handleSfx(kind, label)}
                  disabled={busy}
                  className="min-h-[44px] px-3 rounded-xl bg-[#090B10] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-2"
                >
                  <Volume2 className="w-3.5 h-3.5 text-slate-400" />
                  {label}
                </button>
              ))}
            </div>

            {sfxUrl && (
              <div className="pt-2 border-t border-white/[0.08] space-y-2">
                <p className="text-xs text-slate-300">Aktiver SFX: {sfxUrl.label}</p>
                <audio src={sfxUrl.url} controls className="w-full" />
                {sfxBlob && <ShareLocalArtifact source="music" name={`zero-sfx-${sfxUrl.kind}.wav`} blob={sfxBlob} disabled={busy} />}
                <p className="text-xs text-emerald-300">WAV technisch geprüft · {sfxUrl.durationSec} s · Mono · 24 kHz · 16 Bit</p>
                <a href={sfxUrl.url} download={`zero-sfx-${sfxUrl.kind}.wav`}
                  className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center gap-2">
                  <Download className="w-4 h-4" /> WAV exportieren
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
