import { GEMINI_CAST_VOICES, type GeminiCastVoice } from '../../../lib/sceneSpeech.ts';
import type { NarratorDirection } from '../../../lib/narratorDirection.ts';
import { encodeStudioModelCommand, MAX_STUDIO_MODEL_SPEECH_CHARS, type StudioModelMode } from '../studio/projectModelCommand.ts';
import { useState } from 'react';
import { compileProductionGraph } from '../../../lib/productionGraph.ts';
import type { StudioProject, StudioWorkflowKind } from '../../types/zero.ts';
import { encodeProjectResearchBatch, projectResearchQuery } from '../memory/lexicalSearch.ts';
import { projectCreativeCommand } from '../studio/projectTextDelivery.ts';
import { isStudioWorkflowKind, studioWorkflowLabels } from '../compiler/projectReviewWorkflow.ts';

function reviewProject(project: StudioProject) {
  const mode = project.directorMode === 'ltx-full' ? 'full-clips'
    : project.directorMode === 'storyboard' ? 'storyboard' : 'archive-cut';
  const assets = project.assets ?? [];
  const counts = { image: 0, audio: 0, music: 0, video: 0 };
  for (const asset of assets) {
    if (asset.type !== 'script') counts[asset.type]++;
  }
  try {
    const graph = compileProductionGraph(project.scenes, mode);
    return { counts, graph };
  } catch (error) {
    return { counts, problem: error instanceof Error ? error.message : 'Szenenplan konnte nicht geprüft werden.' };
  }
}

export function ProjectPreflight({ projects, onSchedule, scheduling }: {
  projects: readonly StudioProject[];
  onSchedule?: (project: StudioProject, workflow: StudioWorkflowKind, sharedProject?: StudioProject, query?: string, confirmedModel?: boolean) => void;
  scheduling?: boolean;
}) {
  const [projectId, setProjectId] = useState('');
  const [workflow, setWorkflow] = useState<StudioWorkflowKind>('project-review-v1');
  const [sharedId, setSharedId] = useState('');
  const [research, setResearch] = useState('');
  const [modelMode, setModelMode] = useState<StudioModelMode>('chat');
  const [modelImage, setModelImage] = useState('');
  const [voice, setVoice] = useState<GeminiCastVoice>('Kore');
  const [direction, setDirection] = useState<NarratorDirection>('actor-quiet');
  const [modelConsent, setModelConsent] = useState<{ project: StudioProject; query: string }>();
  const modelJob = workflow === 'studio-model-v1';
  const batch = workflow === 'project-research-batch-v1';
  const textJob = workflow === 'studio-text-v1';
  const imageJob = workflow === 'studio-image-reuse-v1';
  const query = modelJob ? encodeStudioModelCommand(modelMode, research, modelImage, { voice, direction }) : textJob || imageJob ? projectCreativeCommand(workflow, imageJob ? `Archivbild: ${research}` : research) : batch ? encodeProjectResearchBatch(research.split(/\r?\n/u).filter(line => line.trim()))
    : workflow === 'project-research-v1' ? projectResearchQuery(research) : undefined;
  const [sharedConsent, setSharedConsent] = useState(false);
  const sharedProject = workflow === 'film-delivery-v1' && sharedId !== projectId ?
    projects.find(item => item.id === sharedId) : undefined;
  const [review, setReview] = useState<{ project: StudioProject; result: ReturnType<typeof reviewProject> }>();
  const project = projects.find(item => item.id === projectId);
  const modelConsented = Boolean(project && query && modelConsent?.project === project && modelConsent.query === query);
  const result = project && review?.project === project ? review.result : undefined;
  if (!projects.length) return null;
  return (
    <form className="space-y-2 border-t border-white/10 pt-4" onSubmit={event => {
      event.preventDefault();
      if (project) setReview({ project, result: reviewProject(project) });
    }}>
      <label htmlFor="zero-agent-review-project" className="block text-sm font-medium text-slate-200">Projekt lokal prüfen</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select id="zero-agent-review-project" value={projectId} onChange={event => { setProjectId(event.target.value); setSharedId(''); setSharedConsent(false); setResearch(''); setModelImage(''); setModelConsent(undefined); }}
          className="zero-field min-h-[44px] min-w-0 flex-1 px-3">
          <option value="">Projekt wählen</option>
          {projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="submit" disabled={!project} className="zero-action rounded-lg bg-slate-700 px-4 text-sm text-white disabled:opacity-50">
          Szenenplan prüfen
        </button>
      </div>
      {onSchedule && project && (
        <div className="space-y-2">
          <label className="block text-xs text-slate-300">
            Studioablauf
            <select className="zero-field ml-2 min-h-[44px] px-3" value={workflow}
              onChange={event => {
                if (isStudioWorkflowKind(event.target.value)) setWorkflow(event.target.value);
                setSharedId(''); setSharedConsent(false); setResearch(''); setModelImage(''); setModelConsent(undefined);
              }}>
              {Object.entries(studioWorkflowLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {workflow === 'studio-score-v1' && <p className="text-xs text-slate-400">Vier Sekunden instrumentales Musikmotiv aus Genre und Szenentiteln, lokal gerendert und als WAV geprüft. Kein KI-Provider. Bei identischem Musikplan wird das bestätigte Resultat wiederverwendet.</p>}
          {workflow === 'film-delivery-v1' && projects.some(item => item.id !== project.id) && (
            <div className="space-y-2">
              <label className="block text-xs text-slate-300">
                Optionales Wissensprojekt
                <select className="zero-field ml-2 min-h-[44px] px-3" value={sharedId}
                  onChange={event => { setSharedId(event.target.value); setSharedConsent(false); }}>
                  <option value="">Kein zusätzliches Wissen</option>
                  {projects.filter(item => item.id !== project.id).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select>
              </label>
              {sharedProject && <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={sharedConsent} onChange={event => setSharedConsent(event.target.checked)} />
                Wissensmetadaten aus diesem Projekt für diesen Lauf freigeben
              </label>}
            </div>
          )}
          {workflow === 'project-research-v1' && <label className="block text-xs text-slate-300">
            Suchbegriff im Projektwissen
            <input className="zero-field ml-2 min-h-[44px] px-3" maxLength={200} value={research}
              onChange={event => setResearch(event.target.value)} />
          </label>}
          {modelJob && <div className="space-y-2">
            <label className="block text-xs text-slate-300">Aufgabe
              <select className="zero-field ml-2 min-h-[44px] px-3" value={modelMode} onChange={event => {
                setModelMode(event.target.value as StudioModelMode); setResearch(''); setModelImage(''); setModelConsent(undefined);
              }}>
                <option value="chat">Chat / Text</option><option value="coding">Coding · nur Textausgabe</option><option value="vision">Bildanalyse</option><option value="image">KI-Bild generieren (FLUX)</option><option value="speech">Sprachaufnahme (Gemini)</option>
              </select>
            </label>
            {modelMode === 'vision' && <label className="block text-xs text-slate-300">Eigenes Archivbild
              <select className="zero-field block min-h-[44px] w-full px-3" value={modelImage} onChange={event => { setModelImage(event.target.value); setModelConsent(undefined); }}>
                <option value="">Bild wählen</option>
                {project.assets.filter(asset => asset.type === 'image' && /^data:image\/(?:png|jpeg|webp);base64,/u.test(asset.url)).map(asset => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
              </select>
            </label>}
            {modelMode === 'speech' && <div className="space-y-2">
              <label className="block text-xs text-slate-300">Stimme
                <select className="zero-field block min-h-[44px] w-full px-3" value={voice} onChange={event => { setVoice(event.target.value as GeminiCastVoice); setModelConsent(undefined); }}>
                  {GEMINI_CAST_VOICES.map(item => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="block text-xs text-slate-300">Rollenregie
                <select className="zero-field block min-h-[44px] w-full px-3" value={direction} onChange={event => { setDirection(event.target.value as NarratorDirection); setModelConsent(undefined); }}>
                  <option value="actor-quiet">Leise und vertraulich</option><option value="actor-urgent">Dringlich</option><option value="actor-sad">Traurig</option><option value="actor-joyful">Freudig</option><option value="actor-escalating">Steigernd</option><option value="actor-release">Entspannung</option>
                  <optgroup label="Erzählerregie"><option value="narrator-soft">Nahbar</option><option value="narrator-urgent">Dringlich</option><option value="narrator-sad">Nachdenklich</option><option value="narrator-joyful">Warm und freudig</option><option value="narrator-escalating">Steigernd</option><option value="narrator-release">Entspannung</option><option value="restrained">Dunkel und ruhig</option><option value="quiet">Dunkel und leise</option><option value="urgent">Dunkel und dringlich</option><option value="dark-escalating">Dunkel und steigernd</option><option value="dark-release">Dunkel und entspannend</option></optgroup>
                </select>
              </label>
            </div>}
            <label className="block space-y-1 text-xs text-slate-300">{modelMode === 'speech' ? 'Gesprochener Text' : 'Modellprompt'}
              <textarea className="zero-field block min-h-[88px] w-full px-3 py-2 text-base" maxLength={modelMode === 'vision' ? 2000 : modelMode === 'image' ? 2048 : modelMode === 'speech' ? MAX_STUDIO_MODEL_SPEECH_CHARS : 8000} rows={4}
                value={research} onChange={event => { setResearch(event.target.value); setModelConsent(undefined); }} />
            </label>
            <label className="flex items-start gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={modelConsented} disabled={!query} onChange={event => setModelConsent(event.target.checked && query ? { project, query } : undefined)} />
              Ich gebe diesen Prompt{modelMode === 'vision' ? ' und das gewählte Bild' : ''} für den bestätigten kostenlosen Anbieter frei ({modelMode === 'speech' ? `Gemini, Stimme ${voice} mit gewählter Regie` : modelMode === 'vision' || modelMode === 'image' ? 'Cloudflare' : 'Cloudflare oder OpenCode'}). Keine automatische Weitergabe von Projektdaten, Erinnerungen oder Chatverlauf.
            </label>
            <p className="text-xs text-slate-400">Ein Modellaufruf. Kein bezahlter Fallback, keine automatische Wiederholung bei unbekanntem Status. Ergebnisse im Task Center abrufen. Code wird nicht ausgeführt.</p>
          </div>}
          {imageJob && <label className="block space-y-1 text-xs text-slate-300">
            Archivbild auswählen
            <select className="zero-field block min-h-[44px] w-full px-3" value={research} onChange={event => setResearch(event.target.value)}>
              <option value="">Bild wählen</option>
              {project.assets.filter(asset => asset.type === 'image' && /^data:image\/(?:png|jpeg|webp);base64,/u.test(asset.url)).map(asset => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
            </select>
            <span className="block text-slate-400">Nur vorhandene eingebettete Bilder. Der Auftrag speichert den Dateinachweis, nicht eine neue Bildkopie. Vor der Studioübernahme wird das Bild lokal dekodiert.</span>
          </label>}
          {textJob && <label className="block space-y-1 text-xs text-slate-300">
            Lokaler Textbefehl (keine KI-Anfrage)
            <textarea className="zero-field block min-h-[88px] w-full px-3 py-2 text-base" maxLength={8192} rows={4}
              placeholder='JSON: 2' value={research} onChange={event => setResearch(event.target.value)} />
            <span className="block text-slate-400">Quellen: 1 Drehbuch, 2 Szenenplan (JSON), 3 Handlung, 4 Konzept. Beispiele: Suche: Spannung · JSON: 2 · Workflow: ["JSON: 2","Suche: Spannung"]. Exakte Ersetzungen und kombinierte Suche sind möglich. Nur Arbeitskopien, keine Projektänderung oder Codeausführung.</span>
          </label>}
          {batch && <label className="block space-y-1 text-xs text-slate-300">
            1–4 verschiedene Suchfragen (je eine Zeile, maximal 200 Zeichen)
            <textarea className="zero-field block min-h-[88px] w-full px-3 py-2 text-base" maxLength={803} rows={4}
              value={research} onChange={event => setResearch(event.target.value)} />
            <span className="block text-slate-400">Nur aktuell freigegebene Projektnotizen. Identische geprüfte Berichte werden bei unverändertem Wissensstand wiederverwendet.</span>
          </label>}
          <button type="button" disabled={scheduling || (Boolean(sharedProject) && !sharedConsent) ||
              ((imageJob || textJob || batch || workflow === 'project-research-v1' || modelJob) && !query) || (modelJob && !modelConsented)}
            onClick={() => { onSchedule(project, workflow, sharedConsent ? sharedProject : undefined, query, modelJob && modelConsented); if (modelJob) setModelConsent(undefined); }}
            className="zero-action rounded-lg bg-blue-700 px-4 text-sm text-white disabled:opacity-50">
            Studioablauf starten
          </button>
        </div>
      )}
      {result && (
        <div role="status" className="space-y-1 text-xs leading-relaxed text-slate-300">
          {result.graph ? (
            <p>Szenenplan für Version {project?.version} gültig · {result.graph.durationSec.toLocaleString('de-DE', { maximumFractionDigits: 2 })} s · {result.graph.nodes.length} Produktionsschritte</p>
          ) : <p className="text-rose-300">{result.problem}</p>}
          <p>Medieneinträge im Projekt · Bilder {result.counts.image} · Audio {result.counts.audio} · Musik {result.counts.music} · Video {result.counts.video}</p>
          <p className="text-slate-400">Die Prüfung liest den Szenenplan und die Medieneinträge. Wiedergabe und Export brauchen eine eigene Prüfung.</p>
        </div>
      )}
    </form>
  );
}
