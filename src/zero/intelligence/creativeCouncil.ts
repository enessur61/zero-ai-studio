import { detectFilmStyleIntent, filmStyleDraftPolicy, isFilmStyleId, type FilmStyleId } from '../../../lib/filmStyleIntent.ts';
import type { LocalMusicStyle } from '../../../lib/localMusicPlan.ts';
import { compileProjectMontage, MAX_MONTAGE_SECONDS, MONTAGE_CAMERAS, type MontageCamera, type MontageDraft, type MontageLocalMedia, type MontagePlan, type MontageProject, type MontageShot } from '../studio/projectMontage.ts';

// Closed local decision policies. These are editing choices, not LLM agents,
// style transfer, a prediction of audience response or a new production engine.
export const CREATIVE_PACES = ['ruhig', 'ausgewogen', 'dynamisch'] as const;
export type CreativePace = typeof CREATIVE_PACES[number];
export const CREATIVE_MOODS = ['calm', 'suspense', 'hopeful', 'action', 'sad'] as const satisfies readonly LocalMusicStyle[];
export type CreativeIntent = Readonly<{
  style: FilmStyleId | 'auto'; styleWords: string; mood: LocalMusicStyle | 'auto';
  // Omitted target preserves every individual shot duration. Explicit target
  // permits redistribution, except for already-authored focus tracks.
  targetSec?: number;
}>;
export type CreativeVariant = Readonly<{
  pace: CreativePace; draft: MontageDraft; shortCaptions: number; missingReadingSec: number;
  movingShots: number; changedDurations: number; reasons: readonly string[];
}>;
export type CreativeCouncil = Readonly<{
  source: MontagePlan; style?: FilmStyleId; mood: LocalMusicStyle;
  variants: readonly CreativeVariant[]; recommended: CreativePace;
}>;

const styleMood: Record<FilmStyleId, LocalMusicStyle> = {
  'live-action': 'calm', 'live-action-animation': 'hopeful', 'hybrid-2d-3d': 'hopeful',
  'photoreal-cgi': 'calm', claymation: 'hopeful', 'stop-motion': 'calm', puppet: 'calm',
  rotoscope: 'calm', 'motion-capture': 'calm', documentary: 'calm', machinima: 'action',
  experimental: 'suspense', anime: 'action', cartoon: 'hopeful', '3d-cgi': 'action',
};
const preferredPace: Record<LocalMusicStyle, CreativePace> = {
  calm: 'ruhig', suspense: 'ausgewogen', hopeful: 'ausgewogen', action: 'dynamisch', sad: 'ruhig',
};
const moodLook = { calm: '', suspense: 'düster', hopeful: 'warm', action: 'kühl', sad: 'kühl' } as const;
const paceRhythm = { ruhig: 'zeitlupe', ausgewogen: 'hero', dynamisch: 'dramatisch' } as const;

/** A transparent subtitle reading-time estimate, not forced alignment. */
export function estimatedCaptionSeconds(caption: string): number {
  const characters = Array.from(caption.trim().replace(/\s+/gu, ' ')).length;
  return characters ? Math.max(2, Math.ceil(characters / 15)) : 0;
}

/** Integer seconds, all selected shots retained. Prioritize readable captions
 * before distributing the remaining time. Authored focus timings are locked. */
function distributeSeconds(shots: readonly MontageShot[], total: number, pace: CreativePace): number[] {
  const mins = shots.map(shot => shot.focusKeys ? shot.durationSec : 2);
  const maxes = shots.map(shot => shot.focusKeys ? shot.durationSec : 15);
  const durations = [...mins];
  let left = total - mins.reduce((sum, n) => sum + n, 0);
  if (!Number.isSafeInteger(total) || total > MAX_MONTAGE_SECONDS || left < 0 || total > maxes.reduce((sum, n) => sum + n, 0)) {
    throw new Error('Zieldauer passt nicht zu 2–15 s pro Bild, 60 s Gesamtgrenze und geschützten Fokusspuren.');
  }
  const required = shots.map(shot => estimatedCaptionSeconds(shot.caption));
  const weight = (i: number) => {
    const edge = i === 0 || i === shots.length - 1;
    return pace === 'ruhig' ? (edge ? 2 : 1) : pace === 'dynamisch' ? (edge ? 1 : 2) : 1;
  };
  while (left-- > 0) {
    let best = -1, bestScore = -Infinity;
    for (let i = 0; i < durations.length; i++) {
      if (durations[i] >= maxes[i]) continue;
      const deficit = Math.max(0, required[i] - durations[i]);
      const score = deficit ? 100 + deficit : weight(i) / (durations[i] - mins[i] + 1);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (best < 0) throw new Error('Die Zielzeit kann nicht verteilt werden.');
    durations[best]++;
  }
  return durations;
}

function directedShot(shot: MontageShot, index: number, count: number, pace: CreativePace, mood: LocalMusicStyle, style?: FilmStyleId): MontageShot {
  // Preserve explicit non-static camera choices, authored tracks and existing
  // effect/colour/transition decisions (even an explicitly chosen empty value).
  const authored = shot.focusKeys !== undefined || shot.camera !== 'Statisch' || shot.rhythm !== undefined;
  const baseCamera = style ? filmStyleDraftPolicy(style).camera : 'Langsamer Zoom-In';
  const camera: MontageCamera = !authored && pace !== 'ruhig' && MONTAGE_CAMERAS.includes(baseCamera as MontageCamera)
    ? baseCamera as MontageCamera : shot.camera;
  const observational = style === 'documentary' || style === 'motion-capture' || style === 'rotoscope';
  const rhythm = !authored && camera !== 'Statisch' ? paceRhythm[pace] : shot.rhythm;
  return {
    ...shot, camera, ...(rhythm === undefined ? {} : { rhythm }),
    ...(!observational && shot.look === undefined && moodLook[mood] ? { look: moodLook[mood] } : {}),
    ...(!observational && shot.finish === undefined && mood === 'suspense' ? { finish: 'vignette' as const } : {}),
    ...(!observational && shot.transition === undefined && index > 0 && pace === 'dynamisch' && count > 1 ? { transition: (index % 2 ? 'wischen rechts' : 'wischen links') as 'wischen rechts' | 'wischen links' } : {}),
  };
}

/** Work on the selected, independently compiled montage only. No project or
 * memory mutation, no new sources, no media inference, no provider grant. */
export function compileCreativeCouncil(project: MontageProject, draft: MontageDraft, local: readonly MontageLocalMedia[], intent: CreativeIntent): CreativeCouncil {
  if (!intent || typeof intent.styleWords !== 'string' || intent.styleWords.length > 240 ||
      (intent.style !== 'auto' && !isFilmStyleId(intent.style)) ||
      (intent.mood !== 'auto' && !CREATIVE_MOODS.includes(intent.mood))) throw new Error('Ungültiger lokaler Regiewunsch.');
  const source = compileProjectMontage(project, draft, local);
  const detected = intent.style === 'auto' ? detectFilmStyleIntent(intent.styleWords).styles : [];
  if (detected.length > 1) throw new Error('Mehrere Filmstile erkannt. Wähle einen Stil ausdrücklich für diese Montage.');
  const style = intent.style === 'auto' ? detected[0] : intent.style;
  const mood = intent.mood === 'auto' ? (style ? styleMood[style] : 'calm') : intent.mood;
  const variants = CREATIVE_PACES.map((pace): CreativeVariant => {
    const durations = intent.targetSec === undefined ? source.draft.shots.map(shot => shot.durationSec) : distributeSeconds(source.draft.shots, intent.targetSec, pace);
    const shots = source.draft.shots.map((shot, i) => ({ ...directedShot(shot, i, durations.length, pace, mood, style), durationSec: durations[i] }));
    const next = { ...source.draft, shots };
    // Validate the actual compiler contract, including all chosen local cues.
    const plan = compileProjectMontage(project, next, local);
    const deficits = shots.map(shot => Math.max(0, estimatedCaptionSeconds(shot.caption) - shot.durationSec));
    const shortCaptions = deficits.filter(Boolean).length;
    const missingReadingSec = deficits.reduce((a, b) => a + b, 0);
    const movingShots = shots.filter(shot => shot.camera !== 'Statisch' || shot.focusKeys).length;
    const changedDurations = shots.filter((shot, i) => shot.durationSec !== source.draft.shots[i].durationSec).length;
    return { pace, draft: plan.draft, shortCaptions, missingReadingSec, movingShots, changedDurations,
      reasons: [`${plan.durationSec} s · ${shots.length} ausgewählte Bilder · ${movingShots} bewegte Einstellungen`,
        shortCaptions ? `${shortCaptions} Untertitel mit rechnerisch kurzer Lesezeit (15 Zeichen/s als Richtwert)` : 'Untertitel passen zum rechnerischen Lesezeit-Richtwert',
        changedDurations ? `${changedDurations} Bilddauern innerhalb der freigegebenen Zielzeit angepasst` : 'Bilddauern unverändert',
        'Bestehende Fokusspuren, explizite Regiecues, Quellen und Untertiteltexte bleiben erhalten.'] };
  });
  // Rank measurable constraints first, then the requested mood's pace. Never
  // claim creative quality or audience prediction from this ordering.
  const ordered = [...variants].sort((a, b) => a.shortCaptions - b.shortCaptions || a.missingReadingSec - b.missingReadingSec ||
    Number(b.pace === preferredPace[mood]) - Number(a.pace === preferredPace[mood]) || a.changedDurations - b.changedDurations);
  // A protected or observational cut can produce identical drafts. Do not
  // present three labels as three different creative outcomes in that case.
  const signatures = new Set<string>();
  const distinct = ordered.filter(variant => {
    const signature = JSON.stringify(variant.draft.shots);
    if (signatures.has(signature)) return false;
    signatures.add(signature); return true;
  });
  return { source, style, mood, variants: CREATIVE_PACES.flatMap(pace => distinct.filter(variant => variant.pace === pace)), recommended: ordered[0].pace };
}
