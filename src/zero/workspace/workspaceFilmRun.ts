import { planDirectorScore } from '../studio/directorScore.ts';
import { DATA_FILM_EXAMPLE } from '../../../lib/dataFilm.mjs';
import { readLocalCast, type LocalCast } from '../memory/localCast.ts';
import { directorLipSyncIntent } from '../../../lib/directorModelRouter.ts';
import { requiresFilmSpeech } from '../intelligence/filmMediaRouter.ts';
import { detectLocalFilmIntent, hasPositiveFilmInstruction } from '../intelligence/goalRouter.ts';
import { numberedSeriesEpisodeKey, readSeriesTitle } from '../memory/seriesEpisode.ts';

/** Immutable, single-run input to the existing Director. This module never starts
 * a provider, persists permissions, or marks a production stage as completed. */
export interface WorkspaceFilmRun {
  idea: string; genre: string; targetDurationSec: number; characterId: string;
  offlineOnly: boolean; generateImages: boolean; fullClipMode: boolean;
  sendClipReferences: boolean; sendAudioReferences: boolean;
  allowOwnServerCpuMp4: boolean; mixProjectMusic: boolean;
  voiceMode: 'device' | 'piper' | 'gemini' | 'qwen' | 'local' | 'none'; autoVoice: boolean; roleDialogue: boolean;
  localCast?: boolean; localCastKey?: string; localScore?: boolean; lipSyncScopeVersion?:1;
  autoCloudCastConsent: boolean; selectedSeriesId: string; seriesTitle?: string;
}
export type WorkspaceFilmRequest = {kind:'new';idea:string}|{kind:'resume';projectId:string};
export type WorkspaceFilmStart = (request:WorkspaceFilmRequest) => void;
export interface WorkspaceSavedFilm {
  id:string; ownerId?:string; genre:string; targetDurationSec:number;
  directorMode?:'storyboard'|'ltx-full'; directorVoice?:WorkspaceFilmRun['voiceMode'];
  directorLocalRoleFallback?:boolean;
  directorInput?: {idea:string;characterId:string;offlineOnly:boolean;generateImages:boolean;roleDialogue:boolean;localCast?:LocalCast;localScore?:1;lipSyncScopeVersion?:1;mixProjectMusic:boolean;sendClipReferences?:boolean;sendAudioReferences?:boolean;allowOwnServerCpuMp4?:boolean};
}
const VOICES = new Set(['device','piper','gemini','qwen','local','none']);
/** The global resume button may reauthorize only the original saved media
 * contract. It cannot change a provider, restore consent automatically, create
 * another draft or invent missing legacy input. Existing journals still own
 * all actual recovery and eligibility checks. */
export function prepareWorkspaceFilmResume(project:WorkspaceSavedFilm, allowOriginalMedia:boolean):WorkspaceFilmRun {
  const saved=project.directorInput;
  const mode=project.directorMode, voice=project.directorVoice;
  if(!project.id||!project.ownerId||!saved||typeof saved.idea!=='string'||!saved.idea.trim()||saved.idea.length>30000||
      typeof project.genre!=='string'||!project.genre.trim()||!Number.isSafeInteger(project.targetDurationSec)||project.targetDurationSec<20||project.targetDurationSec>1200||
      (mode!=='storyboard'&&mode!=='ltx-full')||!voice||!VOICES.has(voice)||typeof saved.characterId!=='string'||
      [saved.offlineOnly,saved.generateImages,saved.roleDialogue,saved.mixProjectMusic].some(value=>typeof value!=='boolean')||
      [saved.sendClipReferences,saved.sendAudioReferences,saved.allowOwnServerCpuMp4].some(value=>value!==undefined&&typeof value!=='boolean')||
      (saved.sendAudioReferences&&!saved.sendClipReferences)||
      (saved.lipSyncScopeVersion!==undefined&&(saved.lipSyncScopeVersion!==1||mode!=='ltx-full'))) {
    throw Error('Gespeicherter Produktionsvertrag fehlt oder ist ungültig. Öffne die Episode zur manuellen Wiederherstellung. Kein neuer Auftrag gestartet.');
  }
  const localCast = saved.localCast !== undefined;
  const localScore = saved.localScore !== undefined;
  if (localScore && (saved.localScore !== 1 || !saved.offlineOnly || saved.generateImages || mode !== 'storyboard' || !saved.mixProjectMusic ||
      !planDirectorScore(saved.idea,project.targetDurationSec))) throw Error('Gespeicherte Filmmusik-Regie ist ungültig.');
  if (localCast && (!saved.roleDialogue || !saved.offlineOnly || mode !== 'storyboard' || voice !== 'local' ||
      saved.generateImages || saved.sendAudioReferences || saved.sendClipReferences || saved.allowOwnServerCpuMp4 ||
      project.directorLocalRoleFallback)) throw Error('Gespeicherter lokaler Produktionsvertrag ist ungültig.');
  const publicMedia=mode==='ltx-full'||!saved.offlineOnly||voice==='qwen'||voice==='gemini'||voice==='piper'||(saved.roleDialogue&&!localCast)||saved.sendClipReferences||saved.sendAudioReferences||saved.allowOwnServerCpuMp4;
  if(publicMedia&&!allowOriginalMedia)throw Error('Für die gespeicherte Episode ist eine erneute ausdrückliche Medienfreigabe erforderlich.');
  return {idea:saved.idea,genre:project.genre,targetDurationSec:project.targetDurationSec,characterId:saved.characterId,
    offlineOnly:saved.offlineOnly,generateImages:saved.generateImages,fullClipMode:mode==='ltx-full',
    sendClipReferences:saved.sendClipReferences===true,sendAudioReferences:saved.sendAudioReferences===true,
    allowOwnServerCpuMp4:saved.allowOwnServerCpuMp4===true,mixProjectMusic:saved.mixProjectMusic,
    localScore, localCast, lipSyncScopeVersion:saved.lipSyncScopeVersion, localCastKey: localCast ? JSON.stringify(readLocalCast(saved.localCast)) : undefined,
    voiceMode:voice,autoVoice:false,roleDialogue:saved.roleDialogue&&!project.directorLocalRoleFallback,
    autoCloudCastConsent:false,selectedSeriesId:''};
}
/** A new project revision can advance an episode, but it cannot broaden or
 * replace the production settings confirmed on the Workspace button. */
export function assertWorkspaceFilmResumeUnchanged(
  project: WorkspaceSavedFilm,
  identity: Pick<WorkspaceSavedFilm, 'id' | 'ownerId' | 'directorLocalRoleFallback'>,
  confirmed: WorkspaceFilmRun,
): void {
  const current = prepareWorkspaceFilmResume(project, true);
  if (project.id !== identity.id || project.ownerId !== identity.ownerId ||
      Boolean(project.directorLocalRoleFallback) !== Boolean(identity.directorLocalRoleFallback) ||
      (Object.keys(current) as (keyof WorkspaceFilmRun)[]).some(key => current[key] !== confirmed[key])) {
    throw new Error('Der gespeicherte Produktionsvertrag wurde geändert. Öffne die Episode erneut und bestätige die aktuellen Einstellungen.');
  }
}
/** An inexpensive UI eligibility check; a click still revalidates the project. */
export function canResumeWorkspaceFilm(project:WorkspaceSavedFilm|undefined):boolean {
  if(!project)return false;
  try {prepareWorkspaceFilmResume(project,true);return true;}catch{return false;}
}
export interface FilmProgressEvent { percent: number; label: string; stage?: string }
export interface FilmProgressState { progress: FilmProgressEvent; events: FilmProgressEvent[] }
export type FilmProgressAction = { type: 'reset' } | { type: 'report'; update: FilmProgressEvent | ((previous: FilmProgressEvent) => FilmProgressEvent) };
export const emptyFilmProgress = (): FilmProgressState => ({ progress: { percent: 0, label: '' }, events: [] });

function normalized(text: string) { return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de'); }
function inferredGenre(idea: string) {
  const kinds: Array<[RegExp,string]> = [[/\bmystery\b|geheimnis|rätsel/iu,'Mystery'],[/thriller|spannung/iu,'Thriller'],[/horror|grusel/iu,'Horror'],[/science[- ]fiction|\bsci[- ]fi\b|zukunft/iu,'Science-Fiction'],[/komödie|comedy/iu,'Komödie'],[/romantik|liebesfilm/iu,'Romantik'],[/dokumentar|doku\b/iu,'Dokumentation'],[/fantasy|magie/iu,'Fantasy'],[/action/iu,'Action']];
  return kinds.filter(([pattern]) => pattern.test(idea)).map(([,label]) => label).slice(0,3).join(' / ') || 'Filmisch';
}
const unsupportedStoryboardMedia = [
  /\b(?:neural\p{L}*|neuronal\p{L}*|echt\p{L}*\s+KI[- ])(?:\s+(?:KI[- ]?)?)?(?:Charakteranimation|Figurenanimation|Videoanimation|Animation|Bewegung|Mimik|Video(?:clips?)?)\b/giu,
  /\b(?:natürlich\p{L}*|menschlich\p{L}*|realistisch\p{L}*|authentisch\p{L}*|emotional\p{L}*)\s+(?:deutsch\p{L}*\s+)?(?:Stimmen?|Sprachsynthese|Rollenstimmen?|Sprecher(?:stimmen?)?|Erzähler(?:stimmen?)?|Voiceover)\b/giu,
  /\b(?:Stimmklon\p{L}*|Voice[- ]Cloning|LTX|ZeroGPU|Qwen|Gemini|Piper)\b/giu,
];
const requiresExplicitCast = /\b(?:Mehrstimm\p{L}*|Rollendialog\p{L}*|(?:mehrer\p{L}*|verschieden\p{L}*|zwei|drei|vier)\s+(?:(?:eigen\p{L}*|deutsch\p{L}*|unterschiedlich\p{L}*|getrennt\p{L}*)\s+){0,2}(?:Stimmen|Rollenstimmen|Sprecher\p{L}*)|gesprochen\p{L}*\s+Dialog\p{L}*)\b/giu;

export function prepareWorkspaceFilmRun(idea: string, durationSec: number, options: { dataFilm: boolean; dataNarration: boolean; allowPublicMedia: boolean; characters: readonly {id:string;name:string}[] }): WorkspaceFilmRun {
  const text = idea.trim();
  if (!text || text.length > 30000 || !Number.isSafeInteger(durationSec) || durationSec < 20 || durationSec > 1200) throw new Error('Filmauftrag oder Filmlänge ungültig.');
  const localIntent = options.dataFilm ? undefined : detectLocalFilmIntent(text);
  const localStoryboard = localIntent === 'storyboard';
  if (localIntent === 'local-only') throw new Error('Für einen Film ohne externe KI bitte ausdrücklich ein lokales Storyboard angeben. Keine externen Modelle gestartet.');
  const localCast = localStoryboard && hasPositiveFilmInstruction(text, /\bespeak(?:[- ]ng)?[- ](?:rollen(?:stimmen)?|dialog(?:e)?|mehrstimmen)\b/giu);
  if (localCast && (!requiresFilmSpeech(text) || /\b(?:stummfilm|ohne\s+sprache)\b/iu.test(text))) {
    throw Error('Stummfilm und lokale Rollenstimmen widersprechen sich. Kein Filmauftrag gestartet.');
  }
  if (localStoryboard && ((!localCast && hasPositiveFilmInstruction(text,requiresExplicitCast)) || directorLipSyncIntent(text) === 'required' || unsupportedStoryboardMedia.some(wording => hasPositiveFilmInstruction(text, wording)))) {
    throw new Error('Das lokale Storyboard unterstützt gezeichnete Szenen und synthetische Stimmen. Verwende „eSpeak-Rollen“ für getrennte lokale Dialoge. Die angeforderte Animation, Lippenbewegung oder Stimme ist hier nicht verfügbar. Kein Filmauftrag gestartet.');
  }
  const localScore = localStoryboard && Boolean(planDirectorScore(text,durationSec));
  const online = !options.dataFilm && !localStoryboard;
  if (online && !options.allowPublicMedia) throw new Error('Kostenlose öffentliche Filmproduktion benötigt deine ausdrückliche Medienfreigabe.');
  const silent = options.dataFilm ? !options.dataNarration : !requiresFilmSpeech(text);
  const folded = normalized(text);
  // Match a known named character only; never carry a stale selected character.
  const matched = options.characters.filter(item => {
    const name=normalized(item.name); if (!name || name.length < 2) return false;
    return new RegExp('(?:^|[^\\p{L}\\p{N}])'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:$|[^\\p{L}\\p{N}])','u').test(folded);
  });
  return { idea:text, genre:inferredGenre(text), targetDurationSec:durationSec, characterId: matched.length === 1 ? matched[0].id : '',
    offlineOnly:!online, generateImages:online, fullClipMode:online, sendClipReferences:online, sendAudioReferences:online && !silent,
    allowOwnServerCpuMp4:false, mixProjectMusic:online||localScore, ...(localScore && {localScore:true}), voiceMode:silent?'none':localStoryboard?'local':'device', autoVoice:!localStoryboard&&!silent, roleDialogue:(online||localCast)&&!silent, ...(localCast && {localCast:true}),
    autoCloudCastConsent:online&&!silent, selectedSeriesId:'', seriesTitle:options.dataFilm?undefined:readSeriesTitle(text) };
}
/** One local example, never coupled to the open draft or its permissions. */
export function prepareLocalFilmExample(projects: readonly WorkspaceSavedFilm[]): { plan: WorkspaceFilmRun; projectId?: string } {
  const saved = projects.filter(project => project.directorInput?.idea?.trim() === DATA_FILM_EXAMPLE);
  if (saved.length > 1) throw Error('Mehrere Testfilme gefunden. Bitte den gewünschten Film unter Projekte öffnen.');
  if (!saved.length) return { plan: prepareWorkspaceFilmRun(DATA_FILM_EXAMPLE, 20, {
    dataFilm: true, dataNarration: false, allowPublicMedia: false, characters: [],
  }) };
  const plan = prepareWorkspaceFilmResume(saved[0], false);
  if (!plan.offlineOnly || plan.targetDurationSec !== 20 || plan.voiceMode !== 'none' || plan.generateImages ||
      plan.fullClipMode || plan.sendClipReferences || plan.sendAudioReferences || plan.allowOwnServerCpuMp4 ||
      plan.mixProjectMusic || plan.roleDialogue || plan.localCast || plan.localScore) {
    throw Error('Die Einstellungen des Testfilms haben sich geändert. Bitte den Film unter Projekte öffnen.');
  }
  return { plan, projectId: saved[0].id };
}

/** Local duplicate preflight, using only existing server-returned projects.
 * It is not a cross-device reservation or authority to repeat unknown jobs. */
export function assertNewWorkspaceEpisode(idea:string, projects:readonly {directorInput?:{idea?:string}}[]):void {
  const exact=idea.trim(), key=numberedSeriesEpisodeKey(exact);
  if (!exact) return;
  for (const project of projects) {
    const previous=project.directorInput?.idea;
    if (typeof previous !== 'string'||!previous.trim()) continue;
    if (previous.trim()===exact || (key!==undefined&&numberedSeriesEpisodeKey(previous)===key)) {
      throw new Error('Diese Episode oder dieser Filmauftrag ist bereits gespeichert. Öffne das vorhandene Projekt zum Fortsetzen oder Bearbeiten. Kein neuer Auftrag gestartet.');
    }
  }
}
export function matchingWorkspaceSeries<T extends {id:string;title:string;archivedAt?:string|null}>(title:string, series:readonly T[]): T|undefined {
  const key=normalized(title);
  if (!key) throw Error('Serientitel fehlt.');
  const matches=series.filter(item=>!item.archivedAt&&normalized(item.title)===key);
  if(matches.length>1)throw Error('Mehrere gleichnamige Serien gefunden. Keine automatische Serienzuordnung.');
  return matches[0];
}
/** Only actual reports enter the bounded log. Frequent updates with identical
 * labels coalesce; changes of phase or label are preserved. No fake percentage. */
export function appendFilmProgress(events: readonly FilmProgressEvent[], event: FilmProgressEvent): FilmProgressEvent[] {
  if (!event.label.trim() || !Number.isFinite(event.percent)) return [...events];
  const current={...event,percent:Math.min(100,Math.max(0,event.percent)),label:event.label.slice(0,1000)};
  const last=events.at(-1);
  if(last?.label===current.label&&last.stage===current.stage) return [...events.slice(0,-1),current];
  return [...events.slice(-59),current];
}
export function reduceFilmProgress(state: FilmProgressState, action: FilmProgressAction): FilmProgressState {
  if(action.type==='reset')return emptyFilmProgress();
  const progress=typeof action.update==='function'?action.update(state.progress):action.update;
  return {progress,events:appendFilmProgress(state.events,progress)};
}
