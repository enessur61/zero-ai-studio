/** New-episode casting. History is ordered newest to oldest and already scoped
 * to the current owner's series. Nothing here changes saved projects or grants
 * a provider permission. */
interface CastTurn { speakerId: string; text: string; geminiVoice?: unknown; audioAssetId?: string }
interface CastScene { speechTurns?: readonly CastTurn[] }
interface CastEpisode { scenes: readonly CastScene[] }
interface CastMember { id: string; voiceName?: unknown }

export function planDirectorCastVoices<V extends string>(input: {
  speakers: readonly string[];
  cast: readonly CastMember[];
  history: readonly CastEpisode[];
  catalog: readonly V[];
  narratorVoice: V;
}): { voices: Map<string, V>; ambiguous: string[]; shared: string[][] } {
  const { cast, history, catalog, narratorVoice } = input;
  const available = new Set<V>(catalog);
  if (!available.size || !available.has(narratorVoice) || available.size !== catalog.length) throw new Error('Ungültiger Rollenstimmenkatalog.');
  const isVoice = (value: unknown): value is V => typeof value === 'string' && available.has(value as V);
  const active = new Set(input.speakers);
  const ordered = [...new Set(['narrator', ...cast.map(member => member.id)])].filter(id => active.has(id));
  if (ordered.length !== active.size) throw new Error('Unbekannte Sprecherrolle in der Besetzung.');
  const voices = new Map<string, V>();
  const ambiguous = new Set<string>();
  const unresolved = new Set(ordered);
  // One pass over recent episodes, stopping once every active speaker has a
  // historical answer. A later episode without the actor is not a voice reset.
  for (const episode of history) {
    if (!unresolved.size) break;
    const heard = new Map<string, Set<V>>();
    for (const scene of episode.scenes) for (const turn of scene.speechTurns ?? []) {
      if (!unresolved.has(turn.speakerId) || !isVoice(turn.geminiVoice)) continue;
      let choices = heard.get(turn.speakerId);
      if (!choices) heard.set(turn.speakerId, choices = new Set());
      choices.add(turn.geminiVoice);
    }
    for (const [id, choices] of heard) {
      unresolved.delete(id);
      if (choices.size === 1) voices.set(id, [...choices][0]);
      else ambiguous.add(id); // Do not guess which conflicting take is canonical.
    }
  }
  if (ambiguous.size) {
    // Do not silently substitute a voice for a returning character whose most
    // recent speaking episode contains two competing saved voice assignments.
    return { voices, ambiguous: ordered.filter(id => ambiguous.has(id)), shared: [] };
  }
  if (active.has('narrator') && !voices.has('narrator')) voices.set('narrator', narratorVoice);
  const preferred = new Map(cast.flatMap(member => isVoice(member.voiceName) ? [[member.id, member.voiceName] as const] : []));
  const occupied = new Set(voices.values());
  // Give every unassigned actor its own available preferred voice BEFORE an
  // unrelated role can consume it with a generic default. Scene order cannot
  // change this assignment. Keep all saved historical identities even if shared.
  for (const id of ordered) {
    if (voices.has(id)) continue;
    const choice = preferred.get(id);
    if (choice && !occupied.has(choice)) { voices.set(id, choice); occupied.add(choice); }
  }
  for (const id of ordered) {
    if (voices.has(id)) continue;
    const choice = catalog.find(voice => !occupied.has(voice));
    // A finite catalog is not proof of distinct voices for an unlimited cast.
    // Use the profile when all voices are occupied; otherwise choose the least
    // shared voice in stable catalog order, then explicitly report collisions.
    const counts = (voice: V) => [...voices.values()].filter(value => value === voice).length;
    const selected = choice ?? preferred.get(id) ?? catalog.reduce((best, voice) => counts(voice) < counts(best) ? voice : best);
    voices.set(id, selected); occupied.add(selected);
  }
  const shared = catalog.map(voice => ordered.filter(id => voices.get(id) === voice)).filter(ids => ids.length > 1);
  return { voices, ambiguous: [], shared };
}

/** An earlier scene's link is eligible only for the identical actor, words,
 * concrete voice and intended performance. This is a conservative reuse filter,
 * not proof of actual sound quality. Resolve the asset and aliases separately. */
export function previousDirectorRoleAssetIds<S extends CastScene>(scenes: readonly S[], turn: CastTurn, direction: unknown,
  previousDirection: (scene: S, turn: CastTurn) => unknown): Set<string> {
  const ids = new Set<string>();
  for (const scene of scenes) for (const previous of scene.speechTurns ?? []) {
    if (previous.speakerId !== turn.speakerId || previous.text !== turn.text || previous.geminiVoice !== turn.geminiVoice || !previous.audioAssetId) continue;
    if (previousDirection(scene, previous) === direction) ids.add(previous.audioAssetId);
  }
  return ids;
}
