// Request-local character evidence from accepted individual shots only.
// A description is historical model data, not a verified current costume,
// portrait asset, identity assertion or permission to regenerate media.
const MAX_SCENES = 120;
const MAX_ANCHORS = 8;
const MAX_BUDGET = 900;

function soloId(shot) {
  const ids = shot?.characterIds;
  if (!Array.isArray(ids) || ids.length !== 1) return undefined;
  const id = ids[0];
  return typeof id === 'string' && id !== 'narrator' && /^[\w-]{1,100}$/u.test(id) ? id : undefined;
}

function boundedText(value, limit) {
  let end = Math.min(value.length, limit);
  while (JSON.stringify(value.slice(0, end)).length > limit + 2) end = Math.floor(end * .75);
  if (end > 0 && end < value.length && /[\uD800-\uDBFF]/u.test(value[end - 1])) end--;
  return value.slice(0, end).trimEnd();
}

function description(shot, clean) {
  const raw = shot?.imagePrompt;
  if (typeof raw !== 'string' || raw.length > 8192) return '';
  const text = clean(raw).trim();
  // No embedded media or asset addresses in the character memory.
  return /(?:data:|blob:|https?:\/\/|\/api\/projects\/|\/assets\/images\/)/iu.test(text) ? '' : text;
}

export function directorSoloAppearance(shot, clean) {
  const characterId = soloId(shot);
  if (!characterId) return undefined;
  const imageDescription = description(shot, clean);
  return imageDescription ? { characterId, imageDescription } : undefined;
}

/** Keep one latest usable solo description per distinct character. The last
 * shot already has its own full handoff; avoid spending context on it again.
 * Do not ascribe ensemble descriptions or an older outfit to a newer shot. */
export function directorCastAnchors(shots, budget, clean) {
  if (!Array.isArray(shots) || shots.length < 2 || shots.length > MAX_SCENES || !Number.isSafeInteger(budget) || budget < 2) return [];
  const limit = Math.min(MAX_BUDGET, budget);
  const last = shots[shots.length - 1];
  const seen = new Set();
  const latest = soloId(last);
  if (latest && description(last, clean)) seen.add(latest);
  const result = [];
  for (let i = shots.length - 2; i >= 0 && result.length < MAX_ANCHORS; i--) {
    const id = soloId(shots[i]);
    if (!id || seen.has(id)) continue;
    const text = description(shots[i], clean);
    if (!text) continue;
    // Never prefer an older outfit simply because the newer one does not fit.
    seen.add(id);
    for (const max of [180, 90, 40]) {
      const imageDescription = boundedText(text, max);
      if (!imageDescription) continue;
      const entry = { characterId: id, scene: i + 1, imageDescription };
      if (JSON.stringify([...result, entry]).length > limit) continue;
      result.push(entry);
      break;
    }
  }
  return result;
}
