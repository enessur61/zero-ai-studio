import { randomUUID } from 'node:crypto';
import { authoredSpeakerKey, isProductionControlLine, readAuthoredDialogue, readNumberedFilmScenes, resolveAuthoredSceneTimings, assertAuthoredFilmPlan } from '../lib/authoredScenePlan.ts';
import type { CharacterProfile } from '../src/types/zero.ts';
import type { OfflineFilmDraft } from './offlineFilmDraft.ts';
import { readShotDesign } from '../src/zero/compiler/shotDesign.ts';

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

/** A deliberately authored sheet with any sequence of silent shots and
 * named lines. Only users asking for automatic casting may add a new actor.
 * The drawing directions and words are kept in separate fields throughout. */
export function compileDesignedShots(input:{
  idea:string; durationSec:number; cast:readonly CharacterProfile[];
  roleDialogue:boolean; allowNewCast:boolean; now?:string; makeId?:()=>string;
}){
  const headings=readNumberedFilmScenes(input.idea);
  if(!headings.length)return;
  const sheet=readShotDesign(input.idea,headings);
  if(!sheet)return;
  const {title,context,location,shots}=sheet;
  if(shots.some(s=>s.line)&&!input.roleDialogue)throw Error('Das Drehbuch enthält Dialog. Bitte mit zugeordneten Rollenstimmen planen oder die wörtliche Rede entfernen.');
  const timings=resolveAuthoredSceneTimings(input.idea,input.durationSec,10)!;
  const roleIds=new Map<string,string>();
  const added:CharacterProfile[]=[];
  const voices=['Kore','Charon','Zephyr','Fenrir','Puck'] as const;
  for(const {cast} of shots)for(const {key,name,description} of cast){
    if(roleIds.has(key))continue;
    const matches=input.cast.filter(profile=>authoredSpeakerKey(profile.name)===key);
    if(matches.length>1)throw Error('Die Figur „'+name+'“ ist mehrfach vorhanden. Bitte die Zuordnung klären.');
    let profile=matches[0];
    if(!profile){
      if(!input.allowNewCast)throw Error('Für „'+name+'“ ist noch keine Figur ausgewählt. Bitte die Besetzung prüfen.');
      profile=createFilmRole(name,title,description,voices[roleIds.size%voices.length],input);
      if(input.cast.some(p=>p.id===profile.id)||added.some(p=>p.id===profile.id))throw Error('Figuren-ID nicht eindeutig.');
      profile.appearance=description;
      profile.consistencyPrompt=name+' — '+description;
      added.push(profile);
    }
    if([...roleIds.values()].includes(profile.id))throw Error('Mehrere Figuren haben dieselbe ID.');
    roleIds.set(key,profile.id);
  }
  const scenes=shots.map(({action,designs,line,speaker,cast,camera,time},i)=>{
    const visuals=[action,location,time==='Wie vorgegeben'?'':time+'.',designs].filter(Boolean).join(' ');
    const words=line?.text??'';
    const speaking=speaker&&line?[{speakerId:roleIds.get(speaker.key)!,text:words}]:undefined;
    return {title:'Einstellung '+(i+1),location:location||'Wie vorgegeben',timeOfDay:time,durationSec:timings[i],
      cameraMovement:camera,narrationText:'',dialogueText:words,subtitleText:words,characterIds:cast.map(a=>roleIds.get(a.key)!),
      ...(speaking&&{speechTurns:speaking}),soundCue:'',imagePrompt:visuals,videoPrompt:visuals};
  });
  assertAuthoredFilmPlan(input.idea,scenes,input.durationSec,10,roleIds);
  const draft:OfflineFilmDraft={title,logline:context||title,concept:sheet.entries.map(e=>e.name+' — '+e.description).join('\n'),
    story:shots.map(s=>s.action).join('\n'),screenplay:headings.map(h=>h.body).join('\n\n'),scenes};
  return {draft,added,roleIds};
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
