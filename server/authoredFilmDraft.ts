import { randomUUID } from 'node:crypto';
import { authoredSpeakerKey, isProductionControlLine, readAuthoredDialogue, readNumberedFilmScenes, resolveAuthoredSceneTimings, assertAuthoredFilmPlan } from '../lib/authoredScenePlan.ts';
import type { CharacterProfile } from '../src/types/zero.ts';
import type { OfflineFilmDraft } from './offlineFilmDraft.ts';

function createFilmRole(speaker: string, title: string, context: string, voiceName: CharacterProfile['voiceName'],
  input: {makeId?: () => string; now?: string}): CharacterProfile {
  return { id: input.makeId?.() ?? `char-${randomUUID()}`, name: speaker, role: 'Filmrolle',
        age: /\berwachsene?\b/iu.test(context) ? 'Erwachsen' : '', appearance: speaker, faceFeatures: '', clothing: '',
        voiceStyle: 'Nat\u00fcrlich und ausdrucksstark', voiceName, referenceImageUrl: '',
        consistencyPrompt: `${speaker}; dieselbe fiktive Figur, konsistente Gesichtsmerkmale und Kleidung in allen Einstellungen.`,
        notes: `Aus dem ausdr\u00fccklichen Szenenplan von ${title} angelegt.`, createdAt: input.now ?? new Date().toISOString() };
}

/** Resolve bracketed cast directives before the local draft. Ordinary prose
 * never creates a character. Only the explicit studio request can add one. */
export function resolveLocalFilmRoles(idea: string, characters: readonly CharacterProfile[], allowNew: boolean) {
  const members: CharacterProfile[] = [];
  const added: CharacterProfile[] = [];
  for (const clause of idea.split(/[;\n]+/u)) {
    const line = clause.trim();
    const names = /^Besetzung:\s*\[([^\[\]]+)\]\s*$/iu.exec(line)?.[1]?.split(',') ??
      /^Dialog\s+\[([^\[\]]+)\]:/iu.exec(line)?.slice(1) ?? [];
    for (const raw of names) {
      const name = raw.normalize('NFKC').trim();
      const key = authoredSpeakerKey(name);
      const matches = [...characters, ...added].filter(person => authoredSpeakerKey(person.name) === key || person.id === name);
      if (matches.length > 1) throw Error('Rolle „' + name + '“ ist nicht eindeutig.');
      let member = matches[0];
      if (!member) {
        if (!allowNew || !/^[\p{L}][\p{L}\p{M} .’-]{0,59}$/u.test(name) ||
            ['erzähler','narrator'].includes(key)) throw Error('Unbekannte oder ungültige lokale Filmrolle.');
        member = createFilmRole(name, 'lokaler Rollenregie', '', members.length % 2 === 0 ? 'Kore' : 'Charon', {});
        added.push(member);
      }
      if (!members.some(item => item.id === member.id)) members.push(member);
      if (members.length > 16) throw Error('Höchstens 16 sichtbare Figuren pro Rollenplan.');
    }
  }
  return { members, added };
}

/** Compile explicit, attributed shot/quote pairs without a text inference.
 * Do not substitute generic story beats for unknown layouts. This path is
 * limited to new non-series projects with explicit, unambiguous dialogue. */
export function compileAuthoredDialogueDraft(input: {
  idea: string; durationSec: number; fullClipMode: boolean; cast: readonly CharacterProfile[];
  allowNewCast: boolean; now?: string; makeId?: () => string;
}): { draft: OfflineFilmDraft; added: CharacterProfile[]; roleIds: Map<string, string> } | undefined {
  const headings = readNumberedFilmScenes(input.idea);
  if (!headings.length) return undefined;
  const dialogues = headings.map(readAuthoredDialogue);
  if (dialogues.some(dialogue => !dialogue)) return undefined;
  const timings = resolveAuthoredSceneTimings(input.idea, input.durationSec, input.fullClipMode ? 10 : 1200)!;
  // The actual action and dialogue are separate fields. Preserve nontechnical
  // context, including location, time, mood and character descriptions.
  const context = input.idea.split(/\r?\n/u).map(line => line.trim()).filter(line => line && !isProductionControlLine(line)).join(' ');
  const titleMatch = /\b(?:mit dem titel|titel|title)\s*[:=]?\s*(?:\u201e([^\u201c]+)\u201c|"([^"\n]+)")/iu.exec(input.idea);
  if (context.length > 1200) return undefined;
  const title = (titleMatch?.[1] ?? titleMatch?.[2] ?? 'Film nach Szenenvorgabe').slice(0, 200);
  const roleIds = new Map<string,string>();
  const profiles = new Map<string,CharacterProfile>();
  const added: CharacterProfile[] = [];
  const catalog = ['Charon','Kore','Fenrir','Zephyr','Puck'] as const;
  for (const dialogue of dialogues) {
    const speaker = dialogue!.speaker, key = authoredSpeakerKey(speaker);
    if (roleIds.has(key)) continue;
    if (key === 'erz\u00e4hler' || key === 'narrator') return undefined;
    const matches = input.cast.filter(member => authoredSpeakerKey(member.name) === key);
    if (matches.length > 1) throw new Error(`Sprecherrolle ${speaker} ist mehrdeutig. Bitte eindeutig zuordnen.`);
    let profile = matches[0];
    if (!profile) {
      if (!input.allowNewCast) return undefined;
      if (roleIds.size >= 16) throw new Error('Mehr als 16 ausdr\u00fcckliche Filmrollen sind nicht unterst\u00fctzt.');
      // Deliberate creative defaults, not observations about any real person.
      const preferred = key === 'frau' ? 'Kore' : key === 'mann' ? 'Charon' : catalog[roleIds.size % catalog.length];
      const used = new Set([...profiles.values()].map(item => item.voiceName));
      const voiceName = used.has(preferred) ? catalog.find(voice => !used.has(voice)) ?? preferred : preferred;
      profile = createFilmRole(speaker, title, context, voiceName, input);
      if (input.cast.some(member => member.id === profile.id) || added.some(member => member.id === profile.id)) throw new Error('Figuren-ID nicht eindeutig.');
      added.push(profile);
    }
    roleIds.set(key, profile.id); profiles.set(key, profile);
  }
  if (new Set(roleIds.values()).size !== roleIds.size) throw new Error('Verschiedene Filmrollen d\u00fcrfen nicht dieselbe Figuren-ID verwenden.');
  const location = /\bbahnhof\b/iu.test(context) ? /reg(?:e|n)/iu.test(context) ? 'Regnerischer Bahnhof' : 'Bahnhof' : context.slice(0, 180) || 'Schauplatz der Filmidee';
  const timeOfDay = /nachts|nacht\b/iu.test(context) ? 'Nacht' : /morgen\b/iu.test(context) ? 'Morgen' : 'Wie vorgegeben';
  const scenes = dialogues.map((entry, i) => {
    const line = entry!, actor = profiles.get(authoredSpeakerKey(line.speaker))!;
    const visual = `Handlungskontext: ${context}. ${line.action} Schuss/Gegenschuss: nur ${actor.name} ist im Bild; Gespr\u00e4chspartner au\u00dferhalb des Bildausschnitts. ${actor.consistencyPrompt}`;
    const motion = `Handlungskontext: ${context}. ${line.action} Nur ${actor.name} ist sichtbar und spricht mit nat\u00fcrlicher Mimik. Kamera: ruhige Nahaufnahme, Blick zum Gespr\u00e4chspartner au\u00dferhalb des Bildes. ${actor.consistencyPrompt}`;
    return { title: `Szene ${i + 1} - ${actor.name}`, location, timeOfDay, durationSec: timings[i],
      cameraMovement: 'Statisch', narrationText: '', dialogueText: line.text,
      speechTurns: [{ speakerId: actor.id, text: line.text }], characterIds: [actor.id], subtitleText: line.text,
      soundCue: /reg(?:e|n)/iu.test(context) ? 'Leiser Regen' : '', imagePrompt: visual, videoPrompt: motion };
  });
  assertAuthoredFilmPlan(input.idea, scenes, input.durationSec, input.fullClipMode ? 10 : 1200, roleIds);
  const draft: OfflineFilmDraft = { title, logline: context || title, concept: 'Ausdr\u00fccklich verfasster Szenenplan mit getrennten Rollen und Regieanweisungen.',
    story: context, screenplay: scenes.map((scene, i) => `${scene.title}\n${dialogues[i]!.action}\n${dialogues[i]!.speaker}: ${dialogues[i]!.text}`).join('\n\n'), scenes };
  return { draft, added, roleIds };
}
