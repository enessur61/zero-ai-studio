import { AudioLines, Brain, Clapperboard, Film, Image as ImageIcon, Music, Sparkles, Workflow } from 'lucide-react';
import type { NavigationTab } from '../types/zero.ts';

interface CreateViewProps {
  onNavigate: (tab: NavigationTab) => void;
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

export function CreateView({ onNavigate }: CreateViewProps) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 sm:space-y-6">
      <header className="space-y-2">
        <p className="text-[10px] font-semibold tracking-[0.24em] text-rose-400">ZERO WORKSPACE</p>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Was möchtest du erstellen?</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-400">
          Alle Kreativwerkzeuge an einem Ort. Wähle einen Produktionsschritt; deine Projekte und Einstellungen bleiben zentral verbunden.
        </p>
      </header>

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

      <section className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-4 sm:p-5">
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
