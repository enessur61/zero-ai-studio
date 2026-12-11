import { Component, Suspense, type ReactNode } from 'react';

/** A failure or lazy load in one studio cannot unmount its siblings. */
class StudioBoundary extends Component<{ label: string; children: ReactNode; onFailure?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFailure?.(); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section role="alert" className="zero-surface space-y-3 p-5">
      <h2 className="text-sm font-semibold text-white">{this.props.label} konnte nicht geladen werden.</h2>
      <p className="text-xs text-slate-400">Andere Studios bleiben geöffnet. Gespeicherte Projekte und Medien bleiben erhalten. Prüfe offene Aufträge vor einem erneuten Produktionsstart.</p>
      <button type="button" className="zero-action rounded-xl border border-white/10 px-4 text-sm text-white" onClick={() => this.setState({ failed: false })}>Nur dieses Studio erneut öffnen</button>
      <p className="text-xs text-slate-400">Falls eine App-Datei fehlt, kann später ein vollständiges Neuladen nötig sein. Laufende Aufträge vorher sichern.</p>
    </section>;
  }
}
export function StudioPane({ label, hidden = false, onFailure, children }: { label: string; hidden?: boolean; onFailure?: () => void; children: ReactNode }) {
  return <div hidden={hidden}><StudioBoundary label={label} onFailure={onFailure}>
    <Suspense fallback={<p role="status" className="zero-surface p-4 text-sm text-slate-400">{label} wird geladen…</p>}>{children}</Suspense>
  </StudioBoundary></div>;
}
