import type { ProjectAsset, StudioProject } from '../../types/zero.ts';
import { planLocalMusic } from '../../../lib/localMusicPlan.ts';
import { hasAudioDataUrl } from '../core/mediaContracts.ts';

export const SCORE_MODEL = 'ZERO Music Studio · Instrumental v1';
const instruction = /^\s*Filmmusik\s*:\s*(.*)$/iu;
const moods = /^(auto|ruhig|spannung|hoffnungsvoll|action|melancholisch)(?:\s+(\d{2,3})\s*bpm)?\.?$/iu;

/** Only an explicit control line requests a new composition. Speech, negated
 * prose and titles mentioning music never authorize an asset write. */
export function planDirectorScore(idea: string, durationSec: number) {
  const lines = idea.split(/\r?\n/u);
  const controls = lines.filter(line => instruction.test(line));
  if (!controls.length) return;
  const match = moods.exec(instruction.exec(controls[0])![1].trim());
  const bpm = Number(match?.[2]);
  if (controls.length !== 1 || !match || (match[2] && (bpm < 55 || bpm > 160))) {
    throw Error('Eine Zeile „Filmmusik: Auto“, „Ruhig“, „Spannung“, „Hoffnungsvoll“, „Action“ oder „Melancholisch“ verwenden. Optional 55 bis 160 BPM.');
  }
  if (!Number.isInteger(durationSec) || durationSec < 20 || durationSec > 1200) throw Error('Ungültige Filmdauer für den Soundtrack.');
  const automatic = match[1].toLowerCase() === 'auto';
  const theme = automatic ? lines.filter(line=>!instruction.test(line)).join(' ').replace(/\d+\s*bpm/giu,'') : match[1];
  // Bound inline WAV size. Use a whole number of repetitions for the common
  // 80 s cut. Long projects retain the compositor's normal loop and ducking.
  const length = Math.ceil(durationSec / Math.ceil(durationSec / 40));
  return planLocalMusic(((match[2] ? match[2] + ' BPM ' : '') + (theme.trim() || 'ruhig')).slice(0,1200),length);
}

export function projectScorePlan(project: StudioProject) {
  const input = project.directorInput;
  if (input?.localScore !== 1 || !input.offlineOnly || !input.mixProjectMusic || input.generateImages ||
      project.directorMode !== 'storyboard' || !project.ownerId) throw Error('Lokaler Musikauftrag nicht bestätigt.');
  const plan = planDirectorScore(input.idea, project.targetDurationSec);
  if (!plan) throw Error('Gespeicherte Musikregie fehlt.');
  return plan;
}

export function scoreTitle(plan: ReturnType<typeof projectScorePlan>) {
  return plan.params.title + ' · ' + plan.params.bpm + ' BPM · ' + plan.params.durationSec + ' s';
}
export function matchesScore(asset: ProjectAsset, plan: ReturnType<typeof projectScorePlan>) {
  return asset.type === 'music' && asset.modelId === SCORE_MODEL && asset.title === scoreTitle(plan) &&
    asset.durationSec === plan.params.durationSec && asset.sourceText === undefined && asset.voiceLabel === undefined &&
    asset.studioDelivery === undefined && /^[a-f0-9]{64}$/.test(asset.audioDigest ?? '') &&
    hasAudioDataUrl(asset.url) && asset.url.startsWith('data:audio/wav;base64,') &&
    asset.url.length === 22 + 4 * Math.ceil((44 + 96000 * plan.params.durationSec) / 3);
}
