import { useState } from 'react';
import { LocalTextWorkbench } from './LocalTextWorkbench.tsx';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { detectLocalFilmIntent, GOAL_DESTINATIONS, GOAL_MAX_LENGTH, prepareWorkspaceGoal, type GoalDestination } from '../src/zero/intelligence/goalRouter.ts';
import { AudioLines, Brain, Clapperboard, Film, Image as ImageIcon, Music, Sparkles, Workflow } from 'lucide-react';
import type { NavigationTab } from '../types/zero.ts';

interface CreateViewProps {
  onNavigate: (tab: NavigationTab) => void;
  onOpenGoal: (goal: { destination: GoalDestination; text: string }) => void;
  onStartFilm?: (text: string) => void;
  filmReady?: boolean;
  filmBusy?: boolean;
}

const CREATE_TOOLS: Array<{ tab: NavigationTab; title: string; description: string; icon: typeof Sparkles }> = [
  { tab: 'director', title: 'Film Director', description: 'Filmidee, Drehbuch, Szenen und MP4 in einem Produktionsablauf.', icon: Clapperboard },
  { tab: 'video', title: 'Video & Editor', description: 'Szenen schneiden, Ton und Untertitel zusammenführen und exportieren.', icon: Film },
  { tab: 'image', title: 'Image Studio', description: 'Bilder erstellen, importieren und lokal bearbeiten.', icon: ImageIcon },
  { tab: 'audio', title: 'Audio Studio', description: 'Sprachaufnahmen und Audiomaterial verwalten.', icon: AudioLines },
  { tab: 'music', title: 'Music Studio', description: 'Musik und Soundeffekte lokal komponieren.', icon: Music },
  { tab: 'brain', title: 'ZERO BRAIN', description: 'Mit dem Assistenten arbeiten und Informationen recherchieren.', icon: Brain },
  { tab: 'automation', title: 'ZERO AGENTS', description: 'Automatisierte Arbeitsschritte planen und überwachen.', icon: Workflow },
];

export function CreateView({ onNavigate, onOpenGoal, onStartFilm, filmReady = false, filmBusy = false }: CreateViewProps) {
  const [goal, setGoal] = useStudioDraft<string>('workspace-goal', '');
  const [destination, setDestination] = useState<GoalDestination | 'auto'>('auto');
  const prepared = prepareWorkspaceGoal(goal, destination);
  const targetLabel = GOAL_DESTINATIONS.find(item => item.id === prepared?.destination)?.label;
  const autoFilm = Boolean(onStartFilm && destination === 'auto' && prepared?.destination === 'director');
  const localFilmIntent = autoFilm && prepared ? detectLocalFilmIntent(prepared.text) : undefined;
  const filmAction = localFilmIntent === 'storyboard' ? 'Lokales Storyboard produzieren'
    : localFilmIntent === 'local-only' ? 'Filmauftrag prüfen' : 'Film produzieren · kostenlose KI freigeben';
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 sm:space-y-6">
      <header className="space-y-2">
        <p className="text-[10px] font-semibold tracking-[0.24em] text-rose-400">ZERO WORKSPACE</p>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Was möchtest du erstellen?</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-400">
          Alle Kreativwerkzeuge an einem Ort. Wähle einen Produktionsschritt; deine Projekte und Einstellungen bleiben zentral verbunden.
        </p>
      </header>

      <form className="zero-surface space-y-3 p-4 sm:p-5" onSubmit={event => {
        event.preventDefault();
        if (!prepared) return;
        if (autoFilm) {
          if (filmReady && !filmBusy) onStartFilm?.(prepared.text);
        } else onOpenGoal(prepared);
      }}>
        <label htmlFor="zero-workspace-goal" className="block text-base font-semibold text-white">Dein kreatives Ziel</label>
        <textarea id="zero-workspace-goal" className="zero-field w-full resize-y p-3" rows={4} maxLength={GOAL_MAX_LENGTH} value={goal}
          onChange={event => setGoal(event.target.value)} placeholder="Eine düstere Filmidee, ein Bild, ein Soundtrack oder eine Coding-Aufgabe …" />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex-1 text-xs text-slate-400">Ziel-Studio
            <select className="zero-field mt-1 block w-full px-3" value={destination}
              onChange={event => setDestination(event.target.value as GoalDestination | 'auto')}>
              <option value="auto">ZERO INFINITY · automatisch erkennen</option>
              {GOAL_DESTINATIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <button type="submit" disabled={!prepared || (autoFilm && (!filmReady || filmBusy))} className="zero-action rounded-xl bg-rose-500 px-4 font-semibold text-white disabled:opacity-40">
            {autoFilm ? filmBusy ? 'Filmproduktion läuft …' : !filmReady ? 'ZERO Film-Engine lädt …' : filmAction : targetLabel ? targetLabel + ' öffnen' : 'Entwurf öffnen'}
          </button>
        </div>
        <p className="text-xs leading-relaxed text-slate-400">
          {prepared?.destination === 'automation' ? 'Übernimmt dein Ziel als Entwurf in ZERO Agents. Der Plan wird erst dort auf deinen Auftrag erstellt.'
            : !autoFilm ? 'Ersetzt nur den aktuellen Eingabeentwurf im Ziel-Studio, keine gespeicherten Projekte oder Medien. Bei Audio nur den zu sprechenden Text eingeben. Keine Modellanfrage oder Medienproduktion ohne deinen Start im Studio.'
            : localFilmIntent === 'storyboard' ? 'ZERO speichert das Projekt in deiner ZERO-Instanz. Der Browser rendert die MP4 mit synthetischem eSpeak. „eSpeak-Rollen“ aktiviert getrennte Stimmen. Die eigene Zeile „Filmmusik: Auto“ speichert und mischt eine lokale Instrumentalschleife. Beispiel „Besetzung: [Mira, Jan]“ und je eine Zeile „Dialog [Mira]: Komm mit!“ und „Dialog [Jan]: Wohin?“ Keine Übermittlung an externe KI-Dienste.'
              : localFilmIntent === 'local-only' ? 'Für eine Filmproduktion ohne externe KI gib ausdrücklich „lokales Storyboard“ an.'
                : 'Der Start bestätigt eine neue Filmproduktion mit den bestehenden 0-€-Modellen. Du erlaubst damit für diesen Auftrag die Übermittlung nicht-privater Prompts, Sprechertexte und Bild-/Audioreferenzen (einschließlich Serienreferenzen) an die freigegebenen kostenlosen Text-, Bild-, Qwen-/Gemini- und öffentlichen LTX-Schnittstellen. Keine privaten Daten eingeben. Keine Modellgewichts-Downloads, kein bezahlter Ersatzexport. Der Task Center zeigt die tatsächlichen Schritte hier an. Bei strukturierten Datenfilmen bleibt die Produktion lokal.'}
        </p>
      </form>

      <section className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
        {CREATE_TOOLS.map((tool) => {
          const Icon = tool.icon;
          return (
            <button
              key={tool.tab}
              type="button"
              onClick={() => onNavigate(tool.tab)}
              className="group min-w-0 min-h-[120px] sm:min-h-[132px] rounded-2xl border border-white/[0.08] bg-[#11151E] p-3 sm:p-4 text-left transition-colors hover:border-rose-400/30 hover:bg-[#161B26] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.05] text-rose-300">
                <Icon className="h-5 w-5" />
              </span>
              <span className="mt-2 sm:mt-4 block text-sm font-semibold text-white">{tool.title}</span>
              <span className="mt-1 block text-xs leading-relaxed text-slate-400">{tool.description}</span>
            </button>
          );
        })}
      </section>

      <LocalTextWorkbench />

      <section className="zero-surface p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
          <div>
            <h2 className="text-sm font-semibold text-white">Ein zusammenhängender Produktionsablauf</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Idee und Drehbuch → Szenen und Medien → Schnitt, Ton und Untertitel → Videoexport. Die gewünschte Laufzeit ist frei wählbar, bis maximal 20 Minuten.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
