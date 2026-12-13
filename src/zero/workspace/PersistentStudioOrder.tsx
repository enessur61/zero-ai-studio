import { useEffect, useRef, useState } from 'react';
import type { StudioProject } from '../../types/zero.ts';
import { apiRequest } from '../../../lib/api.ts';
import { GEMINI_CAST_VOICES, type GeminiCastVoice } from '../../../lib/sceneSpeech.ts';
import { NARRATOR_DIRECTIONS, type NarratorDirection } from '../../../lib/narratorDirection.ts';
import { preparePersistentStudioOrder, readPersistentStudioOrderAck, expectedPersistentStudioModelRunId, type PersistentStudioOrderMode } from '../studio/projectModelCommand.ts';
import { StudioOperationLease, watchStudioBackground } from '../kernel/studioOperationLease.ts';

const labels: Record<PersistentStudioOrderMode, string> = {
  chat: 'Chat / Text · kostenlose Modellauswahl', coding: 'Coding · nur Textausgabe', image: 'FLUX · quadratisches Original',
  vision: 'Archivbildanalyse', speech: 'Gemini · Rollen-WAV', score: 'Lokales Musikmotiv · 4 s', sfx: 'Lokales Szenengeräusch',
};
/** The native studios use the existing server workflow, not another queue.
 * Only the exact visible draft is sent after an explicit project-bound consent. */
export function PersistentStudioOrder({ projects, modes, prompt = '', visionPrompt, disabled = false, initialVoice = 'Kore', onBusyChange }: {
  projects: readonly StudioProject[]; modes: readonly PersistentStudioOrderMode[]; prompt?: string; visionPrompt?: string; disabled?: boolean; initialVoice?: GeminiCastVoice; onBusyChange?: (busy: boolean) => void;
}) {
  const [projectId, setProjectId] = useState('');
  const [mode, setMode] = useState<PersistentStudioOrderMode>(modes[0]);
  const [imageId, setImageId] = useState('');
  const [direction, setDirection] = useState<NarratorDirection>('actor-quiet');
  const [voice, setVoice] = useState<GeminiCastVoice>(initialVoice);
  const [consent, setConsent] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const lease = useRef(new StudioOperationLease()).current;
  useEffect(() => { lease.mount(); return () => lease.dispose(); }, [lease]);
  const owned = projects.filter(project => Boolean(project.ownerId));
  const matches = owned.filter(project => project.id === projectId);
  const project = matches.length === 1 ? matches[0] : undefined;
  const selectedMode = modes.includes(mode) ? mode : modes[0];
  const local = selectedMode === 'score' || selectedMode === 'sfx';
  const draft = selectedMode === 'vision' ? visionPrompt ?? prompt : prompt;
  const prepared = !disabled && preparePersistentStudioOrder(project, selectedMode, draft, imageId, { voice, direction });
  const consentKey = prepared ? prepared.consentKey : '';
  useEffect(() => { setConsent(''); }, [consentKey]);
  useEffect(() => { return () => onBusyChange?.(false); }, [onBusyChange]);
  const confirmed = Boolean(prepared && consent === prepared.consentKey);
  async function submit() {
    if (disabled || busy || !prepared || !confirmed || !project?.ownerId) return;
    const token = lease.begin();
    if (!token) return;
    const stop = watchStudioBackground(() => token.abort());
    setBusy(true); onBusyChange?.(true); setConsent(''); setNotice('Auftragsbestätigung wird abgerufen.');
    try {
      const expectedRunId = await expectedPersistentStudioModelRunId(project, prepared.request);
      if (!lease.owns(token) || token.signal.aborted) return;
      const response = await apiRequest<unknown>('/api/automation/project-review', { method: 'POST', cache: 'no-store', signal: token.signal, body: JSON.stringify(prepared.request) });
      const ack = readPersistentStudioOrderAck(response, prepared.request, project.ownerId, expectedRunId);
      if (!ack) throw new Error('Auftragsantwort nicht bestätigt. Bitte Task Center aktualisieren.');
      if (lease.owns(token)) setNotice(`Auftrag ${ack.status} · ${ack.runId}. Im Task Center Aufträge und Resultate aktualisieren. Keine neue Modellanfrage zum Abruf nötig.`);
    } catch (error) {
      if (lease.owns(token)) setNotice(`${error instanceof Error ? error.message : 'Auftragsantwort fehlt.'} Vor einem weiteren Start den gespeicherten Stand im Task Center prüfen.`);
    } finally {
      stop();
      if (lease.finish(token)) {
        setBusy(false); onBusyChange?.(false);
        if (token.signal.aborted) setNotice('Abruf unterbrochen. Der Serverauftrag kann weiterlaufen; bitte Task Center prüfen.');
      }
    }
  }
  return <details className="zero-surface space-y-2 p-3" aria-label="Dauerhafter Studioauftrag">
    <summary className="cursor-pointer text-sm font-semibold text-slate-200">Dauerhafter Studioauftrag · Task Center</summary>
    {disabled && <p className="text-xs text-slate-400">Der andere Studioweg ist aktiv oder die aktuellen Einstellungen erlauben diesen Auftrag nicht.</p>}
    {!owned.length && <p className="text-xs text-slate-400">Zuerst ein eigenes gespeichertes Projekt anlegen.</p>}
    <label className="block space-y-1 text-xs text-slate-300">Eigenes Projekt
      <select className="zero-field min-h-[44px] w-full px-3" value={project?.id ?? ''} disabled={busy || disabled} onChange={event => { setProjectId(event.target.value); setImageId(''); setConsent(''); }}>
        <option value="">Projekt ausdrücklich wählen</option>{owned.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
    </label>
    <label className="block space-y-1 text-xs text-slate-300">Produktionsaufgabe
      <select className="zero-field min-h-[44px] w-full px-3" value={selectedMode} disabled={busy || disabled} onChange={event => { setMode(event.target.value as PersistentStudioOrderMode); setConsent(''); }}>
        {modes.map(item => <option key={item} value={item}>{labels[item]}</option>)}
      </select>
    </label>
    {selectedMode === 'vision' && <label className="block space-y-1 text-xs text-slate-300">Eingebettetes Archivbild
      <select className="zero-field min-h-[44px] w-full px-3" disabled={busy || disabled} value={imageId} onChange={event => { setImageId(event.target.value); setConsent(''); }}>
        <option value="">Bild auswählen</option>{project?.assets.filter(asset => asset.type === 'image' && /^data:image\/(?:png|jpeg|webp);base64,/u.test(asset.url)).map(asset => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
      </select>
    </label>}
    {selectedMode === 'speech' && <><label className="block space-y-1 text-xs text-slate-300">Modellstimme für diesen Auftrag
      <select className="zero-field min-h-[44px] w-full px-3" value={voice} disabled={busy || disabled} onChange={event => { setVoice(event.target.value as GeminiCastVoice); setConsent(''); }}>
        {GEMINI_CAST_VOICES.map(item => <option key={item} value={item}>{item}</option>)}
      </select></label><label className="block space-y-1 text-xs text-slate-300">Schauspiel-/Erzählerregie
      <select className="zero-field min-h-[44px] w-full px-3" value={direction} disabled={busy || disabled} onChange={event => { setDirection(event.target.value as NarratorDirection); setConsent(''); }}>
        {Object.keys(NARRATOR_DIRECTIONS).map(item => <option key={item} value={item}>{item}</option>)}
      </select></label><p className="text-xs text-slate-400">{NARRATOR_DIRECTIONS[direction].style} Die freie Regieanweisung des anderen TTS-Wegs wird hier nicht übertragen.</p></>}
    {!local && <div className="space-y-1 text-xs text-slate-300"><p>Exakte Eingabe aus dem aktuellen Entwurf:</p><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-white/10 p-2 text-xs">{draft.trim() || 'Noch keine Eingabe.'}</pre></div>}
    {selectedMode === 'image' && <p className="text-xs text-slate-400">FLUX-Original ohne Zuschnitt; Formatvarianten später lokal im Image Studio.</p>}
    {local ? <p className="text-xs text-slate-400">Der bestehende Scheduler nutzt nur den gewählten Projektstand. Keine externe Inferenz.</p> : <p className="text-xs text-slate-400">Nur die angezeigte Eingabe{selectedMode === 'vision' ? ' und das ausgewählte Archivbild' : ''}. Keine automatische Weitergabe von Chatverlauf oder Projektwissen. Kein bezahlter Fallback. Code wird nicht ausgeführt.</p>}
    {!prepared && project && !disabled && <p className="text-xs text-amber-300">Eingabe oder Bildquelle passt nicht zum begrenzten Auftragsformat.</p>}
    <label className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={confirmed} disabled={!prepared || busy} onChange={event => setConsent(event.target.checked && prepared ? prepared.consentKey : '')} />{local ? 'Diesen Projektstand lokal verarbeiten.' : 'Genau diese Eingabe für den vorhandenen kostenlosen Modellpfad freigeben.'}</label>
    <button type="button" className="zero-action min-h-[44px] rounded-lg border border-sky-400/40 px-3 text-xs font-medium text-sky-200 disabled:opacity-50" disabled={disabled || busy || !confirmed} onClick={() => void submit()}>{busy ? 'Auftragsbestätigung läuft …' : 'Dauerhaften Auftrag starten'}</button>
    {notice && <p role="status" className="break-words text-xs text-slate-300">{notice}</p>}
  </details>;
}
