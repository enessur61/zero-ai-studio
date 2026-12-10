import { useState } from 'react';
import { Database, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { getMemoryActionError } from '../lib/memoryActionError.ts';
import { knowledgeTopicConflicts } from '../src/zero/memory/lexicalSearch.ts';
import type { MemoryEntry, MemoryType, StudioProject } from '../types/zero.ts';

interface MemoryViewProps {
  memories: MemoryEntry[];
  projects: StudioProject[];
  onMemoryAdded: (entry: MemoryEntry) => void;
  onMemoryDeleted: (id: string) => void;
}

type SearchHit = { memory: MemoryEntry; score: number | null; conflicting?: boolean };

export function MemoryView({ memories, projects, onMemoryAdded, onMemoryDeleted }: MemoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchProject, setSearchProject] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [type, setType] = useState<MemoryType>('knowledge');
  const [tags, setTags] = useState('');
  const [projectId, setProjectId] = useState('');
  const [topic, setTopic] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [relatedIds, setRelatedIds] = useState<string[]>([]);
  const [sharedProjectIds, setSharedProjectIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<MemoryEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  function setDraft(entry?: MemoryEntry) {
    setEditing(entry ?? null);
    setTitle(entry?.title ?? '');
    setContent(entry?.content ?? '');
    setType(entry?.type ?? 'knowledge');
    setTags(entry?.tags.join(', ') ?? '');
    setProjectId(entry?.projectId ?? '');
    setTopic(entry?.topic ?? '');
    setSourceLabel(entry?.source?.label ?? '');
    setSourceUrl(entry?.source?.url ?? '');
    setRelatedIds(entry?.relatedIds ?? []);
    setSharedProjectIds([]);
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setSearching(true);
    setActionError(null);
    try {
      const { results } = await apiRequest<{ results: SearchHit[] }>('/api/memory/search', {
        method: 'POST',
        body: JSON.stringify({ query: searchQuery.trim(), ...(searchProject && { projectId: searchProject }) }),
      });
      setSearchResults(results);
    } catch (error) {
      setActionError(getMemoryActionError(error, 'Memory-Suche fehlgeschlagen.'));
    } finally {
      setSearching(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    setActionError(null);
    try {
      const { memory } = await apiRequest<{ memory: MemoryEntry }>(editing ? `/api/memory/${editing.id}` : '/api/memory', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify({
          title, content, type, tags, projectId, topic, relatedIds, sharedProjectIds,
          ...((sourceLabel || sourceUrl) && { source: { label: sourceLabel, url: sourceUrl } }),
          ...(editing && { expectedVersion: editing.version ?? 1 }),
        }),
      });
      onMemoryAdded(memory);
      setDraft();
      setSearchResults(null);
    } catch (error) {
      setActionError(getMemoryActionError(error, 'Speichern der Erinnerung fehlgeschlagen.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleRestore(entry: MemoryEntry, version: number) {
    setSaving(true);
    setActionError(null);
    try {
      const { memory } = await apiRequest<{ memory: MemoryEntry }>(`/api/memory/${entry.id}/restore`, {
        method: 'POST', body: JSON.stringify({ version, expectedVersion: entry.version ?? 1 }),
      });
      onMemoryAdded(memory);
      setDraft();
      setSearchResults(null);
    } catch (error) {
      setActionError(getMemoryActionError(error, 'Erinnerungsrevision konnte nicht wiederhergestellt werden.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(entry: MemoryEntry) {
    setActionError(null);
    try {
      await apiRequest(`/api/memory/${entry.id}`, {
        method: 'DELETE', body: JSON.stringify({ expectedVersion: entry.version ?? 1 }),
      });
      onMemoryDeleted(entry.id);
      if (editing?.id === entry.id) setDraft();
      if (searchResults) setSearchResults(searchResults.filter(row => row.memory.id !== entry.id));
    } catch (error) {
      setActionError(getMemoryActionError(error, 'Widerruf der Erinnerung fehlgeschlagen.'));
    }
  }

  const conflicts = knowledgeTopicConflicts(memories);
  const displayItems = searchResults ?? memories.map(memory => ({ memory, score: null, conflicting: conflicts.has(memory.id) }));
  const linkable = memories.filter(entry => entry.id !== editing?.id && (entry.projectId ?? '') === projectId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">ZERO MEMORY</h1>
        <p className="text-xs text-slate-400 mt-1">
          Versionierte Notizen, Quellen und Projektfreigaben
        </p>
      </div>

      {actionError && <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{actionError}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleAdd}
          className="lg:col-span-4 bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 space-y-3.5 h-fit"
        >
          <h2 className="text-base font-semibold text-white">{editing ? `Notiz bearbeiten · Revision ${editing.version ?? 1}` : 'Wissen / Erinnerung speichern'}</h2>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Titel (z.B. Kamera-Preset Berlin)"
            className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3.5 text-sm text-white"
          />
          <select
            value={type}
            disabled={Boolean(editing)}
            onChange={(e) => setType(e.target.value as MemoryType)}
            className="w-full min-h-[42px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-xs text-white"
          >
            <option value="knowledge">Wissensdatenbank</option>
            <option value="project">Projektgedächtnis</option>
            <option value="character">Charakterwissen</option>
            <option value="preference">Benutzerpräferenz</option>
            <option value="production">Produktionshistorie</option>
            <option value="series">Serienwissen</option>
            <option value="style">Stilprofil</option>
            <option value="workflow">Auftragswissen</option>
          </select>
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Inhalt dauerhaft ablegen..."
            className="w-full bg-[#090B10] border border-white/[0.1] rounded-xl p-3 text-sm text-white"
          />
          <input
            type="text"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="Schlagwörter (kommagetrennt)"
            className="w-full min-h-[42px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-xs text-white"
          />
          <label className="block text-xs text-slate-300">Zugehöriges Projekt
            <select className="zero-field min-h-[44px] w-full px-3" value={projectId} disabled={Boolean(editing)}
              onChange={event => { setProjectId(event.target.value); setRelatedIds([]); setSharedProjectIds([]); }}>
              <option value="">Persönliche Bibliothek</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
          <details className="space-y-2 text-xs text-slate-300" open={editing ? true : undefined}>
            <summary className="cursor-pointer">Quelle, Verknüpfungen und Freigabe</summary>
            <input className="zero-field min-h-[44px] w-full px-3" value={topic} maxLength={120}
              aria-label="Themenkennung" placeholder="Themenkennung (z. B. Farbe des Mantels)" onChange={e => setTopic(e.target.value)} />
            <input className="zero-field min-h-[44px] w-full px-3" value={sourceLabel} maxLength={160}
              aria-label="Quellenbezeichnung" placeholder="Quellenbezeichnung" onChange={e => setSourceLabel(e.target.value)} />
            <input className="zero-field min-h-[44px] w-full px-3" value={sourceUrl} maxLength={1000}
              aria-label="Quellenlink" placeholder="HTTPS-Quellenlink (optional)" onChange={e => setSourceUrl(e.target.value)} />
            {linkable.length > 0 && <fieldset className="max-h-24 overflow-auto">
              <legend>Verknüpfte Notizen</legend>
              {linkable.map(entry => <label key={entry.id} className="flex items-center gap-2">
                <input type="checkbox" checked={relatedIds.includes(entry.id)}
                  disabled={relatedIds.length >= 8 && !relatedIds.includes(entry.id)}
                  onChange={event => setRelatedIds(current => event.target.checked ? [...current, entry.id] : current.filter(id => id !== entry.id))} />
                {entry.title}
              </label>)}
            </fieldset>}
            {projectId && projects.some(project => project.id !== projectId) && <fieldset className="max-h-24 overflow-auto">
              <legend>Diese Revision für eigene Projekte freigeben</legend>
              {projects.filter(project => project.id !== projectId).map(project => <label key={project.id} className="flex items-center gap-2">
                <input type="checkbox" checked={sharedProjectIds.includes(project.id)}
                  disabled={sharedProjectIds.length >= 8 && !sharedProjectIds.includes(project.id)}
                  onChange={event => setSharedProjectIds(current => event.target.checked ? [...current, project.id] : current.filter(id => id !== project.id))} />
                {project.title}
              </label>)}
            </fieldset>}
          </details>
          <button
            type="submit"
            disabled={saving || !title.trim() || !content.trim()}
            className="w-full min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {editing ? 'Neue Revision speichern' : 'Im Gedächtnis sichern'}
          </button>
          {editing && <button type="button" className="zero-action text-xs text-slate-300" onClick={() => setDraft()}>Bearbeitung abbrechen</button>}
          {editing?.revisionHistory?.length ? <ul className="space-y-2 text-xs text-slate-300">
            {editing.revisionHistory.map(revision => <li key={revision.version}>
              <button type="button" disabled={saving} className="zero-action text-sky-300"
                onClick={() => void handleRestore(editing, revision.version)}>
                Revision {revision.version} als neue Version wiederherstellen
              </button>
            </li>)}
          </ul> : null}
        </form>

        <div className="lg:col-span-8 space-y-4">
          <form onSubmit={handleSearch} className="flex gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Erinnerungen lokal durchsuchen..."
                className="w-full min-h-[44px] bg-[#11151E] border border-white/[0.1] rounded-xl pl-10 pr-4 text-sm text-white"
              />
            </div>
            <select aria-label="Suchbereich" className="zero-field min-w-0 max-w-36 px-2 text-xs" value={searchProject}
              onChange={event => setSearchProject(event.target.value)}>
              <option value="">Eigene Bibliothek</option>
              {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
            <button
              type="submit"
              disabled={searching}
              className="min-h-[44px] px-4 rounded-xl bg-[#2563EB] text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
              Suchen
            </button>
          </form>

          {searchResults && (
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                {searchResults.length} Treffer · Lokale Suche
              </span>
              <button
                onClick={() => {
                  setSearchResults(null);
                  setSearchQuery('');
                }}
                className="text-sky-400 hover:underline"
              >
                Zurücksetzen
              </button>
            </div>
          )}

          <div className="space-y-3">
            {displayItems.map(({ memory, score, conflicting }) => (
              <div
                key={memory.id}
                className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 flex items-start justify-between gap-4"
              >
                <div className="space-y-1">
                  <p className="text-xs text-slate-400">
                    {memory.type.toUpperCase()} · Revision {memory.version ?? 1}
                    {memory.tags.length > 0 && ` · ${memory.tags.join(', ')}`}
                    {score !== null && ` · Relevanz ${Math.round(score * 100)}%`}
                  </p>
                  <h3 className="text-sm font-semibold text-white">{memory.title}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{memory.content}</p>
                  {memory.source && <p className="text-xs text-slate-400">Quelle {memory.source.label}</p>}
                  {Boolean(memory.sharedProjectIds?.length) && <p className="text-xs text-slate-400">
                    Freigegeben für {projects.filter(project => memory.sharedProjectIds?.includes(project.id)).map(project => project.title).join(', ')}
                  </p>}
                  {conflicting && <p className="text-xs text-amber-300">Abweichende Notizen zum selben Thema</p>}
                  <button type="button" className="zero-action text-xs text-sky-300" onClick={() => setDraft(memory)}>Bearbeiten</button>
                </div>
                <button
                  onClick={() => void handleDelete(memory)}
                  aria-label="Eintrag widerrufen"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-rose-400 hover:bg-white/[0.05] shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
