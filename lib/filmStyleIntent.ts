import type { FilmScene } from '../src/types/zero.ts';

/** Offline style recognition. Describes visual intent, not provider capabilities. */
export const FILM_STYLES = [
  { id: 'live-action-animation', pattern: /\b(?:live[- ]action[- ]animation[- ]hybrid|realfilm[- ]animations?[- ]hybrid|live[- ]action\s+(?:mit|with)\s+animation)\b/giu, direction: 'Photographic environments with deliberately integrated animated characters; match lighting and contact shadows.' },
  { id: 'hybrid-2d-3d', pattern: /\b(?:2d\s*[/+&-]\s*3d(?:[- ]hybrid(?:[- ]animation)?)?|2d\s+und\s+3d[- ]hybrid)\b/giu, direction: 'Combine expressive 2D shapes with coherent 3D perspective, lighting and depth.' },
  { id: 'photoreal-cgi', pattern: /\b(?:fotorealistisch(?:es|e|er|en)?\s+cgi|photorealistic\s+cgi)\b/giu, direction: 'Photoreal CGI aesthetic, physically plausible materials, lighting and natural motion.' },
  { id: 'claymation', pattern: /\b(?:claymation|knet(?:figuren|trick|animation|film)|animiert(?:e|er|es|en)?\s+knetmasse)\b/giu, direction: 'Handcrafted clay aesthetic, tactile fingerprints, miniature sets and deliberate frame-by-frame movement.' },
  { id: 'stop-motion', pattern: /\bstop[- ]?motion\b/giu, direction: 'Handcrafted miniature-set aesthetic with intentional stepped frame-by-frame movement.' },
  { id: 'puppet', pattern: /\b(?:puppentrick|puppenfilm|marionetten?|puppet(?:ry| animation))\b/giu, direction: 'Tactile puppet aesthetic, plausible joint motion and miniature stage lighting.' },
  { id: 'rotoscope', pattern: /\b(?:rotoskopie|rotoskopiert(?:e|er|en|es)?|rotoscop(?:ing|e|ed))\b/giu, direction: 'Rotoscope-inspired linework following realistic movement; do not claim source footage was traced.' },
  { id: 'motion-capture', pattern: /\b(?:motion[- ]capture|mocap|bewegungserfassung)\b/giu, direction: 'Natural performance-driven movement; actual motion capture requires supplied tracking data and a compatible rig.' },
  { id: 'documentary', pattern: /\b(?:dokumentar(?:film|serie|isch(?:e|er|es|en)?)|documentary|doku(?:film|serie)?)\b/giu, direction: 'Observational documentary composition; mark synthetic reconstructions and do not invent factual evidence or interviews.' },
  { id: 'machinima', pattern: /\bmachinima\b/giu, direction: 'Virtual game-engine cinematic aesthetic; do not claim real-time engine footage without an engine source.' },
  { id: 'experimental', pattern: /\b(?:experimentalfilm|experimentell(?:er|e|es|en)?\s+film|experimental\s+film)\b/giu, direction: 'Intentional unconventional framing, abstract transitions and coherent artistic visual motifs.' },
  { id: 'anime', pattern: /\b(?:anime(?:s|[- ]?(?:stil|serie[n]?|film[e]?|episode[n]?|folge[n]?|kurzfilm[e]?|staffel[n]?))?|japanisch(?:er|e|es|en|em)?\s+zeichentrick(?:film[e]?|serie[n]?)?)\b/giu, direction: 'Expressive anime linework, consistent character design, intentional cel shading and dynamic staging.' },
  { id: 'cartoon', pattern: /\b(?:zeichentrick(?:film|serie)?|cartoon(?:s|film)?|2d[- ]animation|handgezeichnet(?:er|e|es|en)?\s+animation)\b/giu, direction: 'Consistent stylized silhouettes, clean linework, expressive timing and readable cartoon acting.' },
  { id: '3d-cgi', pattern: /\b(?:3d(?:[- ](?:animation|animiert|film|cgi|serie))?|cgi)\b/giu, direction: '3D CGI aesthetic, coherent perspective, material shading and consistent volume; not an editable 3D asset.' },
  { id: 'live-action', pattern: /\b(?:realfilm|live[- ]action|fotorealistisch(?:er|e|es|en)?|photorealistic|wie\s+(?:ein(?:em|en)?\s+)?echt(?:er|e|es|en|em)?\s+spielfilm)\b/giu, direction: 'Photographic cinematic aesthetic, realistic anatomy, natural movement and plausible lens lighting; synthetic footage.' },
] as const;
export type FilmStyleId = typeof FILM_STYLES[number]['id'];
export interface FilmStyleIntent { version: 1; styles: FilmStyleId[]; direction: string; }

type DraftStylePolicy = { camera: FilmScene['cameraMovement']; blocking: string; narration: string };
const draftStylePolicies = {
  'live-action': { camera: 'Langsamer Zoom-In', blocking: 'Motivierter Objektivwechsel, natürliche Lichtquellen und Reaktionen im Gegenschuss.', narration: 'Gesprächsnah mit Atempausen am Sinnwechsel.' },
  'photoreal-cgi': { camera: 'Sanfter Zoom-Out', blocking: 'Materialdetails im Nahbild, Kontaktlicht und nachvollziehbare räumliche Tiefe.', narration: 'Ruhige, konkrete Beschreibung sichtbarer Details.' },
  anime: { camera: 'Vertikaler Tilt', blocking: 'Lesbare Silhouetten, markante Blickachsen und gehaltene Reaktionsbilder.', narration: 'Kontraste zwischen leiser Reaktion und klaren emotionalen Akzenten.' },
  cartoon: { camera: 'Schwenk Rechts', blocking: 'Breite Silhouetten, deutliches Ausholen und genügend Zeit für die Pointe.', narration: 'Leicht, rhythmisch und mit einer Pause vor der Pointe.' },
  '3d-cgi': { camera: 'Schwenk Links', blocking: 'Räumliche Staffelung, glaubhafte Bodenkontakte und klare Posenschlüssel.', narration: 'Deutliche Betonung an Handlungswechseln.' },
  'hybrid-2d-3d': { camera: 'Sanfter Zoom-Out', blocking: 'Grafische Vordergrundebenen an stabilen Perspektivachsen im Raum verankern.', narration: 'Der Handlung folgen, Übergänge mit ruhiger Stimme verbinden.' },
  'stop-motion': { camera: 'Statisch', blocking: 'Fixierte Tischkamera, steife Einzelposen und kleine Sprünge im Bewegungsrhythmus.', narration: 'Kurze Abschnitte mit Freiraum für Objektgeräusche.' },
  claymation: { camera: 'Langsamer Zoom-In', blocking: 'Weiches Modelllicht, Miniaturmaßstab und deutlich sichtbare Verformung der Knetformen.', narration: 'Warm und verspielt mit sparsamen Akzenten.' },
  puppet: { camera: 'Statisch', blocking: 'Bühnenbild, klare Gelenkachsen und sichtbarer Schwerpunkt bei jeder Bewegung.', narration: 'Bühnenklar, mit Pausen für die Figurenreaktion.' },
  'live-action-animation': { camera: 'Schwenk Rechts', blocking: 'Gemeinsame Blickachsen, Kontaktpunkte und passende Schatten für beide Ebenen.', narration: 'Einheitlicher Ton über den Wechsel der visuellen Ebenen.' },
  rotoscope: { camera: 'Statisch', blocking: 'Stabile Konturen, realistische Gewichtsverlagerung und ruhiger Bildausschnitt.', narration: 'Beobachtend, mit Betonung der Bewegungspausen.' },
  'motion-capture': { camera: 'Sanfter Zoom-Out', blocking: 'Ganzkörper und Füße im Bild lassen, kontinuierliche natürliche Bewegung zeigen.', narration: 'Zurückhaltend, Körperaktion und Dialog Raum geben.' },
  documentary: { camera: 'Statisch', blocking: 'Beobachtende Einstellungen mit natürlichem Licht und deutlich gekennzeichneten Rekonstruktionen.', narration: 'Sachlich und verständlich, Unsicherheit ausdrücklich benennen.' },
  machinima: { camera: 'Schwenk Links', blocking: 'Konsistente virtuelle Sichtachse, klarer räumlicher Überblick und lesbare Spielwelt.', narration: 'Kurze Sätze und präzise Hinweise auf Handlungsorte.' },
  experimental: { camera: 'Vertikaler Tilt', blocking: 'Bildmotive bewusst wiederholen und Achswechsel an dramaturgische Wendepunkte binden.', narration: 'Gezielte Kontraste aus Pause, Rhythmus und Wiederholung.' },
} satisfies Record<FilmStyleId, DraftStylePolicy>;

export function isFilmStyleId(value: unknown): value is FilmStyleId {
  return typeof value === 'string' && Object.hasOwn(draftStylePolicies, value);
}

export function filmStyleDraftPolicy(style: FilmStyleId): DraftStylePolicy {
  return draftStylePolicies[style];
}

// Apply negation to a whole requested style including German adjectives.
// Do not consume a later affirmative instruction or "nicht nur Anime".
const excludedStyle = /\b(?:kein(?:e|en|er|es|em)?|ohne|nicht(?:\s+(?:als|im|wie))?|not|no|without)\s+(?:(?:ein(?:e|en|er|es|em)?|any|an?|japanisch\p{L}*|japanese|billig\p{L}*|einfach\p{L}*|klassisch\p{L}*|westlich\p{L}*|selbstgemacht\p{L}*|eigen\p{L}*|typisch\p{L}*|hochwertig\p{L}*|professionell\p{L}*|cheap|simple|western)\s+){0,4}$/iu;

export function readFilmStyleChoices(prompt: string) {
  const hits: { id: FilmStyleId; index: number; excluded: boolean }[] = [];
  const consumed = new Uint8Array(prompt.length);
  // More specific hybrid terms take precedence over their constituent words.
  for (const style of FILM_STYLES) {
    for (const match of prompt.matchAll(style.pattern)) {
      const index = match.index!;
      const end = index + match[0].length;
      if (consumed.subarray(index, end).includes(1)) continue;
      consumed.fill(1, index, end);
      const before = prompt.slice(Math.max(0, index - 112), index);
      hits.push({ id: style.id, index, excluded: excludedStyle.test(before) });
    }
  }
  hits.sort((a, b) => a.index - b.index);
  const styles = [...new Set(hits.filter(h=>!h.excluded).map(h=>h.id))];
  const excludedStyles = [...new Set(hits.filter(h=>h.excluded && !styles.includes(h.id)).map(h=>h.id))];
  return {styles,excludedStyles};
}

export function detectFilmStyleIntent(prompt: string): FilmStyleIntent {
  const {styles} = readFilmStyleChoices(prompt);
  const direction = styles.map(id => FILM_STYLES.find(style => style.id === id)!.direction).join(' ');
  return { version: 1, styles, direction };
}

/** Read consecutive persisted style instructions without treating their text as
 * authored movement or accidentally reclassifying their descriptive keywords. */
export function leadingFilmStyleDirections(prompt: string): { styles: FilmStyleId[]; rest: string } {
  const styles = new Set<FilmStyleId>();
  let rest = prompt.trimStart();
  for (;;) {
    const canonical = FILM_STYLES.find(style => rest.startsWith(style.direction));
    if (!canonical) break;
    styles.add(canonical.id);
    rest = rest.slice(canonical.direction.length).trimStart();
  }
  return { styles: [...styles], rest };
}

/** Prefer persisted canonical directions over keywords in generated descriptions. */
export function sceneFilmStyles(scene: { imagePrompt?: string; videoPrompt?: string }): FilmStyleId[] {
  const styles = new Set<FilmStyleId>();
  for (const prompt of [scene.imagePrompt, scene.videoPrompt]) {
    if (!prompt?.trim()) continue;
    const canonical = leadingFilmStyleDirections(prompt).styles;
    for (const id of canonical.length ? canonical : detectFilmStyleIntent(prompt).styles) styles.add(id);
  }
  return [...styles];
}

/** A deliberate style change must not inherit the previous shot's rendering. */
export function sameSceneFilmStyle(a: Parameters<typeof sceneFilmStyles>[0], b: Parameters<typeof sceneFilmStyles>[0]): boolean {
  return JSON.stringify(sceneFilmStyles(a).sort()) === JSON.stringify(sceneFilmStyles(b).sort());
}

/** Opening edit commands describe a new shot, not a physical action. */
export function startsNewShot(scene: { videoPrompt?: string }): boolean {
  const motion = leadingFilmStyleDirections(scene.videoPrompt ?? '').rest;
  return /^(?:(?:harter\s+schnitt|neue\s+einstellung|schnitt|new\s+shot|hard\s+cut)\s*:|(?:cut\s+to|schnitt\s+auf)\s+)/iu.test(motion);
}

type EditScene = Parameters<typeof sceneFilmStyles>[0] & {
  location?: string;
  timeOfDay?: string;
  characterIds?: readonly string[];
};

/** A known change of set, time or visible cast is a new edit boundary.
 * Missing legacy metadata is not evidence of a change. Match the reference
 * selector's explicit context comparison without requiring a previous clip. */
export function hasExplicitShotBoundary(previous: EditScene, current: EditScene): boolean {
  const normalize = (value?: string) => value?.trim().toLocaleLowerCase('de-DE') || '';
  for (const field of ['location', 'timeOfDay'] as const) {
    const a = normalize(previous[field]), b = normalize(current[field]);
    if (a && b && a !== b) return true;
  }
  const cast = (ids?: readonly string[]) => Array.isArray(ids) &&
    Array.from(ids).every(id => typeof id === 'string' && id.trim() && id === id.trim())
    ? JSON.stringify([...new Set(ids)].sort()) : undefined;
  const a = cast(previous.characterIds), b = cast(current.characterIds);
  return a !== undefined && b !== undefined && a !== b;
}

/** Plan visual edits without changing the authored scene or audio timeline.
 * Short scenes keep at least half their slots free of transitions. */
export function planSceneEdit(
  previous: EditScene | undefined,
  current: EditScene,
  frameCount: number, fps: number,
): { transitionFrames: number; introFadeFrames: number } {
  const cut = { transitionFrames: 0, introFadeFrames: 0 };
  if (!Number.isSafeInteger(frameCount) || frameCount < 1 || !Number.isInteger(fps) || fps < 1 || fps > 60 || startsNewShot(current)) return cut;
  const limit = Math.floor(frameCount / 2);
  if (!previous) return { ...cut, introFadeFrames: Math.min(10, limit) };
  if (hasExplicitShotBoundary(previous, current) || !sameSceneFilmStyle(previous, current)) return cut;
  return { ...cut, transitionFrames: Math.min(14, Math.max(1, Math.floor(fps * 0.55)), limit) };
}

/** A model's structured assignment can disambiguate a shot whose prompts
 * do not already assign a style. Conflicting explicit directions stay visible. */
export function resolveDraftSceneFilmStyle(
  scene: Parameters<typeof sceneFilmStyles>[0], intent: FilmStyleIntent, modelStyle: unknown,
): FilmStyleId | undefined {
  if (intent.styles.length <= 1) return intent.styles[0];
  const described = sceneFilmStyles(scene);
  if (!described.length && isFilmStyleId(modelStyle) && intent.styles.includes(modelStyle)) return modelStyle;
  return described.length === 1 && intent.styles.includes(described[0]) ? described[0] : undefined;
}

/** Store the existing canonical style in both media prompts for old readers. */
export function applyFilmStyle<T extends { imagePrompt: string; videoPrompt: string }>(
  scene: T, intent: FilmStyleIntent, modelStyle?: unknown,
): T {
  const assigned = resolveDraftSceneFilmStyle(scene, intent, modelStyle);
  if (!assigned) return scene;
  const direction = FILM_STYLES.find(style => style.id === assigned)!.direction;
  const decorate = (value: string) => {
    const prefix = direction + ' ';
    const cleaned = value.replace(/Renderstil:\s*Figur 2D\./gi, '').trim();
    return cleaned === direction || cleaned.startsWith(prefix) ? cleaned : cleaned ? prefix + cleaned : direction;
  };
  return { ...scene, imagePrompt: decorate(scene.imagePrompt), videoPrompt: decorate(scene.videoPrompt) };
}
