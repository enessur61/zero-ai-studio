import { CreativeCouncilPanel } from './CreativeCouncilPanel.tsx';
import { CREATIVE_MOODS } from '../src/zero/intelligence/creativeCouncil.ts';
import { prepareCreativeMontage } from '../src/zero/studio/creativeMontage.ts';
import { localMusicStyleLabel, type LocalMusicStyle } from '../lib/localMusicPlan.ts';
import { TimedKeyframeEditor } from './TimedKeyframeEditor.tsx';
import { defaultFocusKeyframes, FOCUS_CHANNELS, FOCUS_RANGES, MONTAGE_EFFECTS, MONTAGE_LOOKS, MONTAGE_FINISHES, MONTAGE_TRANSITIONS } from '../lib/montageDirection.ts';
import { LocalArtifactPicker, useStudioFusion } from '../src/zero/workspace/StudioFusion.tsx';
import { MAX_LOCAL_ARTIFACTS, MAX_LOCAL_ARTIFACT_BYTES, type LocalArtifact } from '../src/zero/studio/localArtifactShelf.ts';
import { useEffect, useRef, useState } from 'react';
import type { StudioProject } from '../types/zero.ts';
import { StudioOperationLease, watchStudioBackground } from '../src/zero/kernel/studioOperationLease.ts';
import { renderTimelineVideo } from '../lib/localVideoCompositor.ts';
import { CAMERA_RHYTHMS, type CameraRhythmName } from '../lib/sceneCameraRhythm.ts';
import { shareOrDownloadVideo } from '../lib/videoExport.ts';
import { isVideoShareAbort, VideoShareOperationGate } from '../lib/videoShareLifecycle.ts';
import { sessionStorageOrUndefined } from '../lib/studioSession.ts';
import { SubtitleDownloadButton } from './SubtitleDownloadButton.tsx';
import {
  clearMontageDraft, compileProjectMontage, defaultMontageDraft, hasSavedMontageDraft, isMontageImage, isMontageSoundtrack, montageSourcesCurrent, restoreMontageDraft, saveMontageDraft,
  moveMontageShot, renderPreparedMontage, MAX_MONTAGE_SHOTS, MAX_MONTAGE_SECONDS,
  MONTAGE_CAMERAS, createMontageLocalMedia, montageMedia, type MontageLocalMedia, type MontageDraft, type MontageShot, type MontagePlan, type PreparedMontage, type MontageOutput,
} from '../src/zero/studio/projectMontage.ts';

const field = 'zero-field min-h-[44px] w-full px-3 text-base';
const button = 'zero-action min-h-[44px] rounded-lg border border-white/10 bg-white/[0.06] px-3 text-sm text-slate-100 disabled:opacity-40';
const message = (error: unknown) => error instanceof Error ? error.message : 'Montage konnte nicht abgeschlossen werden.';

/** A project-version-bound edit. The parent reserves the shared
 * video renderer; this view never updates a project or writes archive clips. */
export function ProjectMontageEditor({ project, disabled, reserveRenderer, resumeRequest }: {
  project: StudioProject; disabled: boolean; reserveRenderer: () => (() => void) | undefined;
  resumeRequest?: { projectId: string };
}) {
  const [restoredPlan, setRestoredPlan] = useState<MontagePlan>();
  const [draft, setDraft] = useState<MontageDraft>(() => defaultMontageDraft(project));
  const [draftSaved, setDraftSaved] = useState(() => hasSavedMontageDraft(sessionStorageOrUndefined(), project));
  const [restoring, setRestoring] = useState(draftSaved);
  const panel = useRef<HTMLDetailsElement>(null);
  const [imageId, setImageId] = useState('');
  const [addScore, setAddScore] = useState(false);
  const [scoreMood, setScoreMood] = useState<LocalMusicStyle>('calm');
  const [prepared, setPrepared] = useState<PreparedMontage>();
  const [output, setOutput] = useState<MontageOutput>();
  const [busy, setBusy] = useState<'prepare' | 'render' | 'transfer' | 'save' | null>(null);
  const [progress, setProgress] = useState({ pct: 0, label: '' });
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const owner = useRef(new StudioOperationLease());
  const shareGate = useRef(new VideoShareOperationGate<MontageOutput['video']>());
  const [sharing, setSharing] = useState(false);
  const operation = useRef<AbortController | undefined>(undefined);
  const resultUrl = useRef<string | undefined>(undefined);
  const [localMedia, setLocalMedia] = useState<readonly MontageLocalMedia[]>([]);
  const shelf = useStudioFusion()?.shelf;
  const reportTask = useStudioFusion()?.reportMontageTask;
  const currentLocal = useRef(localMedia);
  currentLocal.current = localMedia;
  const currentProject = useRef(project);
  currentProject.current = project;
  const media = montageMedia(project, localMedia);
  const images = media.filter(isMontageImage);
  const soundtracks = media.filter(isMontageSoundtrack);
  const availableImages = images.filter(asset => !draft.shots.some(shot => shot.assetId === asset.id));
  const durationSec = draft.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  const restoredSourcesChanged = Boolean(restoredPlan && !montageSourcesCurrent(project, restoredPlan));
  const proofCurrent = prepared && !restoredSourcesChanged && montageSourcesCurrent(project, prepared.plan, localMedia);

  function releaseOutput() {
    shareGate.current.updateCurrent(null, '', '');
    if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    resultUrl.current = undefined;
  }
  useEffect(() => {
    const lease = owner.current;
    const shares = shareGate.current;
    lease.mount();
    shares.setMounted(true);
    return () => { lease.dispose(); shares.setMounted(false); operation.current = undefined; releaseOutput(); };
  }, []);
  useEffect(() => () => reportTask?.(null), [reportTask]);
  useEffect(() => {
    if (!restoring) return;
    let active = true;
    const storage = sessionStorageOrUndefined();
    const current = () => active && currentProject.current === project;
    void restoreMontageDraft(storage, project, current).then(saved => {
      if (!current()) return;
      setDraftSaved(hasSavedMontageDraft(storage, project));
      if (saved) { const plan = compileProjectMontage(project, saved); setDraft(saved); setRestoredPlan(plan); }
      else setProblem('Gesicherte Montage gehört nicht mehr zu den aktuellen Quellen. Die alte Sicherung bleibt erhalten.');
      setRestoring(false);
    }).catch(() => {
      if (current()) { setProblem('Gesicherte Montage konnte nicht geprüft werden.'); setRestoring(false); }
    });
    return () => { active = false; };
  }, [restoring, project]);
  useEffect(() => {
    if (restoredPlan && !restoredSourcesChanged) reportTask?.({ state: 'interrupted', label: 'Montageentwurf verfügbar · Quellen prüfen', percent: 0, projectId: project.id });
  }, [restoredPlan, restoredSourcesChanged, reportTask, project.id]);
  useEffect(() => {
    if (!resumeRequest || !panel.current) return;
    panel.current.open = true;
    panel.current.querySelector('summary')?.focus();
  }, [resumeRequest]);
  useEffect(() => {
    if (!prepared || proofCurrent) return;
    operation.current?.abort();
    releaseOutput(); setOutput(undefined); setPrepared(undefined);
    setProblem('Die Projektmedien haben sich geändert. Bitte den Schnitt erneut prüfen.');
    reportTask?.({ state: 'interrupted', label: 'Montagequellen geändert', percent: 0 });
  }, [prepared, proofCurrent, reportTask]);
  function edit(patch: Partial<MontageDraft>) {
    if (operation.current || restoring) return;
    releaseOutput(); setOutput(undefined); setPrepared(undefined); setProblem(''); setNotice(''); reportTask?.(null);
    setDraft(previous => ({ ...previous, ...patch }));
  }
  function editShot(index: number, patch: Partial<MontageShot>) {
    edit({ shots: draft.shots.map((shot, i) => i === index ? { ...shot, ...patch } : shot) });
  }
  function addImage() {
    if (draft.shots.length >= MAX_MONTAGE_SHOTS || durationSec + 4 > MAX_MONTAGE_SECONDS || !availableImages.some(asset => asset.id === imageId)) return;
    edit({ shots: [...draft.shots, { assetId: imageId, durationSec: 4, camera: 'Statisch', caption: '' }] });
    setImageId('');
  }
  function reportRunning(token: AbortController, label: string, percent = 0) {
    reportTask?.({ state: 'running', label, percent, cancel: () => {
      if (operation.current !== token || token.signal.aborted) return;
      token.abort(); setNotice('Abbruch angefordert. Unvollständige Ausgaben werden verworfen.');
      reportTask?.({ state: 'running', label: 'Montageabbruch angefordert', percent: 0 });
    } });
  }
  async function acceptLocalMedia(entry: LocalArtifact) {
    if (disabled || restoring || operation.current || !shelf || shelf.read(entry.id, entry.kind) !== entry) return;
    if (localMedia.some(item => item.id === `local-fusion:${entry.id}`)) { setNotice('Medium ist bereits im lokalen Schnitt verfügbar.'); return; }
    if (localMedia.length >= MAX_LOCAL_ARTIFACTS || localMedia.reduce((sum, item) => sum + item.bytes, entry.blob.size) > MAX_LOCAL_ARTIFACT_BYTES) {
      setProblem('Lokaler Schnittmedien-Speicher voll. Entferne einzelne lokale Quellen.'); return;
    }
    const lease = owner.current, token = lease.begin();
    if (!token) return;
    operation.current = token; setBusy('transfer'); setProblem(''); setNotice('');
    const stopWatching = watchStudioBackground(() => token.abort());
    reportRunning(token, 'Lokales Montage-Medium übernehmen');
    try {
      const item = await createMontageLocalMedia(entry);
      if (!lease.owns(token) || shelf.read(entry.id, entry.kind) !== entry || currentProject.current !== project) {
        if (lease.owns(token)) { setProblem('Die lokale Quelle oder Projektversion hat sich geändert.'); reportTask?.({ state: 'interrupted', label: 'Lokale Übernahme verworfen', percent: 0 }); }
        return;
      }
      if (project.assets.some(asset => asset.id === item.id)) throw new Error('Lokale Quellenkennung kollidiert mit einem Projektmedium.');
      releaseOutput(); setOutput(undefined); setPrepared(undefined);
      setLocalMedia(previous => [...previous, item]);
      setNotice('Lokales Medium übernommen. Wähle es im Schnitt aus; kein Projekt gespeichert.');
      reportTask?.({ state: 'ready', label: 'Lokales Montage-Medium übernommen', percent: 100 });
    } catch (error) { if (lease.owns(token)) { setProblem(message(error)); reportTask?.({ state: 'interrupted', label: 'Lokale Übernahme fehlgeschlagen', percent: 0 }); } }
    finally {
      stopWatching();
      if (operation.current === token) operation.current = undefined;
      if (lease.finish(token)) { setBusy(null); if (token.signal.aborted) reportTask?.({ state: 'interrupted', label: 'Lokale Übernahme abgebrochen', percent: 0 }); }
    }
  }
  function removeLocalMedia(id: string) {
    if (operation.current) return;
    edit({ shots: draft.shots.filter(shot => shot.assetId !== id), soundtrackId: draft.soundtrackId === id ? '' : draft.soundtrackId });
    setLocalMedia(previous => previous.filter(item => item.id !== id));
    if (imageId === id) setImageId('');
  }
  async function prepare() {
    if (disabled || restoring || restoredSourcesChanged || (shelf && !shelf.isOpen())) return;
    const lease = owner.current;
    const token = lease.begin();
    if (!token) return;
    operation.current = token;
    const stopWatching = watchStudioBackground(() => token.abort());
    setBusy('prepare'); setPrepared(undefined); releaseOutput(); setOutput(undefined); setProblem(''); setNotice(''); setProgress({ pct: 0, label: 'Montagequellen lokal prüfen' });
    reportRunning(token, 'Montagequellen lokal prüfen');
    try {
      const current = () => lease.owns(token) && (!shelf || shelf.isOpen()) && currentProject.current === project && currentLocal.current === localMedia;
      const result = await prepareCreativeMontage(project, draft, localMedia, {
        addScore, mood: scoreMood, signal: token.signal, isCurrent: current,
        onProgress: label => { if (lease.owns(token)) { setProgress({ pct: 0, label }); reportRunning(token, label); } },
      });
      if (current() && montageSourcesCurrent(currentProject.current, result.prepared.plan, result.media)) {
        setDraft(result.draft); setLocalMedia(result.media); setPrepared(result.prepared);
        if (result.score === 'generated' || result.score === 'reused') setNotice(result.score === 'generated'
          ? 'Lokale Instrumentalmusik erzeugt und geprüft. Sie gehört nur zum aktuellen Schnitt.'
          : 'Passende lokale Regie-Musik wiederverwendet und erneut geprüft.');
        reportTask?.({ state: 'ready', label: 'Montagequellen geprüft · Export bereit', percent: 100 });
      } else if (lease.owns(token)) { setProblem('Die Projektmedien haben sich während der Prüfung geändert.'); reportTask?.({ state: 'interrupted', label: 'Montagequellen geändert', percent: 0 }); }
    } catch (error) { if (lease.owns(token)) { setProblem(message(error)); reportTask?.({ state: 'interrupted', label: 'Montageprüfung fehlgeschlagen', percent: 0 }); } }
    finally {
      stopWatching();
      if (operation.current === token) operation.current = undefined;
      if (lease.finish(token)) { setBusy(null); if (token.signal.aborted) reportTask?.({ state: 'interrupted', label: 'Montageprüfung abgebrochen', percent: 0 }); }
    }
  }
  async function render() {
    if (disabled || restoredSourcesChanged || (shelf && !shelf.isOpen()) || !prepared || !montageSourcesCurrent(project, prepared.plan, localMedia)) return;
    const lease = owner.current;
    const token = lease.begin();
    if (!token) return;
    const release = reserveRenderer();
    if (!release) { lease.finish(token); setProblem('Ein anderer Videoauftrag läuft bereits.'); return; }
    operation.current = token;
    const stopWatching = watchStudioBackground(() => token.abort());
    setBusy('render'); releaseOutput(); setOutput(undefined); setProblem(''); setNotice(''); setProgress({ pct: 0, label: 'Montage wird gerendert...' });
    reportRunning(token, 'Montage wird gerendert');
    try {
      const result = await renderPreparedMontage(prepared, renderTimelineVideo, token.signal, (pct, label) => {
        if (lease.owns(token)) { setProgress({ pct, label }); reportRunning(token, label, Math.min(99, pct)); }
      });
      if (!lease.owns(token) || (shelf && !shelf.isOpen()) || !montageSourcesCurrent(currentProject.current, prepared.plan, currentLocal.current)) {
        URL.revokeObjectURL(result.video.videoUrl);
        if (lease.owns(token)) { setProblem('Projektmedien haben sich während des Exports geändert. Ausgabe verworfen.'); reportTask?.({ state: 'interrupted', label: 'Montagequellen geändert · Ausgabe verworfen', percent: 0 }); }
        return;
      }
      resultUrl.current = result.video.videoUrl;
      shareGate.current.updateCurrent(result.video, project.id, project.id);
      setOutput(result);
      setProgress({ pct: 100, label: 'Video und gewählte Tonspur technisch geprüft.' });
      reportTask?.({ state: 'ready', label: 'Montage technisch geprüft · Export verfügbar', percent: 100 });
    } catch (error) { if (lease.owns(token)) { setProblem(message(error)); reportTask?.({ state: 'interrupted', label: 'Montageexport fehlgeschlagen', percent: 0 }); } }
    finally {
      stopWatching();
      release();
      if (operation.current === token) operation.current = undefined;
      if (lease.finish(token)) { setBusy(null); if (token.signal.aborted) reportTask?.({ state: 'interrupted', label: 'Montageexport abgebrochen', percent: 0 }); }
    }
  }
  function cancel() {
    operation.current?.abort();
    reportTask?.({ state: 'running', label: 'Montageabbruch angefordert', percent: 0 });
    setNotice('Abbruch angefordert. Unvollständige Ausgaben werden verworfen.');
  }
  async function download(skipNativeShare: boolean) {
    if (busy || restoredSourcesChanged || (shelf && !shelf.isOpen()) || !output?.video.blob || !prepared || !montageSourcesCurrent(project, prepared.plan, localMedia)) return;
    const video = output.video;
    const gate = shareGate.current;
    const handoff = gate.begin(video, project.id, project.id);
    if (!handoff) return;
    setSharing(true);
    try {
      const action = await shareOrDownloadVideo({ blob: video.blob!, mimeType: video.mimeType, fileName: 'zero-medienmontage',
        containerVerified: true, videoDecodeVerified: video.videoDecodeVerified, skipNativeShare });
      if (gate.isCurrent(handoff)) setNotice(action === 'shared' ? 'Video an das Teilen-Menü übergeben.'
        : action === 'share-unavailable' ? 'Teilen nicht möglich. Die Vorschau bleibt verfügbar. Wähle Download für einen neuen Versuch.'
          : action === 'opened' ? 'Video zum Speichern geöffnet.' : 'Download angefordert. Bitte die gespeicherte Datei prüfen.');
    } catch (error) {
      if (gate.isCurrent(handoff) && !isVideoShareAbort(error)) setProblem(message(error));
    } finally {
      gate.finish(handoff);
      if (gate.isMounted) setSharing(false);
    }
  }
  async function saveDraft() {
    if (disabled || restoring || restoredSourcesChanged || (shelf && !shelf.isOpen())) return;
    const lease = owner.current;
    const token = lease.begin();
    if (!token) return;
    operation.current = token;
    const stopWatching = watchStudioBackground(() => token.abort());
    setBusy('save'); setProblem(''); setNotice('');
    reportRunning(token, 'Montagequellen für Sicherung prüfen');
    try {
      const current = () => lease.owns(token) && (!shelf || shelf.isOpen()) && currentProject.current === project;
      if (!await saveMontageDraft(sessionStorageOrUndefined(), project, draft, current)) throw new Error('Montageentwurf konnte in dieser Browsersitzung nicht gespeichert werden.');
      if (!current()) return;
      setRestoredPlan(compileProjectMontage(project, draft));
      setDraftSaved(true); setNotice('Schnitt und Quellidentitäten für diese Browsersitzung gesichert. Decoder und Export werden beim Fortsetzen erneut geprüft.');
      reportTask?.({ state: 'interrupted', label: 'Gesicherter Schnitt verfügbar · Quellen prüfen', percent: 0, projectId: project.id });
    } catch (error) {
      if (lease.owns(token)) { setProblem(message(error)); reportTask?.({ state: 'interrupted', label: 'Montagesicherung fehlgeschlagen', percent: 0 }); }
    } finally {
      stopWatching();
      if (operation.current === token) operation.current = undefined;
      if (lease.finish(token)) { setBusy(null); if (token.signal.aborted) reportTask?.({ state: 'interrupted', label: 'Montagesicherung abgebrochen', percent: 0 }); }
    }
  }
  const locked = Boolean(busy) || disabled || sharing || restoring;
  return (
    <details ref={panel} className="zero-surface space-y-3 p-4 sm:p-5">
      <summary className="cursor-pointer text-sm font-semibold text-white">ZERO EDITOR · Lokale Medienmontage</summary>
      <p className="mt-3 text-xs leading-relaxed text-slate-400">Kombiniere gespeicherte Bilder aus IMAGE STUDIO mit WAV aus MUSIC oder AUDIO STUDIO. Reihenfolge, Dauer, Kamerabewegung und Untertitel sind frei wählbar. Der Schnitt wird lokal exportiert. Ein Entwurf aus gespeicherten Projektmedien lässt sich für diese Browsersitzung sichern.</p>
      {restoring && <p role="status" className="text-xs text-slate-300">Gesicherten Schnitt und Quellen prüfen…</p>}
      {restoredPlan && !restoredSourcesChanged && draftSaved && <p role="status" className="text-xs text-slate-300">Gesicherter Schnitt verfügbar. Prüfe die Quellen vor dem Export erneut.</p>}
      <p className="text-xs text-slate-400">Projektversion {project.version} · {images.length} eingebettete Bilder · {soundtracks.length} mögliche WAV-Tonspuren · max. 12 Bilder / 60 s / 16 MiB Bilddaten.</p>
      <fieldset disabled={locked} className="min-w-0 space-y-3 disabled:opacity-70">
        <LocalArtifactPicker kind="image" disabled={locked} onSelect={entry => void acceptLocalMedia(entry)} />
        <LocalArtifactPicker kind="audio" disabled={locked} onSelect={entry => void acceptLocalMedia(entry)} />
        {localMedia.length > 0 && <div className="space-y-1 text-xs text-slate-300">
          <p>Lokale Schnittquellen · nicht im Projekt gespeichert. Audio aus der Ablage wird nicht automatisch wiederholt.</p>
          {localMedia.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2"><span>{item.title}</span><button type="button" className={button} onClick={() => removeLocalMedia(item.id)}>Aus Schnittquellen entfernen</button></div>)}
        </div>}
        <label className="block text-sm text-slate-200">Bild aus Projektmedien oder lokaler Ablage hinzufügen
          <select value={imageId} onChange={event => setImageId(event.target.value)} className={field}>
            <option value="">Bild auswählen</option>
            {availableImages.map((asset, index) => <option key={`${asset.id}-${index}`} value={asset.id}>{asset.title}</option>)}
          </select>
        </label>
        <button type="button" className={button} disabled={!imageId || draft.shots.length >= MAX_MONTAGE_SHOTS || durationSec + 4 > MAX_MONTAGE_SECONDS} onClick={addImage}>Bild zum Schnitt hinzufügen</button>
        {draft.shots.map((shot, index) => (
          <div className="space-y-2 rounded-xl border border-white/10 p-3" key={shot.assetId}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="break-all text-sm font-medium text-slate-100">{index + 1}. {images.find(asset => asset.id === shot.assetId)?.title || 'Bild fehlt'}</span>
              <div className="flex gap-1">
                <button type="button" aria-label={`Bild ${index + 1} nach vorne`} className={button} disabled={index === 0} onClick={() => edit({ shots: moveMontageShot(draft.shots, index, -1) })}>↑</button>
                <button type="button" aria-label={`Bild ${index + 1} nach hinten`} className={button} disabled={index === draft.shots.length - 1} onClick={() => edit({ shots: moveMontageShot(draft.shots, index, 1) })}>↓</button>
                <button type="button" className={button} onClick={() => edit({ shots: draft.shots.filter((_, i) => index !== i) })}>Entfernen</button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-300">Dauer (s)<input type="number" min={2} max={15} step={1} value={Number.isFinite(shot.durationSec) ? shot.durationSec : ''} onChange={event => editShot(index, { durationSec: event.target.valueAsNumber })} className={field} /></label>
              <label className="text-xs text-slate-300">Kamera<select value={shot.camera} disabled={Boolean(shot.focusKeys)} onChange={event => editShot(index, { camera: event.target.value as MontageShot['camera'], ...(event.target.value === 'Statisch' ? { rhythm: 'standard' as const } : {}) })} className={field}>{MONTAGE_CAMERAS.map(camera => <option key={camera}>{camera}</option>)}</select></label>
              {shot.camera !== 'Statisch' && <label className="text-xs text-slate-300">Kamerarhythmus<select value={shot.rhythm ?? 'standard'} onChange={event => editShot(index, { rhythm: event.target.value as CameraRhythmName })} className={field}>{CAMERA_RHYTHMS.map(rhythm => <option key={rhythm} value={rhythm}>{rhythm}</option>)}</select></label>}
            </div>
            <details className="space-y-2 rounded-lg border border-white/10 p-2">
              <summary className="cursor-pointer text-xs font-semibold text-slate-200">Keyframes &amp; filmische Effekte</summary>
              <label className="flex min-h-[44px] items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={Boolean(shot.focusKeys)} onChange={event=>editShot(index,event.target.checked?{focusKeys:defaultFocusKeyframes(),camera:'Statisch',rhythm:'standard'}:{focusKeys:undefined})}/>Zeitgenaue Fokusspur</label>
              {shot.focusKeys&&<TimedKeyframeEditor keys={shot.focusKeys.keys} curve={shot.focusKeys.curve} channels={FOCUS_CHANNELS} ranges={FOCUS_RANGES} maxKeys={8} onChange={(keys,curve)=>editShot(index,{focusKeys:{keys,curve}})}/>}
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-slate-300">Partikel<select className={field} value={shot.effect??''} onChange={event=>editShot(index,{effect:event.target.value as MontageShot['effect']})}>{MONTAGE_EFFECTS.map(value=><option key={value} value={value}>{value||'Keine'}</option>)}</select></label>
                <label className="text-xs text-slate-300">Farblook<select className={field} value={shot.look??''} onChange={event=>editShot(index,{look:event.target.value as MontageShot['look']})}>{MONTAGE_LOOKS.map(value=><option key={value} value={value}>{value||'Original'}</option>)}</select></label>
                <label className="text-xs text-slate-300">Finish<select className={field} value={shot.finish??''} onChange={event=>editShot(index,{finish:event.target.value as MontageShot['finish']})}>{MONTAGE_FINISHES.map(value=><option key={value} value={value}>{value||'Keines'}</option>)}</select></label>
                {index>0&&<label className="text-xs text-slate-300">Übergang zum Bild<select className={field} value={shot.transition??''} onChange={event=>editShot(index,{transition:event.target.value as MontageShot['transition']})}>{MONTAGE_TRANSITIONS.map(value=><option key={value} value={value}>{value||'Standard'}</option>)}</select></label>}
              </div>
              <p className="text-[10px] text-slate-400">Fokus und Zoom wirken auf Standbilder. Effekte und Übergänge nutzen die bestehende lokale Filmkomposition. Die Schnittdauer bleibt gleich.</p>
            </details>
            <label className="block text-xs text-slate-300">Untertitel<textarea rows={2} maxLength={240} value={shot.caption} onChange={event => editShot(index, { caption: event.target.value })} className={field} /></label>
          </div>
        ))}
        <CreativeCouncilPanel project={project} draft={draft} local={localMedia} disabled={locked}
          onApply={(next, mood) => { edit(next); setScoreMood(mood); }} />
        <p className="text-sm font-medium text-slate-200">Schnittdauer: {Number.isFinite(durationSec) ? durationSec : 'ungültig'} / {MAX_MONTAGE_SECONDS} s</p>
        <label className="block text-sm text-slate-200">Hintergrundton
          <select value={draft.soundtrackId} onChange={event => edit({ soundtrackId: event.target.value })} className={field}>
            <option value="">Ohne Ton</option>
            {soundtracks.map((asset, index) => <option key={`${asset.id}-${index}`} value={asset.id}>{asset.title} · {asset.type === 'music' ? 'Musik (wiederholbar)' : 'Audio'}</option>)}
          </select>
        </label>
        <p className="text-xs text-slate-400">Musik kann bis zum Ende wiederholt werden. Sonstiges Audio muss den gesamten Schnitt abdecken. Längere Tonspuren werden auf die Schnittdauer begrenzt.</p>
        {!draft.soundtrackId && <div className="space-y-2 rounded-lg border border-white/10 p-2">
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-200"><input type="checkbox" checked={addScore} onChange={event => { edit({}); setAddScore(event.target.checked); }} />Beim Prüfen lokale Begleitmusik erzeugen oder wiederverwenden</label>
          {addScore && <><label className="block text-xs text-slate-300">Musikregie<select className={field} value={scoreMood} onChange={event => { edit({}); setScoreMood(event.target.value as LocalMusicStyle); }}>{CREATIVE_MOODS.map(value => <option key={value} value={value}>{localMusicStyleLabel(value)}</option>)}</select></label>
            <p className="text-xs text-slate-400">Regelbasierte Instrumentalmusik, mindestens 4 s, bei kürzerem Schnitt auf die Schnittdauer begrenzt. Keine Provider, kein Upload, kein Ersatz bereits ausgewählter Musik oder Stimme.</p></>}
        </div>}
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-slate-300">Seitenverhältnis<select value={draft.aspectRatio} onChange={event => edit({ aspectRatio: event.target.value as MontageDraft['aspectRatio'] })} className={field}><option>9:16</option><option>16:9</option></select></label>
          <label className="text-xs text-slate-300">Auflösung<select value={draft.resolution} onChange={event => edit({ resolution: event.target.value as MontageDraft['resolution'] })} className={field}><option>720p</option><option>1080p</option></select></label>
        </div>
        <label className="block text-sm text-slate-200">Dateiformat<select value={draft.format} onChange={event => edit({ format: event.target.value as MontageDraft['format'] })} className={field}><option value="mp4">MP4 (iPhone)</option><option value="browser">Browserformat (MP4 oder WebM)</option></select></label>
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-200"><input type="checkbox" checked={draft.burnSubtitles} onChange={event => edit({ burnSubtitles: event.target.checked })} />Untertitel einbrennen</label>
        {restoredSourcesChanged && <div className="space-y-2">
          <p role="alert" className="text-xs text-amber-300">Seit dem Wiederherstellen wurden die gesicherten Montagequellen verändert. Die alte Sicherung bleibt erhalten.</p>
          <button type="button" className={button} onClick={() => {
            releaseOutput(); setOutput(undefined); setPrepared(undefined); setRestoredPlan(undefined); setProblem('');
            setNotice('Aktuelle Quellen ausgewählt. Prüfe den Schnitt vor dem Export erneut.'); reportTask?.(null);
          }}>Aktuelle Quellen bewusst neu auswählen</button>
        </div>}
        <button type="button" className={button} disabled={!draft.shots.length || restoredSourcesChanged} onClick={() => void saveDraft()}>Schnitt für diese Sitzung sichern</button>
        {draftSaved && <button type="button" className={button} onClick={() => {
          if (clearMontageDraft(sessionStorageOrUndefined(), project)) { setDraftSaved(false); setNotice('Gesicherte Kopie entfernt.'); reportTask?.(null); }
          else setProblem('Die gesicherte Kopie konnte nicht entfernt werden.');
        }}>Gesicherten Schnitt entfernen</button>}
        <button type="button" disabled={!draft.shots.length || restoredSourcesChanged} className={button} onClick={() => void prepare()}>Schnitt und Quellen prüfen</button>
        {proofCurrent && <p role="status" className="text-xs text-emerald-300">{prepared.imageCount} Bilder dekodiert · {prepared.plan.durationSec} s bestätigt{prepared.audioDurationSec !== undefined ? ` · ${prepared.audioDurationSec.toFixed(2)} s WAV geprüft` : ' · ohne Ton'}</p>}
        <button type="button" disabled={!proofCurrent} className="zero-action min-h-[46px] w-full rounded-xl bg-blue-700 px-3 text-sm font-medium text-white disabled:opacity-40" onClick={() => void render()}>Montage lokal exportieren</button>
      </fieldset>
      {busy && <div className="space-y-2"><p role="status" className="text-xs text-sky-300">{busy === 'transfer' ? 'Medium wird lokal übernommen…' : busy === 'save' ? 'Montagequellen werden für die Sicherung geprüft…' : busy === 'prepare' ? progress.label : `${Math.min(99, progress.pct)} % · ${progress.label}`}</p><button className={button} type="button" onClick={cancel}>Abbrechen</button></div>}
      {problem && <p role="alert" className="text-sm text-rose-300">{problem}</p>}
      {notice && <p role="status" className="text-xs text-slate-300">{notice}</p>}
      {output && proofCurrent && !busy && (
        <div className="space-y-2">
          <p role="status" className="text-sm text-emerald-300">{output.video.mimeType === 'video/mp4' ? 'MP4' : 'WebM'} · {output.video.durationSec} s · {output.audioSignalVerified ? 'Ton im Ergebnis dekodiert und Signal geprüft' : 'ohne Ton'} · Videoframes dekodiert.</p>
          {!!output.video.mediaWarnings?.length && <ul className="space-y-1 text-xs text-amber-300">{output.video.mediaWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
          <video src={output.video.videoUrl} controls playsInline preload="metadata" className="w-full rounded-xl bg-black" />
          {output.video.mimeType === 'video/mp4' && <button type="button" className={button} disabled={sharing} onClick={() => void download(false)}>MP4 teilen oder speichern</button>}
          <button type="button" className={button} disabled={sharing} onClick={() => void download(true)}>Videodatei herunterladen</button>
          {output.video.subtitleSrt && <SubtitleDownloadButton srt={output.video.subtitleSrt} projectTitle="ZERO Medienmontage" />}
        </div>
      )}
    </details>
  );
}
