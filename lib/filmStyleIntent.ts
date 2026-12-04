/** Offline style recognition. Describes visual intent, not provider capabilities. */
export const FILM_STYLES = [
  { id: 'live-action-animation', pattern: /\b(?:live[- ]action[- ]animation[- ]hybrid|realfilm[- ]animations?[- ]hybrid|live[- ]action\s+(?:mit|with)\s+animation)\b/giu, direction: 'Photographic environments with deliberately integrated animated characters; match lighting and contact shadows.' },
  { id: 'hybrid-2d-3d', pattern: /\b(?:2d\s*[/+&-]\s*3d(?:[- ]hybrid(?:[- ]animation)?)?|2d\s+und\s+3d[- ]hybrid)\b/giu, direction: 'Combine expressive 2D shapes with coherent 3D perspective, lighting and depth.' },
  { id: 'photoreal-cgi', pattern: /\b(?:fotorealistisch(?:es|e|er|en)?\s+cgi|photorealistic\s+cgi)\b/giu, direction: 'Photoreal CGI aesthetic, physically plausible materials, lighting and natural motion.' },
  { id: 'claymation', pattern: /\b(?:claymation|knet(?:figuren|trick|animation|film))\b/giu, direction: 'Handcrafted clay aesthetic, tactile fingerprints, miniature sets and deliberate frame-by-frame movement.' },
  { id: 'stop-motion', pattern: /\bstop[- ]?motion\b/giu, direction: 'Handcrafted miniature-set aesthetic with intentional stepped frame-by-frame movement.' },
  { id: 'puppet', pattern: /\b(?:puppentrick|puppenfilm|marionetten?|puppet(?:ry| animation))\b/giu, direction: 'Tactile puppet aesthetic, plausible joint motion and miniature stage lighting.' },
  { id: 'rotoscope', pattern: /\b(?:rotoskopie|rotoskopiert(?:e|er|en|es)?|rotoscop(?:ing|e|ed))\b/giu, direction: 'Rotoscope-inspired linework following realistic movement; do not claim source footage was traced.' },
  { id: 'motion-capture', pattern: /\b(?:motion[- ]capture|mocap|bewegungserfassung)\b/giu, direction: 'Natural performance-driven movement; actual motion capture requires supplied tracking data and a compatible rig.' },
  { id: 'documentary', pattern: /\b(?:dokumentar(?:film|serie|isch(?:e|er|es|en)?)|documentary|doku(?:film|serie)?)\b/giu, direction: 'Observational documentary composition; mark synthetic reconstructions and do not invent factual evidence or interviews.' },
  { id: 'machinima', pattern: /\bmachinima\b/giu, direction: 'Virtual game-engine cinematic aesthetic; do not claim real-time engine footage without an engine source.' },
  { id: 'experimental', pattern: /\b(?:experimentalfilm|experimentell(?:er|e|es|en)?\s+film|experimental\s+film)\b/giu, direction: 'Intentional unconventional framing, abstract transitions and coherent artistic visual motifs.' },
  { id: 'anime', pattern: /\b(?:anime|animefilm|animeserie|anime[- ](?:stil|serie|film))\b/giu, direction: 'Expressive anime linework, consistent character design, intentional cel shading and dynamic staging.' },
  { id: 'cartoon', pattern: /\b(?:zeichentrick(?:film|serie)?|cartoon(?:s|film)?|2d[- ]animation)\b/giu, direction: 'Consistent stylized silhouettes, clean linework, expressive timing and readable cartoon acting.' },
  { id: '3d-cgi', pattern: /\b(?:3d(?:[- ](?:animation|animiert|film|cgi|serie))?|cgi)\b/giu, direction: '3D CGI aesthetic, coherent perspective, material shading and consistent volume; not an editable 3D asset.' },
  { id: 'live-action', pattern: /\b(?:realfilm|live[- ]action|fotorealistisch(?:er|e|es|en)?|photorealistic)\b/giu, direction: 'Photographic cinematic aesthetic, realistic anatomy, natural movement and plausible lens lighting; synthetic footage.' },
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
      if (/(?:\bkein(?:e|en|er|es)?|\bohne|\bnot|\bno|\bwithout)\s*$/iu.test(before)) continue;
      hits.push({ id: style.id, index, end });
    }
  }
  const styles = [...new Set(hits.sort((a, b) => a.index - b.index).map(hit => hit.id))];
  const direction = styles.map(id => FILM_STYLES.find(style => style.id === id)!.direction).join(' ');
  return { version: 1, styles, direction };
}

/** Apply an explicit single style to both media prompts, keeping the legacy
 * default untouched when no explicit style was recognized. Multiple styles
 * need scene-level assignment by the director rather than a global blend. */
export function applyFilmStyle<T extends { imagePrompt: string; videoPrompt: string }>(scene: T, intent: FilmStyleIntent): T {
  if (intent.styles.length !== 1) return scene;
  const decorate = (value: string) => {
    const prefix = intent.direction + ' ';
    const cleaned = value.replace(/Renderstil:\s*Figur 2D\./gi, '').trim();
    return (cleaned.startsWith(prefix) ? cleaned : prefix + cleaned).slice(0, 1900);
  };
  return { ...scene, imagePrompt: decorate(scene.imagePrompt), videoPrompt: decorate(scene.videoPrompt) };
}
