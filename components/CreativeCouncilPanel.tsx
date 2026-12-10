import { useState } from 'react';
import { FILM_STYLES, type FilmStyleId } from '../lib/filmStyleIntent.ts';
import { localMusicStyleLabel, type LocalMusicStyle } from '../lib/localMusicPlan.ts';
import { CREATIVE_MOODS, compileCreativeCouncil, type CreativeCouncil, type CreativeIntent } from '../src/zero/intelligence/creativeCouncil.ts';
import { montageSourcesCurrent, type MontageDraft, type MontageLocalMedia, type MontageProject } from '../src/zero/studio/projectMontage.ts';

const field = 'zero-field min-h-[44px] w-full px-3 text-base';
const button = 'zero-action min-h-[44px] rounded-lg border border-white/10 bg-white/[0.06] px-3 text-sm text-slate-100 disabled:opacity-40';
const paceLabels = { ruhig: 'Ruhige Regie', ausgewogen: 'Ausgewogene Regie', dynamisch: 'Dynamische Regie' } as const;

/** A bounded creative comparison over the actual editable montage. It neither
 * starts inference nor silently changes the cut. Stale proposals cannot apply. */
export function CreativeCouncilPanel({ project, draft, local, disabled, onApply }: {
  project: MontageProject; draft: MontageDraft; local: readonly MontageLocalMedia[]; disabled: boolean;
  onApply: (next: MontageDraft, mood: LocalMusicStyle) => void;
}) {
  const [style, setStyle] = useState<CreativeIntent['style']>('auto');
  const [styleWords, setStyleWords] = useState('');
  const [mood, setMood] = useState<CreativeIntent['mood']>('auto');
  const [retime, setRetime] = useState(false);
  const [target, setTarget] = useState('');
  const [comparison, setComparison] = useState<{ council: CreativeCouncil; sourceDraft: MontageDraft; sourceProject: MontageProject; sourceLocal: readonly MontageLocalMedia[] }>();
  const [problem, setProblem] = useState('');
  const current = comparison && comparison.sourceDraft === draft && comparison.sourceProject === project && comparison.sourceLocal === local &&
    montageSourcesCurrent(project, comparison.council.source, local) ? comparison.council : undefined;
  const reset = () => { setComparison(undefined); setProblem(''); };
  function compare() {
    reset();
    if (disabled) return;
    try {
      const targetSec = retime ? (target.trim() ? Number(target) : draft.shots.reduce((sum, shot) => sum + shot.durationSec, 0)) : undefined;
      const council = compileCreativeCouncil(project, draft, local, { style, styleWords, mood, targetSec });
      setComparison({ council, sourceDraft: draft, sourceProject: project, sourceLocal: local });
    } catch (error) { setProblem(error instanceof Error ? error.message : 'Lokale Regie konnte nicht berechnet werden.'); }
  }
  return <details className="space-y-2 rounded-xl border border-white/10 p-3">
    <summary className="cursor-pointer text-sm font-semibold text-slate-100">ZERO Creative Council · lokale Regievarianten</summary>
    <p className="text-xs leading-relaxed text-slate-400">Bis zu drei unterschiedliche regelbasierte Schnitt- und Kameravarianten aus den ausgewählten Bildern. Keine KI-Inferenz, Stilübertragung oder neuen Figuren. Vorhandene Fokusspuren, bewusste Regiecues, Quellen und Untertiteltexte bleiben erhalten. Neutrale Kameraeinstellungen können bewegt werden. Die Empfehlung vergleicht Lesezeit und Stimmung, nicht Publikumserfolg.</p>
    <div className="grid grid-cols-2 gap-2">
      <label className="text-xs text-slate-300">Filmstil<select className={field} value={style} onChange={event => { reset(); setStyle(event.target.value as FilmStyleId | 'auto'); }}>
        <option value="auto">Automatisch aus Stilbegriffen</option>
        {FILM_STYLES.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
      </select></label>
      <label className="text-xs text-slate-300">Stimmung<select className={field} value={mood} onChange={event => { reset(); setMood(event.target.value as LocalMusicStyle | 'auto'); }}>
        <option value="auto">Passend zum Filmstil</option>
        {CREATIVE_MOODS.map(value => <option key={value} value={value}>{localMusicStyleLabel(value)}</option>)}
      </select></label>
    </div>
    {style === 'auto' && <label className="block text-xs text-slate-300">Stilbegriffe (z. B. Anime, Dokumentarfilm)<input className={field} value={styleWords} maxLength={240} onChange={event => { reset(); setStyleWords(event.target.value); }} /></label>}
    <label className="flex min-h-[44px] items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={retime} onChange={event => { reset(); setRetime(event.target.checked); }} />Bilddauern innerhalb einer Zielzeit neu verteilen (Fokusspuren bleiben zeitlich unverändert)</label>
    {retime && <label className="block text-xs text-slate-300">Zieldauer in Sekunden (leer = bisherige Gesamtdauer)<input className={field} type="number" min={2} max={60} step={1} value={target} onChange={event => { reset(); setTarget(event.target.value); }} /></label>}
    <button type="button" className={button} disabled={disabled || !draft.shots.length} onClick={compare}>Regievarianten berechnen</button>
    {problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}
    {comparison && !current && <p className="text-xs text-amber-300">Schnitt oder Quellen geändert. Varianten neu berechnen.</p>}
    {current && <div className="space-y-2" role="status">
      <p className="text-xs text-slate-300">{current.style ?? 'Neutraler Montage-Look'} · {localMusicStyleLabel(current.mood)} · Nur Regie des vorhandenen Bildmaterials, keine tatsächliche Filmtechnik garantiert. Identische Varianten werden zusammengefasst.</p>
      {current.variants.map(variant => <div key={variant.pace} className="space-y-1 rounded-lg border border-white/10 p-2 text-xs text-slate-300">
        <p className="font-medium text-slate-100">{paceLabels[variant.pace]}{current.recommended === variant.pace ? ' · nach Regeln empfohlen' : ''}</p>
        {variant.reasons.map(reason => <p key={reason}>{reason}</p>)}
        <button type="button" className={button} disabled={disabled} onClick={() => {
          if (disabled || !current || !montageSourcesCurrent(project, current.source, local)) return;
          onApply(variant.draft, current.mood); reset();
        }}>{paceLabels[variant.pace]} übernehmen</button>
      </div>)}
    </div>}
  </details>;
}
