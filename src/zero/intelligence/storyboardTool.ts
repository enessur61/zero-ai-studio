import { resolveNarrativeAction, type NarrativeAction } from '../../../lib/narrativeActionIntent.ts';
import { compileEnsemble, selectEnsembleSpatialInteraction } from '../../../lib/ensembleStage.mjs';
import { leadingFilmStyleDirections } from '../../../lib/filmStyleIntent.ts';
import { wantsCoastalLight, COASTAL_LIGHT_CUE } from '../studio/coastalLight.ts';
import { lanternCue } from '../studio/stageLantern.ts';

interface Scene {
  id: string;
  videoPrompt: string;
  durationSec: number;
  characterIds: readonly string[];
  imageUrl?: string;
  videoUrl?: string;
  speechTurns?: readonly { speakerId: string; text: string }[];
}
interface Options {
  fullClipMode: boolean;
  offlineOnly: boolean;
  /** Explicitly supplied by the new-project API after a successful model draft. */
  newModelDraft?: boolean;
  /** Explicit visible local roles, no authored aesthetic or media. */
  localDialogueStage?: boolean;
  cast?: readonly {id:string;name:string}[];
  generateImages: boolean;
  styles: readonly string[];
  styleSource: string;
  excludedStyles: readonly string[];
}
type Tool = 'figure-2d' | 'stage-3d' | 'ensemble-3d';
const MAX_PROMPT = 7800;
const MAX_SCENES = 120;
const idValid = (id: string) => typeof id === 'string' && /^[\w-]{1,100}$/u.test(id) && id !== 'narrator';
// Background props alone do not authorize a new actor performance. The
// renderer's shared resolver remains authoritative; this additional gate
// demands an authored action verb before choosing a single-figure tool.
const actionVerbs: Record<NarrativeAction, RegExp> = {
  door: /(?:öffnet|oeffnet|\bopens?\b|\bopening\b)/iu,
  walk: /(?:läuft|laeuft|\bgeht\b|rennt|schleicht|\bwalks?\b|\bwalking\b)/iu,
  phone: /(?:hält|haelt|nimmt|schaut|blickt|liest|tippt|telefoniert|\bholds?\b|\bchecks?\b|\blooks?\b|\breads?\b|\btypes?\b|\bcalls?\b|\banswers?\b)/iu,
  reaction: /(?:blickt|schaut|starrt|erschrickt|reagiert|atmet|\breacts?\b|\blooking\b)/iu,
  speak: /(?:spricht|flüstert|fluestert|sagt|antwortet|\bspeaks?\b|\bwhispers?\b|\btalking\b)/iu,
};
const incompatible = /Raumweg:|Ensemble:|Rolle [12] |Körperspur(?: HD)?:|Bewegungszeit:|Choreografie:|Sprechgestik:|Bodenkontakt:|Gangart:|Mimik(?:spur)?:|Phonemspur:|Figurenbewegung:|ZERO DATENFILM|ZERO_DATA_FILM/iu;

/** A new offline or confirmed model-planned storyboard explicitly requested in a supported aesthetic can
 * use the existing CPU actor tools. Never convert an archive or a strict KI
 * clip, and never turn a model-inferred style into permission to change it. */
export function prepareLocalStoryboardTools<T extends Scene>(scenes: T[], options: Options): {scenes: T[]; counts: Record<Tool, number>} {
  const counts: Record<Tool, number> = {'figure-2d':0,'stage-3d':0,'ensemble-3d':0};
  const unchanged = { scenes, counts };
  const localPair = options.localDialogueStage === true && options.offlineOnly &&
    options.styleSource === 'unspecified' && !options.styles.length && !options.excludedStyles.includes('3d-cgi');
  if (options.fullClipMode || (!options.offlineOnly && options.newModelDraft !== true) || options.generateImages || (!localPair && (options.styleSource !== 'explicit' || !options.styles.length)) ||
      !Array.isArray(scenes) || !scenes.length || scenes.length > MAX_SCENES || Array.from(scenes).some(scene => !scene || typeof scene.id !== 'string' || !scene.id.trim()) ||
      new Set(scenes.map(scene => scene.id)).size !== scenes.length) return unchanged;
  const allowedStyles = localPair ? ['3d-cgi'] : options.styles.filter(style => ['cartoon', '3d-cgi'].includes(style) && !options.excludedStyles.includes(style));
  if (!allowedStyles.length) return unchanged;
  const planned = scenes.map(scene => {
    let prompt = scene.videoPrompt;
    if (scene.imageUrl || scene.videoUrl || !Number.isFinite(scene.durationSec) || scene.durationSec <= 0 || scene.durationSec > 1200 ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT || incompatible.test(prompt) ||
        !Array.isArray(scene.characterIds) || ![1,2].includes(scene.characterIds.length) || !Array.from(scene.characterIds).every(idValid) ||
        new Set(scene.characterIds).size !== scene.characterIds.length) return scene;
    const { styles: canonicalStyles, rest: authored } = leadingFilmStyleDirections(prompt);
    if (localPair && (scene.characterIds.length !== 2 || (!Array.isArray(scene.speechTurns) || !scene.speechTurns.some(t => scene.characterIds.includes(t?.speakerId))) ||
        canonicalStyles.length || /Renderstil:/iu.test(prompt))) return scene;
    const style = localPair ? '3d-cgi' : options.styles.length === 1 ? options.styles[0] : canonicalStyles.length === 1 ? canonicalStyles[0] : undefined;
    if (!style || !allowedStyles.includes(style) || canonicalStyles.some(id => id !== style)) return scene;
    const render = style === 'cartoon' ? 'Figur 2D' : 'Raum 3D';
    // Existing authored/contradictory render choices are never overwritten.
    const renderCount = (prompt.match(/Renderstil:/giu) ?? []).length;
    const exactRender = render === 'Figur 2D' ? /(?:^|[.!?]\s+)Renderstil: Figur 2D\.(?:\s|$)/u : /(?:^|[.!?]\s+)Renderstil: Raum 3D\.(?:\s|$)/u;
    if (renderCount > 1 || (renderCount === 1 && !exactRender.test(prompt))) return scene;
    let action = resolveNarrativeAction(prompt);
    // New text-model drafts use English motion descriptions. The existing
    // renderer recognizes a smaller vocabulary. Bridge only a single
    // unambiguous supported action on a newly authored single-actor shot;
    // never reinterpret negative instructions or existing saved projects.
    if (!options.offlineOnly && options.newModelDraft === true) {
      if (/\b(?:not|never|without|no|doesn['’]t|don['’]t|nicht|kein(?:e|en)?|ohne)\b/iu.test(authored)) return scene;
      if (!action && scene.characterIds.length === 1) {
        const aliases: readonly [RegExp, string][] = [
          [/\bwalks\b/iu, 'Figur geht.'], [/\btalks\b/iu, 'Figur spricht.'],
        ];
        const matched = aliases.filter(([pattern]) => pattern.test(authored));
        if (matched.length === 1) {
          const trimmed = prompt.trim();
          prompt = `${trimmed}${/[.!?]$/u.test(trimmed) ? '' : '.'} ${matched[0][1]}`;
          action = resolveNarrativeAction(prompt);
        }
      }
    }
    let tool: Tool;
    const cues: string[] = renderCount ? [] : [`Renderstil: ${render}.`];
    if (scene.characterIds.length === 2) {
      // A clearly authored mutual approach is a separate executable tool.
      // Do not infer motion from the presence of two characters alone.
      const mutualApproach = /(?:\b(?:gehen|laufen|schreiten)\s+aufeinander\s+zu\b|\b(?:walk|walks|walking|step|steps|stepping)\s+towards?\s+each\s+other\b|\b(?:approach|approaches|approaching)\s+each\s+other\b)/iu.test(authored);
      const approach = mutualApproach &&
        !/\b(?:not|never|without|no|doesn['’]t|don['’]t|nicht|kein(?:e|en)?|ohne)\b/iu.test(authored) &&
        !/\b(?:handshake|hug|kiss|fight|push|grab|embrace|umarm\w*|küss\w*|kuess\w*|kämpf\w*|kaempf\w*|handschlag|schubs\w*)\b/iu.test(authored) &&
        !/\b(?:door|tür|tuer|klinke|phone|handy|smartphone|telefon)\b/iu.test(authored) &&
        (action === 'walk' || action === null);
      // Two visible walkers require an unambiguous plural direction. A name,
      // a single actor leaving or a negative instruction is not enough.
      const together = !mutualApproach && scene.durationSec >= 3 &&
        /\b(?:beiden?\s+(?:gehen|schreiten)|(?:gehen|schreiten)\s+(?:gemeinsam|zusammen|nebeneinander)|(?:walk|walking)\s+(?:together|side by side))\b/iu.test(authored) &&
        !/\b(?:nicht|kein(?:e|en)?|ohne|not|never|without|no|getrennt|auseinander|rückwärts|zurück|backwards|handy|tür|door|phone|allein|einander|hintereinander)\b/iu.test(authored);
      const interaction = selectEnsembleSpatialInteraction(authored, mutualApproach);
      const validTurns = !scene.speechTurns || (Array.isArray(scene.speechTurns) && scene.speechTurns.length <= 12 &&
        Array.from(scene.speechTurns).every(turn => turn && typeof turn.text === 'string' && turn.text.trim() &&
          (turn.speakerId === 'narrator' || scene.characterIds.includes(turn.speakerId))));
      if (interaction !== undefined) {
        if (!interaction || render !== 'Raum 3D' || !validTurns || (action !== 'walk' && action !== 'speak' && action !== null)) return scene;
        tool = 'ensemble-3d';
        cues.push(interaction === 'handkontakt' ? 'Ensemble: kontakt.' : 'Ensemble: begegnung.', `Raumweg: ${interaction}.`);
      } else if (render === 'Raum 3D' && together && validTurns &&
                 (action === 'walk' || action === 'speak' || action === null)) {
        tool = 'ensemble-3d';
        cues.push('Ensemble: dialog.', 'Raumweg: gemeinsam.');
      } else if (render === 'Raum 3D' && approach && validTurns) {
        tool = 'ensemble-3d';
        cues.push('Ensemble: begegnung.', 'Raumweg: diagonal.');
      } else {
        if (mutualApproach) return scene;
        // Only a supported dialogue shot, with actual authored visible speakers.
        // Off-screen narration alone cannot turn into a two-actor performance.
        if (render !== 'Raum 3D' || (action !== 'speak' && action !== null) || !Array.isArray(scene.speechTurns) ||
            !scene.speechTurns.length || scene.speechTurns.length > 12 || !Array.from(scene.speechTurns).every(turn => turn && typeof turn.text === 'string' && turn.text.trim() &&
              (turn.speakerId === 'narrator' || scene.characterIds.includes(turn.speakerId))) ||
            !scene.speechTurns.some(turn => scene.characterIds.includes(turn.speakerId))) return scene;
        tool = 'ensemble-3d';
        cues.push('Ensemble: dialog.');
        if (options.offlineOnly && scene.durationSec>=6) {
          const transfer=lanternCue(authored,scene.characterIds,options.cast);
          if (transfer) cues.push(transfer);
        }
      }
    } else {
      if (!action || !actionVerbs[action].test(prompt)) return scene;
      tool = render === 'Figur 2D' ? 'figure-2d' : 'stage-3d';
      // Existing prop-contact actions keep their specific renderer behavior.
      if (action === 'walk' || action === 'speak' || action === 'reaction') {
        cues.push('Figurenbewegung: Gelenke.', action === 'speak' ? 'Choreografie: dialog.' : 'Choreografie: ruhig.');
      }
    }
    if (!cues.length) return scene;
    if (render==='Raum 3D' && options.offlineOnly && wantsCoastalLight(authored)) cues.push(COASTAL_LIGHT_CUE);
    const prefix = prompt.trim();
    const videoPrompt = `${prefix}${/[.!?]$/u.test(prefix) ? '' : '.'} ${cues.join(' ')}`;
    if (videoPrompt.length > MAX_PROMPT || (tool === 'ensemble-3d' && !compileEnsemble(videoPrompt, scene.characterIds, resolveNarrativeAction(videoPrompt)))) return scene;
    counts[tool]++;
    return { ...scene, videoPrompt };
  });
  return { scenes: Object.values(counts).some(Boolean) ? planned : scenes, counts };
}
