import { PersistentStudioOrder } from '../src/zero/workspace/PersistentStudioOrder.tsx';
import { LocalArtifactPicker, ShareLocalArtifact, useStudioFusion } from '../src/zero/workspace/StudioFusion.tsx';
import { rasterArtifactDataUrl, rasterBlobFromDataUrl, sha256Blob, type LocalArtifact } from '../src/zero/studio/localArtifactShelf.ts';
import { CANVAS_EDITOR, readStudioEditReceipt, type StudioEdit } from '../lib/studioEditReceipt.ts';
import { StudioOperationLease } from '../src/zero/kernel/studioOperationLease.ts';
import { useGoalHandoff, type GoalHandoff } from '../src/zero/workspace/useGoalHandoff.ts';
import { detectFilmStyleIntent, FILM_STYLES } from '../lib/filmStyleIntent.ts';
import { useStudioDraft } from '../lib/useStudioDraft.ts';
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  Sliders,
  Upload,
  Wand2,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { type ImageFilterPreset, type ConfirmedImageEdit, processImageLocally, inspectImageLocally, findConfirmedImageEdit, LOCAL_IMAGE_EDIT_PROFILE } from '../lib/localImageProcessor.ts';
import type { ImagePixelQuality } from '../lib/technicalImageGrade.ts';
import { decideImageRequest } from '../src/zero/intelligence/imageToolRouter.ts';
import { appendImageDrafts, hasImageDraftCapacity, imageDownloadExtension, renderLocalImageVariants, verifyRasterImage, type ImageAnchor, type ImageExportMime, type ImageExportRatio, type ImageExportLook } from '../lib/localImageExport.ts';
import type { CharacterProfile, StudioProject } from '../types/zero.ts';

interface ImageStudioViewProps {
  goalHandoff?: GoalHandoff;
  characters: CharacterProfile[];
  projects: StudioProject[];
  onProjectUpdated: (p: StudioProject) => void;
}

interface GeneratedImageItem {
  id: string;
  url: string;
  prompt: string;
  engine: string;
  aspectRatio: string;
  createdAt: string;
  edit?: ConfirmedImageEdit;
}

async function cropImageToAspectRatio(dataUrl: string, aspectRatio: ImageExportRatio): Promise<string> {
  const { width, height } = await verifyRasterImage(dataUrl);
  const [rw, rh] = aspectRatio.split(':').map(Number);
  // Preserve already matching media byte-for-byte, otherwise use the same
  // bounded crop and format validation as the local Studio export.
  if (width * rh === height * rw) return dataUrl;
  const [variant] = await renderLocalImageVariants(dataUrl, [{ ratio: aspectRatio,
    maxEdge: 1920, horizontal: 0.5, vertical: 0.5, mime: 'image/jpeg' }]);
  return variant.dataUrl;
}

export function ImageStudioView({
  characters,
  projects,
  onProjectUpdated,
  goalHandoff,
}: ImageStudioViewProps) {
  const [prompt, setPrompt] = useStudioDraft<string>('image-prompt',
    'Regnerische Berliner Straße bei Nacht, nasse Pflastersteine mit warmen Laternenreflexionen, Neo-Noir Kinostil'
  );
  const [model, setModel] = useState<'auto' | 'flux' | 'turbo' | 'sana'>('auto');
  const [aspectRatio, setAspectRatio] = useStudioDraft<'16:9' | '9:16' | '1:1' | '4:3'>('image-format', '16:9', value => ['16:9','9:16','1:1','4:3'].includes(value));
  const [characterId, setCharacterId] = useStudioDraft<string>('image-character', '');
  const [targetProjectId, setTargetProjectId] = useState(projects[0]?.id ?? '');
  const [savingToProject, setSavingToProject] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [style, setStyle] = useStudioDraft<string>('image-style', '');
  const [error, setError] = useState<string | null>(null);

  const [gallery, setGallery] = useState<GeneratedImageItem[]>([
    {
      id: 'seed-berlin',
      url: '/assets/images/scene_berlin_rain_1794745336613.jpg',
      prompt: 'Berlin Mitte Nachtregen Szene',
      engine: 'Studio Vorlage',
      aspectRatio: '16:9',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'seed-elena',
      url: '/assets/images/char_elena_vance_1794745336698.jpg',
      prompt: 'Charakterreferenz Elena Vance',
      engine: 'Charakter Engine',
      aspectRatio: '1:1',
      createdAt: new Date().toISOString(),
    },
  ]);

  const [activeImage, setActiveImage] = useState<GeneratedImageItem>(gallery[0]);
  const [quality, setQuality] = useState<{ id: string; after: ImagePixelQuality; before?: ImagePixelQuality; notice: string } | null>(null);
  const [analysisText, setAnalysisText] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [processingLocal, setProcessingLocal] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [localOnly, setLocalOnly] = useStudioDraft<boolean>('image-local-only', false);
  const [horizontal, setHorizontal] = useState<ImageAnchor>(0.5);
  const [vertical, setVertical] = useState<ImageAnchor>(0.5);
  const [exportMime, setExportMime] = useState<ImageExportMime>('image/jpeg');
  const [maxEdge, setMaxEdge] = useState<1280 | 1920>(1280);
  const [exportLook, setExportLook] = useState<ImageExportLook>('original');
  const [showAll, setShowAll] = useState(false);
  const [persistentBusy, setPersistentBusy] = useState(false);
  const busy = generating || analyzing || processingLocal || savingToProject || persistentBusy;
  const workLock = useRef(false);
  const transferLease = useRef(new StudioOperationLease()).current;
  const shelf = useStudioFusion()?.shelf;
  useEffect(() => { transferLease.mount(); return () => transferLease.dispose(); }, [transferLease]);

  useGoalHandoff(goalHandoff, setPrompt, !generating && !analyzing && !processingLocal && !savingToProject);

  const request = decideImageRequest(prompt, localOnly);
  const localConstraint = localOnly || decideImageRequest(prompt, false).kind === 'blocked';

  async function acceptLocalArtifact(entry: LocalArtifact) {
    if (busy || workLock.current || !shelf || shelf.read(entry.id, 'image') !== entry) return;
    const token = transferLease.beginForeground();
    if (!token) return;
    workLock.current = true; setProcessingLocal(true); setError(null); setSavedNotice(null);
    try {
      const url = await rasterArtifactDataUrl(entry.blob);
      if (!transferLease.owns(token) || shelf.read(entry.id, 'image') !== entry) return;
      const dimensions = await verifyRasterImage(url);
      if (!transferLease.owns(token) || shelf.read(entry.id, 'image') !== entry) return;
      const item: GeneratedImageItem = { id: `img-fusion-${crypto.randomUUID()}`, url, prompt: entry.name,
        engine: `Lokale Übergabe (${dimensions.width}x${dimensions.height})`, aspectRatio: 'Upload', createdAt: new Date().toISOString() };
      const existing = gallery.find(image => image.url === url);
      if (!existing) setGallery(appendImageDrafts(gallery, [item]));
      setActiveImage(existing ?? item);
      setAnalysisText(null);
      // Imported local material does not imply consent to a vision provider.
      setLocalOnly(true);
    } catch (problem) {
      if (transferLease.owns(token)) setError(problem instanceof Error ? problem.message : 'Lokale Bildübergabe fehlgeschlagen.');
    } finally { if (transferLease.finish(token)) { workLock.current = false; setProcessingLocal(false); } }
  }

  const character = characters.find((item) => item.id === characterId);
  const fullPrompt = [
    prompt.trim(),
    style.trim() || FILM_STYLES.filter(item => detectFilmStyleIntent(prompt).styles.includes(item.id)).map(item => item.direction).join('. '),
    character ? `Character continuity: ${character.consistencyPrompt || character.appearance || character.name}` : '',
    character ? `Face and clothing consistency: ${character.faceFeatures}; ${character.clothing}` : '',
  ].filter(Boolean).join(', ');

  async function saveImage() {
    const destination = projects.find(p => p.id === targetProjectId);
    if (!destination || !activeImage || busy || workLock.current) return;
    const token = transferLease.beginForeground();
    if (!token) return;
    workLock.current = true;
    setSavingToProject(true);
    setSavedNotice(null);
    setError(null);
    try {
      const copy: StudioEdit = {
        type: 'image', title: activeImage.prompt.slice(0, 64).trim() || 'Studio Asset',
        sourceText: activeImage.prompt.length <= 5000 ? activeImage.prompt : undefined,
        url: activeImage.url,
        modelId: activeImage.engine.startsWith('ZERO Local Canvas') ? CANVAS_EDITOR
          : activeImage.engine.startsWith('Lokaler Upload') ? 'zero-local-upload' : 'zero-studio-reference',
      };
      const response = await apiRequest<unknown>('/api/projects/' + encodeURIComponent(destination.id) + '/assets', {
        method: 'POST', signal: token.signal,
        body: JSON.stringify({ ...copy, expectedVersion: destination.version, expectedUpdatedAt: destination.updatedAt }),
      });
      if (!transferLease.owns(token)) return;
      const saved = readStudioEditReceipt(response, destination, copy);
      if (!saved) throw new Error('Das Bild konnte im Zielprojekt nicht bestätigt werden.');
      onProjectUpdated(saved.project);
      setSavedNotice(saved.reused ? 'Vorhandenes Bild im Projekt bestätigt.' : 'In Projekt „' + saved.project.title + '“ gespeichert.');
    } catch (err) {
      if (transferLease.owns(token)) setError(err instanceof Error ? err.message : 'Bild konnte nicht im Projekt gespeichert werden.');
    } finally {
      if (transferLease.finish(token)) {
        workLock.current = false;
        setSavingToProject(false);
        if (token.signal.aborted) setError('Antwort unterbrochen. Bitte das Projekt vor dem nächsten Speichern prüfen.');
      }
    }
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (busy || workLock.current || !prompt.trim()) return;
    if (request.kind === 'filter') return handleLocalEdit(request.preset);
    if (request.kind === 'quality') return handleInspectImage();
    if (request.kind === 'crop') return handleVariants([request.ratio]);
    if (request.kind === 'variants') return handleVariants(['16:9', '9:16', '1:1']);
    if (request.kind === 'blocked') {
      setError('Lokaler Modus: Nutze die vorhandenen Filter, den Zuschnitt oder die Formatvarianten. Keine Cloud-Anfrage gestartet.');
      return;
    }
    if (!hasImageDraftCapacity(gallery, 1, true)) {
      setError('Zu wenig Platz in der Entwurfsgalerie. Sichere und entferne zuerst einzelne Entwürfe. Keine Modellanfrage gestartet.');
      return;
    }
    const token = transferLease.beginForeground();
    if (!token) return;
    workLock.current = true;
    setGenerating(true);
    setError(null);
    setAnalysisText(null);
    try {
      const data = await apiRequest<{ imageDataUrl: string; engine: string }>('/api/image/generate', {
        method: 'POST',
        body: JSON.stringify({ prompt: fullPrompt, model, aspectRatio: '1:1' }),
      });
      if (!transferLease.owns(token)) return;
      const outputDataUrl = await cropImageToAspectRatio(data.imageDataUrl, aspectRatio);
      if (!transferLease.owns(token)) return;
      const item: GeneratedImageItem = {
        id: `img-${crypto.randomUUID()}`,
        url: outputDataUrl,
        prompt: prompt.trim(),
        engine: outputDataUrl === data.imageDataUrl ? data.engine : `${data.engine} + lokaler ${aspectRatio}-Zuschnitt`,
        aspectRatio,
        createdAt: new Date().toISOString(),
      };
      setGallery(appendImageDrafts(gallery, [item]));
      setActiveImage(item);
      setSavedNotice(null);
    } catch (err) {
      if (transferLease.owns(token)) setError(err instanceof Error ? err.message : 'FLUX-Bildgenerierung fehlgeschlagen');
    } finally {
      if (transferLease.finish(token)) { workLock.current = false; setGenerating(false); }
    }
  }

  async function handleInspectImage() {
    if (!activeImage || busy || workLock.current) return;
    const token = transferLease.beginForeground();
    if (!token) return;
    const source = activeImage;
    workLock.current = true; setProcessingLocal(true); setError(null); setQuality(null); setAnalysisText(null); setSavedNotice(null);
    try {
      const after = await inspectImageLocally(source.url);
      if (transferLease.owns(token)) setQuality({ id: source.id, after, notice: 'Original geprüft. Keine Bildänderung.' });
    } catch (problem) {
      if (transferLease.owns(token)) setError(problem instanceof Error ? problem.message : 'Lokale Bildprüfung fehlgeschlagen.');
    } finally { if (transferLease.finish(token)) { workLock.current = false; setProcessingLocal(false); } }
  }

  async function handleLocalEdit(preset: ImageFilterPreset) {
    if (!activeImage || busy || workLock.current) return;
    const token = transferLease.beginForeground();
    if (!token) return;
    const source = activeImage;
    workLock.current = true; setProcessingLocal(true); setError(null); setSavedNotice(null); setAnalysisText(null); setQuality(null);
    try {
      // Existing shelf byte hashing, no second cache/storage subsystem. Static
      // templates and insecure contexts do not have a trusted source identity.
      const sourceSha256 = crypto.subtle && /^data:image\/(?:png|jpeg|webp);base64,/.test(source.url)
        ? await sha256Blob(rasterBlobFromDataUrl(source.url)) : undefined;
      if (!transferLease.owns(token)) return;
      const cached = sourceSha256 ? findConfirmedImageEdit(gallery, source, preset, sourceSha256) : undefined;
      if (cached) {
        if (await sha256Blob(rasterBlobFromDataUrl(cached.url)) !== cached.edit!.resultSha256) throw new Error('Bestätigte Bildkopie hat einen abweichenden SHA-256-Nachweis.');
        const after = await inspectImageLocally(cached.url);
        if (!transferLease.owns(token)) return;
        if (after.width !== cached.edit!.width || after.height !== cached.edit!.height) throw new Error('Bestätigte Bildkopie stimmt nicht mehr überein.');
        setActiveImage(cached);
        setQuality({ id: cached.id, after, notice: 'Bestätigte Kopie derselben Quelle und Bearbeitung erneut geprüft und wiederverwendet.' });
        return;
      }
      const res = await processImageLocally(source.url, preset);
      if (!transferLease.owns(token)) return;
      if (!res.changed) {
        setQuality({ id: source.id, after: res.after, before: res.before, notice: `${res.operation}. Original unverändert wiederverwendet.` });
        return;
      }
      const resultSha256 = sourceSha256 ? await sha256Blob(rasterBlobFromDataUrl(res.dataUrl)) : undefined;
      if (!transferLease.owns(token)) return;
      const edited: GeneratedImageItem = {
        id: `img-edit-${crypto.randomUUID()}`, url: res.dataUrl,
        prompt: `${source.prompt} [${res.operation}]`, engine: `ZERO Local Canvas (${res.width}x${res.height})`,
        aspectRatio: source.aspectRatio, createdAt: new Date().toISOString(),
        edit: sourceSha256 && resultSha256 ? { sourceId: source.id, sourceSha256, resultSha256, preset, profile: LOCAL_IMAGE_EDIT_PROFILE, width: res.width, height: res.height } : undefined,
      };
      setGallery(appendImageDrafts(gallery, [edited]));
      setActiveImage(edited);
      setQuality({ id: edited.id, before: res.before, after: res.after, notice: `${res.operation}. PNG-Kopie erneut dekodiert und geprüft; Original bleibt erhalten.` });
    } catch (problem) {
      if (transferLease.owns(token)) setError(problem instanceof Error ? problem.message : 'Lokale Bearbeitung fehlgeschlagen');
    } finally { if (transferLease.finish(token)) { workLock.current = false; setProcessingLocal(false); } }
  }

  async function handleVariants(ratios: readonly ImageExportRatio[]) {
    if (!activeImage || busy || workLock.current) return;
    if (!hasImageDraftCapacity(gallery, ratios.length)) { setError('Entwurfsgalerie voll. Bitte zuerst einzelne Entwürfe entfernen.'); return; }
    const token = transferLease.beginForeground();
    if (!token) return;
    workLock.current = true;
    setProcessingLocal(true);
    setError(null);
    setSavedNotice(null);
    setAnalysisText(null);
    const source = activeImage;
    try {
      const variants = await renderLocalImageVariants(source.url, ratios.map(ratio => ({ ratio, maxEdge, horizontal, vertical, mime: exportMime, look: exportLook })));
      if (!transferLease.owns(token)) return;
      const createdAt = new Date().toISOString();
      const items = variants.map(variant => ({
        id: `img-variant-${crypto.randomUUID()}`, url: variant.dataUrl,
        prompt: `${source.prompt} [${variant.ratio} · ${variant.width}x${variant.height}]`,
        engine: `ZERO Local Canvas (${variant.width}x${variant.height} · ${variant.mime === 'image/png' ? 'PNG' : 'JPEG'} · ${exportLook})`,
        aspectRatio: variant.ratio, createdAt,
      }));
      setGallery(appendImageDrafts(gallery, items));
      setActiveImage(items[0]);
    } catch (err) {
      if (transferLease.owns(token)) setError(err instanceof Error ? err.message : 'Lokaler Bildexport fehlgeschlagen.');
    } finally { if (transferLease.finish(token)) { workLock.current = false; setProcessingLocal(false); } }
  }

  async function handleAnalyzeVision() {
    if (!activeImage || busy || workLock.current || localConstraint) return;
    const token = transferLease.beginForeground();
    if (!token) return;
    workLock.current = true;
    setAnalyzing(true);
    setError(null);
    try {
      let dataUrl = activeImage.url;
      if (!dataUrl.startsWith('data:')) {
        const res = await fetch(activeImage.url);
        const blob = await res.blob();
        dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result));
          reader.readAsDataURL(blob);
        });
      }
      if (!transferLease.owns(token)) return;
      const data = await apiRequest<{ analysis: string }>('/api/image/analyze', {
        method: 'POST',
        body: JSON.stringify({ imageDataUrl: dataUrl }),
      });
      if (transferLease.owns(token)) setAnalysisText(data.analysis);
    } catch (err) {
      if (transferLease.owns(token)) setError(err instanceof Error ? err.message : 'Bildanalyse fehlgeschlagen');
    } finally {
      if (transferLease.finish(token)) { workLock.current = false; setAnalyzing(false); }
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || busy || workLock.current) return;
    if (!hasImageDraftCapacity(gallery)) { setError('Entwurfsgalerie voll. Bitte zuerst einen Entwurf entfernen.'); return; }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Bitte wähle ein PNG-, JPEG-, WebP- oder GIF-Rasterbild aus.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('Das Bild ist größer als 8 MB. Bitte wähle eine kleinere Datei.');
      return;
    }
    const token = transferLease.beginForeground();
    if (!token) return;
    workLock.current = true;
    setProcessingLocal(true);
    setError(null);
    setSavedNotice(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Das Bild konnte nicht gelesen werden.'));
        reader.onerror = reader.onabort = () => reject(new Error('Das Bild konnte nicht gelesen werden.'));
        reader.readAsDataURL(file);
      });
      if (!transferLease.owns(token)) return;
      const dimensions = await verifyRasterImage(dataUrl);
      if (!transferLease.owns(token)) return;
      const item: GeneratedImageItem = {
        id: `img-up-${crypto.randomUUID()}`, url: dataUrl, prompt: file.name,
        engine: `Lokaler Upload (${dimensions.width}x${dimensions.height})`, aspectRatio: 'Upload', createdAt: new Date().toISOString(),
      };
      setGallery(appendImageDrafts(gallery, [item]));
      setActiveImage(item);
      setAnalysisText(null);
      setLocalOnly(true);
    } catch (err) {
      if (transferLease.owns(token)) setError(err instanceof Error ? err.message : 'Das Bild konnte nicht gelesen werden.');
    } finally { if (transferLease.finish(token)) { workLock.current = false; setProcessingLocal(false); } }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">ZERO IMAGE STUDIO</h1>
        <p className="text-xs text-slate-400 mt-1">
          FLUX.1 Schnell über Cloudflare · Bildgenerierung, Upload, Charakterreferenzen & lokale Bildbearbeitung
        </p>
      </div>

      <PersistentStudioOrder projects={projects} modes={['image','vision']} prompt={fullPrompt} visionPrompt={prompt} onBusyChange={setPersistentBusy}
        disabled={generating || analyzing || processingLocal || savingToProject || localOnly || request.kind !== 'generate' || !prompt.trim()} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-6">
        {/* Controls */}
        <form
          onSubmit={handleGenerate}
          className="lg:col-span-5 bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4"
        >
          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1.5">
              Bildbeschreibung (Deutsch oder Englisch)
            </label>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full bg-[#090B10] border border-white/[0.1] rounded-xl p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-400 block mb-1">Cloud-Modell</label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value as 'auto' | 'flux' | 'turbo' | 'sana')}
                className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#2563EB]"
              >
                <option value="auto">ZERO AUTO · verfügbarer geprüfter Bildadapter</option>
                <option value="flux">FLUX.1 Schnell · Cloudflare Free</option>
                <option value="turbo" disabled>SD Turbo · nicht verfügbar</option>
                <option value="sana" disabled>Sana · nicht verfügbar</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1">Format</label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16' | '1:1' | '4:3')}
                className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#2563EB]"
              >
                <option value="16:9">16:9 Kino</option>
                <option value="9:16">9:16 iPhone Vollbild</option>
                <option value="1:1">1:1 Quadrat</option>
                <option value="4:3">4:3 Klassisch</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Charakter-Konsistenz verknüpfen
            </label>
            <select
              value={characterId}
              onChange={(e) => setCharacterId(e.target.value)}
              className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#2563EB]"
            >
              <option value="">Ohne feste Figur</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.role}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs text-slate-400 block mb-1">Kamera & Stilvorgabe</label>
            <input
              type="text"
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="w-full min-h-[44px] bg-[#090B10] border border-white/[0.1] rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-200">
            <input type="checkbox" checked={localOnly} onChange={event => setLocalOnly(event.target.checked)} disabled={busy} />
            Nur lokal arbeiten (keine Modellanfragen)
          </label>
          <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/25 text-xs text-sky-200">FLUX.1 Schnell läuft über Cloudflare Workers AI. Das tägliche Free-Kontingent von 10.000 Neurons wird mit anderen Cloudflare-Modellen geteilt. Bei erschöpftem Kontingent stoppt ZERO ohne kostenpflichtigen Fallback.</div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={busy || !prompt.trim()}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors max-w-full sm:whitespace-nowrap"
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              {processingLocal ? 'Bearbeite lokal…' : generating ? 'FLUX erstellt Bild…' : request.kind === 'quality' ? 'Bildqualität lokal prüfen' : request.kind === 'filter' ? 'Ausgewähltes Bild lokal bearbeiten' : request.kind === 'crop' || request.kind === 'variants' ? 'Lokal exportieren' : request.kind === 'blocked' ? 'Lokale Werkzeuge anzeigen' : 'Bild generieren'}
            </button>

            <label className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Bild laden
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={handleUpload} className="hidden" />
            </label>
          </div>
        </form>

        {/* Preview & Local Image-to-Image Tools */}
        <div className="lg:col-span-7 bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
              <p className="text-xs text-slate-400">
                {activeImage.engine} · {activeImage.aspectRatio}
              </p>
              <p className="text-sm font-medium text-white line-clamp-2 max-w-md">
                {activeImage.prompt}
              </p>
            </div>
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              {projects.length > 0 && (
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                  <select
                    aria-label="Zielprojekt für Bild"
                    disabled={busy}
                    value={(projects.some((p) => p.id === targetProjectId) ? targetProjectId : '') || ''}
                    onChange={(e) => setTargetProjectId(e.target.value)}
                    className="min-h-[44px] max-w-[140px] bg-[#090B10] border border-white/[0.08] rounded-xl px-2.5 text-xs text-slate-200"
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
                    onClick={saveImage}
                    className="min-h-[44px] px-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {savingToProject ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : savedNotice ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <FolderPlus className="w-3.5 h-3.5" />
                    )}
                    In Projekt speichern
                  </button>
                </div>
              )}
              <button
                onClick={handleAnalyzeVision}
                disabled={busy || localConstraint}
                className="min-h-[44px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-white inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                Vision-Analyse
              </button>
              <a
                href={activeImage.url}
                download={`zero-image-${activeImage.id}.${imageDownloadExtension(activeImage.url)}`}
                className="min-h-[44px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-white inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Speichern
              </a>
            </div>
          </div>

          {savedNotice && (
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
              {savedNotice}
            </div>
          )}

          <div className="rounded-xl overflow-hidden bg-[#090B10] border border-white/[0.07] aspect-video flex items-center justify-center">
            {activeImage ? (
              <img
                src={activeImage.url}
                alt={activeImage.prompt}
                referrerPolicy="no-referrer"
                className="max-h-[420px] w-full object-contain"
              />
            ) : (
              <ImageIcon className="w-10 h-10 text-slate-600" />
            )}
          </div>

          {/* Local Canvas Processing */}
          <div className="space-y-2">
            <p className="text-xs text-slate-400 inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5" />
              Lokale On-Device Bearbeitung & technische Prüfung (Browser Canvas · 0 €):
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void handleInspectImage()} className="zero-action min-h-[44px] px-3 text-xs text-slate-200">Bildqualität prüfen</button>
              {(
                [
                  ['technical_grade', 'Technische Farbkorrektur'],
                  ['noir', 'Noir Kontrast'],
                  ['cold_berlin', 'Kaltes Berlin'],
                  ['warm_tungsten', 'Warmes Wolfram'],
                  ['upscale_2x', 'Bis 2x interpolieren'],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  onClick={() => handleLocalEdit(preset)}
                  disabled={processingLocal || generating || analyzing || savingToProject}
                  className="min-h-[44px] px-3 py-1.5 rounded-lg bg-[#090B10] hover:bg-white/[0.08] border border-white/[0.1] text-xs text-slate-200 transition-colors whitespace-nowrap"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {quality?.id === activeImage.id && <div role="status" className="space-y-2 rounded-xl border border-white/[0.08] p-3 text-xs text-slate-300">
            <p className="font-medium text-white">Technischer Bildnachweis · {quality.after.width} × {quality.after.height}</p>
            <p>{quality.notice}</p>
            <p>Deckende Pixel: {quality.after.opaquePixels.toLocaleString('de-DE')} · Teiltransparent: {quality.after.partialAlphaPixels.toLocaleString('de-DE')} · Transparent: {quality.after.transparentPixels.toLocaleString('de-DE')}</p>
            <p>Helligkeit (deckende Pixel, 0–255): {quality.after.luma10 ?? '–'}–{quality.after.luma90 ?? '–'} (10./90. Perzentil), Mittel {quality.after.meanLuma?.toFixed(1) ?? '–'}.</p>
            <p>Nahe Schwarz/Weiß: {quality.after.shadowPixels} / {quality.after.highlightPixels} · RGB-Endpunktwerte: {quality.after.endpointChannels}</p>
            {quality.before && <p>Vorher: Helligkeitsmittel {quality.before.meanLuma?.toFixed(1) ?? '–'}, nahe Schwarz/Weiß {quality.before.shadowPixels} / {quality.before.highlightPixels}, RGB-Endpunkte {quality.before.endpointChannels}.</p>}
            <p>Messwerte sind keine Bewertung des Bildinhalts. Tonwertkorrektur ist eine begrenzte Heuristik; keine Rekonstruktion verlorener Details. Bearbeitung bis 2048 px je Kante, nur Standbilder.</p>
          </div>}
          <LocalArtifactPicker kind="image" disabled={busy} onSelect={entry => void acceptLocalArtifact(entry)} />
          {/^data:image\/(?:png|jpeg|webp);base64,/.test(activeImage.url) && <ShareLocalArtifact key={activeImage.id} source="image" name={`zero-bild.${imageDownloadExtension(activeImage.url)}`} rasterUrl={activeImage.url} disabled={busy} />}
          <div className="space-y-3 border-t border-white/[0.08] pt-3">
            <p className="text-sm font-medium text-slate-200">Lokaler Format-Export · 0 €</p>
            <p className="text-xs text-slate-400">Erstellt neue Standbildvarianten aus dem ausgewählten Bild. Das Original bleibt in der Galerie. Kein Hochskalieren, keine KI-Inferenz. JPEG nutzt einen weißen Hintergrund; PNG erhält Transparenz.</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-300">Horizontaler Fokus
                <select disabled={busy} value={horizontal} onChange={event => setHorizontal(Number(event.target.value) as ImageAnchor)} className="zero-field w-full min-h-[44px] px-2 text-base">
                  <option value={0}>Links</option><option value={0.5}>Mitte</option><option value={1}>Rechts</option>
                </select>
              </label>
              <label className="text-xs text-slate-300">Vertikaler Fokus
                <select disabled={busy} value={vertical} onChange={event => setVertical(Number(event.target.value) as ImageAnchor)} className="zero-field w-full min-h-[44px] px-2 text-base">
                  <option value={0}>Oben</option><option value={0.5}>Mitte</option><option value={1}>Unten</option>
                </select>
              </label>
              <label className="text-xs text-slate-300">Maximale Kantenlänge
                <select disabled={busy} value={maxEdge} onChange={event => setMaxEdge(Number(event.target.value) as 1280 | 1920)} className="zero-field w-full min-h-[44px] px-2 text-base">
                  <option value={1280}>1280 px</option><option value={1920}>1920 px</option>
                </select>
              </label>
              <label className="text-xs text-slate-300">Farbkurve
                <select disabled={busy} value={exportLook} onChange={event => setExportLook(event.target.value as ImageExportLook)} className="zero-field w-full min-h-[44px] px-2 text-base">
                  <option value="original">Unverändert</option><option value="soft">Weicher Kontrast</option><option value="contrast">Kräftiger Kontrast</option>
                </select>
              </label>
              <label className="text-xs text-slate-300">Dateiformat
                <select disabled={busy} value={exportMime} onChange={event => setExportMime(event.target.value as ImageExportMime)} className="zero-field w-full min-h-[44px] px-2 text-base">
                  <option value="image/jpeg">JPEG</option><option value="image/png">PNG</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void handleVariants([aspectRatio])} className="zero-action min-h-[44px] rounded-lg bg-slate-700 px-3 text-xs text-white disabled:opacity-50">{aspectRatio} exportieren</button>
              <button type="button" disabled={busy} onClick={() => void handleVariants(['16:9', '9:16', '1:1'])} className="zero-action min-h-[44px] rounded-lg bg-slate-700 px-3 text-xs text-white disabled:opacity-50">3 Formate erstellen</button>
            </div>
          </div>

          {analysisText && (
            <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
              <p className="font-semibold text-white mb-1">Gemini 3.8 Flash Vision-Analyse (Free Tier · API-Key):</p>
              {analysisText}
            </div>
          )}

          {/* Thumbnails */}
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 pt-2 border-t border-white/[0.06]">
            {(showAll ? gallery : gallery.slice(0, 6)).map((item) => (
              <button
                key={item.id}
                disabled={busy}
                onClick={() => {
                  setActiveImage(item);
                  setSavedNotice(null);
                  setAnalysisText(null);
                }}
                className={`rounded-lg overflow-hidden border aspect-square bg-[#090B10] ${
                  activeImage.id === item.id ? 'border-[#2563EB]' : 'border-white/[0.08]'
                }`}
              >
                <img
                  src={item.url}
                  alt={item.prompt}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>{gallery.length} Bildentwürfe · gespeicherte Projekte bleiben unverändert.</span>
            <button type="button" disabled={busy || gallery.length <= 1} className="zero-action min-h-[44px] text-xs text-slate-300 disabled:opacity-50" onClick={() => {
              if (busy || workLock.current || gallery.length <= 1) return;
              const remaining = gallery.filter(item => item.id !== activeImage.id);
              setGallery(remaining); setActiveImage(remaining[0]); setAnalysisText(null); setSavedNotice(null); setError(null);
            }}>Ausgewählten Entwurf entfernen</button>
          </div>
          {gallery.length > 6 && <button type="button" className="zero-action min-h-[44px] text-xs text-slate-300" onClick={() => setShowAll(value => !value)}>{showAll ? 'Weniger anzeigen' : `Alle ${gallery.length} Bilder anzeigen`}</button>}
        </div>
      </div>
    </div>
  );
}
