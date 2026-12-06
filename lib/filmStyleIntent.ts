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
  { id: 'anime', pattern: /\b(?:anime|animefilm|animeserie|anime[- ](?:stil|serie|film)|japanisch(?:er|e|es|en)?\s+zeichentrick(?:film|serie)?)\b/giu, direction: 'Expressive anime linework, consistent character design, intentional cel shading and dynamic staging.' },
  { id: 'cartoon', pattern: /\b(?:zeichentrick(?:film|serie)?|cartoon(?:s|film)?|2d[- ]animation|handgezeichnet(?:er|e|es|en)?\s+animation)\b/giu, direction: 'Consistent stylized silhouettes, clean linework, expressive timing and readable cartoon acting.' },
  { id: '3d-cgi', pattern: /\b(?:3d(?:[- ](?:animation|animiert|film|cgi|serie))?|cgi)\b/giu, direction: '3D CGI aesthetic, coherent perspective, material shading and consistent volume; not an editable 3D asset.' },
  { id: 'live-action', pattern: /\b(?:realfilm|live[- ]action|fotorealistisch(?:er|e|es|en)?|photorealistic|wie\s+(?:ein(?:em|en)?\s+)?echt(?:er|e|es|en|em)?\s+spielfilm)\b/giu, direction: 'Photographic cinematic aesthetic, realistic anatomy, natural movement and plausible lens lighting; synthetic footage.' },
] as const;
export type FilmStyleId = typeof FILM_STYLES[number]['id'];
export interface FilmStyleIntent { version: 1; styles: FilmStyleId[]; direction: string; }

export function detectFilmStyleIntent(prompt: string): FilmStyleIntent {
  const hits: { id: FilmStyleId; index: number; end: number }[] = [];
  const consumed: { index: number; end: number }[] = [];
  // More specific hybrid terms take precedence over their constituent words.
  for (const style of FILM_STYLES) {
    for (const match of prompt.matchAll(style.pattern)) {
      const index = match.index!;
      const end = index + match[0].length;
      if (consumed.some(hit => index < hit.end && end > hit.index)) continue;
      consumed.push({ index, end });
      const before = prompt.slice(Math.max(0, index - 40), index);
      if (/(?:\bkein(?:e|en|er|es|em)?|\bohne|\bnicht(?:\s+(?:als|im|wie))?|\bnot|\bno|\bwithout)\s*$/iu.test(before)) continue;
      hits.push({ id: style.id, index, end });
    }
  }
  const styles = [...new Set(hits.sort((a, b) => a.index - b.index).map(hit => hit.id))];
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

/** Apply a single requested style, or a clearly assigned style in a mixed film.
 * Do not guess the scene assignment when the director supplied ambiguous prompts. */
export function applyFilmStyle<T extends { imagePrompt: string; videoPrompt: string }>(scene: T, intent: FilmStyleIntent): T {
  const assigned = intent.styles.length > 1 ? sceneFilmStyles(scene) : intent.styles;
  if (assigned.length !== 1 || !intent.styles.includes(assigned[0])) return scene;
  const direction = FILM_STYLES.find(style => style.id === assigned[0])!.direction;
  const decorate = (value: string) => {
    const prefix = direction + ' ';
    const cleaned = value.replace(/Renderstil:\s*Figur 2D\./gi, '').trim();
    return cleaned === direction || cleaned.startsWith(prefix) ? cleaned : cleaned ? prefix + cleaned : direction;
  };
  return { ...scene, imagePrompt: decorate(scene.imagePrompt), videoPrompt: decorate(scene.videoPrompt) };
}
