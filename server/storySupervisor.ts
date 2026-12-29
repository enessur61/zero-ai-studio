import type { CharacterProfile, StudioProject } from '../src/types/zero.ts';
import type { ContinuityState, SemanticContinuityConflict, SeriesVoiceContinuity } from '../src/types/continuity.ts';
import { readLocalCast } from '../src/zero/memory/localCast.ts';
import { detectSemanticContinuityConflicts } from './filmDirection.ts';
import { eventKnowledgeConflicts } from './continuity.ts';
import { uniqueContinuitySeries } from './continuityOwnership.ts';

export interface StorySupervisorEpisode {
  projectId: string;
  title: string;
  createdAt: string;
  sceneCount: number;
  characterIds: string[];
}
export interface StorySupervisorCharacterArc {
  characterId: string;
  name: string;
  role: string;
  episodeTitles: string[];
  appearanceCount: number;
  localVoice?: SeriesVoiceContinuity;
  firstAppearanceAt?: string;
  lastAppearanceAt?: string;
  knowledgeMilestones: Array<{ learnedAt: string; fact: string; factType: string }>;
  developmentSummary: string;
}
export interface StorySupervisorDramaturgyInsight {
  id: string;
  category: 'emotion' | 'motivation' | 'contradiction';
  characterName: string;
  episodeTitle: string;
  evidence: string;
  recommendation: string;
  confidence: 'heuristic';
}
export interface StorySupervisorReport {
  generatedAt: string;
  episodeCount: number;
  sceneCount: number;
  episodes: StorySupervisorEpisode[];
  characterArcs: StorySupervisorCharacterArc[];
  revealTimeline: Array<{ eventId: string; title: string; occurredAt: string; kind: string; characterId: string; canonicalValue: string }>;
  conflicts: SemanticContinuityConflict[];
  dataWarnings: string[];
  dramaturgyInsights: StorySupervisorDramaturgyInsight[];
}
const byTime = <T extends { occurredAt: string }>(a: T, b: T) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
const normalizedCanon = (value: string) => value.normalize('NFKC').toLocaleLowerCase('de-DE').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Builds a read-only, series-wide report from the existing continuity JSON state,
 * linked episode projects and append-only scene snapshots. No schema migration or
 * persistent analysis cache is required.
 */
export function buildStorySupervisorReport(
  state: ContinuityState,
  seriesId: string,
  projects: StudioProject[],
  characters: CharacterProfile[],
): StorySupervisorReport | null {
  const series = uniqueContinuitySeries(state.series, seriesId);
  if (!series || series.archivedAt) return null;
  const versions = state.sceneVersions.filter((item) => item.seriesId === seriesId);
  const linkedIds = new Set([...series.projectIds, ...versions.map((item) => item.projectId)]);
  const linkedProjects = projects.filter(project => linkedIds.has(project.id) &&
    (!series.ownerId || project.ownerId === series.ownerId) && projects.filter(item => item.id === project.id).length === 1);
  const episodes = linkedProjects
    .sort((a, b) => Date.parse(a.createdAt || '') - Date.parse(b.createdAt || ''))
    .map((project) => {
      const scenes = Array.isArray(project.scenes) ? project.scenes : [];
      return {
        projectId: project.id,
        title: project.title || project.id,
        createdAt: project.createdAt || '',
        sceneCount: scenes.length,
        characterIds: [...new Set(scenes.flatMap((scene) => Array.isArray(scene.characterIds) ? scene.characterIds : []))],
      };
    });
  const episodeById = new Map(episodes.map((episode) => [episode.projectId, episode]));
  const sceneCandidates = new Map<string, Set<string>>();
  const addScene = (sceneId: string, projectId: string) => {
    const candidates = sceneCandidates.get(sceneId) ?? new Set<string>();
    candidates.add(projectId);
    sceneCandidates.set(sceneId, candidates);
  };
  for (const project of linkedProjects) for (const scene of Array.isArray(project.scenes) ? project.scenes : []) addScene(scene.id, project.id);
  // Retain historical snapshots, but never let them silently choose between projects.
  for (const version of versions) if (episodeById.has(version.projectId)) addScene(version.sceneId, version.projectId);
  const sceneProject = new Map<string, string>();
  for (const [sceneId, candidates] of sceneCandidates) if (candidates.size === 1) sceneProject.set(sceneId, [...candidates][0]);

  // A finished film can be linked after production. Its scene list is
  // evidence of appearances even if it has no series timeline entries.
  // Never synthesize events, dates, dialogue or narrative knowledge for it.
  const scenesByActor = new Map<string, Set<string>>();
  const recordScene = (actor: string, sceneId: string) => {
    if (!sceneId || !actor) return;
    const ids = scenesByActor.get(actor) ?? new Set<string>();
    ids.add(sceneId);
    scenesByActor.set(actor, ids);
  };
  const voicePlans = new Map<string, {voices: Set<string>; episodes: number}>();
  const assignedRoles = new Map<string, Set<string>>();
  const castWarnings: string[] = [];
  for (const project of linkedProjects) {
    for (const scene of Array.isArray(project.scenes) ? project.scenes : []) {
      if (sceneProject.get(scene.id) !== project.id || !Array.isArray(scene.characterIds)) continue;
      for (const id of scene.characterIds) recordScene(id, scene.id);
    }
    if (project.directorInput?.localCast === undefined) continue;
    let cast;
    try { cast = readLocalCast(project.directorInput.localCast); }
    catch {
      castWarnings.push(`Die lokale Besetzung von „${project.title || project.id}“ ist ungültig. Bitte vor der nächsten Folge prüfen.`);
      continue;
    }
    for (const { speakerId, voice } of cast) {
      if (speakerId === 'narrator') continue;
      const plan = voicePlans.get(speakerId) ?? {voices: new Set<string>(), episodes: 0};
      plan.voices.add(voice);
      plan.episodes++;
      voicePlans.set(speakerId, plan);
      const roles = assignedRoles.get(voice) ?? new Set<string>();
      roles.add(speakerId);
      assignedRoles.set(voice, roles);
    }
  }

  const events = state.events.filter((event) => event.seriesId === seriesId).sort(byTime);
  const knowledge = state.knowledge.filter((item) => item.seriesId === seriesId)
    .sort((a, b) => Date.parse(a.learnedAt) - Date.parse(b.learnedAt));
  const characterMap = new Map(characters.map((character) => [character.id, character]));
  const characterIds = new Set<string>();
  for (const event of events) for (const id of event.characterIds) {
    characterIds.add(id);
    if (event.sceneId) recordScene(id, event.sceneId);
  }
  for (const fact of knowledge) { characterIds.add(fact.characterId); if (fact.subjectCharacterId) characterIds.add(fact.subjectCharacterId); }
  for (const episode of episodes) for (const id of episode.characterIds) characterIds.add(id);

  const projectById = new Map(linkedProjects.map((project) => [project.id, project]));
  const emotionLexicon = [
    { label: 'Angst / Anspannung', words: ['angst', 'fürcht', 'zitter', 'panik', 'bedroh', 'nervös'] },
    { label: 'Wut / Aggression', words: ['wut', 'zorn', 'hass', 'schreit', 'rasend', 'aggress'] },
    { label: 'Trauer / Verlust', words: ['trau', 'weint', 'träne', 'verlust', 'vermisst', 'verzweif'] },
    { label: 'Vertrauen / Nähe', words: ['vertraut', 'liebt', 'liebe', 'umarm', 'geborgen', 'offenbart'] },
    { label: 'Misstrauen / Distanz', words: ['misstrau', 'lügt', 'verrat', 'geheim', 'verdächtig', 'meidet'] },
    { label: 'Hoffnung / Entschlossenheit', words: ['hoff', 'kämpft', 'entschlossen', 'rett', 'schützt'] },
  ];
  const dramaturgyInsights: StorySupervisorDramaturgyInsight[] = [];
  const characterArcs = [...characterIds].map((characterId) => {
    const profile = characterMap.get(characterId);
    const appearances = events.filter((event) => Boolean(event.sceneId) && Array.isArray(event.characterIds) && event.characterIds.includes(characterId));
    const sceneIds = scenesByActor.get(characterId) ?? new Set<string>();
    const appearedIn = new Set([...sceneIds].map(id => sceneProject.get(id)));
    const episodeTitles = episodes.filter(ep => appearedIn.has(ep.projectId)).map(ep => ep.title);
    const plan = voicePlans.get(characterId);
    const localVoice = plan && {
      voices: [...plan.voices], episodeCount: plan.episodes,
      conflicting: plan.voices.size > 1 || [...plan.voices].some(voice => (assignedRoles.get(voice)?.size ?? 0) > 1),
    };
    const milestones = knowledge.filter((item) => item.characterId === characterId)
      .map((item) => ({ learnedAt: item.learnedAt, fact: item.fact, factType: item.factType || 'fact' }));
    const first = appearances[0], last = appearances[appearances.length - 1];
    for (const event of appearances) {
      const projectId = event.sceneId ? sceneProject.get(event.sceneId) : undefined;
      const episode = projectId ? episodeById.get(projectId) : undefined;
      const project = projectId ? projectById.get(projectId) : undefined;
      const scenes = project?.scenes?.filter(item => item.id === event.sceneId) ?? [];
      const scene = scenes.length === 1 ? scenes[0] : undefined;
      const evidenceText = normalizedCanon([event.title, event.description, scene?.narrationText, scene?.dialogueText, scene?.subtitleText].filter(Boolean).join(' '));
      if (!evidenceText) continue;
      for (const signal of emotionLexicon) {
        const hits = signal.words.filter((word) => evidenceText.includes(word));
        if (hits.length) dramaturgyInsights.push({
          id: `emotion:${event.id}:${signal.label}`, category: 'emotion',
          characterName: profile?.name || characterId, episodeTitle: episode?.title || 'Unzugeordnete Szene',
          evidence: `Emotionsmarker ${signal.label.toLowerCase()} in „${event.title}“ (${hits.slice(0, 3).join(', ')}).`,
          recommendation: `Prüfe, ob ${profile?.name || 'die Figur'} diese Emotion vor und nach der Szene durch Handlung, Dialog oder Körpersprache entwickelt.`,
          confidence: 'heuristic',
        });
      }
      const motivationMatches = evidenceText.match(/\b(?:will|wollen|möchte|muss|müssen|sucht|versucht|braucht)\b[^.!?]{0,100}/giu) || [];
      for (const phrase of motivationMatches.slice(0, 2)) dramaturgyInsights.push({
        id: `motivation:${event.id}:${phrase}`, category: 'motivation',
        characterName: profile?.name || characterId, episodeTitle: episode?.title || 'Unzugeordnete Szene',
        evidence: `Mögliches Ziel / Bedürfnis: „${phrase.trim()}“.`,
        recommendation: 'Mache Ziel, Hindernis und Preis der Entscheidung konkret und verknüpfe das Ergebnis mit dem nächsten Figurenauftritt.',
        confidence: 'heuristic',
      });
      for (const [positive, negative] of [['vertraut', 'misstrau'], ['liebt', 'hasst'], ['lebt', 'tot'], ['verbündet', 'feind']]) {
        if (evidenceText.includes(positive) && evidenceText.includes(negative)) dramaturgyInsights.push({
          id: `contradiction:${event.id}:${positive}:${negative}`, category: 'contradiction',
          characterName: profile?.name || characterId, episodeTitle: episode?.title || 'Unzugeordnete Szene',
          evidence: `Gegensätzliche Marker „${positive}“ und „${negative}“ treten im selben Szenenkontext auf.`,
          recommendation: 'Prüfe, ob der Gegensatz beabsichtigt ist (Lüge, Perspektivwechsel oder Wendung); andernfalls Figurenstatus und Formulierung präzisieren.',
          confidence: 'heuristic',
        });
      }
    }
    const developmentSummary = [
      sceneIds.size === 0 ? 'Noch kein Auftritt erfasst.' :
        episodeTitles.length === 0 ? 'Folge noch nicht eindeutig zugeordnet.' :
        episodeTitles.length === 1 ? 'Auftritt in einer Folge.' : `Auftritte in ${episodeTitles.length} Folgen.`,
      milestones.length === 1 ? 'Ein Wissenseintrag.' : milestones.length ? `${milestones.length} Wissenseinträge.` : '',
    ].filter(Boolean).join(' ');
    return {
      characterId, name: profile?.name || String(characterId), role: profile?.role || '',
      episodeTitles, appearanceCount: sceneIds.size,
      ...(localVoice && { localVoice }),
      ...(first ? { firstAppearanceAt: first.occurredAt } : {}),
      ...(last ? { lastAppearanceAt: last.occurredAt } : {}),
      knowledgeMilestones: milestones, developmentSummary,
    };
  }).sort((a, b) => b.appearanceCount - a.appearanceCount || a.name.localeCompare(b.name, 'de'));

  const revealEvents = events.filter((event) =>
    (event.kind === 'identity_reveal' || event.kind === 'secret_reveal') &&
    event.subjectCharacterId && event.canonicalValue?.trim());
  const revealTimeline = revealEvents.map((event) => ({
    eventId: event.id, title: event.title, occurredAt: event.occurredAt,
    kind: event.kind || 'fact', characterId: event.subjectCharacterId!,
    canonicalValue: event.canonicalValue!,
  }));

  const conflicts = detectSemanticContinuityConflicts(state, seriesId, characters);
  const addConflict = (conflict: SemanticContinuityConflict) => {
    if (!conflicts.some((item) => item.id === conflict.id)) conflicts.push(conflict);
  };
  for (const kind of ['identity_reveal', 'secret_reveal'] as const) {
    const bySubject = new Map<string, typeof revealEvents>();
    for (const event of revealEvents.filter((item) => item.kind === kind)) {
      const key = event.subjectCharacterId!;
      bySubject.set(key, [...(bySubject.get(key) || []), event]);
    }
    for (const [characterId, subjectEvents] of bySubject) {
      const distinct = new Map<string, typeof subjectEvents>();
      for (const event of subjectEvents) {
        const canon = normalizedCanon(event.canonicalValue || '');
        if (!distinct.has(canon)) distinct.set(canon, []);
        distinct.get(canon)!.push(event);
      }
      if (distinct.size < 2) continue;
      const entries = [...distinct.values()];
      const first = entries[0][0], divergent = entries[1][0];
      addConflict({
        id: `story-canon-divergence:${kind}:${characterId}`,
        code: 'STORY_CANON_DIVERGENCE', severity: 'error',
        message: `${characterMap.get(characterId)?.name || 'Eine Figur'} hat widersprüchliche kanonische ${kind === 'identity_reveal' ? 'Identitätsenthüllungen' : 'Geheimnisenthüllungen'}: „${first.canonicalValue}“ und „${divergent.canonicalValue}“.`,
        suggestion: `Lege einen einzigen kanonischen Wert fest und korrigiere oder kennzeichne die abweichende Enthüllung ausdrücklich als Täuschung bzw. falsche Fährte. Prüfe alle betroffenen Episoden und Szenenversionen.`,
        eventId: divergent.id, sourceEventId: first.id, characterId,
        ...(divergent.sceneId ? { sceneId: divergent.sceneId } : {}),
        ...(divergent.sceneId && sceneProject.get(divergent.sceneId) ? { projectId: sceneProject.get(divergent.sceneId) } : {}),
      });
    }
  }
  const dataWarnings = [...castWarnings, ...eventKnowledgeConflicts(events, knowledge).map((item) => item.message)];
  for (const [sceneId, candidates] of sceneCandidates) if (candidates.size > 1) {
    dataWarnings.push(`Szenenzuordnung ${sceneId} ist mehrdeutig; kein Projekttext als Beleg verwendet.`);
  }
  const sceneCount = episodes.reduce((total, episode) => total + episode.sceneCount, 0);
  return {
    generatedAt: new Date().toISOString(), episodeCount: episodes.length, sceneCount,
    episodes, characterArcs, revealTimeline, conflicts, dataWarnings,
    dramaturgyInsights: dramaturgyInsights.slice(0, 120),
  };
}
