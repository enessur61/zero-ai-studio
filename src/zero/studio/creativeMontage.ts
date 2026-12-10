import { CREATIVE_MOODS } from '../intelligence/creativeCouncil.ts';
import { localMusicStyleLabel, type LocalMusicStyle } from '../../../lib/localMusicPlan.ts';
import { embeddedStudioWav } from '../../../lib/localAudioEditor.ts';
import { inspectGeneratedStudioWav } from '../../../lib/studioWavQuality.ts';
import { verifyRasterImage } from '../../../lib/localImageExport.ts';
import { MAX_LOCAL_ARTIFACTS, MAX_LOCAL_ARTIFACT_BYTES, localArtifactDataUrl, type LocalArtifact } from './localArtifactShelf.ts';
import { executeLocalStudioCommand } from './localStudioAssistant.ts';
import { compileProjectMontage, montageSourcesCurrent, prepareProjectMontage, type MontagePlan, type MontageDraft, type MontageLocalMedia, type MontageProject, type PreparedMontage } from './projectMontage.ts';

export type CreativeMontagePreparation = Readonly<{
  draft: MontageDraft; media: readonly MontageLocalMedia[]; prepared: PreparedMontage;
  score: 'none' | 'selected' | 'reused' | 'generated';
}>;
const musicWords: Record<LocalMusicStyle, string> = { calm: 'ruhig', suspense: 'spannung', hopeful: 'hoffnungsvoll', action: 'action', sad: 'melancholisch' };

/** One explicit, bounded local preparation action. First validate selected
 * images and any existing audio. Reuse prior score by the reserved local ID
 * and exact duration/style; no media is written into the project or shelf.
 * Actual browser work uses the existing assistant, PCM and montage pipelines.
 * Only complete, validated results are returned, never a partial new asset. */
export async function prepareCreativeMontage(project: MontageProject, draft: MontageDraft, local: readonly MontageLocalMedia[], options: {
  addScore: boolean; mood: LocalMusicStyle; signal: AbortSignal; isCurrent: () => boolean;
  onProgress?: (label: string) => void;
}, tools: { decodeImage?: typeof verifyRasterImage; executeMusic?: typeof executeLocalStudioCommand } = {}): Promise<CreativeMontagePreparation> {
  let source: MontagePlan | undefined;
  const check = () => {
    options.signal.throwIfAborted();
    if (!options.isCurrent() || (source && !montageSourcesCurrent(project, source, local))) throw new Error('Die freigegebene Montage oder Sitzung hat sich geändert.');
  };
  check();
  if (typeof options.addScore !== 'boolean' || !CREATIVE_MOODS.includes(options.mood)) throw new Error('Ungültige lokale Musikregie.');
  const plan = source = compileProjectMontage(project, draft, local);
  // Cache only successful decodes of exact selected data URLs within this
  // invocation. A final recompile with score need not decode the same images.
  const decoded = new Map<string, { width: number; height: number }>();
  const decode = async (url: string) => {
    check();
    const result = decoded.get(url) ?? await (tools.decodeImage ?? verifyRasterImage)(url);
    check(); decoded.set(url, result); return result;
  };
  options.onProgress?.('Ausgewählte Bilder und vorhandenen Ton prüfen');
  const initial = await prepareProjectMontage(plan, options.signal, decode);
  check();
  if (draft.soundtrackId || !options.addScore) return { draft: plan.draft, media: local, prepared: initial, score: draft.soundtrackId ? 'selected' : 'none' };
  const durationSec = Math.max(4, plan.durationSec);
  const id = `local-fusion:director-score-v1:${options.mood}:${durationSec}`;
  if (project.assets.some(asset => asset.id === id)) throw new Error('Lokale Musikkennung kollidiert mit einem Projektmedium.');
  const cached = local.find(item => item.id === id);
  if (cached && (cached.type !== 'audio' || cached.bytes !== 44 + durationSec * 24000 * 4)) throw new Error('Gespeicherte lokale Begleitmusik entspricht nicht dem Zeitvertrag.');
  let media = local;
  if (!cached) {
    // Existing local synthesizer outputs 24 kHz stereo PCM16; reserve its exact
    // maximum bytes before doing work. No implicit eviction or second render.
    const expectedBytes = 44 + durationSec * 24000 * 4;
    if (local.length >= MAX_LOCAL_ARTIFACTS || local.reduce((sum, item) => sum + item.bytes, expectedBytes) > MAX_LOCAL_ARTIFACT_BYTES) {
      throw new Error('Lokaler Medienplatz reicht nicht für die Begleitmusik. Entferne gezielt eine lokale Kopie.');
    }
    check();
    const result = await (tools.executeMusic ?? executeLocalStudioCommand)(`Musik: ${durationSec} s ${musicWords[options.mood]}`, { sources: [] }, {
      signal: options.signal, onProgress: progress => { check(); options.onProgress?.(progress.current); },
    });
    check();
    if (result.files.length !== 1 || result.files[0].blob.type !== 'audio/wav' || result.files[0].blob.size !== expectedBytes) throw new Error('Die lokale Komposition entspricht nicht dem bestätigten WAV-Vertrag.');
    const blob = result.files[0].blob;
    const artifact: LocalArtifact = { id, kind: 'audio', source: 'music', name: 'Begleitmusik.wav', detail: '', blob };
    const url = await localArtifactDataUrl(artifact);
    check();
    media = [...local, Object.freeze({ id, type: 'audio' as const, origin: 'local-fusion' as const, bytes: blob.size, url, title: `Regie-Musik · ${localMusicStyleLabel(options.mood)} · ${durationSec} s` })];
  }
  const next = { ...plan.draft, soundtrackId: id };
  const selected = media.find(item => item.id === id)!;
  const proof = await inspectGeneratedStudioWav(embeddedStudioWav(selected.url), { frames: durationSec * 24000, sampleRate: 24000, channels: 2 });
  check();
  if (proof.peak > Math.pow(10, -1 / 20) + 1 / 32768) throw new Error('Lokale Begleitmusik überschreitet die bestätigte Pegelgrenze.');
  options.onProgress?.('Fertige lokale Tonspur und Schnitt abgleichen');
  const prepared = await prepareProjectMontage(compileProjectMontage(project, next, media), options.signal, decode);
  check();
  if (prepared.audioDurationSec !== durationSec || prepared.plan.soundtrackType !== 'audio') throw new Error('Die lokale Begleitmusik passt nicht zum bestätigten Zeitvertrag.');
  return { draft: prepared.plan.draft, media, prepared, score: cached ? 'reused' : 'generated' };
}
