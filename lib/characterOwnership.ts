import type { CharacterProfile } from '../src/types/zero.ts';

/** Legacy profiles are preserved, but never implicitly assigned to a caller. */
export function ownedCharacters(characters: readonly CharacterProfile[], ownerId: string): CharacterProfile[] {
  return ownerId ? characters.filter(character => character.ownerId === ownerId) : [];
}
